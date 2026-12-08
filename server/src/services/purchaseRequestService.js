import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import { computeMatch } from './workOrderService.js';

const STATUS_LABEL = {
  open: '待采购处理',
  closed: '已处理',
};

function pos(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function suggestPurchaseQty(requiredQty) {
  return Math.ceil(pos(requiredQty) * 1.1);
}

function needPurchase(line) {
  if (line.unmatched || !line.materialId) return false;
  const remaining = pos(line.remainingNeed);
  const locked = pos(line.lockedQty);
  const availableForThis = pos(line.availableForThis ?? (pos(line.availableQty) + locked));
  return remaining > availableForThis;
}

function loadItems(requestId) {
  return getDb()
    .prepare(
      `SELECT pri.*, m.material_code, m.material_name, m.spec, m.package
       FROM purchase_request_items pri
       JOIN materials m ON m.id = pri.material_id
       WHERE pri.request_id = ?
       ORDER BY pri.id`
    )
    .all(Number(requestId));
}

function mapItem(it) {
  return {
    id: it.id,
    materialId: it.material_id,
    materialCode: it.material_code,
    materialName: it.material_name,
    spec: it.spec,
    package: it.package,
    bomQty: pos(it.bom_qty),
    suggestedQty: pos(it.suggested_qty),
    qty: pos(it.qty),
    remark: it.remark || null,
  };
}

function mapRequest(row, items = []) {
  if (!row) return null;
  return {
    id: row.id,
    requestNo: row.request_no,
    workOrderId: row.work_order_id,
    workOrderNo: row.work_order_no || null,
    smtFactory: row.smt_factory || null,
    productName: row.product_name || null,
    status: row.status,
    statusLabel: STATUS_LABEL[row.status] || row.status,
    remark: row.remark || null,
    createdBy: row.created_by,
    createdByName: row.created_by_name || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: items.map(mapItem),
  };
}

function getRow(id) {
  return getDb()
    .prepare(
      `SELECT pr.*, wo.order_no AS work_order_no, wo.smt_factory, p.product_name,
              u.display_name AS created_by_name
       FROM purchase_requests pr
       JOIN work_orders wo ON wo.id = pr.work_order_id
       LEFT JOIN products p ON p.id = wo.product_id
       LEFT JOIN users u ON u.id = pr.created_by
       WHERE pr.id = ?`
    )
    .get(Number(id));
}

export function previewForWorkOrder(workOrderId) {
  const wo = getDb()
    .prepare(
      `SELECT wo.id, wo.order_no, p.product_name
       FROM work_orders wo
       LEFT JOIN products p ON p.id = wo.product_id
       WHERE wo.id = ?`
    )
    .get(Number(workOrderId));
  if (!wo) throw new AppError('生产单不存在', 404);
  const match = computeMatch(workOrderId);
  const lines = [];
  const unmatched = [];
  for (const line of match.lines) {
    if (line.unmatched || !line.materialId) {
      unmatched.push({
        materialCode: line.materialCode,
        materialName: line.materialName,
        bomQty: line.requiredQty,
      });
      continue;
    }
    if (!needPurchase(line)) continue;
    const suggestedQty = suggestPurchaseQty(line.requiredQty);
    lines.push({
      materialId: line.materialId,
      materialCode: line.materialCode,
      materialName: line.materialName,
      spec: line.spec,
      package: line.package,
      bomQty: line.requiredQty,
      bookQty: line.bookQty,
      availableQty: line.availableQty,
      availableForThis: line.availableForThis,
      lockedQty: line.lockedQty,
      issuedQty: line.issuedQty,
      remainingNeed: line.remainingNeed,
      suggestedQty,
      qty: suggestedQty,
    });
  }
  return {
    workOrderId: Number(workOrderId),
    workOrderNo: wo.order_no,
    productName: wo.product_name,
    lines,
    unmatched,
  };
}

export function createForWorkOrder(workOrderId, body = {}, userId) {
  const wo = getDb().prepare('SELECT id, order_no FROM work_orders WHERE id = ?').get(Number(workOrderId));
  if (!wo) throw new AppError('生产单不存在', 404);
  const incoming = Array.isArray(body.items) ? body.items : [];
  const match = computeMatch(workOrderId);
  const byId = Object.fromEntries(
    match.lines.filter((l) => l.materialId && !l.unmatched).map((l) => [Number(l.materialId), l])
  );
  const items = incoming
    .map((it, idx) => {
      const materialId = Number(it.materialId);
      const qty = Number(it.qty);
      if (!materialId) throw new AppError(`第 ${idx + 1} 行请选择物料`, 400);
      if (!Number.isFinite(qty) || qty < 0) throw new AppError(`第 ${idx + 1} 行采购数量无效`, 400);
      if (!(qty > 0)) return null;
      const line = byId[materialId];
      if (!line) {
        throw new AppError(`第 ${idx + 1} 行不在本生产单 BOM 中`, 400);
      }
      return {
        materialId,
        bomQty: line.requiredQty,
        suggestedQty: suggestPurchaseQty(line.requiredQty),
        qty,
        remark: it.remark ? String(it.remark).trim() : null,
      };
    })
    .filter(Boolean);
  if (!items.length) throw new AppError('请填写本次采购需求', 400);

  const db = getDb();
  const requestNo = nextBizNo('PD', 'PD', 3);
  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `INSERT INTO purchase_requests (request_no, work_order_id, status, remark, created_by)
         VALUES (?, ?, 'open', ?, ?)`
      )
      .run(
        requestNo,
        Number(workOrderId),
        body.remark ? String(body.remark).trim() : null,
        userId || null
      );
    const id = Number(result.lastInsertRowid);
    const insert = db.prepare(
      `INSERT INTO purchase_request_items (request_id, material_id, bom_qty, suggested_qty, qty, remark)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insert.run(id, it.materialId, it.bomQty, it.suggestedQty, it.qty, it.remark);
    }
    db.exec('COMMIT');
    return getRequest(id);
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  }
}

function loadOrderedQty(requestId) {
  return getDb()
    .prepare(
      `SELECT pi.material_id, SUM(pi.quantity) AS ordered_qty
       FROM purchase_items pi
       JOIN purchase_orders po ON po.id = pi.purchase_order_id
       WHERE po.request_id = ? AND IFNULL(po.cancelled, 0) = 0
       GROUP BY pi.material_id`
    )
    .all(Number(requestId));
}

export function getRequest(id) {
  const row = getRow(id);
  if (!row) throw new AppError('采购需求不存在', 404);
  const mapped = mapRequest(row, loadItems(id));
  const ordered = Object.fromEntries(
    loadOrderedQty(id).map((r) => [Number(r.material_id), Number(r.ordered_qty) || 0])
  );
  mapped.items = mapped.items.map((it) => {
    const orderedQty = ordered[it.materialId] || 0;
    return {
      ...it,
      orderedQty,
      remainingQty: Math.max(0, it.qty - orderedQty),
      opened: orderedQty > 0,
    };
  });
  return mapped;
}

export function listRequests(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = ['1=1'];
  const params = [];
  if (query.status) {
    where.push('pr.status = ?');
    params.push(String(query.status));
  }
  if (query.workOrderId) {
    where.push('pr.work_order_id = ?');
    params.push(Number(query.workOrderId));
  }
  const q = String(query.q || '').trim();
  if (q) {
    where.push(`(pr.request_no LIKE ? OR wo.order_no LIKE ? OR IFNULL(p.product_name,'') LIKE ?)`);
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const db = getDb();
  const total = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM purchase_requests pr
       JOIN work_orders wo ON wo.id = pr.work_order_id
       LEFT JOIN products p ON p.id = wo.product_id
       ${whereSql}`
    )
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT pr.*, wo.order_no AS work_order_no, p.product_name,
              u.display_name AS created_by_name,
              (SELECT COUNT(*) FROM purchase_request_items i WHERE i.request_id = pr.id) AS item_count
       FROM purchase_requests pr
       JOIN work_orders wo ON wo.id = pr.work_order_id
       LEFT JOIN products p ON p.id = wo.product_id
       LEFT JOIN users u ON u.id = pr.created_by
       ${whereSql}
       ORDER BY pr.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);
  return {
    list: rows.map((r) => ({
      ...mapRequest(r, []),
      itemCount: Number(r.item_count) || 0,
    })),
    total,
    page,
    pageSize,
  };
}

export function listByWorkOrder(workOrderId) {
  return listRequests({ workOrderId, page: 1, pageSize: 50 });
}

export function closeRequest(id) {
  const row = getRow(id);
  if (!row) throw new AppError('采购需求不存在', 404);
  getDb()
    .prepare(
      `UPDATE purchase_requests SET status='closed', updated_at=datetime('now','localtime') WHERE id=?`
    )
    .run(Number(id));
  return getRequest(id);
}
