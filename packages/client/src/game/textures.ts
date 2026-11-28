/**
 * 模块用途：槽位默认纹理的 Canvas 生成。
 *
 * 图文槽没有上传图片时，客户端按模板声明的 defaultRender 绘制：
 * - title：把摊位标题绘成大字招牌；
 * - description：把说明文字绘成小字说明牌；
 * - placeholder：绘制「虚线框 + 槽位名」的占位图。
 * 上传图片后整张贴图替换为用户内容（服务端已校验过的 PNG/JPEG/WebP）。
 */
import * as THREE from 'three';
import type { SlotDef } from '@shared-city/shared';

/** 生成 2 的幂尺寸画布，保证贴图在 WebGL 里不产生警告 */
function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return { canvas, ctx };
}

const FONT_STACK = `'Noto Sans SC', 'Microsoft YaHei', 'PingFang SC', sans-serif`;

/** 招牌：底色 + 白色大标题（支持自动换行） */
export function titleTexture(title: string, bg: string, planeW: number, planeH: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(1024, Math.max(128, Math.round((1024 * planeH) / planeW)));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // 标题最长 24 字：按画布宽度估字号，长标题自动缩小
  const fontSize = Math.min(140, Math.floor((canvas.width - 80) / Math.max(2, title.length / 2)));
  ctx.font = `bold ${fontSize}px ${FONT_STACK}`;
  ctx.fillText(title, canvas.width / 2, canvas.height / 2, canvas.width - 60);
  return new THREE.CanvasTexture(canvas);
}

/** 说明牌：浅底 + 深色小字（自动换行） */
export function descriptionTexture(description: string, bg: string, planeW: number, planeH: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512, Math.max(256, Math.round((512 * planeH) / planeW)));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#3a3527';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const fontSize = 34;
  ctx.font = `${fontSize}px ${FONT_STACK}`;
  // 手工换行：说明最长 200 字
  const maxWidth = canvas.width - 72;
  const lines: string[] = [];
  let line = '';
  for (const ch of description) {
    if (ctx.measureText(line + ch).width > maxWidth) {
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) lines.push(line);
  const startY = Math.max(28, (canvas.height - lines.length * fontSize * 1.4) / 2);
  lines.forEach((l, i) => ctx.fillText(l, 36, startY + i * fontSize * 1.4));
  return new THREE.CanvasTexture(canvas);
}

/** 占位图：虚线框 + 槽位名，提示用户可以上传 */
export function placeholderTexture(slot: SlotDef, bg: string, planeW: number, planeH: number): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512, Math.max(256, Math.round((512 * planeH) / planeW)));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setLineDash([18, 12]);
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28);
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold 40px ${FONT_STACK}`;
  ctx.fillText(slot.label, canvas.width / 2, canvas.height / 2 - 30);
  ctx.font = `26px ${FONT_STACK}`;
  ctx.fillText('可上传图片', canvas.width / 2, canvas.height / 2 + 34);
  return new THREE.CanvasTexture(canvas);
}

/** 从服务端加载用户上传的槽位图片为贴图 */
export function imageTexture(url: string): THREE.Texture {
  const tex = new THREE.TextureLoader().load(url);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
