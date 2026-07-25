import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import { applyStockChange, getInventoryQty } from './inventoryService.js';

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
      materialCode: it.material_code,
      materialName: it.material_name,
      spec: it.spec,
      package: it.package,
      bookQuantity: it.book_quantity,
      actualQuantity: it.actual_quantity,
      diffQuantity: Number(it.actual_quantity) - Number(it.book_quantity),
      remark: it.remark,
      currentQty: it.current_qty,
    })),
  };
}

function loadItems(orderId) {
  return getDb()
    .prepare(
      `SELECT ai.*, m.material_code, m.material_name, m.spec, m.package,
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
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('请至少添加一条明细', 400);
  }
  return items.map((it, idx) => {
    const materialId = Number(it.materialId);
    if (!materialId) throw new AppError(`第 ${idx + 1} 行请选择物料`, 400);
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
    where.push(`(o.order_no LIKE ? OR IFNULL(o.reason,'') LIKE ?)`);
    params.push(`%${q}%`, `%${q}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db
    .prepare(`SELECT COUNT(*) AS cnt FROM adjust_orders o ${whereSql}`)
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT o.*, u.display_name AS operator_name,
              (SELECT COUNT(*) FROM adjust_items ai WHERE ai.adjust_order_id = o.id) AS item_count
       FROM adjust_orders o
       LEFT JOIN users u ON u.id = o.operator_id
       ${whereSql}
       ORDER BY o.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  return {
    list: rows.map((r) => ({ ...mapOrder(r), itemCount: r.item_count })),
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
      `INSERT INTO adjust_items (adjust_order_id, material_id, book_quantity, actual_quantity, remark)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insertItem.run(orderId, it.materialId, it.bookQuantity, it.actualQuantity, it.remark);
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
      `INSERT INTO adjust_items (adjust_order_id, material_id, book_quantity, actual_quantity, remark)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insertItem.run(Number(id), it.materialId, it.bookQuantity, it.actualQuantity, it.remark);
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

    for (const it of items) {
      const diff = Number(it.actual_quantity) - Number(it.book_quantity);
      if (diff === 0) continue;
      // 若实盘小于账面，等同出库，禁止结果为负由 applyStockChange 拦截
      applyStockChange({
        materialId: it.material_id,
        delta: diff,
        txnType: 'adjust',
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
