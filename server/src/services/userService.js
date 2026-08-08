import bcrypt from 'bcryptjs';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';

const ROLES = ['admin', 'warehouse', 'viewer'];

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listUsers(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = [];
  const params = [];

  const q = String(query.q || '').trim();
  if (q) {
    where.push(`(username LIKE ? OR display_name LIKE ?)`);
    params.push(`%${q}%`, `%${q}%`);
  }
  if (query.role) {
    where.push('role = ?');
    params.push(query.role);
  }
  if (query.status !== undefined && query.status !== null && query.status !== '') {
    where.push('status = ?');
    params.push(Number(query.status));
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) AS cnt FROM users ${whereSql}`).get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT id, username, display_name, role, status, created_at, updated_at
       FROM users ${whereSql}
       ORDER BY id ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  return {
    list: rows.map(mapUser),
    total,
    page,
    pageSize,
  };
}

export function getUser(id) {
  const row = getDb()
    .prepare(
      `SELECT id, username, display_name, role, status, created_at, updated_at
       FROM users WHERE id = ?`
    )
    .get(Number(id));
  if (!row) throw new AppError('用户不存在', 404);
  return mapUser(row);
}

export function createUser(body) {
  const username = String(body.username || '').trim();
  const displayName = String(body.displayName || '').trim();
  const role = String(body.role || '').trim();
  const password = String(body.password || '');

  if (!username) throw new AppError('请填写用户名', 400);
  if (!displayName) throw new AppError('请填写姓名', 400);
  if (!ROLES.includes(role)) throw new AppError('角色无效', 400);
  if (!password || password.length < 6) throw new AppError('密码至少 6 位', 400);

  const db = getDb();
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) throw new AppError('用户名已存在', 400);

  const hash = bcrypt.hashSync(password, 10);
  const result = db
    .prepare(
      `INSERT INTO users (username, password_hash, display_name, role, status)
       VALUES (?, ?, ?, ?, 1)`
    )
    .run(username, hash, displayName, role);

  return getUser(result.lastInsertRowid);
}

export function updateUser(id, body, operatorId) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('用户不存在', 404);

  const displayName =
    body.displayName !== undefined ? String(body.displayName).trim() : current.display_name;
  const role = body.role !== undefined ? String(body.role).trim() : current.role;
  let status = current.status;
  if (body.status !== undefined && body.status !== null && body.status !== '') {
    status = Number(body.status) === 1 ? 1 : 0;
  }

  if (!displayName) throw new AppError('请填写姓名', 400);
  if (!ROLES.includes(role)) throw new AppError('角色无效', 400);

  // 不能停用自己
  if (status === 0 && Number(id) === Number(operatorId)) {
    throw new AppError('不能停用当前登录账号', 400);
  }

  // 不能把自己降到非管理员且没有其他管理员
  if (current.role === 'admin' && (role !== 'admin' || status === 0)) {
    const otherAdmins = db
      .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND status = 1 AND id != ?`)
      .get(Number(id)).cnt;
    if (!otherAdmins) {
      throw new AppError('至少保留一名可用的管理员', 400);
    }
  }

  db.prepare(
    `UPDATE users SET
       display_name = ?, role = ?, status = ?,
       updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(displayName, role, status, Number(id));

  return getUser(id);
}

export function resetPassword(id, body) {
  const password = String(body.password || '');
  if (!password || password.length < 6) throw new AppError('新密码至少 6 位', 400);

  const db = getDb();
  const current = db.prepare('SELECT id FROM users WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('用户不存在', 404);

  const hash = bcrypt.hashSync(password, 10);
  db.prepare(
    `UPDATE users SET password_hash = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(hash, Number(id));

  return true;
}

export function deleteUser(id, operatorId) {
  const userId = Number(id);
  const db = getDb();
  const current = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!current) throw new AppError('用户不存在', 404);

  if (userId === Number(operatorId)) {
    throw new AppError('不能删除当前登录账号', 400);
  }

  if (current.role === 'admin') {
    const otherAdmins = db
      .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND status = 1 AND id != ?`)
      .get(userId).cnt;
    if (!otherAdmins) {
      throw new AppError('至少保留一名可用的管理员', 400);
    }
  }

  db.exec('BEGIN');
  try {
    db.prepare('UPDATE inbound_orders SET operator_id = NULL WHERE operator_id = ?').run(userId);
    db.prepare('UPDATE outbound_orders SET operator_id = NULL WHERE operator_id = ?').run(userId);
    db.prepare('UPDATE adjust_orders SET operator_id = NULL WHERE operator_id = ?').run(userId);
    db.prepare('UPDATE stock_transactions SET operator_id = NULL WHERE operator_id = ?').run(userId);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return true;
}

/** 删除全部非管理员用户（保留系统管理员） */
export function deleteNonAdminUsers(operatorId) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, username, display_name, role FROM users WHERE role != 'admin' ORDER BY id ASC`
    )
    .all();

  const deleted = [];
  for (const row of rows) {
    deleteUser(row.id, operatorId);
    deleted.push({
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
    });
  }
  return { deleted, count: deleted.length };
}
