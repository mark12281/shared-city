/**
 * 模块用途：场景描述（结构化数据）的 Schema 与校验。
 *
 * 设计文档要求（内容与场景说明）：
 * - 场景说明采用结构化数据：物件引用、位置、旋转、尺寸、材质或颜色，
 *   以及模板图文槽的替换记录，单位用米，由客户端装配渲染；
 * - 它不是可执行代码，服务端必须拒绝：脚本、未知字段和越界坐标。
 *
 * 实现要点：
 * - 全部 Schema 使用 zod 的 .strict()，任何未登记字段直接校验失败（拒绝未知字段）；
 * - 校验函数只做「数据合法性」检查，从不 eval/执行任何字符串（结构化 JSON 天然不可执行）；
 * - 文本字段额外拦截 HTML/脚本片段；
 * - 坐标必须落在给定边界内（模板 4×4×3 米；街道按区域边界）。
 */
import { z } from 'zod';
import { STALL_BOUNDS, REGION_BOUNDS, TEXT_LIMITS } from './constants.js';

/** 三维坐标（单位：米） */
export const vec3Schema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    z: z.number().finite(),
  })
  .strict();
export type Vec3 = z.infer<typeof vec3Schema>;

/** 旋转（单位：度；限制在 ±360 内，防止离谱数据） */
export const rotationSchema = z
  .object({
    x: z.number().min(-360).max(360),
    y: z.number().min(-360).max(360),
    z: z.number().min(-360).max(360),
  })
  .strict();
export type Rotation = z.infer<typeof rotationSchema>;

/**
 * 禁止出现在文本里的危险片段。
 * 注意：客户端渲染一律使用 canvas 绘字 / textContent，不解析 HTML，
 * 所以注入本身无法执行；这里的服务端拦截是第一版「自动校验」的最低要求。
 */
export function rejectUnsafeText(raw: string): string | null {
  const lower = raw.toLowerCase();
  const banned = ['<script', '</script', 'javascript:', '<iframe', '<img', '<svg', 'onerror=', 'data:text/html'];
  for (const frag of banned) {
    if (lower.includes(frag)) {
      return `文本中包含不允许的 HTML/脚本片段（${frag}…），已被服务端拦截`;
    }
  }
  return null;
}

/** 去除控制字符（换行保留），并做危险片段拦截 */
export function cleanText(raw: string, maxLen: number): { ok: true; value: string } | { ok: false; error: string } {
  // strip control chars except \n and \t
  const cleaned = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  const unsafe = rejectUnsafeText(cleaned);
  if (unsafe) return { ok: false, error: unsafe };
  const trimmed = cleaned.trim();
  if (trimmed.length === 0) return { ok: false, error: '文本不能为空' };
  if (trimmed.length > maxLen) {
    return { ok: false, error: `文本过长：最多 ${maxLen} 字，当前 ${trimmed.length} 字` };
  }
  return { ok: true, value: trimmed };
}

/** 校验摊位标题（招牌文字） */
export function cleanTitle(raw: string) {
  return cleanText(raw, TEXT_LIMITS.titleMax);
}

/** 校验摊位说明文字 */
export function cleanDescription(raw: string) {
  return cleanText(raw, TEXT_LIMITS.descriptionMax);
}

// ---------------------------------------------------------------------------
// 场景物件：只有三种受支持的形态，全部为纯数据
// ---------------------------------------------------------------------------

/** 基础变换：位置 + 旋转 + 统一缩放 */
const transformSchema = z
  .object({
    position: vec3Schema,
    rotation: rotationSchema.optional(),
    scale: z.number().positive().max(20).optional(),
  })
  .strict();

/** 引用官方库里的 GLB 模型（asset 路径必须在服务端登记过的白名单内） */
export const modelObjectSchema = transformSchema.extend({
  kind: z.literal('model'),
  asset: z.string().min(1).max(120),
});
export type ModelObject = z.infer<typeof modelObjectSchema>;

/** 程序化平面（用于图文槽：招牌、说明牌、横幅、货架展品图） */
export const planeObjectSchema = transformSchema.extend({
  kind: z.literal('plane'),
  /** 宽（米） */
  width: z.number().positive().max(8),
  /** 高（米） */
  height: z.number().positive().max(8),
  /** 绑定的图文槽 ID；无槽则为纯装饰色面 */
  slot: z.string().min(1).max(32).optional(),
  /** 装饰底色（#RRGGBB），无图/无文字时也可见 */
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  /** 双面渲染（招牌横幅需要） */
  doubleSided: z.boolean().optional(),
});
export type PlaneObject = z.infer<typeof planeObjectSchema>;

/** 程序化长方体（摊位底板、柱子等简单结构） */
export const boxObjectSchema = transformSchema.extend({
  kind: z.literal('box'),
  width: z.number().positive().max(8),
  height: z.number().positive().max(8),
  depth: z.number().positive().max(8),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});
export type BoxObject = z.infer<typeof boxObjectSchema>;

export const sceneObjectSchema = z.discriminatedUnion('kind', [
  modelObjectSchema,
  planeObjectSchema,
  boxObjectSchema,
]);
export type SceneObject = z.infer<typeof sceneObjectSchema>;

// ---------------------------------------------------------------------------
// 摊位模板 Schema
// ---------------------------------------------------------------------------

/** 图文槽定义（用户/Agent 可替换的展示位） */
export const slotDefSchema = z
  .object({
    id: z.string().min(1).max(32),
    /** 槽位中文名（界面展示） */
    label: z.string().min(1).max(12),
    /** 槽位用途说明（上传界面展示） */
    hint: z.string().min(1).max(60),
    /** 槽位类型：image = 可上传图片替换 */
    type: z.literal('image'),
    /**
     * 未上传图片时平面上的默认渲染：
     * - title       渲染摊位标题文字（如招牌）
     * - description 渲染摊位说明文字（如说明牌）
     * - placeholder 渲染装饰性占位底纹（如横幅、货架展品图）
     */
    defaultRender: z.enum(['title', 'description', 'placeholder']),
  })
  .strict();
export type SlotDef = z.infer<typeof slotDefSchema>;

export const stallTemplateSchema = z
  .object({
    schema: z.literal('shared-city/stall-template/1'),
    id: z.string().regex(/^stall-[a-z0-9-]+$/),
    /** 模板中文名 */
    name: z.string().min(1).max(12),
    /** 模板一句话介绍 */
    summary: z.string().min(1).max(60),
    version: z.number().int().min(1),
    bounds: z
      .object({ width: z.number(), depth: z.number(), height: z.number() })
      .strict(),
    objects: z.array(sceneObjectSchema).max(64),
    slots: z.array(slotDefSchema).max(8),
    /** 默认标题/说明（用户未填写时展示） */
    defaults: z
      .object({ title: z.string().max(24), description: z.string().max(200) })
      .strict(),
  })
  .strict();
export type StallTemplate = z.infer<typeof stallTemplateSchema>;

// ---------------------------------------------------------------------------
// 街道布局 Schema
// ---------------------------------------------------------------------------

/** 铺装区域：用 1×1 米瓦片平铺的矩形（道路/广场） */
export const pavedAreaSchema = z
  .object({
    kind: z.literal('paved'),
    asset: z.string().min(1).max(120),
    minX: z.number(),
    maxX: z.number(),
    minZ: z.number(),
    maxZ: z.number(),
  })
  .strict();
export type PavedArea = z.infer<typeof pavedAreaSchema>;

/** 摊位地块（世界 → 区域 → 地块 → 展品 的第三层） */
export const plotSchema = z
  .object({
    id: z.string().regex(/^plot-[0-9]{3}$/),
    position: vec3Schema,
    /** 朝向角（度）：摊位面向街道的旋转 */
    rotationY: z.number().min(-360).max(360),
    bounds: z
      .object({ width: z.number(), depth: z.number(), height: z.number() })
      .strict(),
  })
  .strict();
export type Plot = z.infer<typeof plotSchema>;

export const streetLayoutSchema = z
  .object({
    schema: z.literal('shared-city/street-layout/1'),
    worldId: z.string().min(1),
    regionId: z.string().min(1),
    regionName: z.string().min(1).max(24),
    /** 铺装区域列表（先铺，后摆装饰物件） */
    areas: z.array(pavedAreaSchema).max(32),
    /** 街景装饰物件（建筑、路灯、长椅……不在摊位格子内） */
    decor: z.array(sceneObjectSchema).max(256),
    /** 摊位地块列表 */
    plots: z.array(plotSchema).max(32),
    /** 玩家出生点 */
    spawn: z
      .object({ position: vec3Schema, facingY: z.number().min(-360).max(360) })
      .strict(),
  })
  .strict();
export type StreetLayout = z.infer<typeof streetLayoutSchema>;

// ---------------------------------------------------------------------------
// 越界校验
// ---------------------------------------------------------------------------

export type BoundsCheckError = { objectIndex: number; message: string };

/**
 * 资产尺寸表：asset 路径 → 模型局部坐标包围盒。
 * 由 content/assets/asset-manifest.json 在服务端启动时载入，
 * 校验函数据此精确计算缩放后的占地与高度（不需要加载 3D 模型）。
 */
export type AssetDims = Map<string, { min: [number, number, number]; max: [number, number, number] }>;

/** 角度转弧度 */
const DEG = Math.PI / 180;

/** 错误信息里描述一个物件（模型用资产名，其余用类型名） */
function describeObject(obj: SceneObject): string {
  return obj.kind === 'model' ? obj.asset : obj.kind;
}

/**
 * 计算物件在场景中占据的精确范围（旋转后的轴对齐包围盒 AABB）：
 * 把物件包围盒的 8 个角点先缩放、再旋转（欧拉角 XYZ，与客户端渲染一致），
 * 投影回世界坐标轴，得到 AABB。
 * 比外接圆精确：轴对齐的大底板允许贴满地块，旋转物件也能正确外扩。
 */
function objectExtents(
  obj: SceneObject,
  assetDims: AssetDims
): {
  minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number;
} | null {
  const scale = obj.scale ?? 1;
  const { x, y, z } = obj.position;
  const rot = obj.rotation ?? { x: 0, y: 0, z: 0 };
  const rx = rot.x * DEG;
  const ry = rot.y * DEG;
  const rz = rot.z * DEG;

  // 先取物件未变换的局部包围盒
  let min: [number, number, number];
  let max: [number, number, number];
  let centerOffset: [number, number] = [0, 0];
  if (obj.kind === 'model') {
    const dims = assetDims.get(obj.asset);
    if (!dims) return null;
    min = dims.min;
    max = dims.max;
    // Kenney 模型原点常在角落而非包围盒中心；统一把模型在 XZ 上居中，
    // 令 position.x/z 表示「占地中心」，与平面/盒子语义一致（客户端渲染做同样偏移）。
    centerOffset = [(min[0] + max[0]) / 2, (min[2] + max[2]) / 2];
  } else if (obj.kind === 'box') {
    min = [-obj.width / 2, -obj.height / 2, -obj.depth / 2];
    max = [obj.width / 2, obj.height / 2, obj.depth / 2];
  } else {
    min = [-obj.width / 2, -obj.height / 2, 0];
    max = [obj.width / 2, obj.height / 2, 0];
  }

  // 8 个角点 → 居中 → 缩放 → 旋转 → 平移，求各轴极值
  const out = {
    minX: Infinity, maxX: -Infinity,
    minY: Infinity, maxY: -Infinity,
    minZ: Infinity, maxZ: -Infinity,
  };
  for (let i = 0; i < 8; i++) {
    let cx = ((i & 1 ? max[0] : min[0]) - centerOffset[0]) * scale;
    let cy = (i & 2 ? max[1] : min[1]) * scale;
    let cz = ((i & 4 ? max[2] : min[2]) - centerOffset[1]) * scale;
    // 绕 X 轴
    let ty = cy * Math.cos(rx) - cz * Math.sin(rx);
    let tz = cy * Math.sin(rx) + cz * Math.cos(rx);
    cy = ty; cz = tz;
    // 绕 Y 轴
    let tx = cx * Math.cos(ry) + cz * Math.sin(ry);
    tz = -cx * Math.sin(ry) + cz * Math.cos(ry);
    cx = tx;
    // 绕 Z 轴
    tx = cx * Math.cos(rz) - cy * Math.sin(rz);
    ty = cx * Math.sin(rz) + cy * Math.cos(rz);
    cx = tx; cy = ty;

    const px = x + cx;
    const py = y + cy;
    const pz = z + cz;
    out.minX = Math.min(out.minX, px);
    out.maxX = Math.max(out.maxX, px);
    out.minY = Math.min(out.minY, py);
    out.maxY = Math.max(out.maxY, py);
    out.minZ = Math.min(out.minZ, pz);
    out.maxZ = Math.max(out.maxZ, pz);
  }
  return out;
}

/**
 * 校验摊位模板：所有物件必须落在 4×4×3 米的地块内。
 * 返回错误列表（空数组 = 通过）。模板在服务端启动时校验，越界模板拒绝上线。
 * （assetDims：官方库资产尺寸表，未知资产引用同样被拒绝。）
 */
export function checkTemplateBounds(template: StallTemplate, assetDims: AssetDims): BoundsCheckError[] {
  const errors: BoundsCheckError[] = [];
  const hw = template.bounds.width / 2;
  const hd = template.bounds.depth / 2;
  const h = template.bounds.height;

  template.objects.forEach((obj, i) => {
    const ext = objectExtents(obj, assetDims);
    if (!ext) {
      errors.push({
        objectIndex: i,
        message: `物件 ${i} 引用了官方库中不存在的资产：${obj.kind === 'model' ? obj.asset : obj.kind}`,
      });
      return;
    }
    if (ext.maxX > hw || ext.minX < -hw) {
      errors.push({
        objectIndex: i,
        message: `物件 ${i}（${obj.kind}）X 越界：范围 ${ext.minX.toFixed(2)}~${ext.maxX.toFixed(2)} 超出 ±${hw} 米`,
      });
    }
    if (ext.maxZ > hd || ext.minZ < -hd) {
      errors.push({
        objectIndex: i,
        message: `物件 ${i}（${obj.kind}）Z 越界：范围 ${ext.minZ.toFixed(2)}~${ext.maxZ.toFixed(2)} 超出 ±${hd} 米`,
      });
    }
    if (ext.minY < -0.01 || ext.maxY > h + 0.01) {
      errors.push({
        objectIndex: i,
        message: `物件 ${i}（${obj.kind}）Y 越界：须在 0~${h} 米内（当前 ${ext.minY.toFixed(2)}~${ext.maxY.toFixed(2)}）`,
      });
    }
  });

  // 槽位必须正好被一个平面物件引用（避免幽灵槽或重复渲染）
  const planeSlots = template.objects
    .filter((o): o is PlaneObject => o.kind === 'plane' && o.slot !== undefined)
    .map((o) => o.slot);
  for (const slot of template.slots) {
    const n = planeSlots.filter((s) => s === slot.id).length;
    if (n !== 1) {
      errors.push({
        objectIndex: -1,
        message: `槽位 ${slot.id} 被引用 ${n} 次（必须恰好 1 次）`,
      });
    }
  }
  return errors;
}

/**
 * 校验街道布局：铺装区域、装饰物件与地块都必须在区域边界内，
 * 地块之间不允许重叠（摊位格子是预先划好的，不能改）。
 */
export function checkStreetLayout(layout: StreetLayout, assetDims: AssetDims): BoundsCheckError[] {
  const errors: BoundsCheckError[] = [];
  const { minX, maxX, minZ, maxZ } = REGION_BOUNDS;

  const areaDesc = (a: { minX: number; maxX: number; minZ: number; maxZ: number }) =>
    `(${a.minX},${a.minZ})~(${a.maxX},${a.maxZ})`;

  layout.areas.forEach((a, i) => {
    if (a.minX < minX || a.maxX > maxX || a.minZ < minZ || a.maxZ > maxZ) {
      errors.push({ objectIndex: i, message: `铺装区域 ${i} ${areaDesc(a)} 越出区域边界` });
    }
    if (!assetDims.has(a.asset)) {
      errors.push({ objectIndex: i, message: `铺装区域 ${i} 引用了未知资产 ${a.asset}` });
    }
  });

  layout.decor.forEach((obj, i) => {
    const ext = objectExtents(obj, assetDims);
    if (!ext) {
      errors.push({
        objectIndex: i,
        message: `装饰物件 ${i} 引用了官方库中不存在的资产：${obj.kind === 'model' ? obj.asset : obj.kind}`,
      });
      return;
    }
    if (ext.maxX > maxX || ext.minX < minX || ext.maxZ > maxZ || ext.minZ < minZ) {
      errors.push({ objectIndex: i, message: `装饰物件 ${i}（${describeObject(obj)}）越出区域边界` });
    }
    if (ext.minY < -0.01) {
      errors.push({ objectIndex: i, message: `装饰物件 ${i} 低于地面（y<0）` });
    }
  });

  layout.plots.forEach((p, i) => {
    const hw = p.bounds.width / 2;
    const hd = p.bounds.depth / 2;
    if (
      p.position.x - hw < minX ||
      p.position.x + hw > maxX ||
      p.position.z - hd < minZ ||
      p.position.z + hd > maxZ
    ) {
      errors.push({ objectIndex: i, message: `地块 ${p.id} 越出区域边界` });
    }
    // 地块两两不重叠（AABB 近似：rotationY 只允许 0/±90/180 的轴对齐摆放）
    layout.plots.forEach((q, j) => {
      if (j <= i) return;
      const overlapX = Math.abs(p.position.x - q.position.x) < hw + q.bounds.width / 2;
      const overlapZ = Math.abs(p.position.z - q.position.z) < hd + q.bounds.depth / 2;
      if (overlapX && overlapZ) {
        errors.push({ objectIndex: i, message: `地块 ${p.id} 与 ${q.id} 重叠` });
      }
    });
  });
  return errors;
}
