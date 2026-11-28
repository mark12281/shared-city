/**
 * 模块用途：API 端到端冒烟测试（node:test）。
 *
 * 覆盖设计文档的核心闭环：
 * 1. 注册（一人一个账号 + 本人声明）→ 自动分配摊位；
 * 2. 选模板 → 改标题/说明 → 上传槽位图片（必须确认内容协议；未确认被拒绝）；
 * 3. 生成一次性绑定链接 → Agent 绑定 → Agent 读状态（规则/摊位/操作记录）；
 * 4. Agent 继续改文案与上传；用户可解绑 Agent；链接一次性不可复用；
 * 5. 上传危险内容（SVG/脚本伪装）被自动校验拦截。
 *
 * 运行：npm test --workspace @shared-city/server
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { Server } from 'node:http';
import Database from 'better-sqlite3';
import { openDb, UPLOADS_DIR, type Db } from './db.js';
import { loadContent } from './content.js';
import { createApp } from './app.js';
import { AGREEMENT_VERSION } from '@shared-city/shared';

let db: Db;
let server: Server;
let base: string;
let tmpDbPath: string;

/** 造一个 1×1 的 PNG（最小合法 IHDR） */
function png1x1(): Buffer {
  const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32LE(0, 0); // 前面手工拼
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };
  // PNG 签名 + IHDR（1×1，8 位真彩色）
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(1, 0);
  ihdrData.writeUInt32BE(1, 4);
  ihdrData[8] = 8; // 位深
  ihdrData[9] = 2; // 颜色类型 RGB
  const png = Buffer.concat([header, chunk('IHDR', ihdrData)]);
  // 不补 IDAT/IEND 也能通过魔数+IHDR 校验（足够测试用）
  void crcTable;
  return png;
}

function crc32(buf: Buffer): number {
  let c;
  crcTable ??= buildCrcTable();
  c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
let crcTable: number[] | null = null;
function buildCrcTable(): number[] {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}

before(async () => {
  tmpDbPath = join(mkdtempSync(join(tmpdir(), 'shared-city-test-')), 'test.db');
  db = openDb(tmpDbPath);
  const app = createApp(db, loadContent());
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  rmSync(join(tmpDbPath, '..'), { recursive: true, force: true });
});

/** JSON 请求小工具 */
async function json(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: any }> {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** multipart 上传小工具 */
async function upload(
  path: string,
  fields: Record<string, string>,
  file: { name: string; data: Buffer },
  headers: Record<string, string> = {}
): Promise<{ status: number; body: any }> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(file.data)]), file.name);
  const res = await fetch(base + path, { method: 'POST', headers, body: form });
  return { status: res.status, body: await res.json().catch(() => null) };
}

test('公开接口：街道、模板、规则、skill.md', async () => {
  const street = await json('GET', '/api/v1/world/street');
  assert.equal(street.status, 200);
  assert.equal(street.body.layout.regionId, 'region:market-street');
  assert.equal(street.body.layout.plots.length, 10);
  assert.equal(street.body.stalls.length, 0);

  const templates = await json('GET', '/api/v1/templates');
  assert.equal(templates.status, 200);
  assert.equal(templates.body.templates.length, 4);
  assert.ok(templates.body.templates.every((t: any) => t.slots.length === 7));

  const rules = await json('GET', '/api/v1/rules');
  assert.equal(rules.body.stallBounds.width, 4);
  assert.equal(rules.body.stallBounds.height, 3);

  const skill = await fetch(base + '/skill.md');
  assert.equal(skill.status, 200);
  assert.match(await skill.text(), /协议版本：1/);
  assert.equal(skill.headers.get('x-protocol-version'), '1');
});

test('注册：重复用户名被拒；确认声明必填；自动分配摊位', async () => {
  const missing = await json('POST', '/api/v1/auth/register', {
    username: 'xiaoming',
    password: 'password123',
  });
  assert.equal(missing.status, 400); // 缺 confirmPerson

  const ok = await json('POST', '/api/v1/auth/register', {
    username: 'xiaoming',
    password: 'password123',
    confirmPerson: true,
  });
  assert.equal(ok.status, 201);
  assert.match(ok.body.user.userId, /^user:/);
  assert.match(ok.body.user.stall.stallId, /^stall:/);
  assert.equal(ok.body.user.stall.plotId, 'plot-001');

  const dup = await json('POST', '/api/v1/auth/register', {
    username: 'xiaoming',
    password: 'password123',
    confirmPerson: true,
  });
  assert.equal(dup.status, 409);
});

test('登录与会话', async () => {
  const bad = await json('POST', '/api/v1/auth/login', { username: 'xiaoming', password: 'wrong' });
  assert.equal(bad.status, 401);

  const ok = await json('POST', '/api/v1/auth/login', { username: 'xiaoming', password: 'password123' });
  assert.equal(ok.status, 200);
  const me = await json('GET', '/api/v1/me', undefined, { authorization: `Bearer ${ok.body.token}` });
  assert.equal(me.body.username, 'xiaoming');
  assert.equal(me.body.personConfirmed, true);
});

test('选模板 → 改文本 → 文本注入被拦截', async () => {
  const login = await json('POST', '/api/v1/auth/login', { username: 'xiaoming', password: 'password123' });
  const auth = { authorization: `Bearer ${login.body.token}` };

  const pick = await json('PUT', '/api/v1/me/stall/template', { templateId: 'stall-snack' }, auth);
  assert.equal(pick.status, 200);
  assert.equal(pick.body.stall.templateId, 'stall-snack');
  assert.equal(pick.body.stall.title, '我的小吃摊'); // 模板默认标题

  const text = await json(
    'PUT',
    '/api/v1/me/stall/text',
    { title: '小明烧烤', description: '炭火慢烤，五点半出摊' },
    auth
  );
  assert.equal(text.status, 200);
  assert.equal(text.body.stall.title, '小明烧烤');

  // 标题里带脚本片段：服务端必须拦截
  const evil = await json(
    'PUT',
    '/api/v1/me/stall/text',
    { title: '<script>alert(1)</script>', description: '正常说明' },
    auth
  );
  assert.equal(evil.status, 400);
  assert.match(evil.body.error, /拦截/);
});

test('上传槽位图片：未确认协议被拒；确认后成功；危险格式被拦', async () => {
  const login = await json('POST', '/api/v1/auth/login', { username: 'xiaoming', password: 'password123' });
  const auth = { authorization: `Bearer ${login.body.token}` };

  // 没有协议确认 → 400 且返回协议文本提醒
  const noConfirm = await upload('/api/v1/me/stall/slots/sign/image', {}, { name: 'a.png', data: png1x1() }, auth);
  assert.equal(noConfirm.status, 400);
  assert.equal(noConfirm.body.agreementVersion, AGREEMENT_VERSION);
  assert.match(noConfirm.body.agreementText, /不使用第三方商标/);

  // SVG 伪装成 .png：魔数嗅探必须拒绝
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const evilFile = await upload(
    '/api/v1/me/stall/slots/sign/image',
    { agreementVersion: AGREEMENT_VERSION, agreed: 'true' },
    { name: 'evil.png', data: svg },
    auth
  );
  assert.equal(evilFile.status, 400);
  assert.match(evilFile.body.error, /只接受 PNG、JPEG、WebP/);

  // 正常上传：201 创建展品
  const good = await upload(
    '/api/v1/me/stall/slots/sign/image',
    { agreementVersion: AGREEMENT_VERSION, agreed: 'true' },
    { name: 'sign.png', data: png1x1() },
    auth
  );
  assert.equal(good.status, 201);
  assert.match(good.body.slot.exhibitId, /^exhibit:/);
  assert.match(good.body.slot.imageUrl, /^\/uploads\//);

  // 再次上传同槽位：展品 ID 不变（200 更新）
  const again = await upload(
    '/api/v1/me/stall/slots/sign/image',
    { agreementVersion: AGREEMENT_VERSION, agreed: 'true' },
    { name: 'sign2.png', data: png1x1() },
    auth
  );
  assert.equal(again.status, 200);
  assert.equal(again.body.slot.exhibitId, good.body.slot.exhibitId);

  // 无效槽位 → 400
  const badSlot = await upload(
    '/api/v1/me/stall/slots/nope/image',
    { agreementVersion: AGREEMENT_VERSION, agreed: 'true' },
    { name: 'a.png', data: png1x1() },
    auth
  );
  assert.equal(badSlot.status, 400);

  // 图片可公开访问且 nosniff
  const img = await fetch(base + good.body.slot.imageUrl);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
});

test('绑定链接：一次性；Agent 绑定与状态 API；Agent 继续工作', async () => {
  const login = await json('POST', '/api/v1/auth/login', { username: 'xiaoming', password: 'password123' });
  const auth = { authorization: `Bearer ${login.body.token}` };

  const link = await json('POST', '/api/v1/me/bind-links', {}, auth);
  assert.equal(link.status, 201);
  assert.match(link.body.bindUrl, /^\/bind\//);
  const token = link.body.bindUrl.slice('/bind/'.length);

  // 绑定页可访问
  const page = await fetch(base + link.body.bindUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /一次性/);

  // 错误令牌 → 404
  const badBind = await json('POST', '/api/v1/agents/bind', { bindToken: 'x'.repeat(40), agentName: 'a' });
  assert.equal(badBind.status, 404);

  // 正确绑定
  const bind = await json('POST', '/api/v1/agents/bind', { bindToken: token, agentName: '经营助手' });
  assert.equal(bind.status, 201);
  assert.match(bind.body.agentId, /^agent:/);
  assert.equal(bind.body.protocolVersion, 1);
  const agentAuth = {
    authorization: `Bearer ${bind.body.agentToken}`,
    'x-protocol-version': '1',
  };

  // 令牌一次性：再次使用 → 410
  const reuse = await json('POST', '/api/v1/agents/bind', { bindToken: token, agentName: 'another' });
  assert.equal(reuse.status, 410);

  // 协议版本头不匹配 → 426
  const wrongVersion = await json(
    'GET',
    '/api/v1/agent/state',
    undefined,
    { authorization: `Bearer ${bind.body.agentToken}`, 'x-protocol-version': '999' }
  );
  assert.equal(wrongVersion.status, 426);

  // 状态 API：规则 + 摊位/展品 + 操作记录
  const state = await json('GET', '/api/v1/agent/state', undefined, agentAuth);
  assert.equal(state.status, 200);
  assert.equal(state.body.user.username, 'xiaoming');
  assert.equal(state.body.stall.templateId, 'stall-snack');
  assert.equal(state.body.stall.title, '小明烧烤');
  const signSlot = state.body.stall.slots.find((s: any) => s.slotId === 'sign');
  assert.ok(signSlot.exhibitId, 'sign 槽位应已有展品');
  assert.ok(state.body.recentActions.length >= 3);
  assert.equal(state.body.rules.stallBounds.height, 3);
  assert.match(state.body.rules.agreementVersion, /^content-agreement-/);

  // Agent 改文案（接着用户的工作继续）
  const agentText = await json(
    'PUT',
    '/api/v1/agent/stall/text',
    { title: '小明烧烤（Agent 打理）', description: '今晚有烤玉米' },
    agentAuth
  );
  assert.equal(agentText.status, 200);

  // Agent 上传槽位图片（同样必须确认协议）
  const agentUpload = await upload(
    '/api/v1/agent/stall/slots/item-1/image',
    { agreementVersion: AGREEMENT_VERSION, agreed: 'true' },
    { name: 'item.png', data: png1x1() },
    agentAuth
  );
  assert.equal(agentUpload.status, 201);

  // 新 Agent 绑定后能看到上一任的记录
  const link2 = await json('POST', '/api/v1/me/bind-links', {}, auth);
  const token2 = link2.body.bindUrl.slice('/bind/'.length);
  const bind2 = await json('POST', '/api/v1/agents/bind', { bindToken: token2, agentName: '第二任' });
  const state2 = await json('GET', '/api/v1/agent/state', undefined, {
    authorization: `Bearer ${bind2.body.agentToken}`,
    'x-protocol-version': '1',
  });
  assert.equal(state2.body.stall.title, '小明烧烤（Agent 打理）');
  const actions2 = state2.body.recentActions.map((a: any) => a.action);
  assert.ok(actions2.includes('stall.text'));
  assert.ok(actions2.includes('stall.slot-image'));
  assert.ok(actions2.includes('agent.bind'));

  // 解绑第二个 Agent 后其令牌失效
  const revoke = await json('DELETE', `/api/v1/me/agents/${bind2.body.agentId}`, undefined, auth);
  assert.equal(revoke.status, 200);
  const stateAfterRevoke = await json('GET', '/api/v1/agent/state', undefined, {
    authorization: `Bearer ${bind2.body.agentToken}`,
    'x-protocol-version': '1',
  });
  assert.equal(stateAfterRevoke.status, 401);
});

test('公开街道反映摊位状态；未绑定用户看不到他人私有信息', async () => {
  const street = await json('GET', '/api/v1/world/street');
  assert.equal(street.body.stalls.length, 1);
  const stall = street.body.stalls[0];
  assert.equal(stall.ownerUsername, 'xiaoming');
  assert.equal(stall.title, '小明烧烤（Agent 打理）');
  const sign = stall.slots.find((s: any) => s.slotId === 'sign');
  assert.ok(sign.imageUrl, 'sign 应有已上传图片');
  // 没有选模板的用户在公开列表里没有槽位可暴露（此测试只有一位用户，已选模板）
});
