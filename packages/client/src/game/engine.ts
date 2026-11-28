/**
 * 模块用途：Three.js 引擎装配与主循环。
 *
 * 负责：渲染器 / 相机 / 光照 / 天空的初始化，世界与摊位的挂载，
 * 玩家每帧更新，以及「走近摊位」的交互探测（回调交给 UI 层显示信息卡）。
 */
import * as THREE from 'three';
import type { StreetLayout, StallPublic, StallTemplate } from '@shared-city/shared';
import { buildWorld, type WorldBuildResult } from './world.js';
import { buildStall, type StallRenderEntry } from './stalls.js';
import { Player } from './player.js';

export interface EngineCallbacks {
  /** 走近/离开摊位（nearStall 为 null 表示离开所有摊位） */
  onNearStall: (nearStall: StallPublic | null, isMine: boolean) => void;
}

export class GameEngine {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly player: Player;
  private readonly renderer: THREE.WebGLRenderer;
  private world!: WorldBuildResult;
  private stallEntries = new Map<string, StallRenderEntry>(); // stallId → 渲染项
  private templateCache = new Map<string, StallTemplate>();
  private cb: EngineCallbacks;
  private myUserId: string | null = null;
  private lastNearStallId: string | null = null;
  private clock = new THREE.Clock();
  private raf = 0;

  constructor(container: HTMLElement, cb: EngineCallbacks) {
    this.cb = cb;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color('#a8c8e8');
    this.scene.fog = new THREE.Fog('#a8c8e8', 60, 140);

    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 300);
    this.player = new Player(this.camera);

    this.initLights();
    window.addEventListener('resize', () => this.onResize());
  }

  /** 光照：半球光打底 + 太阳方向光（投影） */
  private initLights(): void {
    const hemi = new THREE.HemisphereLight(0xdfefff, 0x8c8468, 0.9);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
    sun.position.set(30, 45, -18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -45;
    sun.shadow.camera.right = 45;
    sun.shadow.camera.top = 45;
    sun.shadow.camera.bottom = -45;
    sun.shadow.camera.far = 140;
    sun.shadow.bias = -0.0004;
    this.scene.add(sun);
  }

  /** 初始化世界（街道布局）与玩家出生点 */
  async initWorld(layout: StreetLayout, avatarAsset: string): Promise<void> {
    // 大地底板：铺装之外的地面（地块后侧的留白区），避免露出天空色
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: '#8f9b7a' })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.scene.add(ground);

    this.world = await buildWorld(layout);
    this.scene.add(this.world.root);
    this.scene.add(this.player.root);
    await this.player.loadAvatar(avatarAsset);
    this.player.spawnAt(layout.spawn.position.x, layout.spawn.position.z, layout.spawn.facingY);
    // 初始相机角度（保证出生后立即朝向大街）
    this.player.update(0, this.world.plotColliders);

    this.loop();
  }

  /** 模板缓存（模板内容不可变，可安全缓存） */
  cacheTemplate(template: StallTemplate): void {
    this.templateCache.set(template.id, template);
  }

  /** 同步全部摊位到画面：新建 / 重建 / 移除 */
  async syncStalls(stalls: StallPublic[]): Promise<void> {
    const alive = new Set<string>();
    for (const stall of stalls) {
      alive.add(stall.stallId);
      const plot = this.world.plots.get(stall.plotId);
      if (!plot) continue;
      const template = stall.templateId ? this.templateCache.get(stall.templateId) : null;

      // 已有渲染项且数据没变 → 跳过
      const existing = this.stallEntries.get(stall.stallId);
      if (existing && existing.stall.updatedAt === stall.updatedAt && existing.stall.templateId === stall.templateId) {
        continue;
      }

      // 数据变了 → 拆掉重建（摊位数量少，重建最简单可靠）
      if (existing) {
        this.scene.remove(existing.group);
        disposeGroup(existing.group);
      }
      if (template) {
        const entry = await buildStall(stall, plot, template);
        this.stallEntries.set(stall.stallId, entry);
        this.scene.add(entry.group);
      } else {
        this.stallEntries.delete(stall.stallId);
      }
    }
    for (const [stallId, entry] of this.stallEntries) {
      if (!alive.has(stallId)) {
        this.scene.remove(entry.group);
        disposeGroup(entry.group);
        this.stallEntries.delete(stallId);
      }
    }
  }

  /** 记录当前用户 ID（走近自己的摊位时提示可管理） */
  setMyUserId(userId: string | null): void {
    this.myUserId = userId;
  }

  /** 主循环 */
  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.player.update(dt, this.world.plotColliders);
    this.detectNearStall();
    this.renderer.render(this.scene, this.camera);
  };

  /** 探测最近的摊位（3.2 米内），交给 UI 层 */
  private detectNearStall(): void {
    const p = this.player.root.position;
    let nearest: StallRenderEntry | null = null;
    let nearestDist = Infinity;
    for (const entry of this.stallEntries.values()) {
      const d = p.distanceTo(entry.position);
      if (d < 4 && d < nearestDist) {
        nearest = entry;
        nearestDist = d;
      }
    }
    const nearId = nearest?.stall.stallId ?? null;
    if (nearId !== this.lastNearStallId) {
      this.lastNearStallId = nearId;
      this.cb.onNearStall(nearest?.stall ?? null, false);
    }
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
  }
}

/** 递归释放几何体与材质（摊位重建时防内存泄漏） */
function disposeGroup(root: THREE.Object3D): void {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) mat.dispose();
  });
}
