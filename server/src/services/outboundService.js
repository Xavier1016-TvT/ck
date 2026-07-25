import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import { applyStockChange, getInventoryQty } from './inventoryService.js';

const TYPE_LABEL = { production: '生产领料', scrap: '报废', other: '其他出' };

function mapOrder(row, items = []) {
  if (!row) return null;
  return {
    id: row.id,
    orderNo: row.order_no,
    outboundType: row.outbound_type,
    outboundTypeLabel: TYPE_LABEL[row.outbound_type] || row.outbound_type,
    department: row.department,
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
      `SELECT oi.*, m.material_code, m.material_name, m.spec, m.package,
              IFNULL(inv.quantity, 0) AS current_qty
       FROM outbound_items oi
       JOIN materials m ON m.id = oi.material_id
       LEFT JOIN inventory inv ON inv.material_id = m.id
       WHERE oi.outbound_order_id = ?
       ORDER BY oi.id ASC`
    )
    .all(Number(orderId));
}

function validateItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('请至少添加一条明细', 400);
  }
  return items.map((it, idx) => {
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
}

export function listOutbounds(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = [];
  const params = [];

  if (query.status) {
    where.push('o.status = ?');
    params.push(query.status);
  }
  if (query.outboundType) {
    where.push('o.outbound_type = ?');
    params.push(query.outboundType);
  }
  const q = String(query.q || '').trim();
  if (q) {
    where.push(`(o.order_no LIKE ? OR IFNULL(o.department,'') LIKE ?)`);
    params.push(`%${q}%`, `%${q}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db
    .prepare(`SELECT COUNT(*) AS cnt FROM outbound_orders o ${whereSql}`)
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT o.*, u.display_name AS operator_name,
              (SELECT COUNT(*) FROM outbound_items oi WHERE oi.outbound_order_id = o.id) AS item_count
       FROM outbound_orders o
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

export function getOutbound(id) {
  const row = getDb()
    .prepare(
      `SELECT o.*, u.display_name AS operator_name
       FROM outbound_orders o
       LEFT JOIN users u ON u.id = o.operator_id
       WHERE o.id = ?`
    )
    .get(Number(id));
  if (!row) throw new AppError('出库单不存在', 404);
  return mapOrder(row, loadItems(id));
}

export function createOutbound(body, operatorId) {
  const outboundType = body.outboundType || 'production';
  if (!['production', 'scrap', 'other'].includes(outboundType)) {
    throw new AppError('出库类型无效', 400);
  }
  const items = validateItems(body.items || []);
  const db = getDb();

  db.exec('BEGIN');
  try {
    const orderNo = nextBizNo('OUT', 'OUT', 3);
    const result = db
      .prepare(
        `INSERT INTO outbound_orders (
          order_no, outbound_type, department, warehouse_remark, status, operator_id
        ) VALUES (?, ?, ?, ?, 'draft', ?)`
      )
      .run(
        orderNo,
        outboundType,
        body.department ? String(body.department).trim() : null,
        body.warehouseRemark ? String(body.warehouseRemark).trim() : null,
        operatorId || null
      );
    const orderId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(
      `INSERT INTO outbound_items (outbound_order_id, material_id, quantity, lot_no, remark)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insertItem.run(orderId, it.materialId, it.quantity, it.lotNo, it.remark);
    }
    db.exec('COMMIT');
    return getOutbound(orderId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateOutbound(id, body) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM outbound_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('出库单不存在', 404);
  if (current.status !== 'draft') throw new AppError('仅草稿可编辑', 400);

  const outboundType = body.outboundType || current.outbound_type;
  if (!['production', 'scrap', 'other'].includes(outboundType)) {
    throw new AppError('出库类型无效', 400);
  }
  const items = validateItems(body.items || []);

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE outbound_orders SET
        outbound_type = ?, department = ?, warehouse_remark = ?,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      outboundType,
      body.department != null ? String(body.department).trim() : current.department,
      body.warehouseRemark != null
        ? String(body.warehouseRemark).trim()
        : current.warehouse_remark,
      Number(id)
    );
    db.prepare('DELETE FROM outbound_items WHERE outbound_order_id = ?').run(Number(id));
    const insertItem = db.prepare(
      `INSERT INTO outbound_items (outbound_order_id, material_id, quantity, lot_no, remark)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insertItem.run(Number(id), it.materialId, it.quantity, it.lotNo, it.remark);
    }
    db.exec('COMMIT');
    return getOutbound(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function confirmOutbound(id, operatorId) {
  const db = getDb();
  db.exec('BEGIN');
  try {
    const order = db.prepare('SELECT * FROM outbound_orders WHERE id = ?').get(Number(id));
    if (!order) throw new AppError('出库单不存在', 404);
    if (order.status !== 'draft') throw new AppError('单据已确认或不可确认', 400);
    const items = db
      .prepare('SELECT * FROM outbound_items WHERE outbound_order_id = ?')
      .all(Number(id));
    if (!items.length) throw new AppError('明细为空，无法确认', 400);

    // 先汇总校验，避免部分成功
    for (const it of items) {
      const qty = getInventoryQty(it.material_id);
      if (qty < it.quantity) {
        const mat = db
          .prepare('SELECT material_code FROM materials WHERE id = ?')
          .get(it.material_id);
        throw new AppError(
          `库存不足：${mat?.material_code || it.material_id} 当前 ${qty}，出库 ${it.quantity}`,
          400
        );
      }
    }

    for (const it of items) {
      applyStockChange({
        materialId: it.material_id,
        delta: -it.quantity,
        txnType: 'outbound',
        refType: 'outbound_order',
        refId: order.id,
        refNo: order.order_no,
        operatorId,
        remark: it.remark,
      });
    }

    db.prepare(
      `UPDATE outbound_orders SET
        status = 'confirmed', operator_id = ?, confirmed_at = datetime('now', 'localtime'),
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(operatorId || null, Number(id));

    db.exec('COMMIT');
    return getOutbound(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function deleteOutbound(id) {
  const db = getDb();
  const order = db.prepare('SELECT * FROM outbound_orders WHERE id = ?').get(Number(id));
  if (!order) throw new AppError('出库单不存在', 404);
  if (order.status !== 'draft') throw new AppError('仅草稿可删除', 400);
  db.prepare('DELETE FROM outbound_items WHERE outbound_order_id = ?').run(Number(id));
  db.prepare('DELETE FROM outbound_orders WHERE id = ?').run(Number(id));
  return true;
}
