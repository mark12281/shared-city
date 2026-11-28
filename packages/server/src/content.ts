/**
 * 模块用途：官方内容加载与启动期校验。
 *
 * 服务端启动时读取 content/ 下的街道布局、摊位模板与资产清单，
 * 全部通过结构化 Schema 与越界校验后才对外提供。
 * 任何一条不合法，服务端拒绝启动——保证「进入预览或公开之前必须先通过服务端校验」。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  streetLayoutSchema,
  stallTemplateSchema,
  checkStreetLayout,
  checkTemplateBounds,
  type StreetLayout,
  type StallTemplate,
  type AssetDims,
} from '@shared-city/shared';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
/** content/ 目录（街道、模板、官方资产） */
export const CONTENT_DIR = join(SRC_DIR, '..', '..', '..', 'content');

export interface OfficialContent {
  street: StreetLayout;
  templates: Map<string, StallTemplate>;
  assetDims: AssetDims;
}

/**
 * 加载并校验全部官方内容；校验失败直接抛错（服务端拒绝启动）。
 */
export function loadContent(): OfficialContent {
  // 1) 资产清单：每件资产的包围盒，供越界校验使用
  const manifest = JSON.parse(
    readFileSync(join(CONTENT_DIR, 'assets', 'asset-manifest.json'), 'utf8')
  ) as { files: { path: string; bounds?: { min: [number, number, number]; max: [number, number, number] } }[] };
  const assetDims: AssetDims = new Map(
    manifest.files.filter((f) => f.bounds).map((f) => [f.path, f.bounds!])
  );

  // 2) 街道布局
  const street = streetLayoutSchema.parse(
    JSON.parse(readFileSync(join(CONTENT_DIR, 'street.json'), 'utf8'))
  );
  const streetErrors = checkStreetLayout(street, assetDims);
  if (streetErrors.length > 0) {
    throw new Error('街道布局校验失败：\n' + streetErrors.map((e) => ` - ${e.message}`).join('\n'));
  }

  // 3) 摊位模板（至少 4 种，设计文档的 PR 硬性要求）
  const templates = new Map<string, StallTemplate>();
  const templateDir = join(CONTENT_DIR, 'templates');
  for (const file of readdirSync(templateDir)) {
    if (!file.endsWith('.json')) continue;
    const template = stallTemplateSchema.parse(
      JSON.parse(readFileSync(join(templateDir, file), 'utf8'))
    );
    const errors = checkTemplateBounds(template, assetDims);
    if (errors.length > 0) {
      throw new Error(
        `模板 ${template.id} 校验失败：\n` + errors.map((e) => ` - ${e.message}`).join('\n')
      );
    }
    templates.set(template.id, template);
  }
  if (templates.size < 4) {
    throw new Error(`官方摊位模板不足 4 种（当前 ${templates.size} 种）`);
  }

  return { street, templates, assetDims };
}
