import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import * as inboundService from './inboundService.js';
import { computeMatch } from './workOrderService.js';

const STATUS_LABEL = {
  pending: '待采购',
  ordering: '采购中',
  done: '采购完成',
};

function loadItems(orderId) {
  return getDb()
    .prepare(
      `SELECT pi.*, m.material_code, m.material_name, m.spec, m.package
       FROM purchase_items pi
       JOIN materials m ON m.id = pi.material_id
       WHERE pi.purchase_order_id = ?
       ORDER BY pi.id`
    )
    .all(Number(orderId));
}

function mapOrder(row, items = []) {
  if (!row) return null;
  return {
    id: row.id,
    orderNo: row.order_no,
    supplierName: row.supplier_name,
    orderDate: row.order_date,
    expectDate: row.expect_date,
    status: row.status,
    statusLabel: STATUS_LABEL[row.status] || row.status,
    sourceType: row.source_type,
    workOrderId: row.work_order_id,
    workOrderNo: row.work_order_no || null,
    remark: row.remark,
    inboundOrderId: row.inbound_order_id,
    createdBy: row.created_by,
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
      unitPrice: it.unit_price,
      remark: it.remark,
    })),
  };
}

function getRow(id) {
  return getDb()
    .prepare(
      `SELECT po.*, wo.order_no AS work_order_no
       FROM purchase_orders po
       LEFT JOIN work_orders wo ON wo.id = po.work_order_id
       WHERE po.id = ?`
    )
    .get(Number(id));
}

export function getPurchase(id) {
  const row = getRow(id);
  if (!row) throw new AppError('采购单不存在', 404);
  return mapOrder(row, loadItems(id));
}

export function listPurchases(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = ['1=1'];
  const params = [];
  if (query.status) {
    where.push('po.status = ?');
    params.push(query.status);
  }
  const q = String(query.q || '').trim();
  if (q) {
    where.push(
      `(po.order_no LIKE ? OR IFNULL(po.supplier_name,'') LIKE ? OR IFNULL(wo.order_no,'') LIKE ?)`
    );
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const db = getDb();
  const total = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM purchase_orders po
       LEFT JOIN work_orders wo ON wo.id = po.work_order_id
       ${whereSql}`
    )
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT po.*, wo.order_no AS work_order_no
       FROM purchase_orders po
       LEFT JOIN work_orders wo ON wo.id = po.work_order_id
       ${whereSql}
       ORDER BY po.created_at DESC, po.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);
  return {
    list: rows.map((r) => mapOrder(r, [])),
    total,
    page,
    pageSize,
  };
}

function validateItems(items) {
  if (!Array.isArray(items) || !items.length) throw new AppError('请添加采购明细', 400);
  const db = getDb();
  return items.map((it, idx) => {
    const materialId = Number(it.materialId);
    const quantity = Number(it.quantity);
    if (!materialId) throw new AppError(`第 ${idx + 1} 行请选择物料`, 400);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError(`第 ${idx + 1} 行数量必须大于 0`, 400);
    }
    const mat = db.prepare('SELECT id FROM materials WHERE id = ? AND status=1').get(materialId);
    if (!mat) throw new AppError(`第 ${idx + 1} 行物料无效`, 400);
    return {
      materialId,
      quantity,
      unitPrice:
        it.unitPrice === undefined || it.unitPrice === null || it.unitPrice === ''
          ? null
          : Number(it.unitPrice),
      remark: it.remark ? String(it.remark).trim() : null,
    };
  });
}

export function createPurchase(body, userId) {
  const items = validateItems(body.items || []);
  const db = getDb();
  let workOrderId =
    body.workOrderId != null && body.workOrderId !== '' ? Number(body.workOrderId) : null;
  if (workOrderId) {
    const wo = db.prepare('SELECT id FROM work_orders WHERE id = ?').get(workOrderId);
    if (!wo) throw new AppError('关联生产单不存在', 400);
  }
  db.exec('BEGIN');
  try {
    const orderNo = nextBizNo('PO', 'PO', 3);
    const result = db
      .prepare(
        `INSERT INTO purchase_orders (
          order_no, supplier_name, order_date, expect_date, status, source_type,
          work_order_id, remark, created_by
        ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`
      )
      .run(
        orderNo,
        body.supplierName ? String(body.supplierName).trim() : null,
        body.orderDate || null,
        body.expectDate || null,
        body.sourceType === 'shortage' ? 'shortage' : 'manual',
        workOrderId,
        body.remark ? String(body.remark).trim() : null,
        userId || null
      );
    const id = Number(result.lastInsertRowid);
    const insert = db.prepare(
      `INSERT INTO purchase_items (purchase_order_id, material_id, quantity, unit_price, remark)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insert.run(id, it.materialId, it.quantity, it.unitPrice, it.remark);
    }
    db.exec('COMMIT');
    return getPurchase(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** 从生产单缺料生成采购单 */
export function createFromShortage(workOrderId, body = {}, userId) {
  const match = computeMatch(workOrderId);
  const shortage = match.lines.filter((l) => l.materialId && l.shortageQty > 0);
  if (!shortage.length) throw new AppError('当前无缺料可采购', 400);
  return createPurchase(
    {
      supplierName: body.supplierName,
      orderDate: body.orderDate || new Date().toISOString().slice(0, 10),
      expectDate: body.expectDate,
      sourceType: 'shortage',
      workOrderId,
      remark: body.remark || `生产缺料 ${match.materialReady}`,
      items: shortage.map((l) => ({
        materialId: l.materialId,
        quantity: l.shortageQty,
        remark: l.materialCode,
      })),
    },
    userId
  );
}

export function updatePurchase(id, body) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('采购单不存在', 404);
  if (current.status === 'done') throw new AppError('采购已完成，不可编辑', 400);

  const items = body.items ? validateItems(body.items) : null;
  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE purchase_orders SET
        supplier_name = ?, order_date = ?, expect_date = ?, remark = ?,
        updated_at = datetime('now','localtime')
       WHERE id = ?`
    ).run(
      body.supplierName !== undefined
        ? body.supplierName
          ? String(body.supplierName).trim()
          : null
        : current.supplier_name,
      body.orderDate !== undefined ? body.orderDate || null : current.order_date,
      body.expectDate !== undefined ? body.expectDate || null : current.expect_date,
      body.remark !== undefined
        ? body.remark
          ? String(body.remark).trim()
          : null
        : current.remark,
      Number(id)
    );
    if (items) {
      db.prepare('DELETE FROM purchase_items WHERE purchase_order_id = ?').run(Number(id));
      const insert = db.prepare(
        `INSERT INTO purchase_items (purchase_order_id, material_id, quantity, unit_price, remark)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const it of items) {
        insert.run(Number(id), it.materialId, it.quantity, it.unitPrice, it.remark);
      }
    }
    db.exec('COMMIT');
    return getPurchase(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function setPurchaseStatus(id, status) {
  if (!['pending', 'ordering', 'done'].includes(status)) {
    throw new AppError('状态无效', 400);
  }
  const db = getDb();
  const current = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('采购单不存在', 404);
  if (current.status === 'done' && status !== 'done') {
    throw new AppError('已完成不可回退', 400);
  }
  if (status === 'done') {
    throw new AppError('请使用「确认收货」完成采购', 400);
  }
  db.prepare(
    `UPDATE purchase_orders SET status=?, updated_at=datetime('now','localtime') WHERE id=?`
  ).run(status, Number(id));
  return getPurchase(id);
}

/** 采购完成：生成并确认入库，状态变 done */
export function receivePurchase(id, userId) {
  const order = getPurchase(id);
  if (order.status === 'done') throw new AppError('采购已完成', 400);
  if (!order.items.length) throw new AppError('无明细', 400);

  const inbound = inboundService.createInbound(
    {
      inboundType: 'purchase',
      warehouseRemark: `采购收货 ${order.orderNo}`,
      items: order.items.map((it) => ({
        materialId: it.materialId,
        quantity: it.quantity,
        supplierName: order.supplierName,
        remark: it.remark || order.orderNo,
      })),
    },
    userId
  );
  inboundService.confirmInbound(inbound.id, userId);

  getDb()
    .prepare(
      `UPDATE purchase_orders SET
        status='done', inbound_order_id=?, updated_at=datetime('now','localtime')
       WHERE id=?`
    )
    .run(inbound.id, Number(id));
  return getPurchase(id);
}

/** 采购中数量汇总（采购待入库） */
export function listPurchasePending(query = {}) {
  const q = String(query.q || '').trim();
  const params = [];
  let filter = '';
  if (q) {
    filter = ` AND (m.material_code LIKE ? OR m.material_name LIKE ? OR IFNULL(m.spec,'') LIKE ?)`;
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  const rows = getDb()
    .prepare(
      `SELECT m.id AS material_id, m.material_code, m.material_name, m.spec, m.package, m.unit,
              SUM(pi.quantity) AS pending_qty,
              IFNULL(inv.quantity, 0) AS stock_qty
       FROM purchase_items pi
       JOIN purchase_orders po ON po.id = pi.purchase_order_id
       JOIN materials m ON m.id = pi.material_id
       LEFT JOIN inventory inv ON inv.material_id = m.id
       WHERE po.status = 'ordering' ${filter}
       GROUP BY m.id
       ORDER BY m.material_code`
    )
    .all(...params);
  return {
    list: rows.map((r) => ({
      materialId: r.material_id,
      materialCode: r.material_code,
      materialName: r.material_name,
      spec: r.spec,
      package: r.package,
      unit: r.unit,
      pendingQty: r.pending_qty,
      stockQty: r.stock_qty,
      type: 'purchase',
      typeLabel: '采购待入库',
    })),
  };
}
