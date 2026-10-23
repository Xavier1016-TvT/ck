import { historicalCode } from './materialCorrectionService.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import * as outboundService from './outboundService.js';
import { computeMatch, getWorkOrder } from './workOrderService.js';

function loadItems(kitId) {
  return getDb()
    .prepare(
      `SELECT ki.*, m.material_code, m.material_name, m.spec, m.package
       FROM kit_items ki
       JOIN materials m ON m.id = ki.material_id
       WHERE ki.kit_order_id = ?
       ORDER BY ki.id`
    )
    .all(Number(kitId));
}

function mapKit(row, items = []) {
  if (!row) return null;
  return {
    id: row.id,
    orderNo: row.order_no,
    workOrderId: row.work_order_id,
    workOrderNo: row.work_order_no,
    status: row.status,
    outboundOrderId: row.outbound_order_id,
    remark: row.remark,
    createdBy: row.created_by,
    issuedAt: row.issued_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: items.map((it) => ({
      id: it.id,
      materialId: it.material_id,
      materialCode: historicalCode(getDb(), 'kit_items', it.id, it.material_code),
    currentMaterialCode: it.material_code,
      materialName: it.material_name,
      spec: it.spec,
      package: it.package,
      quantity: it.quantity,
      remark: it.remark,
    })),
  };
}

function getRow(id) {
  return getDb()
    .prepare(
      `SELECT k.*, wo.order_no AS work_order_no
       FROM kit_orders k
       JOIN work_orders wo ON wo.id = k.work_order_id
       WHERE k.id = ?`
    )
    .get(Number(id));
}

export function getKit(id) {
  const row = getRow(id);
  if (!row) throw new AppError('配料单不存在', 404);
  return mapKit(row, loadItems(id));
}

export function listKits(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = ['1=1'];
  const params = [];
  if (query.workOrderId) {
    where.push('k.work_order_id = ?');
    params.push(Number(query.workOrderId));
  }
  if (query.status) {
    where.push('k.status = ?');
    params.push(query.status);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const db = getDb();
  const total = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM kit_orders k
       JOIN work_orders wo ON wo.id = k.work_order_id
       ${whereSql}`
    )
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT k.*, wo.order_no AS work_order_no
       FROM kit_orders k
       JOIN work_orders wo ON wo.id = k.work_order_id
       ${whereSql}
       ORDER BY k.created_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);
  return { list: rows.map((r) => mapKit(r, [])), total, page, pageSize };
}

function findDraftKit(workOrderId) {
  return getDb()
    .prepare(
      `SELECT * FROM kit_orders WHERE work_order_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 1`
    )
    .get(Number(workOrderId));
}

function loadLinkedKit(workOrderId) {
  const row = getDb()
    .prepare(
      `SELECT k.id, k.order_no, k.status
       FROM kit_orders k
       WHERE k.work_order_id = ? AND k.status IN ('draft', 'issued')
       ORDER BY CASE k.status WHEN 'draft' THEN 0 ELSE 1 END, k.id DESC
       LIMIT 1`
    )
    .get(Number(workOrderId));
  if (!row) return null;
  return { id: row.id, orderNo: row.order_no, status: row.status };
}

export function getLinkedKit(workOrderId) {
  return loadLinkedKit(workOrderId);
}

/** 按备料表实际寄送同步草稿配料单（有库存编码且实际寄送 > 0 的行） */
export function upsertDraftKitFromPrep(workOrderId, userId) {
  const wo = getDb().prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(workOrderId));
  if (!wo) throw new AppError('生产单不存在', 404);
  if (wo.status === 'closed') return loadLinkedKit(workOrderId);

  const list = getDb()
    .prepare('SELECT * FROM work_order_prep_lists WHERE work_order_id = ?')
    .get(Number(workOrderId));
  if (!list) return null;

  const items = getDb()
    .prepare('SELECT * FROM work_order_prep_items WHERE prep_list_id = ? ORDER BY sort_no, id')
    .all(list.id);
  const sendable = items.filter((it) => it.material_id && Number(it.actual_qty) > 0);
  const draft = findDraftKit(workOrderId);

  const db = getDb();
  db.exec('BEGIN');
  try {
    let kitId = draft?.id || null;
    if (!kitId) {
      if (!sendable.length) {
        db.exec('COMMIT');
        return loadLinkedKit(workOrderId);
      }
      const issued = db
        .prepare(
          `SELECT id FROM kit_orders WHERE work_order_id = ? AND status = 'issued' LIMIT 1`
        )
        .get(Number(workOrderId));
      if (issued) {
        db.exec('COMMIT');
        return loadLinkedKit(workOrderId);
      }
      const orderNo = nextBizNo('KIT', 'KIT', 3);
      const result = db
        .prepare(
          `INSERT INTO kit_orders (order_no, work_order_id, status, remark, created_by)
           VALUES (?, ?, 'draft', ?, ?)`
        )
        .run(orderNo, Number(workOrderId), `备料同步 ${wo.order_no}`, userId || null);
      kitId = Number(result.lastInsertRowid);
      if (wo.status === 'draft') {
        db.prepare(
          `UPDATE work_orders SET status='preparing', updated_at=datetime('now','localtime') WHERE id=?`
        ).run(Number(workOrderId));
      }
    } else {
      db.prepare('DELETE FROM kit_items WHERE kit_order_id = ?').run(kitId);
      db.prepare(
        `UPDATE kit_orders SET remark=?, updated_at=datetime('now','localtime') WHERE id=?`
      ).run(`备料同步 ${wo.order_no}`, kitId);
    }
    const insert = db.prepare(
      `INSERT INTO kit_items (kit_order_id, material_id, quantity, remark) VALUES (?, ?, ?, ?)`
    );
    for (const it of sendable) {
      insert.run(kitId, it.material_id, Number(it.actual_qty), it.remark || it.material_code);
    }
    db.exec('COMMIT');
    return loadLinkedKit(workOrderId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** 按生产单生成配料单：优先用备料表实际寄送，否则用仓库可配数量 */
export function createKitFromWorkOrder(workOrderId, body = {}, userId) {
  const wo = getDb().prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(workOrderId));
  if (!wo) throw new AppError('生产单不存在', 404);
  if (wo.status === 'closed') throw new AppError('已结单', 400);

  const prep = getDb()
    .prepare('SELECT id FROM work_order_prep_lists WHERE work_order_id = ?')
    .get(Number(workOrderId));
  if (prep) {
    const kit = upsertDraftKitFromPrep(workOrderId, userId);
    if (!kit) throw new AppError('备料表还没有实际寄送数量，请先在备料表填写后再同步配料单', 400);
    const items = loadItems(kit.id);
    if (!items.length) throw new AppError('备料表还没有实际寄送数量，请先在备料表填写后再同步配料单', 400);
    return getKit(kit.id);
  }

  const match = computeMatch(workOrderId);
  const avail = match.lines.filter((l) => l.materialId && l.availableQty > 0);
  if (!avail.length) throw new AppError('没有可配料的库存物料', 400);

  const db = getDb();
  db.exec('BEGIN');
  try {
    const orderNo = nextBizNo('KIT', 'KIT', 3);
    const result = db
      .prepare(
        `INSERT INTO kit_orders (order_no, work_order_id, status, remark, created_by)
         VALUES (?, ?, 'draft', ?, ?)`
      )
      .run(
        orderNo,
        Number(workOrderId),
        body.remark ? String(body.remark).trim() : `生产配料 ${wo.order_no}`,
        userId || null
      );
    const kitId = Number(result.lastInsertRowid);
    const insert = db.prepare(
      `INSERT INTO kit_items (kit_order_id, material_id, quantity, remark) VALUES (?, ?, ?, ?)`
    );
    for (const l of avail) {
      insert.run(kitId, l.materialId, l.availableQty, l.materialCode);
    }
    if (wo.status === 'draft') {
      db.prepare(
        `UPDATE work_orders SET status='preparing', updated_at=datetime('now','localtime') WHERE id=?`
      ).run(Number(workOrderId));
    }
    db.exec('COMMIT');
    return getKit(kitId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** 确认发料：生成出库单并确认，扣库存 */
export function issueKit(id, userId) {
  const kit = getKit(id);
  if (kit.status !== 'draft') throw new AppError('仅草稿配料单可发料', 400);
  if (!kit.items.length) throw new AppError('明细为空', 400);

  const outbound = outboundService.createOutbound(
    {
      outboundType: 'production',
      department: kit.workOrderNo,
      warehouseRemark: `配料发料 ${kit.orderNo}`,
      workOrderId: kit.workOrderId,
      woIssueKind: outboundService.nextWorkOrderIssueKind(kit.workOrderId),
      items: kit.items.map((it) => ({
        materialId: it.materialId,
        quantity: it.quantity,
        remark: it.remark || kit.orderNo,
      })),
    },
    userId
  );
  outboundService.confirmOutbound(outbound.id, userId);

  getDb()
    .prepare(
      `UPDATE kit_orders SET
        status='issued', outbound_order_id=?, issued_at=datetime('now','localtime'),
        updated_at=datetime('now','localtime')
       WHERE id=?`
    )
    .run(outbound.id, Number(id));

  // 刷新生产单
  getWorkOrder(kit.workOrderId);
  return getKit(id);
}

export function cancelKit(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM kit_orders WHERE id = ?').get(Number(id));
  if (!row) throw new AppError('配料单不存在', 404);
  if (row.status !== 'draft') throw new AppError('仅草稿可取消', 400);
  db.prepare(
    `UPDATE kit_orders SET status='cancelled', updated_at=datetime('now','localtime') WHERE id=?`
  ).run(Number(id));
  return getKit(id);
}
