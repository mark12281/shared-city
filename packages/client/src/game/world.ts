/**
 * 模块用途：市集大街世界场景装配（道路、广场、装饰、地块标记）。
 *
 * 完全按服务端下发的结构化布局（street.json）装配渲染：
 * - areas：铺装区域（道路 / 人行道 / 广场）；
 * - decor：装饰物件（背景建筑、路灯、长椅、植物……）；
 * - plots：摊位地块（同时生成玩家碰撞用的 AABB 列表）。
 * 客户端不做任何布局决策，只负责把数据变成画面。
 */
import * as THREE from 'three';
import type { StreetLayout, SceneObject, Plot } from '@shared-city/shared';
import { loadModel, placeModel, paveArea } from './loader.js';

export interface WorldBuildResult {
  root: THREE.Group;
  /** 地块查询表：plotId → 地块 */
  plots: Map<string, Plot>;
  /** 玩家不能穿入的地块 AABB（碰撞用） */
  plotColliders: { minX: number; maxX: number; minZ: number; maxZ: number }[];
}

/** 场景物件 → Three.js 对象（box/plane 用程序化几何；model 走加载缓存） */
async function buildObject(obj: SceneObject): Promise<THREE.Object3D> {
  const rot = obj.rotation ?? { x: 0, y: 0, z: 0 };

  if (obj.kind === 'box') {
    const geo = new THREE.BoxGeometry(obj.width, obj.height, obj.depth);
    const mat = new THREE.MeshStandardMaterial({ color: obj.color ?? '#9c9c9c' });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(obj.position.x, obj.position.y, obj.position.z);
    mesh.rotation.set(
      THREE.MathUtils.degToRad(rot.x),
      THREE.MathUtils.degToRad(rot.y),
      THREE.MathUtils.degToRad(rot.z)
    );
    mesh.scale.setScalar(obj.scale ?? 1);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  if (obj.kind === 'model') {
    const model = await loadModel(obj.asset);
    return placeModel(model, obj);
  }

  // 纯装饰平面（无槽位）
  const geo = new THREE.PlaneGeometry(obj.width, obj.height);
  const mat = new THREE.MeshStandardMaterial({
    color: obj.color ?? '#cccccc',
    side: obj.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(obj.position.x, obj.position.y, obj.position.z);
  mesh.rotation.set(
    THREE.MathUtils.degToRad(rot.x),
    THREE.MathUtils.degToRad(rot.y),
    THREE.MathUtils.degToRad(rot.z)
  );
  return mesh;
}

/** 装配整条街道 */
export async function buildWorld(layout: StreetLayout): Promise<WorldBuildResult> {
  const root = new THREE.Group();

  // 1) 铺装（道路/人行道/广场），并行铺设
  await Promise.all(layout.areas.map((area) => paveArea(area, root)));

  // 2) 装饰物件
  const decor = await Promise.all(layout.decor.map((obj) => buildObject(obj)));
  for (const d of decor) root.add(d);

  // 3) 地块：淡淡标出格子边线（虚线感），方便玩家识别摊位范围
  const plots = new Map<string, Plot>();
  const plotColliders: WorldBuildResult['plotColliders'] = [];
  for (const plot of layout.plots) {
    plots.set(plot.id, plot);
    const { width, depth } = plot.bounds;
    const line = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(width, depth)),
      new THREE.LineBasicMaterial({ color: 0x7fa8ff, transparent: true, opacity: 0.35 })
    );
    line.rotation.x = -Math.PI / 2;
    line.position.set(plot.position.x, 0.03, plot.position.z);
    root.add(line);

    const hw = width / 2;
    const hd = depth / 2;
    plotColliders.push({
      minX: plot.position.x - hw,
      maxX: plot.position.x + hw,
      minZ: plot.position.z - hd,
      maxZ: plot.position.z + hd,
    });
  }

  return { root, plots, plotColliders };
}
