/**
 * 模块用途：@shared-city/shared 包入口。
 *
 * 该包被服务端与客户端共同依赖，承载：
 * - 协议常量（版本号、边界、限制）；
 * - 场景描述的结构化 Schema 与校验；
 * - /api/v1/ 的共用 DTO 类型。
 */

export * from './constants.js';
export * from './scene.js';
export * from './api.js';
