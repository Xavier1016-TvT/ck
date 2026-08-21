import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';

function mapSupplier(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    remark: row.remark || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listSuppliers(query = {}) {
  const q = String(query.q || '').trim();
  const where = ['1=1'];
  const params = [];
  if (q) {
    where.push('name LIKE ?');
    params.push(`%${q}%`);
  }
  if (query.status === '0' || query.status === 0) {
    where.push('status = 0');
  } else if (query.status === '1' || query.status === 1 || query.activeOnly) {
    where.push('status = 1');
  }
  const rows = getDb()
    .prepare(
      `SELECT * FROM suppliers WHERE ${where.join(' AND ')} ORDER BY name COLLATE NOCASE`
    )
    .all(...params);
  return { list: rows.map(mapSupplier) };
}

export function getSupplier(id) {
  const row = getDb().prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(id));
  if (!row) throw new AppError('供应商不存在', 404);
  return mapSupplier(row);
}

export function findOrCreateSupplier(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return null;
  const db = getDb();
  const existing = db.prepare('SELECT * FROM suppliers WHERE name = ?').get(trimmed);
  if (existing) return mapSupplier(existing);
  const result = db.prepare('INSERT INTO suppliers (name, status) VALUES (?, 1)').run(trimmed);
  return getSupplier(result.lastInsertRowid);
}

export function createSupplier(body) {
  const name = String(body.name || '').trim();
  if (!name) throw new AppError('请填写供应商名称', 400);
  const db = getDb();
  const dup = db.prepare('SELECT id FROM suppliers WHERE name = ?').get(name);
  if (dup) throw new AppError('供应商已存在', 400);
  const result = db
    .prepare('INSERT INTO suppliers (name, status, remark) VALUES (?, ?, ?)')
    .run(name, body.status === 0 ? 0 : 1, body.remark ? String(body.remark).trim() : null);
  return getSupplier(result.lastInsertRowid);
}

export function updateSupplier(id, body) {
  const current = getDb().prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('供应商不存在', 404);
  const name = body.name !== undefined ? String(body.name || '').trim() : current.name;
  if (!name) throw new AppError('请填写供应商名称', 400);
  const dup = getDb()
    .prepare('SELECT id FROM suppliers WHERE name = ? AND id != ?')
    .get(name, Number(id));
  if (dup) throw new AppError('供应商名称重复', 400);
  const status = body.status !== undefined ? (Number(body.status) === 0 ? 0 : 1) : current.status;
  const remark =
    body.remark !== undefined
      ? body.remark
        ? String(body.remark).trim()
        : null
      : current.remark;
  getDb()
    .prepare(
      `UPDATE suppliers SET name=?, status=?, remark=?, updated_at=datetime('now','localtime') WHERE id=?`
    )
    .run(name, status, remark, Number(id));
  return getSupplier(id);
}

export function lastInboundSupplier(materialId) {
  if (!materialId) return null;
  const row = getDb()
    .prepare(
      `SELECT ii.supplier_name, ii.brand
       FROM inbound_items ii
       JOIN inbound_orders io ON io.id = ii.inbound_order_id
       WHERE ii.material_id = ?
         AND io.status = 'confirmed'
         AND IFNULL(TRIM(ii.supplier_name), '') != ''
       ORDER BY io.confirmed_at DESC, ii.id DESC
       LIMIT 1`
    )
    .get(Number(materialId));
  if (!row) return { supplierName: null, brand: null };
  return {
    supplierName: row.supplier_name || null,
    brand: row.brand || null,
  };
}
