import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import {
  PRODUCT_CATEGORY_PCBA,
  resolveProductCodePrefix,
} from '../constants/products.js';
import { saveBase64File } from './uploadService.js';

function mapProduct(row, knowledge = null) {
  if (!row) return null;
  return {
    id: row.id,
    productCode: row.product_code,
    category: row.category,
    productName: row.product_name,
    model: row.model,
    spec: row.spec,
    package: row.package,
    unit: row.unit,
    brand: row.brand,
    materialId: row.material_id,
    materialCode: row.material_code || null,
    remark: row.remark,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    knowledge: knowledge
      ? {
          description: knowledge.description,
          datasheetPath: knowledge.datasheet_path,
          alternateParts: knowledge.alternate_parts,
          notes: knowledge.notes,
          applications: knowledge.applications,
          updatedAt: knowledge.updated_at,
        }
      : null,
  };
}

function loadKnowledge(productId) {
  return getDb()
    .prepare('SELECT * FROM product_knowledge WHERE product_id = ?')
    .get(Number(productId));
}

export function listProducts(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = ['1=1'];
  const params = [];
  const q = String(query.q || '').trim();
  if (q) {
    where.push(
      `(p.product_code LIKE ? OR p.product_name LIKE ? OR IFNULL(p.brand,'') LIKE ? OR IFNULL(p.remark,'') LIKE ?)`
    );
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (query.status !== undefined && query.status !== '') {
    where.push('p.status = ?');
    params.push(Number(query.status));
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const db = getDb();
  const total = db
    .prepare(`SELECT COUNT(*) AS cnt FROM products p ${whereSql}`)
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT p.*, m.material_code
       FROM products p
       LEFT JOIN materials m ON m.id = p.material_id
       ${whereSql}
       ORDER BY p.product_code ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);
  return {
    list: rows.map((r) => mapProduct(r)),
    total,
    page,
    pageSize,
  };
}

export function getProduct(id) {
  const row = getDb()
    .prepare(
      `SELECT p.*, m.material_code
       FROM products p
       LEFT JOIN materials m ON m.id = p.material_id
       WHERE p.id = ?`
    )
    .get(Number(id));
  if (!row) throw new AppError('产品不存在', 404);
  return mapProduct(row, loadKnowledge(id));
}

function validateBody(body, requireAll = true) {
  const productCode = String(body.productCode || '').trim();
  const productName = String(body.productName || '').trim();
  if (requireAll || body.productCode !== undefined) {
    if (!productCode) throw new AppError('产品编码不能为空', 400);
  }
  if (requireAll || body.productName !== undefined) {
    if (!productName) throw new AppError('产品名称不能为空', 400);
  }
  let materialId = null;
  if (body.materialId != null && String(body.materialId).trim() !== '') {
    materialId = Number(body.materialId);
    if (!Number.isFinite(materialId)) throw new AppError('关联物料 ID 无效', 400);
    const mat = getDb().prepare('SELECT id FROM materials WHERE id = ?').get(materialId);
    if (!mat) throw new AppError('关联物料不存在', 400);
  }
  const categoryRaw =
    body.category !== undefined && body.category !== null && String(body.category).trim() !== ''
      ? String(body.category).trim()
      : PRODUCT_CATEGORY_PCBA;
  return {
    productCode,
    productName,
    category: categoryRaw,
    model: body.model ? String(body.model).trim() : null,
    spec: body.spec ? String(body.spec).trim() : null,
    package: body.package ? String(body.package).trim() : null,
    unit: body.unit ? String(body.unit).trim() : 'PCS',
    brand: body.brand ? String(body.brand).trim() : null,
    materialId,
    remark: body.remark ? String(body.remark).trim() : null,
  };
}

/**
 * 产品编码建议：沿用原 PCBA 物料规则 A + 1 + 4位流水 → A10001
 */
export function suggestProductCode(body = {}) {
  const category = body.category
    ? String(body.category).trim()
    : PRODUCT_CATEGORY_PCBA;
  const prefix = resolveProductCodePrefix(category);
  const serial = nextProductSerial(prefix);
  const productCode = `${prefix}${String(serial).padStart(4, '0')}`;
  return {
    productCode,
    category: category || PRODUCT_CATEGORY_PCBA,
    prefix,
    serial,
    rule: 'PCBA：大类A+子类1+4位流水',
    example: 'A10001',
  };
}

function nextProductSerial(prefix) {
  const db = getDb();
  const like = `${String(prefix).replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
  const productRows = db
    .prepare(`SELECT product_code AS code FROM products WHERE product_code LIKE ? ESCAPE '\\'`)
    .all(like);
  const materialRows = db
    .prepare(`SELECT material_code AS code FROM materials WHERE material_code LIKE ? ESCAPE '\\'`)
    .all(like);
  let max = 0;
  const re = new RegExp(
    `^${String(prefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`,
    'i'
  );
  for (const row of [...productRows, ...materialRows]) {
    const m = String(row.code || '').match(re);
    if (!m) continue;
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max + 1;
}

/**
 * 为产品建立/复用库存物料（同编码、分类成品 PCBA），贴回成品可入库
 */
function ensureProductStockMaterial(data, { existingMaterialId = null } = {}) {
  const db = getDb();
  if (existingMaterialId) {
    const mat = db.prepare('SELECT id FROM materials WHERE id = ?').get(Number(existingMaterialId));
    if (mat) return Number(mat.id);
  }

  const code = String(data.productCode).trim();
  const existing = db
    .prepare('SELECT id FROM materials WHERE UPPER(material_code) = UPPER(?)')
    .get(code);
  if (existing) {
    db.prepare(
      `UPDATE materials SET
         material_name = ?,
         manufacturer = COALESCE(?, manufacturer),
         unit = ?,
         category = 'pcba',
         subcategory = '已贴片',
         updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(data.productName, data.brand, data.unit || 'PCS', existing.id);
    return Number(existing.id);
  }

  const result = db
    .prepare(
      `INSERT INTO materials (
         material_code, material_name, spec, package, category, subcategory,
         unit, manufacturer, mpn, min_stock, remark, status
       ) VALUES (?, ?, ?, ?, 'pcba', '已贴片', ?, ?, NULL, 0, ?, 1)`
    )
    .run(
      code,
      data.productName,
      data.productName,
      'PCBA',
      data.unit || 'PCS',
      data.brand || null,
      data.remark ? `产品库存：${data.remark}` : '产品成品库存物料'
    );
  const materialId = Number(result.lastInsertRowid);
  db.prepare(`INSERT INTO inventory (material_id, quantity) VALUES (?, 0)`).run(materialId);
  db.prepare(
    `INSERT INTO material_knowledge (material_id, description, alternate_parts, notes, applications)
     VALUES (?, '', '', '', '')`
  ).run(materialId);
  return materialId;
}

export function createProduct(body) {
  const data = validateBody(body, true);
  const db = getDb();
  const exists = db
    .prepare('SELECT id FROM products WHERE product_code = ?')
    .get(data.productCode);
  if (exists) throw new AppError('产品编码已存在', 400);

  db.exec('BEGIN');
  try {
    const materialId = ensureProductStockMaterial(data, {
      existingMaterialId: data.materialId,
    });
    const result = db
      .prepare(
        `INSERT INTO products (
          product_code, category, product_name, model, spec, package, unit, brand, material_id, remark
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.productCode,
        data.category,
        data.productName,
        data.model,
        data.spec,
        data.package,
        data.unit,
        data.brand,
        materialId,
        data.remark
      );
    const id = Number(result.lastInsertRowid);
    db.prepare(
      `INSERT INTO product_knowledge (product_id, description, alternate_parts, notes, applications)
       VALUES (?, '', '', '', '')`
    ).run(id);
    db.exec('COMMIT');
    return getProduct(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateProduct(id, body) {
  const current = getDb().prepare('SELECT * FROM products WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('产品不存在', 404);
  const data = validateBody(
    {
      productCode: body.productCode ?? current.product_code,
      productName: body.productName ?? current.product_name,
      category: body.category !== undefined ? body.category : current.category,
      model: body.model !== undefined ? body.model : current.model,
      spec: body.spec !== undefined ? body.spec : current.spec,
      package: body.package !== undefined ? body.package : current.package,
      unit: body.unit !== undefined ? body.unit : current.unit,
      brand: body.brand !== undefined ? body.brand : current.brand,
      materialId: body.materialId !== undefined ? body.materialId : current.material_id,
      remark: body.remark !== undefined ? body.remark : current.remark,
    },
    true
  );
  const dup = getDb()
    .prepare('SELECT id FROM products WHERE product_code = ? AND id != ?')
    .get(data.productCode, Number(id));
  if (dup) throw new AppError('产品编码已存在', 400);

  const db = getDb();
  db.exec('BEGIN');
  try {
    const materialId = ensureProductStockMaterial(data, {
      existingMaterialId: data.materialId || current.material_id,
    });
    // 编码变更时同步库存物料编码
    if (
      materialId &&
      String(data.productCode).toUpperCase() !== String(current.product_code).toUpperCase()
    ) {
      const codeTaken = db
        .prepare(
          'SELECT id FROM materials WHERE UPPER(material_code) = UPPER(?) AND id != ?'
        )
        .get(data.productCode, materialId);
      if (codeTaken) throw new AppError('库存物料编码已被占用，无法改产品编码', 400);
      db.prepare(
        `UPDATE materials SET material_code = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(data.productCode, materialId);
    }

    db.prepare(
      `UPDATE products SET
        product_code=?, category=?, product_name=?, model=?, spec=?, package=?,
        unit=?, brand=?, material_id=?, remark=?,
        updated_at=datetime('now','localtime')
       WHERE id=?`
    ).run(
      data.productCode,
      data.category,
      data.productName,
      data.model,
      data.spec,
      data.package,
      data.unit,
      data.brand,
      materialId,
      data.remark,
      Number(id)
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getProduct(id);
}

export function updateKnowledge(id, body = {}) {
  const current = getDb().prepare('SELECT id FROM products WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('产品不存在', 404);

  let datasheetPath = body.datasheetPath;
  if (body.datasheetBase64) {
    datasheetPath = saveBase64File(
      'datasheet',
      body.datasheetFileName || 'datasheet.pdf',
      body.datasheetBase64
    );
  }

  const kn = loadKnowledge(id);
  if (!kn) {
    getDb()
      .prepare(
        `INSERT INTO product_knowledge (
          product_id, description, datasheet_path, alternate_parts, notes, applications
        ) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        Number(id),
        body.description || '',
        datasheetPath || null,
        body.alternateParts || '',
        body.notes || '',
        body.applications || ''
      );
  } else {
    getDb()
      .prepare(
        `UPDATE product_knowledge SET
          description = ?,
          datasheet_path = ?,
          alternate_parts = ?,
          notes = ?,
          applications = ?,
          updated_at = datetime('now','localtime')
         WHERE product_id = ?`
      )
      .run(
        body.description !== undefined ? body.description : kn.description,
        datasheetPath !== undefined ? datasheetPath : kn.datasheet_path,
        body.alternateParts !== undefined ? body.alternateParts : kn.alternate_parts,
        body.notes !== undefined ? body.notes : kn.notes,
        body.applications !== undefined ? body.applications : kn.applications,
        Number(id)
      );
  }
  return getProduct(id);
}

export function deleteProduct(id) {
  const db = getDb();
  const row = db.prepare('SELECT id FROM products WHERE id = ?').get(Number(id));
  if (!row) throw new AppError('产品不存在', 404);
  const used = db
    .prepare('SELECT id FROM work_orders WHERE product_id = ? LIMIT 1')
    .get(Number(id));
  if (used) throw new AppError('产品已关联生产单，不能删除', 400);
  const bom = db.prepare('SELECT id FROM boms WHERE product_id = ? LIMIT 1').get(Number(id));
  if (bom) throw new AppError('产品已关联 BOM，请先处理 BOM', 400);
  db.prepare('DELETE FROM products WHERE id = ?').run(Number(id));
  return { id: Number(id) };
}
