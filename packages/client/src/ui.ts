/**
 * 模块用途：全部 HTML 界面（简体中文）。
 *
 * 面板一览：
 * - 登录 / 注册（一人一个账号 + 本人声明）；
 * - 我的摊位：选模板、改标题与说明、上传/清空槽位图片（每次上传前弹《内容协议》确认）；
 * - Agent 绑定：生成一次性链接、查看/解绑已绑定的 Agent；
 * - 操作说明。
 * 所有动态文本插入前都经过 esc() 转义，用户数据永不作为 HTML 执行。
 */
import type { StallPublic, StallTemplate, BindLinkInfo, AgentInfo, UserMe } from '@shared-city/shared';
import * as api from './api.js';

// ---------------------------------------------------------------------------
// 基础小工具
// ---------------------------------------------------------------------------

/** HTML 转义：用户数据只作为文本插入 */
export function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 弹一个轻提示 */
export function toast(message: string, kind: 'ok' | 'error' | 'info' = 'info'): void {
  const box = document.getElementById('toasts')!;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

/** 打开一个面板（同时只显示一个） */
function openPanel(html: string): HTMLElement {
  const root = document.getElementById('modal-root')!;
  root.innerHTML = '';
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.innerHTML = html;
  root.appendChild(panel);
  return panel;
}

/** 关闭所有面板 */
export function closePanels(): void {
  document.getElementById('modal-root')!.innerHTML = '';
}

// ---------------------------------------------------------------------------
// 登录 / 注册
// ---------------------------------------------------------------------------

/** 顶部右侧的登录状态区 */
export function renderAuthArea(me: UserMe | null, handlers: {
  onOpenLogin: () => void;
  onLogout: () => void;
  onOpenMyStall: () => void;
  onOpenBind: () => void;
}): void {
  const area = document.getElementById('auth-area')!;
  if (!me) {
    area.innerHTML = `<button id="btn-login" class="btn">登录 / 注册</button>`;
    area.querySelector('#btn-login')!.addEventListener('click', handlers.onOpenLogin);
    return;
  }
  area.innerHTML = `
    <span class="muted" style="margin-right:6px">${esc(me.username)}</span>
    <button id="btn-mystall" class="btn">我的摊位</button>
    <button id="btn-bind" class="btn ghost">Agent 绑定</button>
    <button id="btn-logout" class="btn ghost">退出</button>
  `;
  area.querySelector('#btn-mystall')!.addEventListener('click', handlers.onOpenMyStall);
  area.querySelector('#btn-bind')!.addEventListener('click', handlers.onOpenBind);
  area.querySelector('#btn-logout')!.addEventListener('click', handlers.onLogout);
}

/** 登录 / 注册弹窗 */
export function openAuthPanel(handlers: {
  onAuthed: (me: UserMe) => void;
}): void {
  const panel = openPanel(`
    <h2>登录 / 注册 <button class="close" data-close>×</button></h2>
    <div id="auth-error" class="toast error hidden" style="margin-bottom:10px"></div>

    <h3>登录（已有账号）</h3>
    <label class="field">用户名
      <input id="li-user" autocomplete="username" placeholder="用户名" />
    </label>
    <label class="field">密码
      <input id="li-pass" type="password" autocomplete="current-password" placeholder="密码" />
    </label>
    <button id="btn-do-login" class="btn">登录</button>

    <h3>注册新账号（一人一个账号）</h3>
    <label class="field">用户名（3~24 位字母、数字、下划线或连字符）
      <input id="rg-user" autocomplete="username" placeholder="用户名" />
    </label>
    <label class="field">密码（至少 8 位）
      <input id="rg-pass" type="password" autocomplete="new-password" placeholder="密码" />
    </label>
    <label class="field">确认密码
      <input id="rg-pass2" type="password" autocomplete="new-password" placeholder="再输入一次" />
    </label>
    <label class="check">
      <input id="rg-confirm" type="checkbox" />
      <span>我确认是<b>本人</b>在注册，且这是我在这款游戏中的<b>唯一账号</b>。</span>
    </label>
    <button id="btn-do-register" class="btn">注册并领取摊位</button>
    <p class="muted">注册成功后系统自动分配一个空置摊位；之后选择一个官方模板即可开张。</p>
  `);

  panel.querySelector('[data-close]')!.addEventListener('click', closePanels);

  const showError = (msg: string) => {
    const el = panel.querySelector('#auth-error') as HTMLElement;
    el.textContent = msg;
    el.classList.remove('hidden');
  };

  panel.querySelector('#btn-do-login')!.addEventListener('click', async () => {
    const username = (panel.querySelector('#li-user') as HTMLInputElement).value.trim();
    const password = (panel.querySelector('#li-pass') as HTMLInputElement).value;
    if (!username || !password) return showError('请填写用户名和密码');
    try {
      const { token, user } = await api.login(username, password);
      api.setToken(token);
      closePanels();
      handlers.onAuthed(user);
    } catch (e) {
      showError((e as Error).message);
    }
  });

  panel.querySelector('#btn-do-register')!.addEventListener('click', async () => {
    const username = (panel.querySelector('#rg-user') as HTMLInputElement).value.trim();
    const password = (panel.querySelector('#rg-pass') as HTMLInputElement).value;
    const password2 = (panel.querySelector('#rg-pass2') as HTMLInputElement).value;
    const confirmPerson = (panel.querySelector('#rg-confirm') as HTMLInputElement).checked;
    if (!username || !password) return showError('请填写用户名和密码');
    if (password !== password2) return showError('两次输入的密码不一致');
    if (!confirmPerson) return showError('请先勾选「本人注册且仅此一个账号」');
    try {
      const { token, user } = await api.register(username, password);
      api.setToken(token);
      closePanels();
      toast(`注册成功，已分配摊位（${user.stall?.plotId ?? ''}）`, 'ok');
      handlers.onAuthed(user);
    } catch (e) {
      showError((e as Error).message);
    }
  });
}

// ---------------------------------------------------------------------------
// 我的摊位
// ---------------------------------------------------------------------------

/**
 * 「我的摊位」面板。
 * templates：官方模板概要；me：当前用户（含摊位）。
 */
export function openMyStallPanel(args: {
  me: UserMe;
  templates: {
    id: string;
    name: string;
    summary: string;
    slots: { id: string; label: string; hint: string }[];
  }[];
  onSaved: (stall: StallPublic) => void;
}): void {
  const stall = args.me.stall;
  const panel = openPanel(`
    <h2>我的摊位（${esc(stall?.plotId ?? '未分配')}） <button class="close" data-close>×</button></h2>
    <div id="stall-error" class="toast error hidden" style="margin-bottom:10px"></div>

    <h3>1. 选择官方模板</h3>
    <div class="template-grid" id="template-grid"></div>

    <h3>2. 标题与说明</h3>
    <label class="field">招牌标题（${'≤'} 24 字）
      <input id="st-title" maxlength="24" value="${esc(stall?.title ?? '')}" placeholder="给铺子起个名字" />
    </label>
    <label class="field">说明文字（${'≤'} 200 字，会写在摊位前的说明牌上）
      <textarea id="st-desc" rows="3" maxlength="200" placeholder="介绍你卖什么、几点出摊……">${esc(stall?.description ?? '')}</textarea>
    </label>
    <button id="btn-save-text" class="btn">保存标题与说明</button>

    <h3>3. 图文槽（上传图片替换）</h3>
    <div id="slot-list"><p class="muted">先选择模板，再上传槽位图片。</p></div>

    <p class="muted">提示：上传前会再次弹出《内容协议》，需确认后才提交；展品图片请使用自己有权使用的内容。</p>
  `);

  panel.querySelector('[data-close]')!.addEventListener('click', closePanels);

  const showError = (msg: string) => {
    const el = panel.querySelector('#stall-error') as HTMLElement;
    el.textContent = msg;
    el.classList.remove('hidden');
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // ---- 模板卡片 ----
  const grid = panel.querySelector('#template-grid')!;
  for (const t of args.templates) {
    const card = document.createElement('div');
    card.className = 'template-card' + (stall?.templateId === t.id ? ' active' : '');
    card.innerHTML = `
      <div class="t-name">${esc(t.name)}</div>
      <div class="t-summary">${esc(t.summary)}</div>
      <div class="t-current">${stall?.templateId === t.id ? '当前使用中' : ''}</div>
    `;
    card.addEventListener('click', async () => {
      try {
        const { stall: updated } = await api.chooseTemplate(t.id);
        toast(`已套用模板：${t.name}`, 'ok');
        args.onSaved(updated);
        openMyStallPanel({ ...args, me: { ...args.me, stall: updated } });
      } catch (e) {
        showError((e as Error).message);
      }
    });
    grid.appendChild(card);
  }

  // ---- 标题与说明 ----
  panel.querySelector('#btn-save-text')!.addEventListener('click', async () => {
    const title = (panel.querySelector('#st-title') as HTMLInputElement).value;
    const description = (panel.querySelector('#st-desc') as HTMLTextAreaElement).value;
    try {
      const { stall: updated } = await api.updateText(title, description);
      toast('标题与说明已保存', 'ok');
      args.onSaved(updated);
    } catch (e) {
      showError((e as Error).message);
    }
  });

  // ---- 槽位列表 ----
  const slotList = panel.querySelector('#slot-list')!;
  const currentTemplate = args.templates.find((t) => t.id === stall?.templateId);
  if (currentTemplate && stall) {
    slotList.innerHTML = '';
    for (const slot of currentTemplate.slots) {
      const state = stall.slots.find((s) => s.slotId === slot.id);
      const row = document.createElement('div');
      row.className = 'slot-row';
      row.innerHTML = `
        <div class="slot-thumb">${state?.imageUrl ? `<img src="${esc(state.imageUrl)}" alt="${esc(slot.label)}" />` : '未上传'}</div>
        <div class="slot-info">
          <div class="s-label">${esc(slot.label)} <span class="muted">（${esc(slot.id)}）</span></div>
          <div class="s-hint">${esc(slot.hint)}</div>
          ${state?.exhibitId ? `<div class="s-hint">展品 ID：${esc(state.exhibitId)}</div>` : ''}
        </div>
        <div style="display:flex;flex-direction:column;gap:6px">
          <button class="btn small" data-upload>上传图片</button>
          ${state?.imageUrl ? '<button class="btn small ghost" data-clear>清空</button>' : ''}
        </div>
      `;
      // 上传：先弹《内容协议》确认，再真正提交
      row.querySelector('[data-upload]')!.addEventListener('click', () => {
        openAgreementThenUpload(slot.id, currentTemplate.name, async (file, onDone) => {
          const result = await api.uploadSlotImage(slot.id, file, true);
          onDone(result);
        }, (updatedStall) => {
          args.onSaved(updatedStall);
          openMyStallPanel({ ...args, me: { ...args.me, stall: updatedStall } });
        });
      });
      row.querySelector('[data-clear]')?.addEventListener('click', async () => {
        try {
          const { stall: updated } = await api.clearSlotImage(slot.id);
          toast(`已清空槽位：${slot.label}`, 'ok');
          args.onSaved(updated);
          openMyStallPanel({ ...args, me: { ...args.me, stall: updated } });
        } catch (e) {
          showError((e as Error).message);
        }
      });
      slotList.appendChild(row);
    }
  }
}

/**
 * 《内容协议》确认弹窗 → 选择文件 → 上传。
 * 设计要求：每一次上传都要再次提醒并需确认后才能提交。
 */
function openAgreementThenUpload(
  slotId: string,
  templateName: string,
  doUpload: (
    file: File,
    onDone: (result: { stall: StallPublic }) => void
  ) => Promise<void>,
  onSaved: (stall: StallPublic) => void
): void {
  const panel = openPanel(`
    <h2>上传前确认《内容协议》 <button class="close" data-cancel>×</button></h2>
    <div id="up-error" class="toast error hidden" style="margin-bottom:10px"></div>
    <p class="muted">槽位：${esc(templateName)} / ${esc(slotId)}</p>
    <div class="agreement-text" id="agreement-text">正在加载协议内容……</div>
    <label class="check">
      <input id="up-agree" type="checkbox" />
      <span>我已阅读并同意以上内容协议：只上传自己有权使用的内容，不使用第三方商标、侵权物品或未授权材料。</span>
    </label>
    <label class="field">选择图片（PNG / JPEG / WebP，${'≤'} 5 MB，单边 ${'≤'} 4096 像素）
      <input id="up-file" type="file" accept="image/png,image/jpeg,image/webp" />
    </label>
    <button id="btn-up-submit" class="btn" disabled>确认并上传</button>
  `);

  panel.querySelector('[data-cancel]')!.addEventListener('click', closePanels);

  // 协议文本从服务端拉取（保证与协议版本一致）
  api.getAgreementText().then(({ version, text }) => {
    const box = panel.querySelector('#agreement-text') as HTMLElement;
    box.textContent = `[版本：${version}]\n\n${text}`;
  });

  const agreeBox = panel.querySelector('#up-agree') as HTMLInputElement;
  const fileBox = panel.querySelector('#up-file') as HTMLInputElement;
  const submit = panel.querySelector('#btn-up-submit') as HTMLButtonElement;

  const refreshSubmit = () => {
    submit.disabled = !(agreeBox.checked && fileBox.files?.length);
  };
  agreeBox.addEventListener('change', refreshSubmit);
  fileBox.addEventListener('change', refreshSubmit);

  const showError = (msg: string) => {
    const el = panel.querySelector('#up-error') as HTMLElement;
    el.textContent = msg;
    el.classList.remove('hidden');
  };

  submit.addEventListener('click', async () => {
    const file = fileBox.files?.[0];
    if (!file || !agreeBox.checked) return;
    submit.disabled = true;
    submit.textContent = '上传中……';
    try {
      await doUpload(file, (result) => {
        toast('上传成功，已在摊位上生效', 'ok');
        closePanels();
        onSaved(result.stall);
      });
    } catch (e) {
      showError((e as Error).message);
      submit.disabled = false;
      submit.textContent = '确认并上传';
    }
  });
}

// ---------------------------------------------------------------------------
// Agent 绑定管理
// ---------------------------------------------------------------------------

/** 「Agent 绑定」面板：生成一次性链接 + 已绑定 Agent 列表 */
export async function openBindPanel(onChanged: () => void): Promise<void> {
  const [{ agents }, bindLinkNone] = await Promise.all([api.getAgents(), Promise.resolve(null as BindLinkInfo | null)]);
  let latest: BindLinkInfo | null = bindLinkNone;

  const panel = openPanel(`
    <h2>Agent 绑定 <button class="close" data-close>×</button></h2>
    <div id="bind-error" class="toast error hidden" style="margin-bottom:10px"></div>

    <h3>生成一次性绑定链接</h3>
    <p class="muted">把下面的链接发给你自己的 Agent（例如 AI 助手）。链接<b>一次性、48 小时内有效</b>；签发新链接后，未使用的旧链接自动作废。绑定后 Agent 可代替你经营摊位。</p>
    <button id="btn-new-link" class="btn">生成新链接</button>
    <div id="bind-result"></div>

    <h3>已绑定的 Agent</h3>
    <div id="agent-list"></div>
    <p class="muted">解除绑定后，对应 Agent 的令牌立即失效。摊位归你所有，与具体哪个 Agent 无关。</p>
  `);

  panel.querySelector('[data-close]')!.addEventListener('click', closePanels);

  const showError = (msg: string) => {
    const el = panel.querySelector('#bind-error') as HTMLElement;
    el.textContent = msg;
    el.classList.remove('hidden');
  };

  const renderAgents = (list: AgentInfo[]) => {
    const box = panel.querySelector('#agent-list') as HTMLElement;
    if (list.length === 0) {
      box.innerHTML = '<p class="muted">还没有绑定任何 Agent。</p>';
      return;
    }
    box.innerHTML = '';
    for (const agent of list) {
      const revoked = agent.revokedAt !== null;
      const row = document.createElement('div');
      row.className = 'agent-row';
      row.innerHTML = `
        <div>
          <div>${esc(agent.name)} ${revoked ? '<span class="muted">（已解绑）</span>' : ''}</div>
          <div class="a-meta">绑定于 ${esc(new Date(agent.boundAt).toLocaleString('zh-CN'))}
          ${agent.lastSeenAt ? ` · 最近活跃 ${esc(new Date(agent.lastSeenAt).toLocaleString('zh-CN'))}` : ''}</div>
        </div>
        ${revoked ? '' : '<button class="btn small danger" data-revoke>解除绑定</button>'}
      `;
      row.querySelector('[data-revoke]')?.addEventListener('click', async () => {
        try {
          await api.revokeAgent(agent.agentId);
          toast(`已解除绑定：${agent.name}`, 'ok');
          onChanged();
          openBindPanel(onChanged);
        } catch (e) {
          showError((e as Error).message);
        }
      });
      box.appendChild(row);
    }
  };

  renderAgents(agents);

  panel.querySelector('#btn-new-link')!.addEventListener('click', async () => {
    try {
      latest = await api.createBindLink();
      const result = panel.querySelector('#bind-result') as HTMLElement;
      const url = new URL(latest.bindUrl, location.href).href;
      result.innerHTML = `
        <div class="bind-box">
          发给 Agent 的一句话（点击复制）：<br />
          <span id="bind-msg" style="color:#7eb8f7">Read https://你的域名/skill.md and open this bind link: ${esc(url)}</span>
        </div>
        <button id="btn-copy" class="btn small">复制链接</button>
      `;
      result.querySelector('#btn-copy')!.addEventListener('click', async () => {
        await navigator.clipboard.writeText(url);
        toast('链接已复制', 'ok');
      });
    } catch (e) {
      showError((e as Error).message);
    }
  });
}

// ---------------------------------------------------------------------------
// 其他面板
// ---------------------------------------------------------------------------

/** 操作说明 */
export function openHelpPanel(): void {
  const panel = openPanel(`
    <h2>操作说明 <button class="close" data-close>×</button></h2>
    <div class="help-list">
      <div><b>W A S D / 方向键</b> 走动（Shift 加速）</div>
      <div><b>按住鼠标左键拖动</b> 旋转视角</div>
      <div><b>滚轮</b> 拉近 / 拉远镜头</div>
      <div><b>E</b> 走到自己摊位附近时，打开「我的摊位」管理</div>
    </div>
    <h3>玩法目标</h3>
    <p class="muted">
      这是「共享城市」的第一条市集大街：人负责走动参观，Agent 负责建造与经营。
      注册后你会领到一个摊位；选一个官方模板开张，上传图片、改招牌文字即可营业。
      你也可以生成绑定链接交给自己的 Agent（AI 助手），让它接着帮你打理。
    </p>
    <h3>Agent 演示</h3>
    <p class="muted">
      生成绑定链接后，Agent 按链接页与 <a href="/skill.md" target="_blank" style="color:#7eb8f7">skill.md</a>
      的说明调用 <code>POST /api/v1/agents/bind</code> 完成绑定，再凭令牌调用
      <code>GET /api/v1/agent/state</code> 读取规则、摊位状态与近期操作记录。
    </p>
  `);
  panel.querySelector('[data-close]')!.addEventListener('click', closePanels);
}

/** 走近摊位时的信息卡 */
export function renderStallCard(
  stall: StallPublic | null,
  isMine: boolean,
  handlers: { onOpenMyStall: () => void }
): void {
  const card = document.getElementById('stall-card')!;
  if (!stall) {
    card.classList.add('hidden');
    return;
  }
  if (!stall.templateId) {
    card.classList.remove('hidden');
    card.innerHTML = `
      <div class="sc-title">${esc(stall.ownerUsername ?? '')} 的空摊位</div>
      <div class="sc-empty">还没有选模板开张</div>
      ${isMine ? '<div class="sc-hint">按 E 打开「我的摊位」选一个模板</div>' : ''}
    `;
    return;
  }
  card.classList.remove('hidden');
  card.innerHTML = `
    <div class="sc-title">${esc(stall.title ?? '未命名摊位')}</div>
    <div class="sc-owner">摊主：${esc(stall.ownerUsername ?? '神秘人')} · ${esc(stall.plotId)}</div>
    <div class="sc-desc">${esc(stall.description ?? '')}</div>
    ${isMine ? '<div class="sc-hint">这是你的摊位：按 E 管理图文槽</div>' : ''}
  `;
  if (isMine) {
    // 面板打开期间按 E 的入口（避免重复绑定）
    card.onclick = handlers.onOpenMyStall;
  } else {
    card.onclick = null;
  }
}
