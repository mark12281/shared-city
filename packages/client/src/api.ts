/**
 * 模块用途：/api/v1/ 的浏览器端 API 客户端。
 *
 * - 登录令牌保存在 localStorage（本地演示用途；生产环境应改用 httpOnly Cookie）；
 * - 统一 JSON 错误处理：非 2xx 抛出 Error，消息来自服务端的中文 error 字段；
 * - 上传槽位图片使用 multipart，始终携带当前协议版本与同意标记（同意确认在界面弹窗完成）。
 */
import type {
  UserMe,
  StallPublic,
  StreetLayout,
  StallTemplate,
  BindLinkInfo,
  AgentInfo,
  AgentState,
  ActionLogEntry,
} from '@shared-city/shared';
import { AGREEMENT_VERSION } from '@shared-city/shared';

const TOKEN_KEY = 'shared-city-token';

/** 读取保存的登录令牌 */
export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

/** 统一请求：自动带登录令牌；失败抛 Error（中文消息） */
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `请求失败（HTTP ${res.status}）`);
  }
  return data as T;
}

// ---------------------------------------------------------------------------
// 认证与我的信息
// ---------------------------------------------------------------------------

export function register(username: string, password: string): Promise<{ token: string; user: UserMe }> {
  return request('POST', '/api/v1/auth/register', {
    username,
    password,
    confirmPerson: true,
  });
}

export function login(username: string, password: string): Promise<{ token: string; user: UserMe }> {
  return request('POST', '/api/v1/auth/login', { username, password });
}

export function logout(): Promise<{ ok: true }> {
  return request('POST', '/api/v1/auth/logout');
}

export function getMe(): Promise<UserMe> {
  return request('GET', '/api/v1/me');
}

// ---------------------------------------------------------------------------
// 公开内容
// ---------------------------------------------------------------------------

export function getStreet(): Promise<{ layout: StreetLayout; stalls: StallPublic[] }> {
  return request('GET', '/api/v1/world/street');
}

export function getTemplates(): Promise<{
  templates: (Pick<StallTemplate, 'id' | 'name' | 'summary' | 'version' | 'slots' | 'defaults'>)[];
}> {
  return request('GET', '/api/v1/templates');
}

export function getTemplate(id: string): Promise<{ template: StallTemplate }> {
  return request('GET', `/api/v1/templates/${encodeURIComponent(id)}`);
}

export function getAgreementText(): Promise<{ version: string; text: string }> {
  return request('GET', '/api/v1/agreement');
}

// ---------------------------------------------------------------------------
// 我的摊位
// ---------------------------------------------------------------------------

export function chooseTemplate(templateId: string): Promise<{ stall: StallPublic }> {
  return request('PUT', '/api/v1/me/stall/template', { templateId });
}

export function updateText(title: string, description: string): Promise<{ stall: StallPublic }> {
  return request('PUT', '/api/v1/me/stall/text', { title, description });
}

export function clearSlotImage(slotId: string): Promise<{ stall: StallPublic }> {
  return request('DELETE', `/api/v1/me/stall/slots/${encodeURIComponent(slotId)}/image`);
}

export function getMyActions(): Promise<{ actions: ActionLogEntry[] }> {
  return request('GET', '/api/v1/me/actions');
}

/**
 * 上传槽位图片。
 * agreementConfirmed：界面弹窗里用户明确勾选同意后传 true——
 * 服务端会再次校验协议版本并记录同意流水。
 */
export async function uploadSlotImage(
  slotId: string,
  file: File,
  agreementConfirmed: boolean
): Promise<{ slot: { slotId: string; exhibitId: string | null; imageUrl: string | null }; stall: StallPublic }> {
  if (!agreementConfirmed) {
    throw new Error('请先阅读并同意《内容协议》');
  }
  const form = new FormData();
  form.append('file', file);
  form.append('agreementVersion', AGREEMENT_VERSION);
  form.append('agreed', 'true');
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`/api/v1/me/stall/slots/${encodeURIComponent(slotId)}/image`, {
    method: 'POST',
    headers,
    body: form,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `上传失败（HTTP ${res.status}）`);
  }
  return data;
}

// ---------------------------------------------------------------------------
// 绑定链接与 Agent 管理
// ---------------------------------------------------------------------------

export function createBindLink(): Promise<BindLinkInfo> {
  return request('POST', '/api/v1/me/bind-links');
}

export function getAgents(): Promise<{ agents: AgentInfo[] }> {
  return request('GET', '/api/v1/me/agents');
}

export function revokeAgent(agentId: string): Promise<{ ok: true }> {
  return request('DELETE', `/api/v1/me/agents/${encodeURIComponent(agentId)}`);
}

/** 演示辅助：读取 Agent 状态 API（需要 Agent 令牌，通常由 Agent 侧调用） */
export function fetchAgentState(agentToken: string): Promise<AgentState> {
  return fetch('/api/v1/agent/state', {
    headers: { authorization: `Bearer ${agentToken}`, 'x-protocol-version': '1' },
  }).then(async (res) => {
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error((data as { error?: string })?.error ?? `状态 API 请求失败（HTTP ${res.status}）`);
    }
    return data as AgentState;
  });
}
