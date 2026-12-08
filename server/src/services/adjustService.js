import { historicalCode, findMaterialByCode } from './materialCorrectionService.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import { applyAdjustDiff, getInventoryQty } from './inventoryService.js';

const TYPE_LABEL = { inventory_check: '盘点', manual: '手工调整' };

function mapOrder(row, items = []) {
  if (!row) return null;
  return {
    id: row.id,
    orderNo: row.order_no,
    adjustType: row.adjust_type,
    adjustTypeLabel: TYPE_LABEL[row.adjust_type] || row.adjust_type,
    reason: row.reason,
    warehouseRemark: row.warehouse_remark,
    status: row.status,
    operatorId: row.operator_id,
    operatorName: row.operator_name || null,
    confirmedAt: row.confirmed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: items.map((it) => ({
      id: it.id,
      materialId: it.material_id,
      materialCode: historicalCode(getDb(), 'adjust_items', it.id, it.material_code),
    currentMaterialCode: it.material_code,
      materialName: it.material_name,
      spec: it.spec,
      package: it.package,
      brand: it.manufacturer || it.brand || null,
      bookQuantity: it.book_quantity,
      actualQuantity: it.actual_quantity,
      diffQuantity: Number(it.actual_quantity) - Number(it.book_quantity),
      locationRemark: it.location_remark,
      remark: it.remark,
      currentQty: it.current_qty,
    })),
  };
}

function loadItems(orderId) {
  return getDb()
    .prepare(
      `SELECT ai.*, m.material_code, m.material_name, m.spec, m.package, m.manufacturer,
              IFNULL(inv.quantity, 0) AS current_qty
       FROM adjust_items ai
       JOIN materials m ON m.id = ai.material_id
       LEFT JOIN inventory inv ON inv.material_id = m.id
       WHERE ai.adjust_order_id = ?
       ORDER BY ai.id ASC`
    )
    .all(Number(orderId));
}

function validateItems(items) {
  const seen = new Set();
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('请至少添加一条明细', 400);
  }
  return items.map((it, idx) => {
    const materialId = Number(it.materialId);
    if (!materialId) throw new AppError(`第 ${idx + 1} 行请选择物料`, 400);
    if (seen.has(materialId)) throw new AppError(`第 ${idx + 1} 行物料重复`, 400);
    seen.add(materialId);
    if (it.actualQuantity == null || String(it.actualQuantity).trim() === '') {
      throw new AppError(`第 ${idx + 1} 行请填写实盘数量`, 400);
    }
    const actualQuantity = Number(it.actualQuantity);
    if (!Number.isFinite(actualQuantity) || actualQuantity < 0) {
      throw new AppError(`第 ${idx + 1} 行实盘数量不能为负`, 400);
    }
    const mat = getDb().prepare('SELECT id, status FROM materials WHERE id = ?').get(materialId);
    if (!mat || mat.status !== 1) throw new AppError(`第 ${idx + 1} 行物料无效或已停用`, 400);
    const bookQuantity =
      it.bookQuantity !== undefined && it.bookQuantity !== null && it.bookQuantity !== ''
        ? Number(it.bookQuantity)
        : getInventoryQty(materialId);
    if (!Number.isFinite(bookQuantity) || bookQuantity < 0) {
      throw new AppError(`第 ${idx + 1} 行账面数量无效`, 400);
    }
    return {
      materialId,
      bookQuantity,
      actualQuantity,
      locationRemark: it.locationRemark ? String(it.locationRemark).trim() : null,
      remark: it.remark ? String(it.remark).trim() : null,
    };
  });
}

export function listAdjusts(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = [];
  const params = [];

  if (query.status) {
    where.push('o.status = ?');
    params.push(query.status);
  }
  if (query.adjustType) {
    where.push('o.adjust_type = ?');
    params.push(query.adjustType);
  }
  const q = String(query.q || '').trim();
  if (q) {
    where.push(
      `(
        IFNULL(o.reason,'') LIKE ?
        OR IFNULL(o.warehouse_remark,'') LIKE ?
        OR EXISTS (
          SELECT 1 FROM adjust_items ai2
          JOIN materials m2 ON m2.id = ai2.material_id
          WHERE ai2.adjust_order_id = o.id
            AND (
              m2.material_code LIKE ?
              OR m2.material_name LIKE ?
              OR IFNULL(m2.spec,'') LIKE ?
              OR IFNULL(m2.package,'') LIKE ?
              OR IFNULL(ai2.location_remark,'') LIKE ?
              OR IFNULL(ai2.remark,'') LIKE ?
            )
        )
      )`
    );
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db
    .prepare(`SELECT COUNT(*) AS cnt FROM adjust_orders o ${whereSql}`)
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT o.id AS order_id, o.order_no, o.status, o.adjust_type, o.reason, o.created_at,
              o.warehouse_remark,
              cnt.item_count,
              ai.id AS item_id, ai.book_quantity, ai.actual_quantity, ai.location_remark, ai.remark,
              m.material_code, m.material_name, m.spec, m.package
       FROM adjust_orders o
       LEFT JOIN (
         SELECT adjust_order_id, COUNT(*) AS item_count
         FROM adjust_items
         GROUP BY adjust_order_id
       ) cnt ON cnt.adjust_order_id = o.id
       LEFT JOIN adjust_items ai
         ON ai.adjust_order_id = o.id AND IFNULL(cnt.item_count, 0) = 1
       LEFT JOIN materials m ON m.id = ai.material_id
       ${whereSql}
       ORDER BY o.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  return {
    list: rows.map((r) => {
      const itemCount = Number(r.item_count || 0);
      const single = itemCount === 1;
      return {
        id: r.order_id,
        itemId: single ? r.item_id : null,
        itemCount,
        orderNo: r.order_no,
        status: r.status,
        adjustType: r.adjust_type,
        adjustTypeLabel: TYPE_LABEL[r.adjust_type] || r.adjust_type,
        reason: r.reason,
        materialCode: single ? historicalCode(getDb(), 'adjust_items', r.item_id, r.material_code) : null,
        currentMaterialCode: single ? r.material_code : null,
        materialName: single ? r.material_name : null,
        spec: single ? r.spec : null,
        package: single ? r.package : null,
        bookQuantity: single ? r.book_quantity : null,
        actualQuantity: single ? r.actual_quantity : null,
        diffQuantity: single
          ? Number(r.actual_quantity) - Number(r.book_quantity)
          : null,
        locationRemark: single ? r.location_remark || r.warehouse_remark : r.warehouse_remark,
        remark: single ? r.remark : null,
        warehouseRemark: r.warehouse_remark,
        createdAt: r.created_at,
      };
    }),
    total,
    page,
    pageSize,
  };
}

export function getAdjust(id) {
  const row = getDb()
    .prepare(
      `SELECT o.*, u.display_name AS operator_name
       FROM adjust_orders o
       LEFT JOIN users u ON u.id = o.operator_id
       WHERE o.id = ?`
    )
    .get(Number(id));
  if (!row) throw new AppError('调整单不存在', 404);
  return mapOrder(row, loadItems(id));
}

export function createAdjust(body, operatorId) {
  const adjustType = body.adjustType || 'inventory_check';
  if (!['inventory_check', 'manual'].includes(adjustType)) {
    throw new AppError('调整类型无效', 400);
  }
  const items = validateItems(body.items || []);
  const db = getDb();

  db.exec('BEGIN');
  try {
    const orderNo = nextBizNo('ADJ', 'ADJ', 3);
    const result = db
      .prepare(
        `INSERT INTO adjust_orders (
          order_no, adjust_type, reason, warehouse_remark, status, operator_id
        ) VALUES (?, ?, ?, ?, 'draft', ?)`
      )
      .run(
        orderNo,
        adjustType,
        body.reason ? String(body.reason).trim() : null,
        body.warehouseRemark ? String(body.warehouseRemark).trim() : null,
        operatorId || null
      );
    const orderId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(
      `INSERT INTO adjust_items (
         adjust_order_id, material_id, book_quantity, actual_quantity, location_remark, remark
       ) VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insertItem.run(
        orderId,
        it.materialId,
        it.bookQuantity,
        it.actualQuantity,
        it.locationRemark,
        it.remark
      );
    }
    db.exec('COMMIT');
    return getAdjust(orderId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateAdjust(id, body) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM adjust_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('调整单不存在', 404);
  if (current.status !== 'draft') throw new AppError('仅草稿可编辑', 400);

  const adjustType = body.adjustType || current.adjust_type;
  if (!['inventory_check', 'manual'].includes(adjustType)) {
    throw new AppError('调整类型无效', 400);
  }
  const items = validateItems(body.items || []);

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE adjust_orders SET
        adjust_type = ?, reason = ?, warehouse_remark = ?,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      adjustType,
      body.reason != null ? String(body.reason).trim() : current.reason,
      body.warehouseRemark != null
        ? String(body.warehouseRemark).trim()
        : current.warehouse_remark,
      Number(id)
    );
    db.prepare('DELETE FROM adjust_items WHERE adjust_order_id = ?').run(Number(id));
    const insertItem = db.prepare(
      `INSERT INTO adjust_items (
         adjust_order_id, material_id, book_quantity, actual_quantity, location_remark, remark
       ) VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insertItem.run(
        Number(id),
        it.materialId,
        it.bookQuantity,
        it.actualQuantity,
        it.locationRemark,
        it.remark
      );
    }
    db.exec('COMMIT');
    return getAdjust(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function confirmAdjust(id, operatorId) {
  const db = getDb();
  db.exec('BEGIN');
  try {
    const order = db.prepare('SELECT * FROM adjust_orders WHERE id = ?').get(Number(id));
    if (!order) throw new AppError('调整单不存在', 404);
    if (order.status !== 'draft') throw new AppError('单据已确认或不可确认', 400);
    const items = db
      .prepare('SELECT * FROM adjust_items WHERE adjust_order_id = ?')
      .all(Number(id));
    if (!items.length) throw new AppError('明细为空，无法确认', 400);

    const seen = new Set();
    for (const item of items) {
      if (seen.has(item.material_id)) throw new AppError('盘点明细包含重复物料，请修正后确认', 400);
      seen.add(item.material_id);
      if (item.actual_quantity == null || !Number.isFinite(item.actual_quantity) || item.actual_quantity < 0) {
        throw new AppError('盘点明细存在未填写或无效的实盘数量', 400);
      }
      if (getInventoryQty(item.material_id) !== item.book_quantity) {
        throw new AppError(`物料 #${item.material_id} 的账面库存已变化，请重新核对账面和实盘数量`, 409);
      }
    }

    for (const it of items) {
      const diff = Number(it.actual_quantity) - Number(it.book_quantity);
      if (diff === 0) continue;
      applyAdjustDiff({
        materialId: it.material_id,
        diff,
        refType: 'adjust_order',
        refId: order.id,
        refNo: order.order_no,
        operatorId,
        remark: it.remark || order.reason,
      });
    }

    db.prepare(
      `UPDATE adjust_orders SET
        status = 'confirmed', operator_id = ?, confirmed_at = datetime('now', 'localtime'),
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(operatorId || null, Number(id));

    db.exec('COMMIT');
    return getAdjust(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function deleteAdjust(id) {
  const db = getDb();
  const order = db.prepare('SELECT * FROM adjust_orders WHERE id = ?').get(Number(id));
  if (!order) throw new AppError('调整单不存在', 404);
  if (order.status !== 'draft') throw new AppError('仅草稿可删除', 400);
  db.prepare('DELETE FROM adjust_items WHERE adjust_order_id = ?').run(Number(id));
  db.prepare('DELETE FROM adjust_orders WHERE id = ?').run(Number(id));
  return true;
}

/**
 * 表格导入盘点：数量=实盘；账面取当前库存（期初多为 0）
 * rows: [{ materialCode, quantity(actual), spec?, package?, recipient?, remark? }]
 */
export function importAdjust(body, operatorId) {
  const rows = Array.isArray(body?.items) ? body.items : [];
  if (!rows.length) throw new AppError('没有可导入的数据', 400);

  const db = getDb();
  const resolved = [];
  const failed = [];

  rows.forEach((row, idx) => {
    const code = String(row.materialCode || row.material_code || '').trim();
    // 数量列即实盘；也兼容 actualQuantity
    const rawActual =
      row.actualQuantity !== undefined && row.actualQuantity !== null && row.actualQuantity !== ''
        ? row.actualQuantity
        : row.quantity;
    const actual = rawActual == null || String(rawActual).trim() === '' ? NaN : Number(rawActual);

    if (!code) {
      failed.push({ line: idx + 1, materialCode: code, message: '编码为空' });
      return;
    }
    if (!Number.isFinite(actual) || actual < 0) {
      failed.push({ line: idx + 1, materialCode: code, message: '实盘数量无效' });
      return;
    }
    const mat = findMaterialByCode(db, code);
    if (!mat) {
      failed.push({ line: idx + 1, materialCode: code, message: '物料档案中不存在该编码' });
      return;
    }
    if (mat.status !== 1) {
      failed.push({ line: idx + 1, materialCode: code, message: '物料已停用' });
      return;
    }

    const tipSpec = row.spec != null ? String(row.spec).trim() : '';
    const tipPkg = row.package != null ? String(row.package).trim() : '';
    if (tipSpec && mat.spec && tipSpec !== String(mat.spec).trim()) {
      failed.push({
        line: idx + 1,
        materialCode: code,
        message: `规格不一致（表：${tipSpec}，档案：${mat.spec}）`,
      });
      return;
    }
    if (tipPkg && mat.package && tipPkg !== String(mat.package).trim()) {
      failed.push({
        line: idx + 1,
        materialCode: code,
        message: `封装不一致（表：${tipPkg}，档案：${mat.package}）`,
      });
      return;
    }

    const book = getInventoryQty(mat.id);
    const recipient = row.recipient ? String(row.recipient).trim() : '';
    const remarkParts = [row.remark ? String(row.remark).trim() : '', recipient ? `领用:${recipient}` : ''].filter(
      Boolean
    );
    const locationRemark =
      (row.locationRemark ? String(row.locationRemark).trim() : '') ||
      (row.location ? String(row.location).trim() : '') ||
      null;

    resolved.push({
      materialId: mat.id,
      bookQuantity: book,
      actualQuantity: actual,
      locationRemark,
      remark: remarkParts.length ? remarkParts.join('；') : null,
    });
  });

  if (!resolved.length) {
    throw new AppError(
      `没有有效明细可导入${failed[0] ? `（如 ${failed[0].materialCode}: ${failed[0].message}）` : ''}`,
      400
    );
  }

  const locSet = [...new Set(resolved.map((it) => it.locationRemark).filter(Boolean))];
  const order = createAdjust(
    {
      adjustType: body.adjustType || 'inventory_check',
      reason: body.reason || '表格导入盘点',
      warehouseRemark:
        (body.warehouseRemark ? String(body.warehouseRemark).trim() : '') ||
        (locSet.length === 1 ? locSet[0] : '') ||
        '表格导入',
      items: resolved,
    },
    operatorId
  );

  const confirmed = confirmAdjust(order.id, operatorId);
  return {
    order: confirmed,
    imported: resolved.length,
    failed,
  };
}
