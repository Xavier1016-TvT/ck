import { findMaterialByCode, currentCode } from './materialCorrectionService.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { PRODUCT_KIND } from '../constants/products.js';
import { isDnpBomLine } from '../constants/bomDnp.js';
import {
  finalizeMatchedItems,
  previewBomMatch,
  previewStockMatch,
  saveAliasesForItems,
  upsertMaterialAlias,
} from './bomMatchService.js';
import { saveBase64File } from './uploadService.js';

export { previewBomMatch, previewStockMatch, upsertMaterialAlias, finalizeMatchedItems, saveAliasesForItems };

function mapBom(row, items = null) {
  if (!row) return null;
  return {
    id: row.id,
    bomName: row.bom_name,
    version: row.version,
    productId: row.product_id,
    productCode: row.product_code || null,
    productName: row.product_name || null,
    sourceFilePath: row.source_file_path,
    sourceFileName: row.source_file_name,
    status: row.status,
    remark: row.remark,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    itemCount: row.item_count != null ? row.item_count : items ? items.length : 0,
    unmatchedCount: row.unmatched_count != null ? row.unmatched_count : 0,
    items: items
      ? items.map((it) => ({
          id: it.id,
          lineNo: it.line_no,
          materialId: it.material_id,
          materialCode: it.material_code,
          currentMaterialCode: currentCode(getDb(), it.material_id, it.material_code),
          materialName: it.material_name,
          spec: it.spec,
          package: it.package,
          quantity: it.quantity,
          designator: it.designator,
          remark: it.remark,
          matchStatus: it.match_status,
          dnp: Number(it.dnp) === 1,
        }))
      : undefined,
  };
}

function loadItems(bomId) {
  return getDb()
    .prepare(
      `SELECT bi.*, m.material_name, m.spec, m.package
       FROM bom_items bi
       LEFT JOIN materials m ON m.id = bi.material_id
       WHERE bi.bom_id = ?
       ORDER BY bi.line_no ASC, bi.id ASC`
    )
    .all(Number(bomId));
}

function resolveItems(rawItems) {
  if (!Array.isArray(rawItems) || !rawItems.length) {
    throw new AppError('BOM 明细不能为空', 400);
  }
  const db = getDb();
  return rawItems.map((it, idx) => {
    if (isDnpBomLine(it)) {
      return {
        lineNo: Number(it.lineNo) || idx + 1,
        materialId: null,
        materialCode: 'NC',
        quantity: Number(it.quantity) > 0 ? Number(it.quantity) : 1,
        designator: it.designator ? String(it.designator).trim() : null,
        remark: it.remark ? String(it.remark).trim() : '不贴',
        matchStatus: 'matched',
        dnp: 1,
      };
    }
    const materialCode = String(it.materialCode || '').trim().toUpperCase();
    const quantity = Number(it.quantity);
    if (!materialCode) throw new AppError(`第 ${idx + 1} 行料号不能为空`, 400);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError(`第 ${idx + 1} 行用量必须大于 0`, 400);
    }
    const mat = findMaterialByCode(db, materialCode);
    return {
      lineNo: Number(it.lineNo) || idx + 1,
      materialId: mat ? mat.id : null,
      materialCode: mat ? mat.material_code : materialCode,
      quantity,
      designator: it.designator ? String(it.designator).trim() : null,
      remark: it.remark ? String(it.remark).trim() : null,
      matchStatus: mat ? 'matched' : 'unmatched',
      dnp: 0,
    };
  });
}

export function listBoms(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = ['1=1'];
  const params = [];
  const q = String(query.q || '').trim();
  if (q) {
    where.push(
      `(b.bom_name LIKE ? OR IFNULL(p.product_code,'') LIKE ? OR IFNULL(p.product_name,'') LIKE ?)`
    );
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (query.productId) {
    where.push('b.product_id = ?');
    params.push(Number(query.productId));
  }
  if (query.unbound === '1' || query.unbound === 'true') {
    where.push('b.product_id IS NULL');
  }
  if (query.status) {
    where.push('b.status = ?');
    params.push(query.status);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const db = getDb();
  const total = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM boms b
       LEFT JOIN products p ON p.id = b.product_id
       ${whereSql}`
    )
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT b.*, p.product_code, p.product_name,
              (SELECT COUNT(*) FROM bom_items i WHERE i.bom_id = b.id) AS item_count,
              (SELECT COUNT(*) FROM bom_items i WHERE i.bom_id = b.id AND i.match_status='unmatched' AND IFNULL(i.dnp,0)=0) AS unmatched_count
       FROM boms b
       LEFT JOIN products p ON p.id = b.product_id
       ${whereSql}
       ORDER BY b.updated_at DESC, b.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);
  return { list: rows.map((r) => mapBom(r)), total, page, pageSize };
}

export function getBom(id) {
  const row = getDb()
    .prepare(
      `SELECT b.*, p.product_code, p.product_name
       FROM boms b
       LEFT JOIN products p ON p.id = b.product_id
       WHERE b.id = ?`
    )
    .get(Number(id));
  if (!row) throw new AppError('BOM 不存在', 404);
  return mapBom(row, loadItems(id));
}

function bumpBomVersion(version) {
  const v = String(version || 'V1').trim() || 'V1';
  const m = v.match(/^(.*?)(\d+)$/);
  if (m) return `${m[1]}${Number(m[2]) + 1}`;
  return `${v}-2`;
}

function insertBomRecord(db, data) {
  const result = db
    .prepare(
      `INSERT INTO boms (
        bom_name, version, product_id, source_file_path, source_file_name, status, remark, created_by
      ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
    )
    .run(
      data.bomName,
      data.version,
      data.productId,
      data.sourceFilePath,
      data.sourceFileName,
      data.remark,
      data.userId || null
    );
  const bomId = Number(result.lastInsertRowid);
  const insert = db.prepare(
    `INSERT INTO bom_items (
       bom_id, line_no, material_id, material_code, quantity, designator, remark, match_status, dnp
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const it of data.items) {
    insert.run(
      bomId,
      it.lineNo,
      it.materialId,
      it.materialCode,
      it.quantity,
      it.designator,
      it.remark,
      it.matchStatus,
      Number(it.dnp) === 1 ? 1 : 0
    );
  }
  if (data.confirmedMatch) {
    saveAliasesForItems(data.items);
  }
  return bomId;
}

function assertAssemblyProduct(productId) {
  if (!productId) return;
  const p = getDb().prepare('SELECT id, kind, product_name FROM products WHERE id = ?').get(Number(productId));
  if (!p) throw new AppError('关联产品不存在', 400);
  if ((p.kind || PRODUCT_KIND.assembly) === PRODUCT_KIND.project) {
    throw new AppError('BOM 只能挂在单板或半成品上，不能挂项目', 400);
  }
}

export function createBom(body, userId) {
  const bomName = String(body.bomName || '').trim();
  if (!bomName) throw new AppError('BOM 名称不能为空', 400);
  const version = String(body.version || 'V1').trim() || 'V1';
  let productId = body.productId != null && body.productId !== '' ? Number(body.productId) : null;
  if (productId) {
    assertAssemblyProduct(productId);
  }
  const confirmedMatch = !!body.confirmedMatch;
  const items = confirmedMatch
    ? finalizeMatchedItems(body.items || [])
    : resolveItems(body.items || []);
  let sourceFilePath = null;
  if (body.sourceFileBase64) {
    sourceFilePath = saveBase64File(
      'bom',
      body.sourceFileName || 'bom.xlsx',
      body.sourceFileBase64
    );
  }

  const db = getDb();
  db.exec('BEGIN');
  try {
    const bomId = insertBomRecord(db, {
      bomName,
      version,
      productId,
      sourceFilePath,
      sourceFileName: body.sourceFileName ? String(body.sourceFileName).trim() : null,
      remark: body.remark ? String(body.remark).trim() : null,
      userId,
      items,
      confirmedMatch,
    });
    db.exec('COMMIT');
    return getBom(bomId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** 重新导入：归档当前 BOM，另存一份（已开生产单仍用旧快照） */
export function reimportBom(id, body, userId) {
  const current = getDb().prepare('SELECT * FROM boms WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('BOM 不存在', 404);
  if (!Array.isArray(body.items) || !body.items.length) {
    throw new AppError('BOM 明细不能为空', 400);
  }

  const bomName = String(body.bomName || current.bom_name).trim();
  if (!bomName) throw new AppError('BOM 名称不能为空', 400);
  const version = String(body.version || '').trim() || bumpBomVersion(current.version);
  let productId =
    body.productId !== undefined
      ? body.productId === null || body.productId === ''
        ? null
        : Number(body.productId)
      : current.product_id;
  if (productId) assertAssemblyProduct(productId);

  const confirmedMatch = !!body.confirmedMatch;
  const items = confirmedMatch
    ? finalizeMatchedItems(body.items)
    : resolveItems(body.items);

  let sourceFilePath = current.source_file_path;
  let sourceFileName = current.source_file_name;
  if (body.sourceFileBase64) {
    sourceFilePath = saveBase64File(
      'bom',
      body.sourceFileName || current.source_file_name || 'bom.xlsx',
      body.sourceFileBase64
    );
    sourceFileName = body.sourceFileName
      ? String(body.sourceFileName).trim()
      : current.source_file_name;
  }

  const db = getDb();
  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE boms SET status='archived', updated_at=datetime('now','localtime') WHERE id=?`
    ).run(Number(id));
    const bomId = insertBomRecord(db, {
      bomName,
      version,
      productId,
      sourceFilePath,
      sourceFileName,
      remark:
        body.remark !== undefined
          ? String(body.remark || '').trim() || null
          : current.remark,
      userId,
      items,
      confirmedMatch,
    });
    db.exec('COMMIT');
    return getBom(bomId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateBomMeta(id, body) {
  const current = getDb().prepare('SELECT * FROM boms WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('BOM 不存在', 404);
  let productId =
    body.productId !== undefined
      ? body.productId === null || body.productId === ''
        ? null
        : Number(body.productId)
      : current.product_id;
  if (productId) assertAssemblyProduct(productId);
  getDb()
    .prepare(
      `UPDATE boms SET
        bom_name = ?, version = ?, product_id = ?, status = ?, remark = ?,
        updated_at = datetime('now','localtime')
       WHERE id = ?`
    )
    .run(
      body.bomName != null ? String(body.bomName).trim() : current.bom_name,
      body.version != null ? String(body.version).trim() : current.version,
      productId,
      body.status || current.status,
      body.remark !== undefined ? String(body.remark || '').trim() : current.remark,
      Number(id)
    );
  return getBom(id);
}

export function deleteBom(id) {
  const db = getDb();
  const row = db.prepare('SELECT id FROM boms WHERE id = ?').get(Number(id));
  if (!row) throw new AppError('BOM 不存在', 404);
  const used = db.prepare('SELECT id FROM work_orders WHERE bom_id = ? LIMIT 1').get(Number(id));
  if (used) throw new AppError('BOM 已关联生产单，不能删除', 400);
  const usedItem = db.prepare('SELECT id FROM work_order_items WHERE bom_id = ? LIMIT 1').get(Number(id));
  if (usedItem) throw new AppError('BOM 已用于生产单板，不能删除', 400);
  db.prepare('DELETE FROM boms WHERE id = ?').run(Number(id));
  return { id: Number(id) };
}
