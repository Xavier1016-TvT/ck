import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import { applyStockChange, getInventoryQty } from './inventoryService.js';

const TYPE_LABEL = { purchase: '采购入', return: '退料入', other: '其他入' };

function mapOrder(row, items = []) {
  if (!row) return null;
  return {
    id: row.id,
    orderNo: row.order_no,
    inboundType: row.inbound_type,
    inboundTypeLabel: TYPE_LABEL[row.inbound_type] || row.inbound_type,
    supplierName: row.supplier_name,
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
      quantity: it.quantity,
      lotNo: it.lot_no,
      remark: it.remark,
      currentQty: it.current_qty,
    })),
  };
}

function loadItems(orderId) {
  return getDb()
    .prepare(
      `SELECT ii.*, m.material_code, m.material_name, m.spec, m.package,
              IFNULL(inv.quantity, 0) AS current_qty
       FROM inbound_items ii
       JOIN materials m ON m.id = ii.material_id
       LEFT JOIN inventory inv ON inv.material_id = m.id
       WHERE ii.inbound_order_id = ?
       ORDER BY ii.id ASC`
    )
    .all(Number(orderId));
}

function validateItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('请至少添加一条明细', 400);
  }
  const normalized = items.map((it, idx) => {
    const materialId = Number(it.materialId);
    const quantity = Number(it.quantity);
    if (!materialId) throw new AppError(`第 ${idx + 1} 行请选择物料`, 400);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError(`第 ${idx + 1} 行数量必须大于 0`, 400);
    }
    const mat = getDb().prepare('SELECT id, status FROM materials WHERE id = ?').get(materialId);
    if (!mat || mat.status !== 1) throw new AppError(`第 ${idx + 1} 行物料无效或已停用`, 400);
    return {
      materialId,
      quantity,
      lotNo: it.lotNo ? String(it.lotNo).trim() : null,
      remark: it.remark ? String(it.remark).trim() : null,
    };
  });
  return normalized;
}

export function listInbounds(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = [];
  const params = [];

  if (query.status) {
    where.push('o.status = ?');
    params.push(query.status);
  }
  if (query.inboundType) {
    where.push('o.inbound_type = ?');
    params.push(query.inboundType);
  }
  const q = String(query.q || '').trim();
  if (q) {
    where.push(`(o.order_no LIKE ? OR IFNULL(o.supplier_name,'') LIKE ?)`);
    params.push(`%${q}%`, `%${q}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db
    .prepare(`SELECT COUNT(*) AS cnt FROM inbound_orders o ${whereSql}`)
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT o.*, u.display_name AS operator_name,
              (SELECT COUNT(*) FROM inbound_items ii WHERE ii.inbound_order_id = o.id) AS item_count
       FROM inbound_orders o
       LEFT JOIN users u ON u.id = o.operator_id
       ${whereSql}
       ORDER BY o.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  return {
    list: rows.map((r) => ({
      ...mapOrder(r),
      itemCount: r.item_count,
    })),
    total,
    page,
    pageSize,
  };
}

export function getInbound(id) {
  const row = getDb()
    .prepare(
      `SELECT o.*, u.display_name AS operator_name
       FROM inbound_orders o
       LEFT JOIN users u ON u.id = o.operator_id
       WHERE o.id = ?`
    )
    .get(Number(id));
  if (!row) throw new AppError('入库单不存在', 404);
  return mapOrder(row, loadItems(id));
}

export function createInbound(body, operatorId) {
  const inboundType = body.inboundType || 'purchase';
  if (!['purchase', 'return', 'other'].includes(inboundType)) {
    throw new AppError('入库类型无效', 400);
  }
  const items = validateItems(body.items || []);
  const db = getDb();

  db.exec('BEGIN');
  try {
    const orderNo = nextBizNo('IN', 'IN', 3);
    const result = db
      .prepare(
        `INSERT INTO inbound_orders (
          order_no, inbound_type, supplier_name, warehouse_remark, status, operator_id
        ) VALUES (?, ?, ?, ?, 'draft', ?)`
      )
      .run(
        orderNo,
        inboundType,
        body.supplierName ? String(body.supplierName).trim() : null,
        body.warehouseRemark ? String(body.warehouseRemark).trim() : null,
        operatorId || null
      );
    const orderId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(
      `INSERT INTO inbound_items (inbound_order_id, material_id, quantity, lot_no, remark)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insertItem.run(orderId, it.materialId, it.quantity, it.lotNo, it.remark);
    }
    db.exec('COMMIT');
    return getInbound(orderId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateInbound(id, body) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM inbound_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('入库单不存在', 404);
  if (current.status !== 'draft') throw new AppError('仅草稿可编辑', 400);

  const inboundType = body.inboundType || current.inbound_type;
  if (!['purchase', 'return', 'other'].includes(inboundType)) {
    throw new AppError('入库类型无效', 400);
  }
  const items = validateItems(body.items || []);

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE inbound_orders SET
        inbound_type = ?, supplier_name = ?, warehouse_remark = ?,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      inboundType,
      body.supplierName != null ? String(body.supplierName).trim() : current.supplier_name,
      body.warehouseRemark != null
        ? String(body.warehouseRemark).trim()
        : current.warehouse_remark,
      Number(id)
    );
    db.prepare('DELETE FROM inbound_items WHERE inbound_order_id = ?').run(Number(id));
    const insertItem = db.prepare(
      `INSERT INTO inbound_items (inbound_order_id, material_id, quantity, lot_no, remark)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insertItem.run(Number(id), it.materialId, it.quantity, it.lotNo, it.remark);
    }
    db.exec('COMMIT');
    return getInbound(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function confirmInbound(id, operatorId) {
  const db = getDb();
  db.exec('BEGIN');
  try {
    const order = db.prepare('SELECT * FROM inbound_orders WHERE id = ?').get(Number(id));
    if (!order) throw new AppError('入库单不存在', 404);
    if (order.status !== 'draft') throw new AppError('单据已确认或不可确认', 400);
    const items = db
      .prepare('SELECT * FROM inbound_items WHERE inbound_order_id = ?')
      .all(Number(id));
    if (!items.length) throw new AppError('明细为空，无法确认', 400);

    for (const it of items) {
      applyStockChange({
        materialId: it.material_id,
        delta: it.quantity,
        txnType: 'inbound',
        refType: 'inbound_order',
        refId: order.id,
        refNo: order.order_no,
        operatorId,
        remark: it.remark,
      });
    }

    db.prepare(
      `UPDATE inbound_orders SET
        status = 'confirmed', operator_id = ?, confirmed_at = datetime('now', 'localtime'),
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(operatorId || null, Number(id));

    db.exec('COMMIT');
    return getInbound(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function deleteInbound(id) {
  const db = getDb();
  const order = db.prepare('SELECT * FROM inbound_orders WHERE id = ?').get(Number(id));
  if (!order) throw new AppError('入库单不存在', 404);
  if (order.status !== 'draft') throw new AppError('仅草稿可删除', 400);
  db.prepare('DELETE FROM inbound_items WHERE inbound_order_id = ?').run(Number(id));
  db.prepare('DELETE FROM inbound_orders WHERE id = ?').run(Number(id));
  return true;
}

export function previewQty(materialId) {
  return getInventoryQty(materialId);
}
