/**
 * 模块用途：场景校验的单元测试（node:test）。
 *
 * 验证设计文档的四条硬规则：
 * 1. 未知字段被拒绝；
 * 2. 越界坐标被拒绝；
 * 3. 文本中的 HTML/脚本片段被拦截；
 * 4. 槽位必须被恰好一个平面引用。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stallTemplateSchema,
  checkTemplateBounds,
  cleanTitle,
  cleanDescription,
  streetLayoutSchema,
  checkStreetLayout,
  type StallTemplate,
  type StreetLayout,
  type AssetDims,
} from './index.js';

/** 测试用资产尺寸表（模拟 Kenney 模型的底部原点约定） */
const assetDims: AssetDims = new Map([
  ['kenney/furniture-kit/table.glb', { min: [-0.42, 0, -0.22], max: [0.42, 0.33, 0.22] }],
  ['kenney/city-kit-roads/road-straight.glb', { min: [-0.5, 0, -0.5], max: [0.5, 0.02, 0.5] }],
]);

/** 生成一个合法的最小模板（单个测试物件可替换） */
function baseTemplate(objects: unknown[], slots: unknown[] = []): unknown {
  return {
    schema: 'shared-city/stall-template/1',
    id: 'stall-test',
    name: '测试摊',
    summary: '测试用',
    version: 1,
    bounds: { width: 4, depth: 4, height: 3 },
    objects,
    slots,
    defaults: { title: '测试', description: '测试说明' },
  };
}

const slotSign = { id: 'sign', label: '招牌', hint: '上传招牌图', type: 'image', defaultRender: 'title' };

test('未知字段被拒绝（strict Schema）', () => {
  const bad = baseTemplate([
    {
      kind: 'box',
      position: { x: 0, y: 0.1, z: 0 },
      width: 1,
      height: 1,
      depth: 1,
      // 未登记字段：必须被拒绝
      script: 'alert(1)',
    },
  ]);
  const result = stallTemplateSchema.safeParse(bad);
  assert.equal(result.success, false);
  assert.ok(JSON.stringify(result.error).includes('Unrecognized key'));
});

test('模板物件越出 4×4×3 米边界被拒绝', () => {
  const tmpl = stallTemplateSchema.parse(
    baseTemplate([
      {
        kind: 'model',
        asset: 'kenney/furniture-kit/table.glb',
        // X = 2.5 米 + 半径 0.42 米 > 2 米：越界
        position: { x: 2.5, y: 0, z: 0 },
      },
    ])
  ) as StallTemplate;
  const errors = checkTemplateBounds(tmpl, assetDims);
  assert.ok(errors.length > 0);
  assert.ok(errors.some((e) => e.message.includes('X 越界')));
});

test('模板引用未知资产被拒绝', () => {
  const tmpl = stallTemplateSchema.parse(
    baseTemplate([
      {
        kind: 'model',
        asset: 'kenney/not-in-library/banana.glb',
        position: { x: 0, y: 0, z: 0 },
      },
    ])
  ) as StallTemplate;
  const errors = checkTemplateBounds(tmpl, assetDims);
  assert.ok(errors.some((e) => e.message.includes('不存在的资产')));
});

test('槽位必须被恰好一个平面引用', () => {
  const tmpl = stallTemplateSchema.parse(
    baseTemplate(
      [
        {
          kind: 'plane',
          position: { x: 0, y: 2.5, z: 0 },
          width: 2,
          height: 0.5,
          slot: 'sign',
        },
      ],
      [
        slotSign,
        // banner 槽没有任何平面引用
        { id: 'banner', label: '横幅', hint: '上传横幅图', type: 'image', defaultRender: 'placeholder' },
      ]
    )
  ) as StallTemplate;
  const errors = checkTemplateBounds(tmpl, assetDims);
  assert.ok(errors.some((e) => e.message.includes('banner') && e.message.includes('恰好 1 次')));
});

test('文本中的 HTML/脚本片段被拦截', () => {
  assert.equal(cleanTitle('我的小摊<script>alert(1)</script>').ok, false);
  assert.equal(cleanTitle('我的小摊').ok, true);
  const desc = cleanDescription('欢迎光临 javascript:void(0) 的店');
  assert.equal(desc.ok, false);
});

test('合法模板通过校验', () => {
  const tmpl = stallTemplateSchema.parse(
    baseTemplate(
      [
        {
          kind: 'box',
          position: { x: 0, y: 0.05, z: 0 },
          width: 3.8,
          height: 0.1,
          depth: 3.8,
          color: '#a9714b',
        },
        {
          kind: 'plane',
          position: { x: 0, y: 2.5, z: 2 },
          width: 2,
          height: 0.5,
          slot: 'sign',
          doubleSided: true,
        },
      ],
      [slotSign]
    )
  ) as StallTemplate;
  assert.deepEqual(checkTemplateBounds(tmpl, assetDims), []);
});

test('街道布局：地块重叠被拒绝', () => {
  const plot = (id: string, x: number, z: number) => ({
    id,
    position: { x, y: 0, z },
    rotationY: 0,
    bounds: { width: 4, depth: 4, height: 3 },
  });
  const layout = streetLayoutSchema.parse({
    schema: 'shared-city/street-layout/1',
    worldId: 'world:main',
    regionId: 'region:market-street',
    regionName: '市集大街',
    areas: [
      { kind: 'paved', asset: 'kenney/city-kit-roads/road-straight.glb', minX: -3, maxX: 3, minZ: -30, maxZ: 10 },
    ],
    decor: [],
    plots: [plot('plot-001', 7, -20), plot('plot-002', 7, -19)],
    spawn: { position: { x: 0, y: 0, z: -28 }, facingY: 0 },
  }) as StreetLayout;
  const errors = checkStreetLayout(layout, assetDims);
  assert.ok(errors.some((e) => e.message.includes('重叠')));
});
