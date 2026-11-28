/**
 * 模块用途：前后端与 Agent 共用的 API 数据结构（DTO）。
 *
 * 这些类型同时约束客户端界面、服务端响应与 Agent 的读取解析，
 * 保证 /api/v1/ 的请求/响应在编译期一致。
 */
import { z } from 'zod';
import { TEXT_LIMITS } from './constants.js';

// ---------------------------------------------------------------------------
// 认证
// ---------------------------------------------------------------------------

/** 注册请求。confirmPerson：一人一个账号的自确认（第一版以声明 + 用户名唯一约束执行） */
export const registerRequestSchema = z
  .object({
    username: z
      .string()
      .min(TEXT_LIMITS.usernameMin)
      .max(TEXT_LIMITS.usernameMax)
      .regex(/^[a-zA-Z0-9_-]+$/, '用户名只能包含字母、数字、下划线和连字符'),
    password: z.string().min(TEXT_LIMITS.passwordMin).max(TEXT_LIMITS.passwordMax),
    /** 本人注册且仅此一个账号的确认 */
    confirmPerson: z.literal(true),
  })
  .strict();
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z
  .object({
    username: z.string().min(1),
    password: z.string().min(1),
  })
  .strict();
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** 用户会话信息 */
export interface UserMe {
  userId: string;
  username: string;
  /** 本人注册声明（审计记录） */
  personConfirmed: boolean;
  stall: StallPublic | null;
}

// ---------------------------------------------------------------------------
// 摊位与展品
// ---------------------------------------------------------------------------

/** 图文槽的当前状态（公开视角） */
export interface SlotState {
  slotId: string;
  /** 已上传的图片地址；null = 未上传（客户端用默认文字/底色渲染） */
  imageUrl: string | null;
  /** 展品稳定 ID（一旦创建不变；未创建为 null） */
  exhibitId: string | null;
}

/** 摊位（公开视角，游客也可见） */
export interface StallPublic {
  stallId: string;
  plotId: string;
  worldId: string;
  regionId: string;
  ownerUsername: string | null;
  templateId: string | null;
  title: string | null;
  description: string | null;
  slots: SlotState[];
  updatedAt: string | null;
}

/**
 * 摊位文本修改请求（用户与 Agent 共用）。
 * Schema 只做宽松的外层长度上限；真正的限制（标题 24 字 / 说明 200 字、
 * 危险片段拦截）由 cleanTitle/cleanDescription 在服务端统一执行并给出精确错误。
 */
export const stallTextRequestSchema = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().min(1).max(1000),
  })
  .strict();
export type StallTextRequest = z.infer<typeof stallTextRequestSchema>;

/** 模板选择请求 */
export const templateChoiceRequestSchema = z
  .object({
    templateId: z.string().regex(/^stall-[a-z0-9-]+$/),
  })
  .strict();

// ---------------------------------------------------------------------------
// 绑定链接与 Agent
// ---------------------------------------------------------------------------

/** 绑定链接（一次性、有限期） */
export interface BindLinkInfo {
  bindUrl: string;
  expiresAt: string;
  createdAt: string;
  usedAt: string | null;
}

/** Agent 绑定请求（Agent 打开绑定链接后调用） */
export const agentBindRequestSchema = z
  .object({
    bindToken: z.string().min(20).max(64),
    /** Agent 可读的名称（仅用于界面展示） */
    agentName: z.string().min(1).max(32),
  })
  .strict();
export type AgentBindRequest = z.infer<typeof agentBindRequestSchema>;

/** Agent 凭据（绑定成功后一次性返回，服务端只存哈希） */
export interface AgentCredentials {
  agentId: string;
  agentToken: string;
  protocolVersion: number;
  skillMdUrl: string;
}

/** 已绑定的 Agent（用户界面展示） */
export interface AgentInfo {
  agentId: string;
  name: string;
  boundAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

// ---------------------------------------------------------------------------
// Agent 状态 API
// ---------------------------------------------------------------------------

/** 操作记录条目 */
export interface ActionLogEntry {
  actionId: string;
  at: string;
  /** 'user' | 'agent' | 'system' */
  actorType: string;
  actorName: string;
  action: string;
  detail: Record<string, unknown>;
}

/**
 * Agent 状态 API 响应：新 Agent 据此接着上一任的工作继续做。
 * 服务端是状态的唯一来源，不依赖上一个 Agent 的本地记忆。
 */
export interface AgentState {
  protocolVersion: number;
  skillMdUrl: string;
  /** 当前规则摘要（skill.md 的机器可读子集） */
  rules: {
    stallBounds: { width: number; depth: number; height: number };
    uploadLimits: { mimeTypes: string[]; maxBytes: number; maxDimension: number };
    textLimits: { titleMax: number; descriptionMax: number };
    agreementVersion: string;
    prohibited: string[];
  };
  user: { userId: string; username: string };
  stall: StallPublic;
  /** 近期操作记录 */
  recentActions: ActionLogEntry[];
}

// ---------------------------------------------------------------------------
// 统一错误格式
// ---------------------------------------------------------------------------

export interface ApiError {
  error: string;
  /** 结构化校验失败时的字段级错误 */
  details?: Record<string, string[]>;
}
