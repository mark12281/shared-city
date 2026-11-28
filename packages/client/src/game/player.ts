/**
 * 模块用途：玩家角色（第三人称控制）。
 *
 * - 角色：Kenney mini-character，按包围盒统一缩放到 1.65 米高；
 * - 控制：WASD / 方向键移动（Shift 加速），鼠标左键拖拽旋转视角，滚轮缩放；
 * - 碰撞：夹紧到可走区域（街道走廊 ∪ 广场），再逐块排除摊位地块 AABB。
 */
import * as THREE from 'three';
import { loadModel } from './loader.js';

/** 可走区域（与 street.json 的铺装一致：街道走廊 + 广场） */
const WALKABLE = [
  { minX: -5, maxX: 5, minZ: -30, maxZ: 10 }, // 街道走廊（含人行道）
  { minX: -10, maxX: 10, minZ: 10, maxZ: 32 }, // 广场
];

/** 广场中央的小舞台（不可穿越） */
const OBSTACLES = [{ minX: -3, maxX: 3, minZ: 18, maxZ: 24 }];

/** 玩家目标身高（米） */
const PLAYER_HEIGHT = 1.65;

export interface PlayerInput {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  run: boolean;
}

export class Player {
  /** 角色容器（挂进场景） */
  readonly root = new THREE.Group();
  /** 面向角（弧度，绕 Y） */
  private facing = 0;
  /** 相机轨道角 */
  private camYaw = 0;
  private camPitch = 0.35;
  private camDistance = 7;
  private input: PlayerInput = { forward: false, backward: false, left: false, right: false, run: false };
  private readonly camera: THREE.PerspectiveCamera;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.initInput();
  }

  /** 加载角色模型并按统一语义缩放到 1.65 米高 */
  async loadAvatar(asset: string): Promise<void> {
    const model = await loadModel(asset);
    const clone = model.clone(true);
    const box = new THREE.Box3().setFromObject(clone);
    const height = box.max.y - box.min.y;
    const scale = PLAYER_HEIGHT / height;
    const center = box.getCenter(new THREE.Vector3());
    // 缩放后把脚底贴到 y=0、占地中心对齐原点
    clone.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    clone.scale.setScalar(scale);
    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) child.castShadow = true;
    });
    this.root.add(clone);
  }

  private initInput(): void {
    const keyToField: Record<string, keyof PlayerInput> = {
      KeyW: 'forward',
      ArrowUp: 'forward',
      KeyS: 'backward',
      ArrowDown: 'backward',
      KeyA: 'left',
      ArrowLeft: 'left',
      KeyD: 'right',
      ArrowRight: 'right',
      ShiftLeft: 'run',
      ShiftRight: 'run',
    };
    window.addEventListener('keydown', (e) => {
      const field = keyToField[e.code];
      if (field && !e.repeat) this.input[field] = true;
    });
    window.addEventListener('keyup', (e) => {
      const field = keyToField[e.code];
      if (field) this.input[field] = false;
    });

    // 鼠标拖拽旋转视角（按住左键）
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const canvas = document.getElementById('app')!;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    });
    window.addEventListener('pointerup', () => (dragging = false));
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      this.camYaw -= (e.clientX - lastX) * 0.008;
      this.camPitch = THREE.MathUtils.clamp(
        this.camPitch + (e.clientY - lastY) * 0.004,
        0.05,
        1.2
      );
      lastX = e.clientX;
      lastY = e.clientY;
    });
    canvas.addEventListener('wheel', (e) => {
      this.camDistance = THREE.MathUtils.clamp(this.camDistance + e.deltaY * 0.01, 3.5, 16);
    });
  }

  /**
   * 每帧更新：按输入移动、解决碰撞、同步模型朝向与相机位置。
   * 约定：camYaw 是「前进方向」的方位角（0 = +z 北），相机始终位于玩家身后。
   * plotColliders 是摊位地块 AABB，玩家不能走进摊位。
   */
  update(dt: number, plotColliders: { minX: number; maxX: number; minZ: number; maxZ: number }[]): void {
    const speed = this.input.run ? 6.5 : 4;

    // 前进方向 F 与右移方向 R（都由视角方位角决定）
    const fx = Math.sin(this.camYaw);
    const fz = Math.cos(this.camYaw);
    const rx = fz;
    const rz = -fx;

    let mx = 0;
    let mz = 0;
    if (this.input.forward) {
      mx += fx;
      mz += fz;
    }
    if (this.input.backward) {
      mx -= fx;
      mz -= fz;
    }
    if (this.input.right) {
      mx += rx;
      mz += rz;
    }
    if (this.input.left) {
      mx -= rx;
      mz -= rz;
    }

    if (mx !== 0 || mz !== 0) {
      const len = Math.hypot(mx, mz);
      const vx = (mx / len) * speed;
      const vz = (mz / len) * speed;

      let nx = this.root.position.x + vx * dt;
      let nz = this.root.position.z + vz * dt;

      // 碰撞 1：夹进可走区域（含 0.4 米半径的松量）
      nx = this.clampX(nx, this.root.position.z);
      nz = this.clampZ(this.root.position.x, nz);

      // 碰撞 2：逐块排除摊位地块与固定障碍（把玩家推回边界外 0.4 米）
      let blocked = false;
      for (const box of [...plotColliders, ...OBSTACLES]) {
        if (
          nx > box.minX - 0.4 &&
          nx < box.maxX + 0.4 &&
          nz > box.minZ - 0.4 &&
          nz < box.maxZ + 0.4
        ) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        this.root.position.x = nx;
        this.root.position.z = nz;
        this.facing = Math.atan2(vx, vz);
      }
    }

    // 模型朝向平滑转过去
    const targetQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.facing);
    this.root.quaternion.slerp(targetQuat, Math.min(1, dt * 12));

    // 第三人称相机：玩家身后 camDistance 米、抬高 camPitch
    const px = this.root.position.x;
    const py = this.root.position.y;
    const pz = this.root.position.z;
    const horizontal = Math.cos(this.camPitch) * this.camDistance;
    const camX = px - fx * horizontal;
    const camY = py + PLAYER_HEIGHT + Math.sin(this.camPitch) * this.camDistance;
    const camZ = pz - fz * horizontal;
    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(px, py + PLAYER_HEIGHT * 0.8, pz);
  }

  /** 把 X 坐标夹回可走区域（按当前 z 判断属于街道还是广场） */
  private clampX(x: number, z: number): number {
    const area = z > 10 ? WALKABLE[1] : WALKABLE[0];
    return THREE.MathUtils.clamp(x, area.minX, area.maxX);
  }

  /** 把 Z 坐标夹回可走区域（按目标 x 判断；在两块矩形并集内取最近的一块） */
  private clampZ(x: number, z: number): number {
    const inStreetX = x >= WALKABLE[0].minX && x <= WALKABLE[0].maxX;
    const inPlazaX = x >= WALKABLE[1].minX && x <= WALKABLE[1].maxX;
    if (z > 10) {
      // 目标在广场段：只能从街道北端（z=10）走进来
      return inPlazaX ? THREE.MathUtils.clamp(z, WALKABLE[1].minZ, WALKABLE[1].maxZ)
        : THREE.MathUtils.clamp(z, WALKABLE[0].minZ, WALKABLE[0].maxZ);
    }
    // 目标在街道段
    if (inStreetX) return THREE.MathUtils.clamp(z, WALKABLE[0].minZ, WALKABLE[0].maxZ);
    return THREE.MathUtils.clamp(z, WALKABLE[0].minZ, WALKABLE[0].maxZ);
  }

  /** 出生点 */
  spawnAt(x: number, z: number, facingY: number): void {
    this.root.position.set(x, 0, z);
    this.facing = THREE.MathUtils.degToRad(facingY);
    this.camYaw = this.facing;
  }
}
