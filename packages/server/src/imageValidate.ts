/**
 * 模块用途：上传图片的自动校验（类型、尺寸、体积、危险载荷）。
 *
 * 设计文档要求（上传协议与审核）：
 * - 玩家与 Agent 提交的一切内容都视为不可信数据；
 * - 校验必须拦下：超体积文件、不允许的格式，以及其他危险载荷。
 *
 * 实现策略：不信任 multipart 上报的 Content-Type 与扩展名，
 * 直接嗅探文件魔数（magic bytes），再解析真实像素尺寸。
 * 只允许 PNG / JPEG / WebP 三种位图格式——
 * SVG 等可携带脚本/HTML 的矢量格式一律拒绝。
 */
import { UPLOAD_LIMITS } from '@shared-city/shared';

export type SniffResult =
  | { ok: true; mime: 'image/png' | 'image/jpeg' | 'image/webp'; ext: 'png' | 'jpg' | 'webp'; width: number; height: number }
  | { ok: false; error: string };

/** 大端读取 */
function be16(b: Buffer, off: number): number {
  return b.readUInt16BE(off);
}
/** 小端读取 */
function le16(b: Buffer, off: number): number {
  return b.readUInt16LE(off);
}

/** 解析 PNG：魔数 + IHDR 宽高（32 位大端，位于文件固定偏移） */
function sniffPng(b: Buffer): { width: number; height: number } | null {
  // PNG 魔数：89 50 4E 47 0D 0A 1A 0A
  if (b.length < 24 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  // 文件头 8 字节魔数 + 4 字节块长度 + 4 字节 'IHDR'，之后紧跟宽高
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

/** 解析 JPEG：扫 SOF 段取宽高（SOF0~SOF15，跳过 DHT/JPG/DAC） */
function sniffJpeg(b: Buffer): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let off = 2;
  while (off + 9 < b.length) {
    if (b[off] !== 0xff) return null; // 段对齐失败：不是合法 JPEG
    const marker = b[off + 1];
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15 携带尺寸
    const isSof =
      (marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      return { height: be16(b, off + 5), width: be16(b, off + 7) };
    }
    // 其余段：长度字段跳过（0xD8 无长度，0xD9 结尾，0x01 无长度，RSTn 无长度）
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      off += 2;
      continue;
    }
    if (marker === 0xd9) return null; // 到文件尾都没找到 SOF
    off += 2 + be16(b, off + 2);
  }
  return null;
}

/** 解析 WebP：RIFF 容器 + VP8/VP8L/VP8X 三种位图载荷 */
function sniffWebp(b: Buffer): { width: number; height: number } | null {
  if (b.length < 30) return null;
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return null;
  const fourcc = b.toString('ascii', 12, 16);
  if (fourcc === 'VP8 ') {
    // 有损 VP8：关键帧头在 20 字节后，宽高各 14 位（低 3 位是缩放标志需清零）
    const w = le16(b, 26) & 0x3fff;
    const h = le16(b, 28) & 0x3fff;
    return { width: w, height: h };
  }
  if (fourcc === 'VP8L') {
    // 无损 VP8L：签名 0x2f 后是 14+14 位打包尺寸（需 +1）
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (fourcc === 'VP8X') {
    // 扩展格式：画布宽高各 24 位，以 1 减编码
    const width = 1 + ((b[24] | (b[25] << 8) | (b[26] << 16)) & 0xffffff);
    const height = 1 + ((b[27] | (b[28] << 8) | (b[29] << 16)) & 0xffffff);
    return { width, height };
  }
  return null;
}

/**
 * 完整校验一个上传的图片字节：
 * 1) 体积上限；2) 魔数嗅探（只允许 PNG/JPEG/WebP 位图）；3) 像素尺寸上限。
 * 通过后返回真实 MIME、扩展名与尺寸。
 */
export function validateImage(buf: Buffer, filename: string): SniffResult {
  if (buf.length === 0) {
    return { ok: false, error: '上传的文件是空的' };
  }
  if (buf.length > UPLOAD_LIMITS.maxBytes) {
    return {
      ok: false,
      error: `文件体积超过上限（${(UPLOAD_LIMITS.maxBytes / 1024 / 1024).toFixed(0)} MB）` +
        `：当前 ${(buf.length / 1024 / 1024).toFixed(2)} MB`,
    };
  }

  type Kind = { mime: 'image/png' | 'image/jpeg' | 'image/webp'; ext: string; width: number; height: number };
  let parsed: Kind | null = null;
  let dims: { width: number; height: number } | null;

  // 依次尝试三种允许的格式
  if ((dims = sniffPng(buf))) {
    parsed = { mime: 'image/png' as const, ext: 'png', width: dims.width, height: dims.height };
  } else if ((dims = sniffJpeg(buf))) {
    parsed = { mime: 'image/jpeg' as const, ext: 'jpg', width: dims.width, height: dims.height };
  } else if ((dims = sniffWebp(buf))) {
    parsed = { mime: 'image/webp' as const, ext: 'webp', width: dims.width, height: dims.height };
  }

  if (!parsed) {
    return {
      ok: false,
      error: `不允许的文件格式（${filename || '未命名'}）。只接受 PNG、JPEG、WebP 位图；` +
        `SVG、HTML、脚本等一律拒绝`,
    };
  }
  if (parsed.width <= 0 || parsed.height <= 0) {
    return { ok: false, error: '图片尺寸异常，无法解析出有效宽高' };
  }
  const maxDim = UPLOAD_LIMITS.maxDimension;
  if (parsed.width > maxDim || parsed.height > maxDim) {
    return {
      ok: false,
      error: `图片单边像素超过上限 ${maxDim}（当前 ${parsed.width}×${parsed.height}）`,
    };
  }
  return {
    ok: true,
    mime: parsed.mime,
    ext: parsed.ext as 'png' | 'jpg' | 'webp',
    width: parsed.width,
    height: parsed.height,
  };
}
