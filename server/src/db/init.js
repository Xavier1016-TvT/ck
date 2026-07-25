import path from 'path';
import { pathToFileURL } from 'url';
import bcrypt from 'bcryptjs';
import { config } from '../config/index.js';
import { initDatabase, getDb, closeDatabase } from './index.js';

/**
 * 初始化数据库结构，并确保存在默认管理员账号
 */
export function seedAdminUser() {
  const database = getDb();
  const existing = database
    .prepare('SELECT id FROM users WHERE username = ?')
    .get(config.adminUsername);

  if (existing) {
    console.log(`[db] 管理员已存在: ${config.adminUsername}`);
    return;
  }

  const passwordHash = bcrypt.hashSync(config.adminPassword, 10);
  database
    .prepare(
      `INSERT INTO users (username, password_hash, display_name, role, status)
       VALUES (?, ?, ?, 'admin', 1)`
    )
    .run(config.adminUsername, passwordHash, '系统管理员');

  console.log(`[db] 已创建管理员: ${config.adminUsername} / ${config.adminPassword}`);
}

export function bootstrapDatabase() {
  initDatabase();
  migrateSchema();
  seedAdminUser();
  console.log(`[db] 数据库就绪: ${config.dbPath}`);
}

/** 兼容已有库：补齐新增列 */
function migrateSchema() {
  const db = getDb();
  const cols = db.prepare(`PRAGMA table_info(materials)`).all().map((c) => c.name);
  if (!cols.includes('package')) {
    db.exec(`ALTER TABLE materials ADD COLUMN package TEXT`);
    console.log('[db] 已迁移: materials.package');
  }
}

const runningDirectly =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (runningDirectly) {
  bootstrapDatabase();
  closeDatabase();
}
