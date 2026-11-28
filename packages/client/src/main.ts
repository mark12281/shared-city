/**
 * 模块用途：客户端入口（应用装配）。
 *
 * 流程：
 * 1. 拉取街道布局与摊位状态、官方模板（并预取完整模板给渲染层）；
 * 2. 初始化 Three.js 引擎与玩家角色；
 * 3. 根据登录状态渲染顶部栏；登录后可管理摊位与 Agent 绑定；
 * 4. 摊位数据变化时同步画面（上传/改文案/换模板立即生效）。
 */
import './style.css';
import type { StallPublic, UserMe } from '@shared-city/shared';
import { GameEngine } from './game/engine.js';
import * as api from './api.js';
import {
  toast,
  esc,
  closePanels,
  renderAuthArea,
  openAuthPanel,
  openMyStallPanel,
  openBindPanel,
  openHelpPanel,
  renderStallCard,
} from './ui.js';

const container = document.getElementById('app')!;

// 状态：当前用户与摊位列表
let me: UserMe | null = null;
let stalls: StallPublic[] = [];
let engine: GameEngine;
let templatesOverview: Awaited<ReturnType<typeof api.getTemplates>>['templates'] = [];

/** 走近摊位判定需要的「我的用户 ID」（信息卡提示管理入口） */
function isMyStall(stall: StallPublic): boolean {
  return me?.userId !== null && stall.ownerUsername !== null && me !== null && stall.stallId === me.stall?.stallId;
}

/** 拉最新摊位列表并同步到 3D 画面与信息卡 */
async function refreshStalls(): Promise<void> {
  const data = await api.getStreet();
  stalls = data.stalls;
  await engine.syncStalls(stalls);
}

/** 登录后刷新用户信息 */
async function refreshMe(): Promise<void> {
  if (!api.getToken()) {
    me = null;
    renderAuthArea(null, handlers);
    engine.setMyUserId(null);
    return;
  }
  try {
    me = await api.getMe();
  } catch {
    // 会话失效：清掉本地令牌
    api.setToken(null);
    me = null;
  }
  engine.setMyUserId(me?.userId ?? null);
  renderAuthArea(me, handlers);
}

const handlers = {
  onOpenLogin: () => openAuthPanel({ onAuthed: handleAuthed }),
  onLogout: async () => {
    try {
      await api.logout();
    } catch {
      /* 本地清理即可 */
    }
    api.setToken(null);
    me = null;
    engine.setMyUserId(null);
    renderAuthArea(null, handlers);
    closePanels();
    toast('已退出登录', 'info');
  },
  onOpenMyStall: () => {
    if (!me) {
      openAuthPanel({ onAuthed: handleAuthed });
      return;
    }
    if (!me.stall) {
      toast('你还没有摊位', 'error');
      return;
    }
    openMyStallPanel({
      me,
      templates: templatesOverview,
      onSaved: handleStallSaved,
    });
  },
  onOpenBind: async () => {
    if (!me) {
      openAuthPanel({ onAuthed: handleAuthed });
      return;
    }
    await openBindPanel(() => void refreshStalls());
  },
};

/** 登录/注册成功后的联动 */
function handleAuthed(user: UserMe): void {
  me = user;
  engine.setMyUserId(user.userId);
  renderAuthArea(user, handlers);
  toast(`欢迎，${user.username}！`, 'ok');
  void refreshStalls();
}

/** 摊位保存成功后的联动（画面同步 + 面板数据已由调用方处理） */
function handleStallSaved(stall: StallPublic): void {
  // 本地立刻合并进列表，并刷新画面
  const idx = stalls.findIndex((s) => s.stallId === stall.stallId);
  if (idx >= 0) stalls[idx] = { ...stalls[idx], ...stall };
  else stalls.push(stall);
  if (me) me = { ...me, stall: { ...me.stall, ...stall } as UserMe['stall'] };
  void engine.syncStalls(stalls);
}

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  document.getElementById('btn-help')!.addEventListener('click', openHelpPanel);

  // 引擎先行：拿到街道布局即可开始搭场景
  const street = await api.getStreet();

  // 预取全部官方模板详情（渲染摊位需要完整结构化描述）
  const overview = await api.getTemplates();
  templatesOverview = overview.templates;

  engine = new GameEngine(container, {
    onNearStall: (stall) => {
      renderStallCard(stall, stall ? isMyStall(stall) : false, {
        onOpenMyStall: handlers.onOpenMyStall,
      });
    },
  });
  for (const t of templatesOverview) {
    const { template } = await api.getTemplate(t.id);
    engine.cacheTemplate(template);
  }

  await engine.initWorld(street.layout, 'kenney/mini-characters/character-male-a.glb');
  stalls = street.stalls;
  await engine.syncStalls(stalls);

  // 走近自己的摊位按 E 打开管理
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyE' || e.repeat) return;
    // 输入框里按 E 不触发
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const near = document.getElementById('stall-card')!;
    if (!near.classList.contains('hidden')) handlers.onOpenMyStall();
  });

  // 恢复登录状态
  await refreshMe();
  if (me) {
    // 会话里可能带着更新过的摊位数据
    await refreshStalls();
  }

  // 每隔几秒轻量轮询摊位变化（别人或 Agent 改了摊位，画面同步更新）
  setInterval(() => {
    void refreshStalls().catch(() => undefined);
  }, 8000);

  // 调试/演示句柄：控制台可移动玩家（window.__sharedCity.engine.player.root.position.set(...)）
  (window as unknown as { __sharedCity: unknown }).__sharedCity = { engine, stalls, me };
}

main().catch((err) => {
  console.error(err);
  const el = document.createElement('div');
  el.className = 'panel';
  el.style.position = 'fixed';
  el.style.zIndex = '99';
  el.innerHTML = `
    <h2>加载失败</h2>
    <p>无法连接服务端：${esc((err as Error).message)}</p>
    <p class="muted">请确认已按 README 启动服务端（npm run dev）。</p>
  `;
  document.body.appendChild(el);
});
