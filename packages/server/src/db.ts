/**
 * 模块用途：SQLite 数据库初始化与访问层。
 *
 * 设计文档要求：数据库要能方便地在本地跑起来（第一版可用 SQLite），
 * 但数据模型必须写成以后能迁到 PostgreSQL，且所有权不绑死在某种数据库上。
 *
 * 迁移约定（写在本文件顶部，便于未来替换）：
 * - 时间统一存 ISO 8601 文本（UTC），两种数据库都兼容；
 * - 布尔值用 INTEGER 0/1（PostgreSQL 迁移时可改为 BOOLEAN，或保持 SMALLINT）；
 * - 自增主键用 AUTOINCREMENT（PostgreSQL 对应 BIGSERIAL / GENERATED ALWAYS AS IDENTITY）；
 * - 所有跨表关系都是显式的外键，不依赖任何 SQLite 专有特性。
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 本模块目录（src/） */
const SRC_DIR = dirname(fileURLToPath(import.meta.url));
/** 数据文件根目录（仓库根/data） */
export const DATA_DIR = join(SRC_DIR, '..', '..', '..', 'data');
/** 上传图片存储目录（开发环境用本地磁盘做对象存储） */
export const UPLOADS_DIR = join(DATA_DIR, 'uploads');
/** SQLite 数据库文件路径 */
const DB_PATH = join(DATA_DIR, 'shared-city.db');

mkdirSync(UPLOADS_DIR, { recursive: true });

/** 建表语句（可整体复制到 PostgreSQL，仅需按上述约定微调） */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  username        TEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,
  person_confirmed INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stalls (
  id            TEXT PRIMARY KEY,
  world_id      TEXT NOT NULL,
  region_id     TEXT NOT NULL,
  plot_id       TEXT NOT NULL UNIQUE,
  owner_user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  template_id   TEXT,
  title         TEXT,
  description   TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT
);

CREATE TABLE IF NOT EXISTS exhibits (
  id                TEXT PRIMARY KEY,
  stall_id          TEXT NOT NULL REFERENCES stalls(id),
  slot_id           TEXT NOT NULL,
  kind              TEXT NOT NULL DEFAULT 'image',
  file_path         TEXT,
  sha256            TEXT,
  original_name     TEXT,
  agreement_version TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT,
  UNIQUE (stall_id, slot_id)
);

CREATE TABLE IF NOT EXISTS bind_links (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS agents (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  name        TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  bound_at    TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at  TEXT
);

CREATE TABLE IF NOT EXISTS agreement_records (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           TEXT NOT NULL,
  actor_type        TEXT NOT NULL,
  agreement_version TEXT NOT NULL,
  context           TEXT NOT NULL,
  accepted_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS action_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id   TEXT,
  actor_name TEXT,
  user_id    TEXT,
  action     TEXT NOT NULL,
  detail     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_action_log_user ON action_log(user_id, id DESC);
`;

export type Db = Database.Database;

/**
 * 打开（或创建）数据库并确保表结构就绪。
 * 用 better-sqlite3 的同步 API，简单可靠；生产环境并发时单进程也够用。
 */
export function openDb(dbPath: string = DB_PATH): Db {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL'); // 崩溃安全 + 读写并发更好
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}

/** 当前 UTC 时间的 ISO 文本（两种数据库都可直接比较的格式） */
export function now(): string {
  return new Date().toISOString();
}
