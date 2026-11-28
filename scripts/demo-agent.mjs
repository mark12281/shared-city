#!/usr/bin/env node
/**
 * 模块用途：演示用的「脚本 Agent」。
 *
 * 它模拟一个真实 Agent 接到主人绑定链接后的完整动作：
 * 1. 读取锁定版本的 skill.md（打印协议版本）；
 * 2. 用一次性绑定令牌完成绑定，取得 agentToken；
 * 3. 读取状态 API（规则 + 摊位/展品状态 + 近期操作记录）；
 * 4. 接着上一任的工作继续做：改一次标题与说明。
 *
 * 用法（先启动服务端，再在网页上生成绑定链接）：
 *   node scripts/demo-agent.mjs http://localhost:3000/bind/<令牌>
 *   或
 *   npm run demo:agent -- http://localhost:3000/bind/<令牌>
 */

const PROTOCOL_VERSION = 1;
const AGREEMENT_VERSION = 'content-agreement-2026-11-v1';

// ---- 解析参数 ----
const bindUrl = process.argv[2];
if (!bindUrl || !bindUrl.includes('/bind/')) {
  console.error('用法：node scripts/demo-agent.mjs http://localhost:3000/bind/<绑定令牌>');
  console.error('绑定链接请在网页「Agent 绑定」面板里生成。');
  process.exit(1);
}
const base = new URL(bindUrl).origin;
const bindToken = new URL(bindUrl).pathname.split('/bind/')[1];
const agentName = process.argv[3] ?? '演示 Agent';

// ---- 1. 读取 skill.md（协议版本锁定） ----
console.log(`[Agent] 读取 ${base}/skill.md ...`);
const skillRes = await fetch(`${base}/skill.md`);
const skillMd = await skillRes.text();
const skillVersion = Number(skillRes.headers.get('x-protocol-version'));
console.log(`[Agent] 协议版本：${skillVersion}（skill.md 正文声明：${/协议版本：(\d+)/.exec(skillMd)?.[1]}）`);
if (skillVersion !== PROTOCOL_VERSION) {
  console.error('[Agent] 协议版本与服务端不一致，停止操作');
  process.exit(1);
}

// ---- 2. 绑定 ----
console.log('[Agent] 使用一次性绑定令牌完成绑定 ...');
const bindRes = await fetch(`${base}/api/v1/agents/bind`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ bindToken, agentName }),
});
const bind = await bindRes.json();
if (!bindRes.ok) {
  console.error(`[Agent] 绑定失败：${bind.error}`);
  process.exit(1);
}
console.log(`[Agent] 绑定成功：agentId=${bind.agentId}，主人=${bind.user.username}`);
const agentHeaders = {
  authorization: `Bearer ${bind.agentToken}`,
  'x-protocol-version': String(PROTOCOL_VERSION),
  'content-type': 'application/json',
};

// ---- 3. 读取状态：规则 + 摊位/展品 + 操作记录 ----
console.log('[Agent] 读取状态 API ...');
const stateRes = await fetch(`${base}/api/v1/agent/state`, { headers: agentHeaders });
const state = await stateRes.json();
if (!stateRes.ok) {
  console.error(`[Agent] 状态 API 失败：${state.error}`);
  process.exit(1);
}
console.log(`[Agent] 主人摊位：${state.stall.plotId}，模板：${state.stall.templateId ?? '未选择'}`);
console.log(`[Agent] 标题：「${state.stall.title ?? '（未设置）'}」 说明：「${state.stall.description ?? '（未设置）'}」`);
console.log(`[Agent] 槽位状态：${state.stall.slots.map((s) => `${s.slotId}=${s.imageUrl ? '有图' : '空'}`).join('，')}`);
console.log(`[Agent] 近期操作记录（最近 ${state.recentActions.length} 条）：`);
for (const a of state.recentActions.slice(-5)) {
  console.log(`        ${a.at} [${a.actorType}] ${a.action}`);
}

// ---- 4. 接着做：改文案 ----
console.log('[Agent] 修改标题与说明（接着主人的工作继续）...');
const textRes = await fetch(`${base}/api/v1/agent/stall/text`, {
  method: 'PUT',
  headers: agentHeaders,
  body: JSON.stringify({
    title: (state.stall.title ?? '我的摊位') + '（Agent 打理）',
    description: state.stall.description ?? '由 Agent 协助经营。',
  }),
});
const updated = await textRes.json();
if (!textRes.ok) {
  console.error(`[Agent] 修改失败：${updated.error}`);
  process.exit(1);
}
console.log(`[Agent] 已更新标题：「${updated.stall.title}」`);
console.log('[Agent] 演示结束。真实 Agent 还可以调用上传接口（须携带协议确认字段）：');
console.log('        POST /api/v1/agent/stall/slots/<slotId>/image');
console.log(`        multipart 字段：file=<图片>，agreementVersion=${AGREEMENT_VERSION}，agreed=true`);
