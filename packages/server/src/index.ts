/**
 * 模块用途：服务端进程入口（仅负责启动与监听；应用逻辑在 app.ts）。
 *
 * 启动：npm run dev:server（tsx watch 热重载）
 *       npm start          （直接运行）
 *
 * 开发模式下 Vite（5173）把 /api、/content、/uploads、/skill.md、/bind
 * 代理到本服务（3000）；生产模式可单端口托管全套（先 npm run build）。
 */
import { openDb } from './db.js';
import { loadContent } from './content.js';
import { createApp } from './app.js';
import { PROTOCOL_VERSION } from '@shared-city/shared';

const PORT = Number(process.env.PORT ?? 3000);

// 启动期加载并校验官方内容（街道/模板/资产），校验失败直接拒绝启动
const content = loadContent();
const db = openDb(process.env.DB_PATH);
const app = createApp(db, content);

app.listen(PORT, () => {
  console.log(`共享城市服务端已启动：http://localhost:${PORT}`);
  console.log(`  - 客户端（生产模式）：http://localhost:${PORT}/`);
  console.log(`  - 开发模式客户端（Vite）：http://localhost:5173/`);
  console.log(`  - Agent 协议：http://localhost:${PORT}/skill.md（协议版本 ${PROTOCOL_VERSION}）`);
  console.log(`  - 官方模板：${content.templates.size} 种；摊位地块：${content.street.plots.length} 个`);
});
