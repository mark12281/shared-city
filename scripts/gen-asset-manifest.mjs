#!/usr/bin/env node
/**
 * 模块用途：官方资产清单生成器。
 *
 * 遍历 content/assets/kenney 下的每一个资产文件，计算 SHA-256 校验和，
 * 并连同来源页、许可证信息一起写入 content/assets/asset-manifest.json。
 *
 * 设计文档要求（官方资产许可）：
 * - 每件资产记录来源页、许可证文本和文件校验和；
 * - 保留原始许可文件。
 *
 * 运行方式：node scripts/gen-asset-manifest.mjs
 * （提交前运行一次，清单随仓库一同提交；文件变动后需要重新生成。）
 */

import { createHash } from 'node:crypto';
import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** 仓库内的资产根目录 */
const ASSETS_ROOT = join(import.meta.dirname, '..', 'content', 'assets');
/** 清单输出文件 */
const MANIFEST_PATH = join(ASSETS_ROOT, 'asset-manifest.json');

/** 原始下载信息：四个 Kenney CC0 套件 zip 的校验和与来源（下载于 2026-11-28） */
const KITS = {
  'city-kit-roads': {
    sourcePage: 'https://kenney.nl/assets/city-kit-roads',
    zipSha256:
      '374a4552115cbd11b4ec5c930ee31a533562dc78a09af249a655d03f7ea3b959',
    kitVersion: 'City Kit Roads (2.2)',
  },
  'city-kit-commercial': {
    sourcePage: 'https://kenney.nl/assets/city-kit-commercial',
    zipSha256:
      'f8b09b081c2bb88bcc126e2dec1cb40fd0dad7e7e591b6c26aaefe96fb35276b',
    kitVersion: 'City Kit Commercial (2.2)',
  },
  'furniture-kit': {
    sourcePage: 'https://kenney.nl/assets/furniture-kit',
    zipSha256:
      'e67652d0932cee41683f74711c03d3e192a2af9979ef8e6b237711f5482d46b0',
    kitVersion: 'Furniture Kit (2.0)',
  },
  'mini-characters': {
    sourcePage: 'https://kenney.nl/assets/mini-characters',
    zipSha256:
      'add348e98ab9e23d9973c4740ef2c5cceb229c742106aca2d56b30a8f1241bb7',
    kitVersion: 'Mini Characters (1.0)',
  },
};

/** 所有套件统一为 Creative Commons Zero（CC0，公共领域捐献） */
const LICENSE = {
  name: 'Creative Commons Zero (CC0 1.0 Universal)',
  url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  note: '商业可用，署名非必须；感谢 Kenney（www.kenney.nl）。',
};

/** 递归列出目录下全部文件（相对路径） */
function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

/** 计算单个文件的 SHA-256（十六进制） */
function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

/**
 * 解析 GLB 的 JSON 块，取全部 accessor 的 min/max 合并出模型包围盒。
 * 服务端用这份包围盒数据做「模板物件越界校验」的精确计算，
 * 不需要真的加载 3D 模型（客户端才负责渲染）。
 */
function glbBounds(filePath) {
  const b = readFileSync(filePath);
  if (b.readUInt32LE(0) !== 0x46546c67) return null; // 魔数 'glTF' 校验
  const jsonLen = b.readUInt32LE(12);
  const json = JSON.parse(b.slice(20, 20 + jsonLen).toString('utf8'));
  // 只统计网格 POSITION 属性引用的 accessor（不能把法线等属性混进包围盒）
  const posAccessors = new Set();
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      const idx = prim.attributes && prim.attributes.POSITION;
      if (idx !== undefined) posAccessors.add(idx);
    }
  }
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (const [i, acc] of (json.accessors || []).entries()) {
    if (!posAccessors.has(i) || !acc.min || !acc.max) continue;
    for (let k = 0; k < 3; k++) {
      if (acc.min[k] < min[k]) min[k] = acc.min[k];
      if (acc.max[k] > max[k]) max[k] = acc.max[k];
    }
  }
  if (min[0] === Infinity) return null;
  return {
    min: min.map((v) => Math.round(v * 1e4) / 1e4),
    max: max.map((v) => Math.round(v * 1e4) / 1e4),
  };
}

// ---- 逐文件生成清单条目 -------------------------------------------------
const files = listFiles(ASSETS_ROOT).filter(
  (p) => relative(ASSETS_ROOT, p) !== 'asset-manifest.json'
);

const entries = [];
for (const filePath of files) {
  const rel = relative(ASSETS_ROOT, filePath).replaceAll('\\', '/');
  // 路径形如 kenney/<kit>/... ，据此归属套件
  const kit = rel.split('/')[1];
  const kitInfo = KITS[kit];
  if (!kitInfo) throw new Error(`未登记的套件目录：${kit}（${rel}）`);

  const stat = statSync(filePath);
  const entry = {
    path: rel,
    sha256: sha256(filePath),
    bytes: stat.size,
    kit,
    kitVersion: kitInfo.kitVersion,
    sourcePage: kitInfo.sourcePage,
    license: LICENSE.name,
    // 每个套件目录内的 License.txt 是随 zip 附带的原件
    licenseFile: `content/assets/kenney/${kit}/License.txt`,
  };
  // GLB 附带模型包围盒（单位：米，模型局部坐标），供服务端越界校验使用
  if (rel.endsWith('.glb')) {
    const bounds = glbBounds(filePath);
    if (bounds) entry.bounds = bounds;
  }
  entries.push(entry);
}

entries.sort((a, b) => a.path.localeCompare(b.path));

// ---- 写出清单 -----------------------------------------------------------
const manifest = {
  schema: 'shared-city/asset-manifest/1',
  generatedAt: new Date().toISOString(),
  license: LICENSE,
  kits: KITS,
  files: entries,
};

writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
console.log(
  `已生成 ${MANIFEST_PATH}：${entries.length} 个文件，` +
    `含 SHA-256 校验和、来源页与许可证信息。`
);
