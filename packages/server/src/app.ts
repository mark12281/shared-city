/**
 * 模块用途：Express 应用装配（不含 listen，便于测试注入临时端口）。
 *
 * 启动期校验（内容合法性、skill.md 与协议版本一致性）也在这里完成——
 * 校验失败直接抛错，应用不会对外服务。
 */
import express from 'express';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROTOCOL_VERSION } from '@shared-city/shared';
import type { Db } from './db.js';
import { loadContent, CONTENT_DIR, type OfficialContent } from './content.js';
import { buildRouter } from './api.js';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));

/** skill.md 按协议版本锁定：启动时确认文件里写的就是当前版本号，避免两处不同步 */
export function loadSkillMd(): string {
  const skillMd = readFileSync(join(SRC_DIR, '..', 'skill.md'), 'utf8');
  if (!skillMd.includes(`协议版本：${PROTOCOL_VERSION}`)) {
    throw new Error(
      `skill.md 与代码中的协议版本不一致：skill.md 应写明「协议版本：${PROTOCOL_VERSION}」。` +
        '规则更新必须发布新的协议版本（改 skill.md 时同步递增 PROTOCOL_VERSION）'
    );
  }
  return skillMd;
}

/**
 * 装配完整 Express 应用：
 * - /api/v1/ 版本化 REST；
 * - skill.md（协议版本锁定）、绑定链接页；
 * - 官方资产（/content）、上传文件（/uploads）；
 * - 生产模式下同时托管客户端构建产物。
 */
export function createApp(db: Db, content: OfficialContent = loadContent()): express.Express {
  const skillMd = loadSkillMd();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' })); // JSON 请求体很小（文本/模板 ID），收紧上限

  // /api/v1/：全部业务接口
  app.use('/api/v1', buildRouter(db, content));

  // skill.md：版本锁定（正文与响应头都带版本号）
  app.get('/skill.md', (_req, res) => {
    res
      .status(200)
      .type('text/markdown; charset=utf-8')
      .set('X-Protocol-Version', String(PROTOCOL_VERSION))
      .set('Cache-Control', 'public, max-age=3600')
      .send(skillMd);
  });

  // 绑定链接页：人类可读的说明页，Agent 按 skill.md 用 POST /api/v1/agents/bind 完成绑定
  app.get('/bind/:token', (req, res) => {
    const token = req.params.token;
    res
      .status(200)
      .type('text/html; charset=utf-8')
      .send(`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>共享城市 · Agent 绑定链接</title>
<style>
body{font-family:system-ui,"Microsoft YaHei",sans-serif;max-width:720px;margin:64px auto;padding:0 16px;color:#333}
code{background:#f0f0f0;padding:2px 6px;border-radius:4px;font-size:14px}
pre{background:#1e1e1e;color:#d4d4d4;padding:16px;border-radius:8px;overflow:auto;font-size:13px}
h1{font-size:22px}
</style></head><body>
<h1>共享城市 · Agent 绑定链接</h1>
<p>这是一条<b>一次性、48 小时内有效</b>的 Agent 绑定链接。请在有效期内完成绑定；过期或被用户重新签发后，此链接作废。</p>
<p>绑定前请先阅读锁定版本的协议：<code>/skill.md</code>（当前协议版本 ${PROTOCOL_VERSION}）。</p>
<p>Agent 按协议调用以下接口完成绑定（把 <code>&lt;令牌&gt;</code> 换成地址里的令牌）：</p>
<pre>POST /api/v1/agents/bind
Content-Type: application/json

{
  "bindToken": "&lt;令牌&gt;",
  "agentName": "我的经营助手"
}</pre>
<p>绑定成功会返回 <code>agentToken</code>（只展示一次，请保存）。之后携带
<code>Authorization: Bearer &lt;agentToken&gt;</code> 与 <code>X-Protocol-Version: ${PROTOCOL_VERSION}</code>
调用 <code>GET /api/v1/agent/state</code> 读取规则、摊位状态与近期操作记录。</p>
<p style="color:#888;font-size:13px">本链接本身不泄露任何用户数据；绑定后 Agent 只能操作该用户的摊位公开内容。</p>
</body></html>`);
  });

  // 官方资产：只读、内容寻址（改动即换文件），可长期缓存
  app.use('/content', express.static(CONTENT_DIR, { immutable: true, maxAge: '365d' }));

  // 用户上传的槽位图片：通过服务端校验后落盘的内容，禁止被浏览器当脚本嗅探
  app.use(
    '/uploads',
    express.static(join(SRC_DIR, '..', '..', '..', 'data', 'uploads'), {
      immutable: true,
      maxAge: '365d',
      setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
    })
  );

  // 生产模式：客户端构建产物（packages/client/dist）由本服务托管，一条命令跑全套
  const clientDist = join(SRC_DIR, '..', '..', 'client', 'dist');
  if (existsSync(clientDist)) {
    app.use(express.static(clientDist, { maxAge: '1h' }));
    // 前端路由回退到 index.html
    app.get(/^\/(?!api|content|uploads|skill\.md|bind).*/, (_req, res) => {
      res.sendFile(join(clientDist, 'index.html'));
    });
  }

  // 兜底错误处理：一切未捕获异常都以 JSON 返回，不向外暴露堆栈
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[server] 未处理错误：', err);
    if (res.headersSent) return;
    res.status(500).json({ error: '服务器内部错误' });
  });

  return app;
}
