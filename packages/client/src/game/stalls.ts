/**
 * 模块用途：摊位渲染（模板装配 + 图文槽贴图）。
 *
 * 每个摊位 = 地块变换（位置 + 朝向） × 模板结构化描述：
 * - model：官方库 GLB（统一「占地中心 / 底部落地」语义）；
 * - box：程序化盒子（底板、雨篷、立柱）；
 * - plane(slot)：图文槽平面——有上传图用上传图，否则按 defaultRender 绘默认内容。
 * 摊位数据变化时整体重建对应摊位（数量少、代价小，逻辑最简单可靠）。
 */
import * as THREE from 'three';
import type { StallPublic, StallTemplate, Plot, SceneObject } from '@shared-city/shared';
import { loadModel, placeModel } from './loader.js';
import { titleTexture, descriptionTexture, placeholderTexture, imageTexture } from './textures.js';

export interface StallRenderEntry {
  group: THREE.Group;
  plotId: string;
  /** 世界坐标（供走近提示等交互计算） */
  position: THREE.Vector3;
  stall: StallPublic;
}

/** 给定摊位公开数据，装配一个可挂进场景的摊位 */
export async function buildStall(
  stall: StallPublic,
  plot: Plot,
  template: StallTemplate
): Promise<StallRenderEntry> {
  const group = new THREE.Group();

  // 槽位贴图：上传图优先，否则按默认渲染策略生成
  const slotTextures = new Map<string, THREE.Texture>();
  const planeObjs = template.objects.filter(
    (o): o is Extract<SceneObject, { kind: 'plane' }> => o.kind === 'plane' && o.slot !== undefined
  );
  const planeBySlot = new Map<string, Extract<SceneObject, { kind: 'plane' }>>();
  for (const plane of planeObjs) {
    if (plane.slot) planeBySlot.set(plane.slot, plane);
  }
  for (const slotDef of template.slots) {
    const uploaded = stall.slots.find((s) => s.slotId === slotDef.id)?.imageUrl ?? null;
    const plane = planeBySlot.get(slotDef.id);
    const bg = plane?.color ?? '#666666';
    const w = plane?.width ?? 1;
    const h = plane?.height ?? 1;
    if (uploaded) {
      slotTextures.set(slotDef.id, imageTexture(uploaded));
    } else if (slotDef.defaultRender === 'title') {
      slotTextures.set(slotDef.id, titleTexture(stall.title ?? template.defaults.title, bg, w, h));
    } else if (slotDef.defaultRender === 'description') {
      slotTextures.set(
        slotDef.id,
        descriptionTexture(stall.description ?? template.defaults.description, bg, w, h)
      );
    } else {
      slotTextures.set(slotDef.id, placeholderTexture(slotDef, bg, w, h));
    }
  }

  // 按模板声明装配每个物件
  for (const obj of template.objects) {
    const rot = obj.rotation ?? { x: 0, y: 0, z: 0 };

    if (obj.kind === 'model') {
      const model = await loadModel(obj.asset);
      group.add(placeModel(model, obj));
      continue;
    }

    if (obj.kind === 'box') {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(obj.width, obj.height, obj.depth),
        new THREE.MeshStandardMaterial({ color: obj.color ?? '#9c9c9c' })
      );
      mesh.position.set(obj.position.x, obj.position.y, obj.position.z);
      mesh.rotation.set(
        THREE.MathUtils.degToRad(rot.x),
        THREE.MathUtils.degToRad(rot.y),
        THREE.MathUtils.degToRad(rot.z)
      );
      mesh.scale.setScalar(obj.scale ?? 1);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      continue;
    }

    // plane：图文槽或装饰面
    const material = new THREE.MeshStandardMaterial({
      side: obj.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (obj.slot && slotTextures.has(obj.slot)) {
      material.map = slotTextures.get(obj.slot)!;
      material.color = new THREE.Color('#ffffff'); // 让贴图按原色显示
    } else {
      material.color = new THREE.Color(obj.color ?? '#cccccc');
    }
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(obj.width, obj.height), material);
    mesh.position.set(obj.position.x, obj.position.y, obj.position.z);
    mesh.rotation.set(
      THREE.MathUtils.degToRad(rot.x),
      THREE.MathUtils.degToRad(rot.y),
      THREE.MathUtils.degToRad(rot.z)
    );
    mesh.scale.setScalar(obj.scale ?? 1);
    group.add(mesh);
  }

  // 地块变换：把模板的「面向 +z」摆到地块朝向
  group.position.set(plot.position.x, 0, plot.position.z);
  group.rotation.y = THREE.MathUtils.degToRad(plot.rotationY);

  return {
    group,
    plotId: plot.id,
    position: new THREE.Vector3(plot.position.x, 0, plot.position.z),
    stall,
  };
}
