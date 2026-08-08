/**
 * 重置本地管理员密码为 admin123（不打印哈希）
 */
import bcrypt from 'bcryptjs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.resolve(__dirname, '../data/inventory.db');
const username = process.env.ADMIN_USERNAME || 'admin';
const password = process.env.ADMIN_PASSWORD || 'admin123';

const db = new DatabaseSync(dbPath);
const user = db
  .prepare(`SELECT id, username, role, status FROM users WHERE username = ?`)
  .get(username);

if (!user) {
  const hash = bcrypt.hashSync(password, 10);
  db.prepare(
    `INSERT INTO users (username, password_hash, display_name, role, status)
     VALUES (?, ?, '系统管理员', 'admin', 1)`
  ).run(username, hash);
  console.log(`[reset] 已新建管理员 ${username} / ${password}`);
} else {
  const hash = bcrypt.hashSync(password, 10);
  db.prepare(
    `UPDATE users SET password_hash = ?, status = 1, role = 'admin',
       updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(hash, user.id);
  console.log(`[reset] 已重置管理员密码 ${username} / ${password}`);
}
