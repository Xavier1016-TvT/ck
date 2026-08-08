import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import {
  getCategoryLabel,
  isValidCategory,
  isValidSubcategory,
  resolveCategoryCode,
} from '../constants/categories.js';

function mapMaterial(row) {
  if (!row) return null;
  return {
    id: row.id,
    materialCode: row.material_code,
    materialName: row.material_name,
    spec: row.spec,
    package: row.package ?? null,
    category: row.category,
    categoryLabel: getCategoryLabel(row.category),
    subcategory: row.subcategory,
    brand: row.manufacturer ?? null,
    remark: row.remark,
    unit: row.unit,
    minStock: row.min_stock,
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
  if (!partial || body.package !== undefined) {
    data.package = body.package != null ? String(body.package).trim() : null;
  }
  if (!partial || body.category !== undefined) {
    data.category = resolveCategoryCode(body.category);
  }
  if (!partial || body.subcategory !== undefined) {
    data.subcategory =
      body.subcategory != null && body.subcategory !== ''
        ? String(body.subcategory).trim()
        : null;
  }
  // 品牌：兼容 brand / manufacturer
  if (!partial || body.brand !== undefined || body.manufacturer !== undefined) {
    const brand = body.brand !== undefined ? body.brand : body.manufacturer;
    data.manufacturer = brand != null && brand !== '' ? String(brand).trim() : null;
  }
  if (!partial || body.remark !== undefined) {
    data.remark = body.remark != null ? String(body.remark).trim() : null;
  }

  // 内部默认值（界面不展示）
  if (!partial) {
    data.unit = 'PCS';
    data.mpn = null;
    data.min_stock = 0;
  }

  return data;
}

function validateMaterialData(data, { requireAll = true } = {}) {
  if (requireAll || data.material_code !== undefined) {
    if (!data.material_code) throw new AppError('编码不能为空', 400);
    if (data.material_code.length > 64) throw new AppError('编码过长', 400);
  }
  if (requireAll || data.material_name !== undefined) {
    if (!data.material_name) throw new AppError('名称不能为空', 400);
  }
  if (requireAll || data.category !== undefined) {
    if (!isValidCategory(data.category)) {
      throw new AppError('分类无效', 400);
    }
  }
  if (data.category !== undefined || data.subcategory !== undefined) {
    const category = data.category;
    const subcategory = data.subcategory;
    if (category && subcategory && !isValidSubcategory(category, subcategory)) {
      throw new AppError('子分类与分类不匹配', 400);
    }
  }
}

export function listMaterials(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;

  const where = [];
  const params = [];

  const keyword = String(query.q || query.keyword || '').trim();
  if (keyword) {
    where.push(
      `(material_code LIKE ? OR material_name LIKE ? OR IFNULL(spec,'') LIKE ? OR IFNULL(package,'') LIKE ?)`
    );
    const like = `%${keyword}%`;
    params.push(like, like, like, like);
  }
  if (query.category) {
    where.push('category = ?');
    params.push(resolveCategoryCode(query.category));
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
  if (exists) throw new AppError('编码已存在', 400);

  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `INSERT INTO materials (
          material_code, material_name, spec, package, category, subcategory,
          unit, manufacturer, mpn, min_stock, remark, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        data.material_code,
        data.material_name,
        data.spec ?? null,
        data.package ?? null,
        data.category,
        data.subcategory ?? null,
        data.unit || 'PCS',
        data.manufacturer ?? null,
        data.mpn ?? null,
        data.min_stock ?? 0,
        data.remark ?? null
      );

    const materialId = Number(result.lastInsertRowid);
    db.prepare(`INSERT INTO inventory (material_id, quantity) VALUES (?, 0)`).run(materialId);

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
    package: data.package !== undefined ? data.package : current.package,
    category: data.category ?? current.category,
    subcategory: data.subcategory !== undefined ? data.subcategory : current.subcategory,
    unit: current.unit || 'PCS',
    manufacturer: data.manufacturer !== undefined ? data.manufacturer : current.manufacturer,
    mpn: current.mpn,
    min_stock: current.min_stock ?? 0,
    remark: data.remark !== undefined ? data.remark : current.remark,
  };
  validateMaterialData(merged, { requireAll: true });

  if (merged.material_code !== current.material_code) {
    const exists = getDb()
      .prepare('SELECT id FROM materials WHERE material_code = ? AND id != ?')
      .get(merged.material_code, Number(id));
    if (exists) throw new AppError('编码已存在', 400);
  }

  getDb()
    .prepare(
      `UPDATE materials SET
        material_code = ?, material_name = ?, spec = ?, package = ?, category = ?, subcategory = ?,
        unit = ?, manufacturer = ?, mpn = ?, min_stock = ?, remark = ?,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    )
    .run(
      merged.material_code,
      merged.material_name,
      merged.spec,
      merged.package,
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

/**
 * 删除物料档案（导入/手工新建均可）
 * 有库存、批次或业务单据引用时不允许删
 */
export function deleteMaterial(id) {
  const db = getDb();
  const mid = Number(id);
  const current = db.prepare('SELECT id, material_code FROM materials WHERE id = ?').get(mid);
  if (!current) throw new AppError('物料不存在', 404);

  const qty = Number(
    db.prepare('SELECT IFNULL(quantity, 0) AS q FROM inventory WHERE material_id = ?').get(mid)
      ?.q || 0
  );
  if (qty > 0) {
    throw new AppError(`物料 ${current.material_code} 仍有库存 ${qty}，不能删除`, 400);
  }

  const batchCnt = Number(
    db.prepare('SELECT COUNT(*) AS c FROM inventory_batches WHERE material_id = ?').get(mid).c
  );
  if (batchCnt > 0) {
    throw new AppError(`物料 ${current.material_code} 仍有批次记录，不能删除`, 400);
  }

  const inboundCnt = Number(
    db.prepare('SELECT COUNT(*) AS c FROM inbound_items WHERE material_id = ?').get(mid).c
  );
  const outboundCnt = Number(
    db.prepare('SELECT COUNT(*) AS c FROM outbound_items WHERE material_id = ?').get(mid).c
  );
  const adjustCnt = Number(
    db.prepare('SELECT COUNT(*) AS c FROM adjust_items WHERE material_id = ?').get(mid).c
  );
  if (inboundCnt + outboundCnt + adjustCnt > 0) {
    throw new AppError(
      `物料 ${current.material_code} 已有入出库/盘点单据，不能删除（可改停用）`,
      400
    );
  }

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM inventory WHERE material_id = ?').run(mid);
    db.prepare('DELETE FROM materials WHERE id = ?').run(mid);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { id: mid, materialCode: current.material_code };
}

/**
 * 批量导入编码
 * 已存在编码跳过；返回统计
 */
export function importMaterials(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('没有可导入的数据', 400);
  }

  const result = {
    total: items.length,
    created: 0,
    skipped: 0,
    updated: 0,
    failed: [],
  };

  const db = getDb();
  const findStmt = db.prepare(
    `SELECT id, material_name, spec, package, subcategory, manufacturer, remark
     FROM materials WHERE material_code = ?`
  );
  const insertMaterial = db.prepare(
    `INSERT INTO materials (
      material_code, material_name, spec, package, category, subcategory,
      unit, manufacturer, mpn, min_stock, remark, status
    ) VALUES (?, ?, ?, ?, ?, ?, 'PCS', ?, NULL, 0, ?, 1)`
  );
  const insertInventory = db.prepare(
    `INSERT INTO inventory (material_id, quantity) VALUES (?, 0)`
  );
  const patchEmpty = db.prepare(
    `UPDATE materials SET
      material_name = CASE WHEN IFNULL(TRIM(material_name),'') = '' THEN ? ELSE material_name END,
      spec = CASE WHEN IFNULL(TRIM(spec),'') = '' THEN ? ELSE spec END,
      package = CASE WHEN IFNULL(TRIM(package),'') = '' THEN ? ELSE package END,
      subcategory = CASE WHEN IFNULL(TRIM(subcategory),'') = '' THEN ? ELSE subcategory END,
      manufacturer = CASE WHEN IFNULL(TRIM(manufacturer),'') = '' THEN ? ELSE manufacturer END,
      remark = CASE WHEN IFNULL(TRIM(remark),'') = '' THEN ? ELSE remark END,
      updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  );

  db.exec('BEGIN');
  try {
    for (let i = 0; i < items.length; i += 1) {
      const row = items[i] || {};
      const line = i + 1;
      try {
        const data = normalizePayload(row, { partial: false });
        validateMaterialData(data, { requireAll: true });

        const existing = findStmt.get(data.material_code);
        if (existing) {
          const beforeEmpty =
            !existing.spec ||
            !String(existing.spec).trim() ||
            !existing.package ||
            !String(existing.package).trim() ||
            !existing.manufacturer ||
            !String(existing.manufacturer).trim();
          const hasFill =
            (data.spec && String(data.spec).trim()) ||
            (data.package && String(data.package).trim()) ||
            (data.manufacturer && String(data.manufacturer).trim()) ||
            (data.subcategory && String(data.subcategory).trim()) ||
            (data.remark && String(data.remark).trim());

          if (beforeEmpty && hasFill) {
            patchEmpty.run(
              data.material_name || existing.material_name,
              data.spec ?? null,
              data.package ?? null,
              data.subcategory ?? null,
              data.manufacturer ?? null,
              data.remark ?? null,
              existing.id
            );
            result.updated += 1;
          } else {
            result.skipped += 1;
          }
          continue;
        }

        const inserted = insertMaterial.run(
          data.material_code,
          data.material_name,
          data.spec ?? null,
          data.package ?? null,
          data.category,
          data.subcategory ?? null,
          data.manufacturer ?? null,
          data.remark ?? null
        );
        insertInventory.run(Number(inserted.lastInsertRowid));
        result.created += 1;
      } catch (err) {
        result.failed.push({
          line,
          materialCode: row.materialCode || row.material_code || '',
          message: err.message || '导入失败',
        });
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return result;
}
