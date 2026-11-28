/**
 * 模块用途：Vite 构建配置。
 *
 * 开发模式：Vite 开发服务器（5173 端口）负责 Three.js 客户端的热更新，
 * /api、/content、/uploads、/skill.md、/bind 代理到本地 API 服务器（3000 端口）。
 * 生产模式：vite build 产物输出到 packages/client/dist，由 API 服务器静态托管，
 * 因此生产部署只需要启动一个服务进程。
 */
import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  build: {
    outDir: 'dist',
  },
  resolve: {
    alias: {
      // 客户端直接引用共享包源码（TS 源），无需预编译
      '@shared-city/shared': resolve(__dirname, '../shared/src/index.ts'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/content': 'http://localhost:3000',
      '/uploads': 'http://localhost:3000',
      '/skill.md': 'http://localhost:3000',
      '/bind': 'http://localhost:3000',
    },
  },
});
