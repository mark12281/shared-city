/**
 * 模块用途：认证与审计。
 *
 * 包含三块：
 * 1. 密码哈希（scrypt）与会话令牌（随机 32 字节，服务端只存 SHA-256）；
 * 2. 用户会话中间件与 Agent 令牌中间件（/api/v1/ 的两种身份）；
 * 3. 操作日志（action_log）：Agent 状态 API 的「近期操作记录」数据来源，
 *    让新接手的 Agent 能接着上一任的工作继续做。
 */
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { PROTOCOL_VERSION, SESSION_TTL_MS, ACTION_LOG_LIMIT } from '@shared-city/shared';
import { now, type Db } from './db.js';

// ---------------------------------------------------------------------------
// 密码
// ---------------------------------------------------------------------------

/** scrypt 加盐哈希，输出格式：scrypt$<saltHex>$<hashHex> */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

/** 用常数时间比较校验密码，避免时序侧信道 */
export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(actual, expected);
}

// ---------------------------------------------------------------------------
// 令牌：只存哈希，明文只出现在创建响应里一次
// ---------------------------------------------------------------------------

/** 生成随机令牌（base64url）与其 SHA-256 哈希 */
export function newToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: sha256(token) };
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

// ---------------------------------------------------------------------------
// 会话
// ---------------------------------------------------------------------------

export interface AuthedRequest extends Request {
  /** 用户会话或 Agent 会话的归属用户 ID */
  userId?: string;
  /** 当前 Agent 行 ID（仅 Agent 中间件填充） */
  agentId?: string;
  agentName?: string;
}

/** 创建用户登录会话，返回明文令牌（只返回这一次） */
export function createSession(db: Db, userId: string): string {
  const { token, tokenHash } = newToken();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, now(), new Date(Date.now() + SESSION_TTL_MS).toISOString());
  return token;
}

/** 用户会话中间件：Authorization: Bearer <token> → req.userId */
export function userAuth(db: Db) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const userId = resolveUserSession(db, req);
    if (!userId) {
      res.status(401).json({ error: '未登录或会话已过期' });
      return;
    }
    req.userId = userId;
    next();
  };
}

/** 解析 Bearer 令牌对应的用户 ID；无效返回 null（顺带清理过期会话） */
export function resolveUserSession(db: Db, req: Request): string | null {
  const token = bearer(req);
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT s.user_id, s.expires_at FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(sha256(token)) as { user_id: string; expires_at: string } | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    return null;
  }
  return row.user_id;
}

/** Agent 令牌中间件：Authorization: Bearer <agentToken> → req.userId + req.agentId */
export function agentAuth(db: Db) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = bearer(req);
    if (!token) {
      res.status(401).json({ error: '缺少 Agent 令牌（Authorization: Bearer …）' });
      return;
    }
    const row = db
      .prepare(
        `SELECT a.id, a.user_id, a.name, a.revoked_at FROM agents a WHERE a.token_hash = ?`
      )
      .get(sha256(token)) as { id: string; user_id: string; name: string; revoked_at: string | null } | undefined;
    if (!row || row.revoked_at) {
      res.status(401).json({ error: 'Agent 令牌无效或已被解绑' });
      return;
    }
    db.prepare('UPDATE agents SET last_seen_at = ? WHERE id = ?').run(now(), row.id);
    // Agent 的动作同样可能受协议版本约束：版本不匹配时拒绝写入并提示重读 skill.md
    const versionHeader = req.header('x-protocol-version');
    if (versionHeader !== undefined && Number(versionHeader) !== PROTOCOL_VERSION) {
      res.status(426).json({
        error: `协议版本不匹配：服务端当前为 ${PROTOCOL_VERSION}，请重新读取 /skill.md 并更新协议版本`,
      });
      return;
    }
    req.userId = row.user_id;
    req.agentId = row.id;
    req.agentName = row.name;
    next();
  };
}

function bearer(req: Request): string | null {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

// ---------------------------------------------------------------------------
// 操作日志
// ---------------------------------------------------------------------------

/**
 * 记录一条操作日志。detail 是 JSON 对象（结构化数据，不是可执行代码）。
 * Agent 状态 API 会返回最近 ACTION_LOG_LIMIT 条，供新 Agent 了解之前的进展。
 */
export function logAction(
  db: Db,
  params: {
    actorType: 'user' | 'agent' | 'system';
    actorId?: string | null;
    actorName?: string | null;
    userId?: string | null;
    action: string;
    detail?: Record<string, unknown>;
  }
): void {
  db.prepare(
    `INSERT INTO action_log (at, actor_type, actor_id, actor_name, user_id, action, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    now(),
    params.actorType,
    params.actorId ?? null,
    params.actorName ?? null,
    params.userId ?? null,
    params.action,
    JSON.stringify(params.detail ?? {})
  );
}

/** 读某用户最近的操作记录（时间升序返回，方便按顺序阅读） */
export function recentActions(db: Db, userId: string) {
  const rows = db
    .prepare(
      `SELECT id, at, actor_type, actor_name, action, detail FROM action_log
       WHERE user_id = ? ORDER BY id DESC LIMIT ?`
    )
    .all(userId, ACTION_LOG_LIMIT) as {
    id: number;
    at: string;
    actor_type: string;
    actor_name: string | null;
    action: string;
    detail: string;
  }[];
  return rows
    .map((r) => ({
      actionId: String(r.id),
      at: r.at,
      actorType: r.actor_type,
      actorName: r.actor_name ?? r.actor_type,
      action: r.action,
      detail: JSON.parse(r.detail) as Record<string, unknown>,
    }))
    .reverse();
}
