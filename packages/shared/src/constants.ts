/**
 * 模块用途：全局协议常量。
 *
 * 设计文档要求：
 * - `skill.md` 按协议版本锁定；更新必须发布新的协议版本。
 * - 内容协议的「同意记录与协议版本要可查」，因此协议版本号是权威常量，
 *   前后端与 Agent 均以本文件为唯一来源。
 */

/** Agent 协议版本（改动 skill.md 或 Agent 可用动作时必须 +1） */
export const PROTOCOL_VERSION = 1;

/** 内容协议版本（用户/Agent 每次上传前必须确认的协议文本版本） */
export const AGREEMENT_VERSION = 'content-agreement-2026-11-v1';

/** 内容协议提醒文本（每次上传前必须向用户展示并要求确认） */
export const UPLOAD_AGREEMENT_TEXT = [
  '你即将上传的内容将公开展示在「共享城市」的市集大街上。',
  '请确认：',
  '1. 只上传你自己有权使用的内容；',
  '2. 不使用第三方商标、侵权物品或未授权材料；',
  '3. 不上传违法、侵权或其他未经授权的内容。',
  '继续上传即表示你已阅读并同意《内容协议》（版本：' + AGREEMENT_VERSION + '）。',
].join('\n');

/** 官方摊位模板的边界限制（单位：米），写入 skill.md，用于越界校验 */
export const STALL_BOUNDS = {
  width: 4,
  depth: 4,
  height: 3,
} as const;

/** 市集大街区域的世界边界（单位：米），场景物件不得越出 */
export const REGION_BOUNDS = {
  minX: -18,
  maxX: 18,
  minZ: -36,
  maxZ: 36,
} as const;

/** 世界层级稳定 ID（第一版只开放一个区域，但四层都要有稳定 ID） */
export const WORLD_ID = 'world:main' as const;
export const REGION_ID = 'region:market-street' as const;

/** 上传图片限制（自动校验：类型、尺寸、体积） */
export const UPLOAD_LIMITS = {
  /** 允许的图片 MIME 类型 */
  mimeTypes: ['image/png', 'image/jpeg', 'image/webp'] as const,
  /** 单文件体积上限（字节） */
  maxBytes: 5 * 1024 * 1024,
  /** 单边像素上限 */
  maxDimension: 4096,
} as const;

/** 文本字段限制 */
export const TEXT_LIMITS = {
  /** 摊位标题（招牌文字）最大长度 */
  titleMax: 24,
  /** 摊位说明文字最大长度 */
  descriptionMax: 200,
  /** 用户名长度范围 */
  usernameMin: 3,
  usernameMax: 24,
  /** 密码长度范围 */
  passwordMin: 8,
  passwordMax: 64,
} as const;

/** 绑定链接有效期（毫秒）：一次性、48 小时内有效 */
export const BIND_LINK_TTL_MS = 48 * 60 * 60 * 1000;

/** 用户登录会话有效期（毫秒）：7 天 */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Agent 状态 API 返回的近期操作记录条数 */
export const ACTION_LOG_LIMIT = 50;
