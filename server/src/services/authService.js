import bcrypt from 'bcryptjs';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { signToken } from '../middleware/auth.js';

function toPublicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
  };
}

export function login(username, password) {
  if (!username || !password) {
    throw new AppError('请输入用户名和密码', 400);
  }

  const db = getDb();
  const user = db
    .prepare(
      `SELECT id, username, password_hash, display_name, role, status
       FROM users WHERE username = ?`
    )
    .get(String(username).trim());

  if (!user || user.status !== 1) {
    throw new AppError('用户名或密码错误', 401);
  }

  const ok = bcrypt.compareSync(password, user.password_hash);
  if (!ok) {
    throw new AppError('用户名或密码错误', 401);
  }

  const token = signToken(user);
  return { token, user: toPublicUser(user) };
}

export function getUserById(id) {
  const db = getDb();
  const user = db
    .prepare(
      `SELECT id, username, display_name, role, status
       FROM users WHERE id = ?`
    )
    .get(id);

  if (!user || user.status !== 1) {
    throw new AppError('用户不存在或已停用', 401);
  }

  return toPublicUser(user);
}
