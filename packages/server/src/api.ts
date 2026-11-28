/**
 * 模块用途：/api/v1/ 版本化 REST 路由（本服务端的全部业务接口）。
 *
 * 设计对照：
 * - 身份以人类用户账号为根：一个用户一个账号、可绑定多个 Agent，摊位归用户不归 Agent；
 * - 世界层级：world → region → plot → exhibit，四层都有稳定 ID；
 * - 展品 ID 一旦创建就不变（同一槽位再次上传只换文件，不改 ID）；
 * - 每次上传必须确认内容协议，同意记录与协议版本入库可查；
 * - 场景是结构化数据：用户能改的只有模板 ID、文本与槽位图，全部走服务端校验。
 */
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { randomUUID, createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  registerRequestSchema,
  loginRequestSchema,
  stallTextRequestSchema,
  templateChoiceRequestSchema,
  agentBindRequestSchema,
  cleanTitle,
  cleanDescription,
  AGREEMENT_VERSION,
  UPLOAD_AGREEMENT_TEXT,
  UPLOAD_LIMITS,
  TEXT_LIMITS,
  STALL_BOUNDS,
  PROTOCOL_VERSION,
  BIND_LINK_TTL_MS,
  type StallPublic,
  type SlotState,
  type AgentState,
  type UserMe,
  type BindLinkInfo,
  type AgentInfo,
} from '@shared-city/shared';
import { openDb, UPLOADS_DIR, now, type Db } from './db.js';
import type { OfficialContent } from './content.js';
import { validateImage } from './imageValidate.js';
import {
  hashPassword,
  verifyPassword,
  newToken,
  sha256,
  createSession,
  logAction,
  recentActions,
  agentAuth,
} from './auth.js';

/**
 * 摊位表的一行（SQLite 蛇形列名原样映射）。
 */
export interface StallRow {
  id: string;
  world_id: string;
  region_id: string;
  plot_id: string;
  owner_user_id: string;
  template_id: string | null;
  title: string | null;
  description: string | null;
  created_at: string;
  updated_at: string | null;
}

/**
 * 组装摊位的公开视图：模板槽位 × 展品状态。
 * 没选模板时槽位列表为空；未上传图片的槽位 imageUrl 为 null（客户端走默认渲染）。
 */
function makeStallPublic(db: Db, content: OfficialContent, stall: StallRow): StallPublic {
  const template = stall.template_id ? content.templates.get(stall.template_id) : null;
  const owner = db
    .prepare('SELECT username FROM users WHERE id = ?')
    .get(stall.owner_user_id) as { username: string } | undefined;

  const slots: SlotState[] = (template?.slots ?? []).map((slot) => {
    const exhibit = db
      .prepare('SELECT id, file_path FROM exhibits WHERE stall_id = ? AND slot_id = ?')
      .get(stall.id, slot.id) as { id: string; file_path: string | null } | undefined;
    return {
      slotId: slot.id,
      exhibitId: exhibit?.id ?? null,
      imageUrl: exhibit?.file_path ? `/uploads/${exhibit.file_path}` : null,
    };
  });

  return {
    stallId: stall.id,
    plotId: stall.plot_id,
    worldId: stall.world_id,
    regionId: stall.region_id,
    ownerUsername: owner?.username ?? null,
    templateId: stall.template_id,
    title: stall.title,
    description: stall.description,
    slots,
    updatedAt: stall.updated_at,
  };
}

/**
 * 构建 API 路由。传入已打开的数据库与已通过启动校验的官方内容。
 */
export function buildRouter(db: Db, content: OfficialContent): Router {
  const router = Router();

  // multipart 解析：先全部进内存，校验通过才落盘
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: UPLOAD_LIMITS.maxBytes + 1024, files: 1, fields: 10 },
  });

  // -----------------------------------------------------------------------
  // DTO 组装
  // -----------------------------------------------------------------------

  /** 摊位的公开视图（含全部槽位状态；游客也只看得到这个） */
  const stallPublic = (stall: StallRow): StallPublic => makeStallPublic(db, content, stall);

  /** 当前用户的摊位行；没有摊位在注册时已分配，理论上不会为空 */
  function myStall(userId: string): StallRow | undefined {
    return db.prepare('SELECT * FROM stalls WHERE owner_user_id = ?').get(userId) as StallRow | undefined;
  }

  // -----------------------------------------------------------------------
  // 认证
  // -----------------------------------------------------------------------

  /** 注册：一人一个账号（用户名唯一 + 本人声明），注册即分配一个空置摊位 */
  router.post('/auth/register', (req, res) => {
    const parsed = registerRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '注册信息不合法', details: zodDetails(parsed.error) });
      return;
    }
    const { username, password, confirmPerson } = parsed.data;

    const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (exists) {
      res.status(409).json({ error: `用户名已被注册：${username}。一人只能有一个账号` });
      return;
    }

    const userId = `user:${randomUUID()}`;
    const registerStall = db.transaction(() => {
      db.prepare(
        'INSERT INTO users (id, username, password_hash, person_confirmed, created_at) VALUES (?, ?, ?, 1, ?)'
      ).run(userId, username, hashPassword(password), now());
      // 分配一个空置摊位（第一版每个用户只领一个）：取编号最小的空地块
      const freePlot = content.street.plots.find(
        (p) => !db.prepare('SELECT id FROM stalls WHERE plot_id = ?').get(p.id)
      );
      if (!freePlot) {
        throw new Error('EMPTY_PLOT');
      }
      const stallId = `stall:${randomUUID()}`;
      db.prepare(
        `INSERT INTO stalls (id, world_id, region_id, plot_id, owner_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(stallId, content.street.worldId, content.street.regionId, freePlot.id, userId, now());
      return stallId;
    });

    let stallId: string;
    try {
      stallId = registerStall();
    } catch (e) {
      if ((e as Error).message === 'EMPTY_PLOT') {
        res.status(503).json({ error: '摊位已全部领完（第一版共 10 个地块）' });
        return;
      }
      throw e;
    }
    if (confirmPerson !== true) {
      res.status(400).json({ error: '必须确认为本人注册且仅注册一个账号' });
      return;
    }
    logAction(db, {
      actorType: 'user',
      actorId: userId,
      actorName: username,
      userId,
      action: 'user.register',
      detail: { username, stallId, personConfirmed: true },
    });

    const token = createSession(db, userId);
    res.status(201).json({ token, user: meDto(userId) });
  });

  /** 登录 */
  router.post('/auth/login', (req, res) => {
    const parsed = loginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '登录信息不合法' });
      return;
    }
    const row = db
      .prepare('SELECT id, password_hash, username FROM users WHERE username = ?')
      .get(parsed.data.username) as { id: string; password_hash: string; username: string } | undefined;
    if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
      res.status(401).json({ error: '用户名或密码不正确' });
      return;
    }
    const token = createSession(db, row.id);
    logAction(db, {
      actorType: 'user',
      actorId: row.id,
      actorName: row.username,
      userId: row.id,
      action: 'user.login',
    });
    res.json({ token, user: meDto(row.id) });
  });

  /** GET /api/v1/me：当前用户信息（含摊位） */
  router.get('/me', (req, res) => {
    const userId = resolveUserOr401(db, req, res);
    if (!userId) return;
    res.json(meDto(userId));
  });

  /** 登出（删除会话） */
  router.post('/auth/logout', (req, res) => {
    const header = req.header('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    }
    res.json({ ok: true });
  });

  function meDto(userId: string): UserMe {
    const user = db
      .prepare('SELECT id, username, person_confirmed FROM users WHERE id = ?')
      .get(userId) as { id: string; username: string; person_confirmed: number };
    const stall = myStall(userId);
    return {
      userId: user.id,
      username: user.username,
      personConfirmed: user.person_confirmed === 1,
      stall: stall ? stallPublic(stall) : null,
    };
  }

  // -----------------------------------------------------------------------
  // 公开内容：街道、模板、规则、协议
  // -----------------------------------------------------------------------

  /** GET /api/v1/world/street：街道布局（结构化场景数据）+ 摊位公开状态 */
  router.get('/world/street', (_req, res) => {
    const stalls = (db.prepare('SELECT * FROM stalls').all() as StallRow[]).map(stallPublic);
    res.json({ layout: content.street, stalls });
  });

  /** GET /api/v1/templates：官方模板列表（概要） */
  router.get('/templates', (_req, res) => {
    const list = [...content.templates.values()].map((t) => ({
      id: t.id,
      name: t.name,
      summary: t.summary,
      version: t.version,
      slots: t.slots,
      defaults: t.defaults,
    }));
    res.json({ templates: list });
  });

  /** GET /api/v1/templates/:id：单个模板的完整结构化描述（客户端按此装配渲染） */
  router.get('/templates/:id', (req, res) => {
    const t = content.templates.get(req.params.id);
    if (!t) {
      res.status(404).json({ error: `模板不存在：${req.params.id}` });
      return;
    }
    res.json({ template: t });
  });

  /** GET /api/v1/stalls：全部摊位的公开状态 */
  router.get('/stalls', (_req, res) => {
    const stalls = (db.prepare('SELECT * FROM stalls').all() as StallRow[]).map(stallPublic);
    res.json({ stalls });
  });

  /** GET /api/v1/rules：现行规则摘要（Agent 与客户端都可读取） */
  router.get('/rules', (_req, res) => {
    res.json({
      protocolVersion: PROTOCOL_VERSION,
      skillMdUrl: '/skill.md',
      stallBounds: STALL_BOUNDS,
      uploadLimits: {
        mimeTypes: UPLOAD_LIMITS.mimeTypes,
        maxBytes: UPLOAD_LIMITS.maxBytes,
        maxDimension: UPLOAD_LIMITS.maxDimension,
      },
      textLimits: TEXT_LIMITS,
      agreementVersion: AGREEMENT_VERSION,
      prohibited: [
        '不使用第三方商标、侵权物品或未授权材料',
        '不上传违法、侵权或未经授权的内容',
        '场景描述必须是结构化数据：拒绝脚本、未知字段与越界坐标',
      ],
    });
  });

  /** GET /api/v1/agreement：内容协议文本（上传确认框展示用） */
  router.get('/agreement', (_req, res) => {
    res.json({ version: AGREEMENT_VERSION, text: UPLOAD_AGREEMENT_TEXT });
  });

  /** GET /api/v1/health */
  router.get('/health', (_req, res) => {
    res.json({ ok: true, protocolVersion: PROTOCOL_VERSION, time: now() });
  });

  // -----------------------------------------------------------------------
  // 用户摊位操作（摊位归用户；Agent 接口复用同一套写逻辑）
  // -----------------------------------------------------------------------

  /** PUT /api/v1/me/stall/template：选择官方模板开张 */
  router.put('/me/stall/template', (req, res) => {
    const userId = resolveUserOr401(db, req, res);
    if (!userId) return;
    const parsed = templateChoiceRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '请求不合法', details: zodDetails(parsed.error) });
      return;
    }
    const template = content.templates.get(parsed.data.templateId);
    if (!template) {
      res.status(400).json({ error: `模板不存在：${parsed.data.templateId}` });
      return;
    }
    applyTemplate(db, content, {
      userId,
      actorType: 'user',
      actorName: null,
      templateId: template.id,
    });
    res.json({ stall: stallPublic(myStall(userId)!) });
  });

  /** PUT /api/v1/me/stall/text：修改标题与说明 */
  router.put('/me/stall/text', (req, res) => {
    const userId = resolveUserOr401(db, req, res);
    if (!userId) return;
    applyText(db, content, {
      userId,
      actorType: 'user',
      actorName: null,
      body: req.body,
    }, res);
    if (res.writableEnded) return;
    res.json({ stall: stallPublic(myStall(userId)!) });
  });

  /** POST /api/v1/me/stall/slots/:slotId/image：上传槽位图片（必须确认内容协议） */
  router.post('/me/stall/slots/:slotId/image', upload.single('file'), (req, res) => {
    const userId = resolveUserOr401(db, req, res);
    if (!userId) return;
    handleSlotUpload(db, content, {
      userId,
      actorType: 'user',
      actorId: userId,
      actorName: null,
      slotId: req.params.slotId,
      req,
      res,
    });
  });

  /** DELETE /api/v1/me/stall/slots/:slotId/image：清空槽位图片（展品保留 ID，回到默认渲染） */
  router.delete('/me/stall/slots/:slotId/image', (req, res) => {
    const userId = resolveUserOr401(db, req, res);
    if (!userId) return;
    clearSlot(db, content, {
      userId,
      actorType: 'user',
      actorName: null,
      slotId: req.params.slotId,
    }, res);
    if (res.writableEnded) return;
    res.json({ stall: stallPublic(myStall(userId)!) });
  });

  // -----------------------------------------------------------------------
  // 绑定链接（一次性、有限期）
  // -----------------------------------------------------------------------

  /** POST /api/v1/me/bind-links：签发新的绑定链接；旧的未用链接自动作废 */
  router.post('/me/bind-links', (req, res) => {
    const userId = resolveUserOr401(db, req, res);
    if (!userId) return;
    const { token, tokenHash } = newToken();
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + BIND_LINK_TTL_MS);
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE bind_links SET revoked_at = ?
         WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL`
      ).run(now(), userId);
      db.prepare(
        'INSERT INTO bind_links (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
      ).run(tokenHash, userId, createdAt.toISOString(), expiresAt.toISOString());
    });
    tx();
    logAction(db, {
      actorType: 'user',
      actorId: userId,
      userId,
      action: 'bind-link.create',
      detail: { expiresAt: expiresAt.toISOString() },
    });
    const info: BindLinkInfo = {
      bindUrl: `/bind/${token}`,
      expiresAt: expiresAt.toISOString(),
      createdAt: createdAt.toISOString(),
      usedAt: null,
    };
    res.status(201).json(info);
  });

  /** GET /api/v1/me/agents：已绑定的 Agent 列表 */
  router.get('/me/agents', (req, res) => {
    const userId = resolveUserOr401(db, req, res);
    if (!userId) return;
    const rows = db
      .prepare('SELECT * FROM agents WHERE user_id = ? ORDER BY bound_at')
      .all(userId) as {
      id: string;
      name: string;
      bound_at: string;
      last_seen_at: string | null;
      revoked_at: string | null;
    }[];
    const agents: AgentInfo[] = rows.map((r) => ({
      agentId: r.id,
      name: r.name,
      boundAt: r.bound_at,
      lastSeenAt: r.last_seen_at,
      revokedAt: r.revoked_at,
    }));
    res.json({ agents });
  });

  /** DELETE /api/v1/me/agents/:agentId：解除某个 Agent 的绑定 */
  router.delete('/me/agents/:agentId', (req, res) => {
    const userId = resolveUserOr401(db, req, res);
    if (!userId) return;
    const row = db
      .prepare('SELECT id, name FROM agents WHERE id = ? AND user_id = ?')
      .get(req.params.agentId, userId) as { id: string; name: string } | undefined;
    if (!row) {
      res.status(404).json({ error: '该 Agent 不存在或不属于当前用户' });
      return;
    }
    db.prepare('UPDATE agents SET revoked_at = ? WHERE id = ?').run(now(), row.id);
    logAction(db, {
      actorType: 'user',
      actorId: userId,
      userId,
      action: 'agent.unbind',
      detail: { agentId: row.id, agentName: row.name },
    });
    res.json({ ok: true });
  });

  /** GET /api/v1/me/actions：用户查看自己的操作记录（协议同意记录可查） */
  router.get('/me/actions', (req, res) => {
    const userId = resolveUserOr401(db, req, res);
    if (!userId) return;
    res.json({ actions: recentActions(db, userId) });
  });

  // -----------------------------------------------------------------------
  // Agent 接口（凭绑定令牌绑定；凭 Agent 令牌操作）
  // -----------------------------------------------------------------------

  /** POST /api/v1/agents/bind：Agent 用一次性绑定令牌完成绑定 */
  router.post('/agents/bind', (req, res) => {
    const parsed = agentBindRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '绑定请求不合法', details: zodDetails(parsed.error) });
      return;
    }
    const { bindToken, agentName } = parsed.data;
    const link = db
      .prepare('SELECT * FROM bind_links WHERE token_hash = ?')
      .get(sha256(bindToken)) as
      | { token_hash: string; user_id: string; expires_at: string; used_at: string | null; revoked_at: string | null }
      | undefined;

    if (!link) {
      res.status(404).json({ error: '绑定链接不存在（可能已过期或被新链接作废）' });
      return;
    }
    if (link.revoked_at) {
      res.status(410).json({ error: '该绑定链接已被作废（用户签发了新链接）。请向用户索取最新链接' });
      return;
    }
    if (link.used_at) {
      res.status(410).json({ error: '该绑定链接已被使用过（一次性链接）。如需绑定请让用户签发新链接' });
      return;
    }
    if (new Date(link.expires_at).getTime() < Date.now()) {
      res.status(410).json({ error: '该绑定链接已过期。请让用户签发新链接' });
      return;
    }

    // 生成 Agent 身份与令牌（令牌明文只返回这一次）
    const agentId = `agent:${randomUUID()}`;
    const { token, tokenHash } = newToken();
    const bind = db.transaction(() => {
      db.prepare('UPDATE bind_links SET used_at = ? WHERE token_hash = ?').run(now(), link.token_hash);
      db.prepare(
        `INSERT INTO agents (id, user_id, name, token_hash, bound_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(agentId, link.user_id, agentName, tokenHash, now(), now());
    });
    bind();

    const user = db
      .prepare('SELECT username FROM users WHERE id = ?')
      .get(link.user_id) as { username: string };
    logAction(db, {
      actorType: 'agent',
      actorId: agentId,
      actorName: agentName,
      userId: link.user_id,
      action: 'agent.bind',
      detail: { agentName },
    });

    res.status(201).json({
      agentId,
      agentToken: token,
      protocolVersion: PROTOCOL_VERSION,
      skillMdUrl: '/skill.md',
      user: { userId: link.user_id, username: user.username },
      stateUrl: '/api/v1/agent/state',
      notice: `绑定成功。请保存 agentToken（只展示这一次），并再次阅读 ${'/skill.md'}（协议版本 ${PROTOCOL_VERSION}）`,
    });
  });

  /** Agent 专用接口都挂 agentAuth 中间件（校验 Bearer + 协议版本头） */
  const agentOnly = [agentAuth(db)];

  /** GET /api/v1/agent/state：规则 + 摊位/展品状态 + 近期操作记录 */
  router.get('/agent/state', ...agentOnly, (req, res) => {
    const { userId, agentId, agentName } = req as AuthedReq;
    const stall = myStall(userId!);
    if (!stall) {
      res.status(404).json({ error: '该用户尚未领取摊位' });
      return;
    }
    const state: AgentState = {
      protocolVersion: PROTOCOL_VERSION,
      skillMdUrl: '/skill.md',
      rules: {
        stallBounds: STALL_BOUNDS,
        uploadLimits: {
          mimeTypes: [...UPLOAD_LIMITS.mimeTypes],
          maxBytes: UPLOAD_LIMITS.maxBytes,
          maxDimension: UPLOAD_LIMITS.maxDimension,
        },
        textLimits: TEXT_LIMITS,
        agreementVersion: AGREEMENT_VERSION,
        prohibited: [
          '不使用第三方商标、侵权物品或未授权材料',
          '不上传违法、侵权或未授权的内容',
          '禁止访问用户私人文件、密钥或绕过服务端校验',
          '场景必须是结构化数据：服务端拒绝脚本、未知字段与越界坐标',
        ],
      },
      user: {
        userId: userId!,
        username: (db.prepare('SELECT username FROM users WHERE id = ?').get(userId!) as { username: string }).username,
      },
      stall: stallPublic(stall),
      recentActions: recentActions(db, userId!),
    };
    logAction(db, {
      actorType: 'agent',
      actorId: agentId,
      actorName: agentName,
      userId,
      action: 'agent.state-read',
    });
    res.json(state);
  });

  /** PUT /api/v1/agent/stall/template */
  router.put('/agent/stall/template', ...agentOnly, (req, res) => {
    const { userId, agentId, agentName } = req as AuthedReq;
    const parsed = templateChoiceRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '请求不合法', details: zodDetails(parsed.error) });
      return;
    }
    const template = content.templates.get(parsed.data.templateId);
    if (!template) {
      res.status(400).json({ error: `模板不存在：${parsed.data.templateId}` });
      return;
    }
    applyTemplate(db, content, {
      userId: userId!,
      actorType: 'agent',
      actorName: agentName ?? null,
      templateId: template.id,
    });
    res.json({ stall: stallPublic(myStall(userId!)!) });
  });

  /** PUT /api/v1/agent/stall/text */
  router.put('/agent/stall/text', ...agentOnly, (req, res) => {
    const { userId, agentName } = req as AuthedReq;
    applyText(db, content, {
      userId: userId!,
      actorType: 'agent',
      actorName: agentName ?? null,
      body: req.body,
    }, res);
    if (res.writableEnded) return;
    res.json({ stall: stallPublic(myStall(userId!)!) });
  });

  /** POST /api/v1/agent/stall/slots/:slotId/image（multipart，必须确认内容协议） */
  router.post('/agent/stall/slots/:slotId/image', upload.single('file'), ...agentOnly, (req, res) => {
    const { userId, agentId, agentName } = req as AuthedReq;
    handleSlotUpload(db, content, {
      userId: userId!,
      actorType: 'agent',
      actorId: agentId ?? null,
      actorName: agentName ?? null,
      slotId: req.params.slotId,
      req,
      res,
    });
  });

  return router;
}

// ---------------------------------------------------------------------------
// 共用写逻辑（用户与 Agent 走完全相同的服务端校验）
// ---------------------------------------------------------------------------

interface Actor {
  userId: string;
  actorType: 'user' | 'agent';
  actorName: string | null;
}

function applyTemplate(
  db: Db,
  content: OfficialContent,
  actor: Actor & { templateId: string }
): void {
  const stall = db
    .prepare('SELECT * FROM stalls WHERE owner_user_id = ?')
    .get(actor.userId) as StallRow;
  // 首次选模板时带上该模板的默认标题/说明；已有自定义文字则保留
  const template = content.templates.get(actor.templateId)!;
  const title = stall.title ?? template.defaults.title;
  const description = stall.description ?? template.defaults.description;
  db.prepare(
    'UPDATE stalls SET template_id = ?, title = ?, description = ?, updated_at = ? WHERE id = ?'
  ).run(actor.templateId, title, description, now(), stall.id);
  logAction(db, {
    actorType: actor.actorType,
    actorId: actor.actorType === 'agent' ? null : actor.userId,
    actorName: actor.actorName,
    userId: actor.userId,
    action: 'stall.template',
    detail: { templateId: actor.templateId },
  });
}

function applyText(
  db: Db,
  content: OfficialContent,
  actor: Actor & { body: unknown },
  res: Response
): void {
  const parsed = stallTextRequestSchema.safeParse(actor.body);
  if (!parsed.success) {
    res.status(400).json({ error: '文本不合法', details: zodDetails(parsed.error) });
    return;
  }
  const title = cleanTitle(parsed.data.title);
  if (!title.ok) {
    res.status(400).json({ error: `标题被拒绝：${(title as { error: string }).error}` });
    return;
  }
  const description = cleanDescription(parsed.data.description);
  if (!description.ok) {
    res.status(400).json({ error: `说明被拒绝：${(description as { error: string }).error}` });
    return;
  }
  const stall = db.prepare('SELECT * FROM stalls WHERE owner_user_id = ?').get(actor.userId) as StallRow;
  db.prepare('UPDATE stalls SET title = ?, description = ?, updated_at = ? WHERE id = ?').run(
    title.value,
    description.value,
    now(),
    stall.id
  );
  logAction(db, {
    actorType: actor.actorType,
    actorId: actor.actorType === 'agent' ? null : actor.userId,
    actorName: actor.actorName,
    userId: actor.userId,
    action: 'stall.text',
    detail: { title: title.value },
  });
}

/** 上传槽位图片：协议确认 → 自动校验 → 展品 upsert（ID 稳定）→ 落盘 */
function handleSlotUpload(
  db: Db,
  content: OfficialContent,
  args: {
    userId: string;
    actorType: 'user' | 'agent';
    actorId: string | null;
    actorName: string | null;
    slotId: string;
    req: Request;
    res: Response;
  }
): void {
  const { req, res, userId, slotId } = args;
  const stall = db.prepare('SELECT * FROM stalls WHERE owner_user_id = ?').get(userId) as StallRow | undefined;
  if (!stall) {
    res.status(404).json({ error: '尚未领取摊位' });
    return;
  }

  // 1) 内容协议：每次上传都必须确认当前版本
  const agreementVersion = (req.body?.agreementVersion ?? '').toString();
  const agreed = (req.body?.agreed ?? '').toString() === 'true';
  if (!agreed || agreementVersion !== AGREEMENT_VERSION) {
    res.status(400).json({
      error: '上传前必须确认《内容协议》',
      agreementVersion: AGREEMENT_VERSION,
      agreementText: UPLOAD_AGREEMENT_TEXT,
      hint: `请在表单携带 agreementVersion=${AGREEMENT_VERSION} 与 agreed=true 后重新提交`,
    });
    return;
  }

  // 2) 摊位必须已选模板，且槽位必须属于该模板
  const template = stall.template_id ? content.templates.get(stall.template_id) : null;
  if (!template) {
    res.status(400).json({ error: '请先选择摊位模板，再上传槽位图片' });
    return;
  }
  const slotDef = template.slots.find((s) => s.id === slotId);
  if (!slotDef) {
    res.status(400).json({
      error: `槽位不存在：${slotId}。模板 ${template.id} 的可用槽位：${template.slots.map((s) => s.id).join(', ')}`,
    });
    return;
  }

  // 3) 文件自动校验（魔数嗅探 + 尺寸/体积限制）
  const file = (req as Request & { file?: Express.Multer.File }).file;
  if (!file) {
    res.status(400).json({ error: '缺少文件字段 file' });
    return;
  }
  const sniff = validateImage(file.buffer, file.originalname);
  if (!sniff.ok) {
    res.status(400).json({ error: `上传被拦截：${sniff.error}` });
    return;
  }

  // 4) 展品 upsert：同一槽位的展品 ID 一旦创建就不再变化
  const existing = db
    .prepare('SELECT id, file_path FROM exhibits WHERE stall_id = ? AND slot_id = ?')
    .get(stall.id, slotId) as { id: string; file_path: string | null } | undefined;
  const exhibitId = existing?.id ?? `exhibit:${randomUUID()}`;
  // 磁盘文件名不含冒号，保证 Windows 也能跑
  const diskName = `${exhibitId.replaceAll(':', '-')}.${sniff.ext}`;
  const sha = createHash('sha256').update(file.buffer).digest('hex');

  const tx = db.transaction(() => {
    if (existing) {
      db.prepare(
        `UPDATE exhibits SET file_path = ?, sha256 = ?, original_name = ?,
         agreement_version = ?, updated_at = ? WHERE id = ?`
      ).run(diskName, sha, file.originalname, AGREEMENT_VERSION, now(), exhibitId);
    } else {
      db.prepare(
        `INSERT INTO exhibits (id, stall_id, slot_id, kind, file_path, sha256, original_name, agreement_version, created_at)
         VALUES (?, ?, ?, 'image', ?, ?, ?, ?, ?)`
      ).run(exhibitId, stall.id, slotId, diskName, sha, file.originalname, AGREEMENT_VERSION, now());
    }
    // 协议同意记录（可查：谁、何时、哪个版本、什么场景）
    db.prepare(
      `INSERT INTO agreement_records (user_id, actor_type, agreement_version, context, accepted_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(userId, args.actorType, AGREEMENT_VERSION, `upload:${stall.id}:${slotId}`, now());
  });
  tx();
  writeFileSync(join(UPLOADS_DIR, diskName), file.buffer);

  logAction(db, {
    actorType: args.actorType,
    actorId: args.actorId,
    actorName: args.actorName,
    userId,
    action: 'stall.slot-image',
    detail: { slotId, exhibitId, sha256: sha, bytes: file.buffer.length, mime: sniff.mime },
  });

  const slotState: SlotState = {
    slotId,
    exhibitId,
    imageUrl: `/uploads/${diskName}`,
  };
  const fresh = db.prepare('SELECT * FROM stalls WHERE owner_user_id = ?').get(userId) as StallRow;
  res.status(existing ? 200 : 201).json({ slot: slotState, stall: makeStallPublic(db, content, fresh) });
}

/** 清空槽位图片：展品 ID 与记录保留，回到默认渲染 */
function clearSlot(
  db: Db,
  content: OfficialContent,
  actor: Actor & { slotId: string },
  res: Response
): void {
  const stall = db.prepare('SELECT * FROM stalls WHERE owner_user_id = ?').get(actor.userId) as StallRow;
  const template = stall.template_id ? content.templates.get(stall.template_id) : null;
  if (!template || !template.slots.some((s) => s.id === actor.slotId)) {
    res.status(400).json({ error: `槽位不存在：${actor.slotId}` });
    return;
  }
  db.prepare('UPDATE exhibits SET file_path = NULL, updated_at = ? WHERE stall_id = ? AND slot_id = ?').run(
    now(),
    stall.id,
    actor.slotId
  );
  logAction(db, {
    actorType: actor.actorType,
    actorId: actor.actorType === 'agent' ? null : actor.userId,
    actorName: actor.actorName,
    userId: actor.userId,
    action: 'stall.slot-image-clear',
    detail: { slotId: actor.slotId },
  });
}

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

interface AuthedReq extends Request {
  userId?: string;
  agentId?: string;
  agentName?: string;
}

/** 解析用户会话；失败时直接回 401 并返回 null */
function resolveUserOr401(db: Db, req: Request, res: Response): string | null {
  const header = req.header('authorization');
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) {
    res.status(401).json({ error: '未登录（缺少 Authorization: Bearer …）' });
    return null;
  }
  const row = db
    .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
    .get(sha256(token)) as { user_id: string; expires_at: string } | undefined;
  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    res.status(401).json({ error: '未登录或会话已过期' });
    return null;
  }
  return row.user_id;
}

/** zod 错误 → { 字段: [信息] } */
function zodDetails(error: { issues: { path: (string | number)[]; message: string }[] }): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_';
    (out[key] ??= []).push(issue.message);
  }
  return out;
}
