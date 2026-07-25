import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import {
  getCategoryLabel,
  isValidCategory,
  isValidSubcategory,
} from '../constants/categories.js';

function mapMaterial(row) {
  if (!row) return null;
  return {
    id: row.id,
    materialCode: row.material_code,
    materialName: row.material_name,
    spec: row.spec,
    category: row.category,
    categoryLabel: getCategoryLabel(row.category),
    subcategory: row.subcategory,
    unit: row.unit,
    manufacturer: row.manufacturer,
    mpn: row.mpn,
    minStock: row.min_stock,
    remark: row.remark,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizePayload(body, { partial = false } = {}) {
  const data = {};

  if (!partial || body.materialCode !== undefined) {
    data.material_code = String(body.materialCode || '').trim();
  }
  if (!partial || body.materialName !== undefined) {
    data.material_name = String(body.materialName || '').trim();
  }
  if (!partial || body.spec !== undefined) {
    data.spec = body.spec != null ? String(body.spec).trim() : null;
  }
  if (!partial || body.category !== undefined) {
    data.category = body.category;
  }
  if (!partial || body.subcategory !== undefined) {
    data.subcategory = body.subcategory != null && body.subcategory !== ''
      ? String(body.subcategory).trim()
      : null;
  }
  if (!partial || body.unit !== undefined) {
    data.unit = String(body.unit || 'PCS').trim() || 'PCS';
  }
  if (!partial || body.manufacturer !== undefined) {
    data.manufacturer = body.manufacturer != null ? String(body.manufacturer).trim() : null;
  }
  if (!partial || body.mpn !== undefined) {
    data.mpn = body.mpn != null ? String(body.mpn).trim() : null;
  }
  if (!partial || body.minStock !== undefined) {
    data.min_stock = Number(body.minStock ?? 0);
  }
  if (!partial || body.remark !== undefined) {
    data.remark = body.remark != null ? String(body.remark).trim() : null;
  }

  return data;
}

function validateMaterialData(data, { requireAll = true } = {}) {
  if (requireAll || data.material_code !== undefined) {
    if (!data.material_code) throw new AppError('料号不能为空', 400);
    if (data.material_code.length > 64) throw new AppError('料号过长', 400);
  }
  if (requireAll || data.material_name !== undefined) {
    if (!data.material_name) throw new AppError('物料名称不能为空', 400);
  }
  if (requireAll || data.category !== undefined) {
    if (!isValidCategory(data.category)) {
      throw new AppError('物料分类无效', 400);
    }
  }
  if (data.category !== undefined || data.subcategory !== undefined) {
    const category = data.category;
    const subcategory = data.subcategory;
    if (category && subcategory && !isValidSubcategory(category, subcategory)) {
      throw new AppError('子分类与主分类不匹配', 400);
    }
  }
  if (data.min_stock !== undefined) {
    if (Number.isNaN(data.min_stock) || data.min_stock < 0) {
      throw new AppError('安全库存必须为不小于 0 的数字', 400);
    }
  }
}

export function listMaterials(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;

  const where = [];
  const params = [];

  if (query.code) {
    where.push('material_code LIKE ?');
    params.push(`%${String(query.code).trim()}%`);
  }
  if (query.name) {
    where.push('material_name LIKE ?');
    params.push(`%${String(query.name).trim()}%`);
  }
  if (query.category) {
    where.push('category = ?');
    params.push(query.category);
  }
  if (query.status !== undefined && query.status !== '' && query.status !== null) {
    where.push('status = ?');
    params.push(Number(query.status));
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();

  const total = db
    .prepare(`SELECT COUNT(*) AS cnt FROM materials ${whereSql}`)
    .get(...params).cnt;

  const rows = db
    .prepare(
      `SELECT * FROM materials ${whereSql}
       ORDER BY updated_at DESC, id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  return {
    list: rows.map(mapMaterial),
    total,
    page,
    pageSize,
  };
}

export function getMaterialById(id) {
  const row = getDb()
    .prepare('SELECT * FROM materials WHERE id = ?')
    .get(Number(id));
  if (!row) throw new AppError('物料不存在', 404);
  return mapMaterial(row);
}

export function createMaterial(body) {
  const data = normalizePayload(body, { partial: false });
  validateMaterialData(data, { requireAll: true });

  const db = getDb();
  const exists = db
    .prepare('SELECT id FROM materials WHERE material_code = ?')
    .get(data.material_code);
  if (exists) throw new AppError('料号已存在', 400);

  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `INSERT INTO materials (
          material_code, material_name, spec, category, subcategory,
          unit, manufacturer, mpn, min_stock, remark, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        data.material_code,
        data.material_name,
        data.spec,
        data.category,
        data.subcategory,
        data.unit,
        data.manufacturer,
        data.mpn,
        data.min_stock,
        data.remark
      );

    const materialId = Number(result.lastInsertRowid);
    db.prepare(
      `INSERT INTO inventory (material_id, quantity) VALUES (?, 0)`
    ).run(materialId);

    db.exec('COMMIT');
    return getMaterialById(materialId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateMaterial(id, body) {
  const current = getDb()
    .prepare('SELECT * FROM materials WHERE id = ?')
    .get(Number(id));
  if (!current) throw new AppError('物料不存在', 404);

  const data = normalizePayload(body, { partial: true });
  const merged = {
    material_code: data.material_code ?? current.material_code,
    material_name: data.material_name ?? current.material_name,
    spec: data.spec !== undefined ? data.spec : current.spec,
    category: data.category ?? current.category,
    subcategory: data.subcategory !== undefined ? data.subcategory : current.subcategory,
    unit: data.unit ?? current.unit,
    manufacturer: data.manufacturer !== undefined ? data.manufacturer : current.manufacturer,
    mpn: data.mpn !== undefined ? data.mpn : current.mpn,
    min_stock: data.min_stock !== undefined ? data.min_stock : current.min_stock,
    remark: data.remark !== undefined ? data.remark : current.remark,
  };
  validateMaterialData(merged, { requireAll: true });

  if (merged.material_code !== current.material_code) {
    const exists = getDb()
      .prepare('SELECT id FROM materials WHERE material_code = ? AND id != ?')
      .get(merged.material_code, Number(id));
    if (exists) throw new AppError('料号已存在', 400);
  }

  getDb()
    .prepare(
      `UPDATE materials SET
        material_code = ?, material_name = ?, spec = ?, category = ?, subcategory = ?,
        unit = ?, manufacturer = ?, mpn = ?, min_stock = ?, remark = ?,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    )
    .run(
      merged.material_code,
      merged.material_name,
      merged.spec,
      merged.category,
      merged.subcategory,
      merged.unit,
      merged.manufacturer,
      merged.mpn,
      merged.min_stock,
      merged.remark,
      Number(id)
    );

  return getMaterialById(id);
}

export function updateMaterialStatus(id, status) {
  const statusNum = Number(status);
  if (![0, 1].includes(statusNum)) {
    throw new AppError('状态值无效', 400);
  }

  const current = getDb()
    .prepare('SELECT id FROM materials WHERE id = ?')
    .get(Number(id));
  if (!current) throw new AppError('物料不存在', 404);

  getDb()
    .prepare(
      `UPDATE materials SET status = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    )
    .run(statusNum, Number(id));

  return getMaterialById(id);
}
