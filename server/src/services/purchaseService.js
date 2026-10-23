import { historicalCode } from './materialCorrectionService.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import * as inboundService from './inboundService.js';
import * as supplierService from './supplierService.js';

const STATUS_LABEL = {
  pending: '待采购',
  ordering: '采购中',
  partial: '部分到货',
  done: '采购完成',
  cancelled: '已取消',
};

const SOURCE_KIND_LABEL = {
  production: '生产缺料',
  stock: '备货',
  other: '其他',
};

const RECEIPT_STATUS_LABEL = {
  draft: '待入库',
  confirmed: '已入库',
  direct: '直发已到',
};

function qty(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pos(v) {
  return Math.max(0, qty(v));
}

function normalizeShipTo(v) {
  const s = String(v || '').trim();
  return s || null;
}

function isWarehouseShipTo(v) {
  const s = String(v || '').trim();
  return !s || s === '仓库' || s === '公司仓库' || s === '本公司';
}

function shipToLabel(v) {
  return isWarehouseShipTo(v) ? '公司仓库' : String(v).trim();
}

function lineAmount(quantity, unitPrice) {
  if (unitPrice === undefined || unitPrice === null || unitPrice === '') return null;
  const p = Number(unitPrice);
  if (!Number.isFinite(p)) return null;
  return Math.round(pos(quantity) * p * 100) / 100;
}

function runTx(db, inTransaction, fn) {
  if (inTransaction) return fn();
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  }
}

function normalizeSourceKind(body, fallback = 'other') {
  const kind = String(body.sourceKind || body.sourceType || fallback).trim();
  if (kind === 'shortage' || kind === 'production') return 'production';
  if (kind === 'stock') return 'stock';
  if (kind === 'manual' || kind === 'other') return 'other';
  return fallback;
}

function sourceTypeForKind(kind) {
  return kind === 'production' ? 'shortage' : 'manual';
}

function displayStatus(row, items = []) {
  if (Number(row.cancelled) === 1) return 'cancelled';
  if (row.status === 'done') return 'done';
  const ordered = items.reduce((s, it) => s + pos(it.quantity), 0);
  const received = items.reduce((s, it) => s + pos(it.received_qty), 0);
  if (row.status === 'ordering' && received > 0 && received + 1e-9 < ordered) return 'partial';
  return row.status;
}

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

function mapItem(it, orderShipTo = null) {
  const quantity = pos(it.quantity);
  const receivedQty = pos(it.received_qty);
  const unitPrice =
    it.unit_price === undefined || it.unit_price === null || it.unit_price === ''
      ? null
      : Number(it.unit_price);
  const amount = lineAmount(quantity, unitPrice);
  const shipTo = normalizeShipTo(it.ship_to) || normalizeShipTo(orderShipTo);
  return {
    id: it.id,
    materialId: it.material_id,
    materialCode: historicalCode(getDb(), 'purchase_items', it.id, it.material_code),
    currentMaterialCode: it.material_code,
    materialName: it.material_name,
    spec: it.spec,
    package: it.package,
    quantity,
    receivedQty,
    pendingQty: Math.max(0, quantity - receivedQty),
    unitPrice: Number.isFinite(unitPrice) ? unitPrice : null,
    amount,
    brand: it.brand || null,
    remark: it.remark,
    shipTo,
    shipToLabel: shipToLabel(shipTo),
  };
}

function mapOrder(row, items = [], extras = {}) {
  if (!row) return null;
  const mappedItems = items.map((it) => mapItem(it, row.ship_to));
  const sourceKind = row.source_kind || (row.source_type === 'shortage' ? 'production' : 'other');
  const status = displayStatus(row, items);
  const priced = mappedItems.filter((it) => it.amount != null);
  const totalAmount = priced.length ? priced.reduce((s, it) => s + it.amount, 0) : null;
  return {
    id: row.id,
    orderNo: row.order_no,
    supplierId: row.supplier_id || null,
    supplierName: row.supplier_name,
    orderDate: row.order_date,
    expectDate: row.expect_date,
    status: row.status,
    displayStatus: status,
    statusLabel: STATUS_LABEL[status] || STATUS_LABEL[row.status] || row.status,
    cancelled: Number(row.cancelled) === 1,
    sourceType: row.source_type,
    sourceKind,
    sourceKindLabel: SOURCE_KIND_LABEL[sourceKind] || sourceKind,
    workOrderId: row.work_order_id,
    workOrderNo: row.work_order_no || null,
    requestId: row.request_id || null,
    remark: row.remark,
    shipTo: normalizeShipTo(row.ship_to),
    shipToLabel: shipToLabel(row.ship_to),
    warehouseBound: isWarehouseShipTo(row.ship_to),
    totalAmount,
    canComplete:
      mappedItems.length > 0 && mappedItems.every((it) => it.receivedQty + 1e-9 >= it.quantity),
    inboundOrderId: row.inbound_order_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: mappedItems,
    ...extras,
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

function loadReceipts(orderId) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT r.*, io.order_no AS inbound_order_no, u.display_name AS operator_name
       FROM purchase_receipts r
       LEFT JOIN inbound_orders io ON io.id = r.inbound_order_id
       LEFT JOIN users u ON u.id = r.operator_id
       WHERE r.purchase_order_id = ?
       ORDER BY r.id DESC`
    )
    .all(Number(orderId));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const ph = ids.map(() => '?').join(',');
  const itemRows = db
    .prepare(
      `SELECT ri.*, m.material_code, m.material_name, m.spec, m.package
       FROM purchase_receipt_items ri
       JOIN materials m ON m.id = ri.material_id
       WHERE ri.receipt_id IN (${ph})
       ORDER BY ri.id`
    )
    .all(...ids);
  const byReceipt = {};
  for (const it of itemRows) {
    if (!byReceipt[it.receipt_id]) byReceipt[it.receipt_id] = [];
    byReceipt[it.receipt_id].push({
      id: it.id,
      purchaseItemId: it.purchase_item_id,
      materialId: it.material_id,
      materialCode: historicalCode(getDb(), 'purchase_receipt_items', it.id, it.material_code),
      currentMaterialCode: it.material_code,
      materialName: it.material_name,
      spec: it.spec,
      package: it.package,
      quantity: it.quantity,
      brand: it.brand || null,
      remark: it.remark,
    });
  }
  return rows.map((r) => ({
    id: r.id,
    receiptNo: r.receipt_no,
    deliveryNoteNo: r.delivery_note_no,
    status: r.status,
    statusLabel: RECEIPT_STATUS_LABEL[r.status] || r.status,
    inboundOrderId: r.inbound_order_id,
    inboundOrderNo: r.inbound_order_no,
    remark: r.remark,
    shipTo: normalizeShipTo(r.ship_to),
    shipToLabel: shipToLabel(r.ship_to),
    warehouseBound: isWarehouseShipTo(r.ship_to),
    operatorName: r.operator_name,
    confirmedAt: r.confirmed_at,
    createdAt: r.created_at,
    items: byReceipt[r.id] || [],
  }));
}

export function getPurchase(id) {
  const row = getRow(id);
  if (!row) throw new AppError('采购单不存在', 404);
  return mapOrder(row, loadItems(id), { receipts: loadReceipts(id) });
}

export function listPurchases(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = ['1=1'];
  const params = [];
  if (query.status === 'cancelled') {
    where.push('IFNULL(po.cancelled, 0) = 1');
  } else if (query.status === 'partial') {
    where.push(`po.status = 'ordering' AND IFNULL(po.cancelled, 0) = 0`);
    where.push(
      `EXISTS (
        SELECT 1 FROM purchase_items pi
        WHERE pi.purchase_order_id = po.id AND IFNULL(pi.received_qty, 0) > 0
          AND IFNULL(pi.received_qty, 0) < pi.quantity
      )`
    );
  } else if (query.status) {
    where.push('po.status = ? AND IFNULL(po.cancelled, 0) = 0');
    params.push(query.status);
  }
  if (query.workOrderId) {
    where.push('po.work_order_id = ?');
    params.push(Number(query.workOrderId));
  }
  if (query.requestId) {
    where.push('po.request_id = ?');
    params.push(Number(query.requestId));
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
      brand: it.brand ? String(it.brand).trim() : null,
      remark: it.remark ? String(it.remark).trim() : null,
      shipTo: normalizeShipTo(it.shipTo),
    };
  });
}

function resolveSupplier(body) {
  if (body.supplierId) {
    const s = supplierService.getSupplier(body.supplierId);
    return { supplierId: s.id, supplierName: s.name };
  }
  if (body.supplierName) {
    const s = supplierService.findOrCreateSupplier(body.supplierName);
    return s ? { supplierId: s.id, supplierName: s.name } : { supplierId: null, supplierName: null };
  }
  return { supplierId: null, supplierName: null };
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
  let requestId =
    body.requestId != null && body.requestId !== '' ? Number(body.requestId) : null;
  if (requestId) {
    const req = db.prepare('SELECT id, work_order_id FROM purchase_requests WHERE id = ?').get(requestId);
    if (!req) throw new AppError('采购需求不存在', 400);
    if (workOrderId && Number(req.work_order_id) !== workOrderId) {
      throw new AppError('采购需求与生产单不匹配', 400);
    }
    workOrderId = workOrderId || Number(req.work_order_id);
  }
  const sourceKind = normalizeSourceKind(body, workOrderId ? 'production' : 'other');
  const supplier = resolveSupplier(body);
  if (!supplier.supplierId && !supplier.supplierName) {
    throw new AppError('请选择供应商', 400);
  }
  db.exec('BEGIN');
  try {
    const orderNo = nextBizNo('PO', 'PO', 3);
    const result = db
      .prepare(
        `INSERT INTO purchase_orders (
          order_no, supplier_name, supplier_id, order_date, expect_date, status, source_type,
          source_kind, work_order_id, request_id, remark, ship_to, created_by, cancelled
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, 0)`
      )
      .run(
        orderNo,
        supplier.supplierName,
        supplier.supplierId,
        body.orderDate || null,
        body.expectDate || null,
        sourceTypeForKind(sourceKind),
        sourceKind,
        workOrderId,
        requestId,
        body.remark ? String(body.remark).trim() : null,
        normalizeShipTo(body.shipTo),
        userId || null
      );
    const id = Number(result.lastInsertRowid);
    const headerShipTo = normalizeShipTo(body.shipTo);
    const insert = db.prepare(
      `INSERT INTO purchase_items (purchase_order_id, material_id, quantity, unit_price, brand, remark, received_qty, ship_to)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
    );
    for (const it of items) {
      insert.run(
        id,
        it.materialId,
        it.quantity,
        it.unitPrice,
        it.brand,
        it.remark,
        it.shipTo || headerShipTo
      );
    }
    db.exec('COMMIT');
    return getPurchase(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** 已停用：不要根据缺料自动生成正式采购单。 */
export function createFromShortage() {
  throw new AppError('请在备料页提交采购需求，由采购人员自行建立采购单', 400);
}

export function updatePurchase(id, body) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('采购单不存在', 404);
  if (current.status === 'done') throw new AppError('采购已完成，不可编辑', 400);
  if (Number(current.cancelled) === 1) throw new AppError('采购已取消', 400);

  const items = body.items ? validateItems(body.items) : null;
  const supplier =
    body.supplierId !== undefined || body.supplierName !== undefined
      ? resolveSupplier(body)
      : { supplierId: current.supplier_id, supplierName: current.supplier_name };
  db.exec('BEGIN');
  try {
    const nextShipTo =
      body.shipTo !== undefined ? normalizeShipTo(body.shipTo) : normalizeShipTo(current.ship_to);
    db.prepare(
      `UPDATE purchase_orders SET
        supplier_name = ?, supplier_id = ?, order_date = ?, expect_date = ?, remark = ?, ship_to = ?,
        updated_at = datetime('now','localtime')
       WHERE id = ?`
    ).run(
      supplier.supplierName,
      supplier.supplierId,
      body.orderDate !== undefined ? body.orderDate || null : current.order_date,
      body.expectDate !== undefined ? body.expectDate || null : current.expect_date,
      body.remark !== undefined
        ? body.remark
          ? String(body.remark).trim()
          : null
        : current.remark,
      nextShipTo,
      Number(id)
    );
    if (items) {
      const receiptCnt = db
        .prepare('SELECT COUNT(*) AS c FROM purchase_receipts WHERE purchase_order_id = ?')
        .get(Number(id)).c;
      if (current.status === 'pending' && receiptCnt === 0) {
        db.prepare('DELETE FROM purchase_items WHERE purchase_order_id = ?').run(Number(id));
        const insert = db.prepare(
          `INSERT INTO purchase_items (purchase_order_id, material_id, quantity, unit_price, brand, remark, received_qty, ship_to)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
        );
        for (const it of items) {
          insert.run(
            Number(id),
            it.materialId,
            it.quantity,
            it.unitPrice,
            it.brand,
            it.remark,
            it.shipTo || nextShipTo
          );
        }
      } else {
        const existing = db
          .prepare('SELECT * FROM purchase_items WHERE purchase_order_id = ?')
          .all(Number(id));
        const byMaterial = Object.fromEntries(existing.map((r) => [Number(r.material_id), r]));
        if (items.length !== existing.length) {
          throw new AppError('已有到货记录或已确认采购，不能增删物料', 400);
        }
        const upd = db.prepare(
          `UPDATE purchase_items SET quantity = ?, unit_price = ?, brand = ?, remark = ?, ship_to = ?
           WHERE id = ? AND purchase_order_id = ?`
        );
        for (const it of items) {
          const cur = byMaterial[it.materialId];
          if (!cur) throw new AppError('已有到货记录或已确认采购，不能新增物料', 400);
          if (it.quantity + 1e-9 < pos(cur.received_qty)) {
            throw new AppError(`采购数量不能小于已到货 ${pos(cur.received_qty)}`, 400);
          }
          upd.run(
            it.quantity,
            it.unitPrice,
            it.brand,
            it.remark,
            it.shipTo || nextShipTo,
            cur.id,
            Number(id)
          );
        }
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
  if (!['pending', 'ordering', 'done', 'cancelled'].includes(status)) {
    throw new AppError('状态无效', 400);
  }
  const db = getDb();
  const current = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('采购单不存在', 404);
  if (Number(current.cancelled) === 1 && status !== 'cancelled') {
    throw new AppError('已取消不可回退', 400);
  }
  if (current.status === 'done' && status !== 'done') {
    throw new AppError('已完成不可回退', 400);
  }
  if (status === 'done') {
    const items = loadItems(id);
    if (!items.length) throw new AppError('没有采购明细', 400);
    const allDone = items.every((it) => pos(it.received_qty) + 1e-9 >= pos(it.quantity));
    if (!allDone) {
      throw new AppError('到货数量还没达到采购数量，不能完成。可先改采购数量再点完成。', 400);
    }
  }
  if (status === 'cancelled') {
    db.prepare(
      `UPDATE purchase_orders SET cancelled=1, updated_at=datetime('now','localtime') WHERE id=?`
    ).run(Number(id));
    return getPurchase(id);
  }
  db.prepare(
    `UPDATE purchase_orders SET status=?, updated_at=datetime('now','localtime') WHERE id=?`
  ).run(status, Number(id));
  return getPurchase(id);
}

function syncReceivedFromReceipts(db, purchaseId) {
  db.prepare(
    `UPDATE purchase_items
     SET received_qty = IFNULL((
       SELECT SUM(ri.quantity)
       FROM purchase_receipt_items ri
       JOIN purchase_receipts r ON r.id = ri.receipt_id
       WHERE ri.purchase_item_id = purchase_items.id
         AND r.purchase_order_id = purchase_items.purchase_order_id
     ), 0)
     WHERE purchase_order_id = ?`
  ).run(Number(purchaseId));
}

function bumpOrderingIfNeeded(db, orderId) {
  db.prepare(
    `UPDATE purchase_orders SET status='ordering', updated_at=datetime('now','localtime')
     WHERE id=? AND status='pending'`
  ).run(Number(orderId));
}

function relockIfProduction() {
  /* 到货只增加库存，不自动改变锁定或备料 */
}

export function createReceipt(purchaseId, body = {}, userId) {
  const order = getPurchase(purchaseId);
  if (order.cancelled) throw new AppError('采购已取消', 400);
  if (order.status === 'done') throw new AppError('采购已完成', 400);
  if (order.status === 'pending') throw new AppError('请先确认采购，再登记到货', 400);
  const lines = Array.isArray(body.items) ? body.items : [];
  if (!lines.length) throw new AppError('请填写到货明细', 400);

  const byId = Object.fromEntries(order.items.map((it) => [it.id, it]));
  const normalized = lines.map((it, idx) => {
    const purchaseItem = byId[Number(it.purchaseItemId)];
    if (!purchaseItem) throw new AppError(`第 ${idx + 1} 行采购明细不存在`, 400);
    const quantity = Number(it.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError(`第 ${idx + 1} 行到货数量必须大于 0`, 400);
    }
    if (quantity > purchaseItem.pendingQty + 1e-9) {
      if (!body.forceConfirm) {
        const receivedQty = Number(purchaseItem.receivedQty) || 0;
        const orderedQty = Number(purchaseItem.quantity) || 0;
        const totalAfter = receivedQty + quantity;
        throw new AppError(
          `${purchaseItem.materialCode} 本次到货 ${quantity} 超过待到货 ${purchaseItem.pendingQty}`,
          409,
          40910,
          {
            needConfirm: true,
            overReceipt: {
              materialId: purchaseItem.materialId,
              materialCode: purchaseItem.materialCode,
              purchaseItemId: purchaseItem.id,
              orderedQty,
              receivedQty,
              pendingQty: purchaseItem.pendingQty,
              receiptQty: quantity,
              totalAfter,
              overOrderedQty: Math.max(0, totalAfter - orderedQty),
            },
          }
        );
      }
    }
    return {
      purchaseItemId: purchaseItem.id,
      materialId: purchaseItem.materialId,
      quantity,
      brand: it.brand != null ? String(it.brand).trim() || null : purchaseItem.brand,
      remark: it.remark ? String(it.remark).trim() : null,
    };
  });

  const shipTo = normalizeShipTo(body.shipTo) || order.shipTo;
  const receiptStatus = isWarehouseShipTo(shipTo) ? 'draft' : 'direct';
  const deliveryNoteNo = body.deliveryNoteNo ? String(body.deliveryNoteNo).trim() : '';
  const db = getDb();
  const receiptNo = nextBizNo('PR', 'PR', 3);
  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `INSERT INTO purchase_receipts (
          purchase_order_id, receipt_no, delivery_note_no, status, remark, ship_to, operator_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        Number(purchaseId),
        receiptNo,
        deliveryNoteNo || null,
        receiptStatus,
        body.remark ? String(body.remark).trim() : null,
        shipTo,
        userId || null
      );
    const receiptId = Number(result.lastInsertRowid);
    const insert = db.prepare(
      `INSERT INTO purchase_receipt_items (receipt_id, purchase_item_id, material_id, quantity, brand, remark)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const it of normalized) {
      insert.run(receiptId, it.purchaseItemId, it.materialId, it.quantity, it.brand, it.remark);
    }
    syncReceivedFromReceipts(db, purchaseId);
    bumpOrderingIfNeeded(db, purchaseId);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  }
  return getPurchase(purchaseId);
}

export function saveReceiptDraft(purchaseId, receiptId, body = {}) {
  const order = getPurchase(purchaseId);
  if (order.cancelled) throw new AppError('采购已取消', 400);
  const db = getDb();
  const receipt = db
    .prepare('SELECT * FROM purchase_receipts WHERE id = ? AND purchase_order_id = ?')
    .get(Number(receiptId), Number(purchaseId));
  if (!receipt) throw new AppError('到货记录不存在', 404);
  if (receipt.status !== 'draft') throw new AppError('该到货已确认，不能修改', 400);

  const items = db
    .prepare('SELECT * FROM purchase_receipt_items WHERE receipt_id = ?')
    .all(Number(receiptId));
  const patchById = Object.fromEntries(
    (Array.isArray(body.items) ? body.items : []).map((it) => [
      Number(it.receiptItemId || it.id),
      it,
    ])
  );

  return runTx(db, false, () => {
    if (body.deliveryNoteNo !== undefined) {
      db.prepare(
        `UPDATE purchase_receipts SET delivery_note_no = ?, updated_at=datetime('now','localtime') WHERE id = ?`
      ).run(String(body.deliveryNoteNo || '').trim() || null, Number(receiptId));
    }
    for (const it of items) {
      const patch = patchById[it.id] || {};
      if (patch.materialId != null && Number(patch.materialId) !== Number(it.material_id)) {
        throw new AppError('当前物料与采购明细不一致', 400, 40301);
      }
      const qty =
        patch.quantity != null && patch.quantity !== '' ? Number(patch.quantity) : Number(it.quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new AppError('到货数量必须大于 0', 400);
      }
      const brand =
        patch.brand !== undefined
          ? patch.brand
            ? String(patch.brand).trim()
            : null
          : it.brand;
      const remark =
        patch.remark !== undefined
          ? patch.remark
            ? String(patch.remark).trim()
            : null
          : it.remark;
      db.prepare(
        `UPDATE purchase_receipt_items SET quantity = ?, brand = ?, remark = ? WHERE id = ?`
      ).run(qty, brand, remark, it.id);
    }
    syncReceivedFromReceipts(db, purchaseId);
    return getPurchase(purchaseId);
  });
}

export function confirmReceipt(purchaseId, receiptId, userId, body = {}) {
  const order = getPurchase(purchaseId);
  if (order.cancelled) throw new AppError('采购已取消', 400);
  const db = getDb();
  const receipt = db
    .prepare('SELECT * FROM purchase_receipts WHERE id = ? AND purchase_order_id = ?')
    .get(Number(receiptId), Number(purchaseId));
  if (!receipt) throw new AppError('到货记录不存在', 404);
  if (receipt.status !== 'draft') throw new AppError('该到货已确认', 400);
  const items = db
    .prepare('SELECT * FROM purchase_receipt_items WHERE receipt_id = ?')
    .all(Number(receiptId));
  if (!items.length) throw new AppError('到货明细为空', 400);

  const patchById = Object.fromEntries(
    (Array.isArray(body.items) ? body.items : []).map((it) => [
      Number(it.receiptItemId || it.id),
      it,
    ])
  );
  const nextDeliveryNote =
    body.deliveryNoteNo !== undefined
      ? String(body.deliveryNoteNo || '').trim() || null
      : receipt.delivery_note_no;

  return runTx(db, false, () => {
    if (body.deliveryNoteNo !== undefined) {
      db.prepare(
        `UPDATE purchase_receipts SET delivery_note_no = ?, updated_at=datetime('now','localtime') WHERE id = ?`
      ).run(nextDeliveryNote, Number(receiptId));
    }

    const poItemById = Object.fromEntries(order.items.map((it) => [it.id, it]));
    const inboundItems = [];

    for (const it of items) {
      const patch = patchById[it.id] || {};
      if (patch.materialId != null && Number(patch.materialId) !== Number(it.material_id)) {
        throw new AppError('当前物料与采购明细不一致', 400, 40301);
      }
      const qty =
        patch.quantity != null && patch.quantity !== '' ? Number(patch.quantity) : Number(it.quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        throw new AppError('入库数量必须大于 0', 400);
      }
      const poLine = poItemById[it.purchase_item_id] || null;
      const orderedQty = poLine ? Number(poLine.quantity) || 0 : 0;
      const receivedBefore = poLine ? Number(poLine.receivedQty) || 0 : 0;
      const oldReceiptQty = Number(it.quantity) || 0;
      const totalAfter = receivedBefore - oldReceiptQty + qty;
      if (totalAfter > orderedQty + 1e-9 && !body.forceConfirm) {
        throw new AppError(
          `${poLine?.materialCode || it.material_id} 入库 ${qty} 将超采购数量 ${orderedQty}`,
          409,
          40910,
          {
            needConfirm: true,
            overReceipt: {
              materialCode: poLine?.materialCode,
              orderedQty,
              receivedQty: receivedBefore,
              receiptQty: qty,
              totalAfter,
              overOrderedQty: Math.max(0, totalAfter - orderedQty),
            },
          }
        );
      }

      const brand =
        patch.brand !== undefined
          ? patch.brand
            ? String(patch.brand).trim()
            : null
          : it.brand;
      const remark =
        patch.remark !== undefined
          ? patch.remark
            ? String(patch.remark).trim()
            : null
          : it.remark;
      const locationRemark = patch.locationRemark
        ? String(patch.locationRemark).trim()
        : null;

      db.prepare(`UPDATE purchase_receipt_items SET quantity = ?, brand = ?, remark = ? WHERE id = ?`).run(
        qty,
        brand,
        remark,
        it.id
      );

      inboundItems.push({
        materialId: it.material_id,
        quantity: qty,
        supplierName: order.supplierName,
        brand,
        locationRemark,
        expressNo: nextDeliveryNote,
        remark: remark || order.orderNo,
      });
    }

    syncReceivedFromReceipts(db, purchaseId);

    const inbound = inboundService.createInbound(
      {
        inboundType: 'purchase',
        warehouseRemark: `采购到货 ${order.orderNo}${nextDeliveryNote ? ` 快递单 ${nextDeliveryNote}` : ''}`,
        purchaseOrderId: Number(purchaseId),
        purchaseReceiptId: Number(receiptId),
        items: inboundItems,
      },
      userId,
      { inTransaction: true }
    );
    inboundService.confirmInbound(inbound.id, userId, { inTransaction: true });

    db.prepare(
      `UPDATE purchase_receipts SET
         status='confirmed', inbound_order_id=?, operator_id=?,
         confirmed_at=datetime('now','localtime'),
         updated_at=datetime('now','localtime')
       WHERE id=?`
    ).run(inbound.id, userId || null, Number(receiptId));

    syncReceivedFromReceipts(db, purchaseId);

    relockIfProduction(
      order,
      items.map((it) => ({ materialId: it.material_id, quantity: it.quantity })),
      userId,
      {
        refType: 'purchase_receipt',
        refId: Number(receiptId),
        reason: `采购到货 ${receipt.receipt_no}`,
      }
    );

    return getPurchase(purchaseId);
  });
}

/** 旧路径：整单一次收货。新流程请用到货记录。历史 done 单只读。 */
export function receivePurchase(id, userId) {
  const order = getPurchase(id);
  if (order.status === 'done') throw new AppError('采购已完成', 400);
  if (order.cancelled) throw new AppError('采购已取消', 400);
  if (!order.items.length) throw new AppError('无明细', 400);
  if ((order.receipts || []).some((r) => r.status === 'confirmed' || r.status === 'draft')) {
    throw new AppError('已有到货记录，请按到货分批入库', 400);
  }

  const inbound = inboundService.createInbound(
    {
      inboundType: 'purchase',
      warehouseRemark: `采购收货 ${order.orderNo}`,
      purchaseOrderId: Number(id),
      items: order.items.map((it) => ({
        materialId: it.materialId,
        quantity: it.pendingQty > 0 ? it.pendingQty : it.quantity,
        supplierName: order.supplierName,
        brand: it.brand,
        remark: it.remark || order.orderNo,
      })),
    },
    userId
  );
  inboundService.confirmInbound(inbound.id, userId);

  const db = getDb();
  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE purchase_items SET received_qty = quantity WHERE purchase_order_id = ?`
    ).run(Number(id));
    db.prepare(
      `UPDATE purchase_orders SET
        status='done', inbound_order_id=?, updated_at=datetime('now','localtime')
       WHERE id=?`
    ).run(inbound.id, Number(id));
    relockIfProduction(
      order,
      order.items.map((it) => ({
        materialId: it.materialId,
        quantity: it.pendingQty > 0 ? it.pendingQty : it.quantity,
      })),
      userId,
      { refType: 'inbound_order', refId: inbound.id, reason: `采购整单收货 ${order.orderNo}` }
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getPurchase(id);
}

/** 仓库待入库：采购已登记、尚未确认入库的到货记录 */
export function listPurchasePending(query = {}) {
  const q = String(query.q || '').trim();
  const params = [];
  let filter = '';
  if (q) {
    filter = ` AND (
      m.material_code LIKE ? OR m.material_name LIKE ? OR IFNULL(m.spec,'') LIKE ?
      OR po.order_no LIKE ? OR IFNULL(r.delivery_note_no,'') LIKE ?
    )`;
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }
  const rows = getDb()
    .prepare(
      `SELECT r.id AS receipt_id, r.receipt_no, r.created_at, r.remark AS receipt_remark,
              r.ship_to AS receipt_ship_to, r.delivery_note_no,
              po.id AS purchase_order_id, po.order_no, po.supplier_name, po.ship_to,
              wo.order_no AS work_order_no,
              ri.id AS receipt_item_id, ri.quantity AS pending_qty, ri.purchase_item_id,
              pi.quantity AS ordered_qty, IFNULL(pi.received_qty, 0) AS po_received_qty,
              ri.brand, ri.remark AS item_remark,
              IFNULL(ri.brand, pi.brand) AS brand_fallback, pi.remark AS purchase_item_remark,
              m.id AS material_id, m.material_code, m.material_name, m.spec, m.package, m.unit,
              IFNULL(inv.quantity, 0) AS stock_qty
       FROM purchase_receipt_items ri
       JOIN purchase_receipts r ON r.id = ri.receipt_id
       JOIN purchase_orders po ON po.id = r.purchase_order_id
       JOIN materials m ON m.id = ri.material_id
       LEFT JOIN purchase_items pi ON pi.id = ri.purchase_item_id
       LEFT JOIN inventory inv ON inv.material_id = m.id
       LEFT JOIN work_orders wo ON wo.id = po.work_order_id
       WHERE r.status = 'draft'
         AND IFNULL(po.cancelled, 0) = 0
         ${filter}
       ORDER BY r.id DESC, ri.id`
    )
    .all(...params);

  const byReceipt = {};
  const list = [];
  for (const r of rows) {
    const shipTo = r.receipt_ship_to || r.ship_to;
    if (!byReceipt[r.receipt_id]) {
      const rec = {
        type: 'purchase',
        typeLabel: '采购待入库',
        receiptId: r.receipt_id,
        receiptNo: r.receipt_no,
        purchaseOrderId: r.purchase_order_id,
        orderNo: r.order_no,
        supplierName: r.supplier_name,
        shipTo: normalizeShipTo(shipTo),
        shipToLabel: shipToLabel(shipTo),
        workOrderNo: r.work_order_no || null,
        deliveryNoteNo: r.delivery_note_no || null,
        createdAt: r.created_at,
        remark: r.receipt_remark || null,
        pendingQty: 0,
        items: [],
      };
      byReceipt[r.receipt_id] = rec;
      list.push(rec);
    }
    const rec = byReceipt[r.receipt_id];
    rec.pendingQty += Number(r.pending_qty) || 0;
    rec.items.push({
      id: r.receipt_item_id,
      purchaseItemId: r.purchase_item_id,
      materialId: r.material_id,
      materialCode: historicalCode(db, 'purchase_receipt_items', r.receipt_item_id, r.material_code),
      currentMaterialCode: r.material_code,
      materialName: r.material_name,
      spec: r.spec,
      package: r.package,
      unit: r.unit,
      pendingQty: r.pending_qty,
      orderedQty: Number(r.ordered_qty) || 0,
      poReceivedQty: Number(r.po_received_qty) || 0,
      stockQty: r.stock_qty,
      brand: r.brand_fallback || r.brand || null,
      remark: r.item_remark || r.purchase_item_remark || null,
      locationRemark: '',
    });
  }
  return { list };
}

/** 本生产单关联采购单按物料汇总：采购中 / 已到货 */
export function purchaseQtyMap(workOrderId) {
  const pos = getDb()
    .prepare(
      `SELECT po.*
       FROM purchase_orders po
       WHERE po.work_order_id = ?`
    )
    .all(Number(workOrderId));
  const byMaterial = {};
  for (const row of pos) {
    const po = mapOrder(row, loadItems(row.id));
    if (po.cancelled) continue;
    for (const it of po.items) {
      if (!byMaterial[it.materialId]) {
        byMaterial[it.materialId] = {
          orderedQty: 0,
          receivedQty: 0,
          pendingQty: 0,
        };
      }
      const bucket = byMaterial[it.materialId];
      bucket.orderedQty += it.quantity;
      bucket.receivedQty += it.receivedQty;
      bucket.pendingQty += it.pendingQty;
    }
  }
  return byMaterial;
}

export function purchaseProgress(workOrderId) {
  const db = getDb();
  const requestRows = db
    .prepare(
      `SELECT pri.material_id,
              SUM(pri.qty) AS request_qty,
              m.material_code, m.material_name, m.spec, m.package
       FROM purchase_request_items pri
       JOIN purchase_requests pr ON pr.id = pri.request_id
       JOIN materials m ON m.id = pri.material_id
       WHERE pr.work_order_id = ?
       GROUP BY pri.material_id
       ORDER BY m.material_code`
    )
    .all(Number(workOrderId));

  const poRows = db
    .prepare(
      `SELECT po.*, wo.order_no AS work_order_no
       FROM purchase_orders po
       LEFT JOIN work_orders wo ON wo.id = po.work_order_id
       WHERE po.work_order_id = ?
       ORDER BY po.id DESC`
    )
    .all(Number(workOrderId));
  const poList = poRows.map((row) => mapOrder(row, loadItems(row.id)));
  const byMaterial = {};
  for (const po of poList) {
    if (po.cancelled) continue;
    for (const it of po.items) {
      if (!byMaterial[it.materialId]) {
        byMaterial[it.materialId] = {
          orderedQty: 0,
          receivedQty: 0,
          pendingQty: 0,
          purchases: [],
        };
      }
      const bucket = byMaterial[it.materialId];
      bucket.orderedQty += it.quantity;
      bucket.receivedQty += it.receivedQty;
      bucket.pendingQty += it.pendingQty;
      bucket.purchases.push({
        purchaseId: po.id,
        orderNo: po.orderNo,
        supplierName: po.supplierName,
        status: po.displayStatus,
        statusLabel: po.statusLabel,
        quantity: it.quantity,
        receivedQty: it.receivedQty,
        pendingQty: it.pendingQty,
      });
    }
  }

  let arrivedMap = {};
  try {
    const arrivedRows = db
      .prepare('SELECT material_id, arrived FROM wo_purchase_arrived WHERE work_order_id = ?')
      .all(Number(workOrderId));
    arrivedMap = Object.fromEntries(
      arrivedRows.map((r) => [Number(r.material_id), Number(r.arrived) === 1])
    );
  } catch {
    arrivedMap = {};
  }

  const lines = requestRows.map((row) => {
    const materialId = Number(row.material_id);
    const po = byMaterial[materialId] || null;
    const requestQty = pos(row.request_qty);
    const orderedQty = po?.orderedQty || 0;
    const receivedQty = po?.receivedQty || 0;
    return {
      materialId,
      materialCode: row.material_code,
      materialName: row.material_name,
      spec: row.spec,
      package: row.package,
      requestQty,
      requiredQty: requestQty,
      orderedQty,
      receivedQty,
      pendingQty: po?.pendingQty || 0,
      arrived: !!arrivedMap[materialId],
      purchases: po?.purchases || [],
    };
  });

  return {
    workOrderId: Number(workOrderId),
    requestCount: lines.length,
    orderedCount: lines.filter((l) => l.orderedQty > 0).length,
    receivedCount: lines.filter((l) => l.receivedQty > 0).length,
    purchases: poList,
    lines,
  };
}

export function setPurchaseArrived(workOrderId, body = {}) {
  const materialId = Number(body.materialId);
  if (!materialId) throw new AppError('请选择物料', 400);
  const wo = getDb().prepare('SELECT id FROM work_orders WHERE id = ?').get(Number(workOrderId));
  if (!wo) throw new AppError('生产单不存在', 404);
  const arrived = body.arrived ? 1 : 0;
  getDb()
    .prepare(
      `INSERT INTO wo_purchase_arrived (work_order_id, material_id, arrived, updated_at)
       VALUES (?, ?, ?, datetime('now','localtime'))
       ON CONFLICT(work_order_id, material_id) DO UPDATE SET
         arrived = excluded.arrived,
         updated_at = datetime('now','localtime')`
    )
    .run(Number(workOrderId), materialId, arrived);
  return { workOrderId: Number(workOrderId), materialId, arrived: !!arrived };
}
