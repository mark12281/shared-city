/**
 * 模块用途：GLB 模型加载缓存与铺装瓦片的高效铺设。
 *
 * - loadModel：按官方库路径加载 GLB（结果缓存；外部贴图按相对路径由 GLTFLoader 解析）；
 * - cloneModel：克隆模型并按场景描述统一语义——
 *   「position 是占地中心、y 是底部离地高度」（Kenney 模型原点常在角落，先算包围盒再偏移）；
 * - paveArea：把 1×1 米瓦片铺成矩形区域（用 InstancedMesh 一次画完，避免几百次 draw call）。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { StreetLayout, SceneObject } from '@shared-city/shared';

const gltfLoader = new GLTFLoader();

/** 模型缓存：asset 路径 → 加载完成的 Group */
const modelCache = new Map<string, Promise<THREE.Group>>();

/** 加载官方库 GLB（缓存 Promise，重复引用同一模型只加载一次） */
export function loadModel(asset: string): Promise<THREE.Group> {
  let p = modelCache.get(asset);
  if (!p) {
    p = gltfLoader
      .loadAsync(`/content/assets/${asset}`)
      .then((gltf) => gltf.scene as unknown as THREE.Group);
    modelCache.set(asset, p);
  }
  return p;
}

/**
 * 克隆模型并放到场景描述声明的位置。
 * 语义（与 shared 校验一致）：
 * - position.x/z = 占地中心（按包围盒把模型在 XZ 上居中）；
 * - position.y = 底部离地高度（把包围盒底部贴到该高度）；
 * - scale 统一缩放；rotation 欧拉角（度）。
 */
export function placeModel(
  template: THREE.Object3D,
  obj: Extract<SceneObject, { kind: 'model' }>
): THREE.Object3D {
  const wrapper = new THREE.Group();
  const clone = template.clone(true);
  clone.traverse((child) => {
    // 阴影由光源决定，贴图保持 sRGB
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  // 统一居中：算克隆体包围盒，把中心移到 wrapper 原点、底部贴 0
  const box = new THREE.Box3().setFromObject(clone);
  const center = box.getCenter(new THREE.Vector3());
  clone.position.set(-center.x, -box.min.y, -center.z);
  wrapper.add(clone);

  wrapper.scale.setScalar(obj.scale ?? 1);
  const rot = obj.rotation ?? { x: 0, y: 0, z: 0 };
  wrapper.rotation.set(
    THREE.MathUtils.degToRad(rot.x),
    THREE.MathUtils.degToRad(rot.y),
    THREE.MathUtils.degToRad(rot.z)
  );
  wrapper.position.set(obj.position.x, obj.position.y, obj.position.z);
  return wrapper;
}

/**
 * 铺装一个矩形区域：以瓦片为实例，按 1×1 米网格铺满。
 * 若瓦片模型只含单个 Mesh，用 InstancedMesh（一次 draw call）；
 * 否则退化为逐格克隆（兼容多 Mesh 模型）。
 */
export async function paveArea(
  area: Extract<StreetLayout['areas'][number], { kind: 'paved' }>,
  target: THREE.Object3D
): Promise<void> {
  const model = await loadModel(area.asset);
  const meshes: THREE.Mesh[] = [];
  model.updateMatrixWorld(true);
  model.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) meshes.push(child as THREE.Mesh);
  });

  const countX = Math.round(area.maxX - area.minX);
  const countZ = Math.round(area.maxZ - area.minZ);
  const total = countX * countZ;

  // 瓦片包围盒（确认实际尺寸，非 1×1 时按比例铺）
  const tileBox = new THREE.Box3().setFromObject(model);
  const tileW = tileBox.max.x - tileBox.min.x || 1;
  const tileD = tileBox.max.z - tileBox.min.z || 1;
  const tileCx = (tileBox.max.x + tileBox.min.x) / 2;
  const tileCz = (tileBox.max.z + tileBox.min.z) / 2;

  if (meshes.length === 1) {
    const mesh = meshes[0];
    const inst = new THREE.InstancedMesh(mesh.geometry, mesh.material, total);
    inst.receiveShadow = true;
    const m = new THREE.Matrix4();
    let i = 0;
    for (let ix = 0; ix < countX; ix++) {
      for (let iz = 0; iz < countZ; iz++) {
        const x = area.minX + ix + 0.5;
        const z = area.minZ + iz + 0.5;
        m.makeTranslation(x - tileCx, -tileBox.min.y, z - tileCz);
        inst.setMatrixAt(i++, m);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    target.add(inst);
    return;
  }

  // 兜底：多 Mesh 瓦片逐格克隆
  for (let ix = 0; ix < countX; ix++) {
    for (let iz = 0; iz < countZ; iz++) {
      const tile = model.clone(true);
      const x = area.minX + ix + 0.5;
      const z = area.minZ + iz + 0.5;
      tile.position.set(x - tileCx, -tileBox.min.y, z - tileCz);
      target.add(tile);
    }
  }
}
