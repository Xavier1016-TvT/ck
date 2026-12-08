import { frozenTotalSql } from './batchFreezeService.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { isDnpSnapshotRow } from '../constants/bomDnp.js';

const LOCK_ACTIONS = new Set([
  'lock',
  'release',
  'transfer_out',
  'transfer_in',
  'relock',
  'consume',
]);

const ACTION_LABEL = {
  lock: '锁定',
  release: '释放',
  transfer_out: '调出',
  transfer_in: '调入',
  relock: '到货补锁',
  consume: '出库核销',
};

const OPEN_WO_SQL = `(wo.status != 'closed' AND IFNULL(wo.flow_status, '') NOT IN ('closed', 'aborted'))`;

function qty(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pos(v) {
  return Math.max(0, qty(v));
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

export function isOpenWorkOrder(row) {
  if (!row) return false;
  if (row.status === 'closed') return false;
  const flow = row.flow_status || '';
  return flow !== 'closed' && flow !== 'aborted';
}

export function bookQty(materialId) {
  if (!materialId) return 0;
  return (
    qty(
      getDb()
        .prepare('SELECT IFNULL(quantity, 0) AS q FROM inventory WHERE material_id = ?')
        .get(Number(materialId))?.q
    )
  );
}

export function issuedQtyMap(workOrderId) {
  const rows = getDb()
    .prepare(
      `SELECT oi.material_id, IFNULL(SUM(oi.quantity), 0) AS q
       FROM outbound_items oi
       JOIN outbound_orders o ON o.id = oi.outbound_order_id
       WHERE o.work_order_id = ?
         AND o.outbound_type = 'production'
         AND o.status = 'confirmed'
       GROUP BY oi.material_id`
    )
    .all(Number(workOrderId));
  return Object.fromEntries(rows.map((r) => [Number(r.material_id), qty(r.q)]));
}

export function totalOpenLockedQty(materialId, excludeWorkOrderId = null) {
  if (!materialId) return 0;
  const params = [Number(materialId)];
  let sql = `SELECT IFNULL(SUM(l.qty), 0) AS q
     FROM wo_stock_locks l
     JOIN work_orders wo ON wo.id = l.work_order_id
     WHERE l.material_id = ? AND ${OPEN_WO_SQL}`;
  if (excludeWorkOrderId) {
    sql += ' AND l.work_order_id != ?';
    params.push(Number(excludeWorkOrderId));
  }
  return qty(getDb().prepare(sql).get(...params)?.q);
}

export function lockedQtyForWo(workOrderId, materialId) {
  if (!workOrderId || !materialId) return 0;
  return qty(
    getDb()
      .prepare(
        `SELECT qty FROM wo_stock_locks WHERE work_order_id = ? AND material_id = ?`
      )
      .get(Number(workOrderId), Number(materialId))?.qty
  );
}

/** 可用库存 = 账面 − 所有未关闭生产单的锁定。锁定不扣账面。 */
export function unfrozenQty(materialId) {
  const db = getDb();
  const expression = frozenTotalSql(db, '?');
  const frozen = expression === '0' ? 0 : db.prepare(`SELECT ${expression} AS q`).get(materialId).q;
  return Math.max(0, bookQty(materialId) - frozen);
}

export function availableQty(materialId) {
  return Math.max(0, unfrozenQty(materialId) - totalOpenLockedQty(materialId));
}

export function inventoryLockView(materialId) {
  const book = bookQty(materialId);
  const locked = totalOpenLockedQty(materialId);
  return {
    bookQty: book,
    lockedQty: locked,
    unfrozenQty: unfrozenQty(materialId),
    availableQty: availableQty(materialId),
  };
}

export function loadLockMaps(materialIds = [], db = null) {
  const ids = [...new Set((materialIds || []).filter(Boolean).map(Number))];
  if (!ids.length) {
    return { book: {}, locked: {}, available: {} };
  }
  db ||= getDb();
  const ph = ids.map(() => '?').join(',');
  const bookRows = db
    .prepare(
      `SELECT i.material_id, IFNULL(quantity, 0) AS q, ${frozenTotalSql(db, 'i.material_id')} AS frozen FROM inventory i WHERE material_id IN (${ph})`
    )
    .all(...ids);
  const lockRows = db
    .prepare(
      `SELECT l.material_id, l.work_order_id, l.qty
       FROM wo_stock_locks l
       JOIN work_orders wo ON wo.id = l.work_order_id
       WHERE l.material_id IN (${ph}) AND ${OPEN_WO_SQL}`
    )
    .all(...ids);
  const book = {};
  const unfrozen = {};
  const lockedByMat = {};
  const lockedByWo = {};
  for (const r of bookRows) {
    book[r.material_id] = qty(r.q);
    unfrozen[r.material_id] = Math.max(0, qty(r.q) - r.frozen);
  }
  for (const id of ids) {
    if (book[id] == null) book[id] = 0;
    lockedByMat[id] = 0;
    lockedByWo[id] = {};
  }
  for (const r of lockRows) {
    const mid = Number(r.material_id);
    const q = qty(r.qty);
    lockedByMat[mid] = (lockedByMat[mid] || 0) + q;
    if (!lockedByWo[mid]) lockedByWo[mid] = {};
    lockedByWo[mid][Number(r.work_order_id)] = q;
  }
  const available = {};
  for (const id of ids) {
    available[id] = Math.max(0, (unfrozen[id] || 0) - (lockedByMat[id] || 0));
  }
  return { book, unfrozen, locked: lockedByMat, available, lockedByWo };
}

function demandMap(workOrderId) {
  const rows = getDb()
    .prepare(
      `SELECT material_id, material_code, spec, remark, required_qty
       FROM work_order_bom_snapshot
       WHERE work_order_id = ? AND material_id IS NOT NULL`
    )
    .all(Number(workOrderId));
  const byId = {};
  for (const r of rows) {
    if (isDnpSnapshotRow(r)) continue;
    const mid = Number(r.material_id);
    byId[mid] = (byId[mid] || 0) + qty(r.required_qty);
  }
  return byId;
}

function getWo(workOrderId) {
  const row = getDb()
    .prepare('SELECT * FROM work_orders WHERE id = ?')
    .get(Number(workOrderId));
  if (!row) throw new AppError('生产单不存在', 404);
  return row;
}

function assertOpenForLock(wo) {
  if (!isOpenWorkOrder(wo)) throw new AppError('已结单或已中止，不能调整锁定', 400);
}

function appendLog(db, row) {
  const action = String(row.action || '');
  if (!LOCK_ACTIONS.has(action)) throw new AppError('锁定动作无效', 400);
  const q = qty(row.qty);
  if (!(q > 0)) return;
  db.prepare(
    `INSERT INTO wo_stock_lock_logs (
      work_order_id, material_id, qty, action, related_work_order_id,
      ref_type, ref_id, reason, operator_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    Number(row.workOrderId),
    Number(row.materialId),
    q,
    action,
    row.relatedWorkOrderId ? Number(row.relatedWorkOrderId) : null,
    row.refType || null,
    row.refId != null && row.refId !== '' ? Number(row.refId) : null,
    row.reason ? String(row.reason).trim() : null,
    row.operatorId || null
  );
}

function writeLockQty(db, workOrderId, materialId, nextQty) {
  const q = pos(nextQty);
  const current = db
    .prepare('SELECT id, qty FROM wo_stock_locks WHERE work_order_id = ? AND material_id = ?')
    .get(Number(workOrderId), Number(materialId));
  if (q <= 0) {
    if (current) {
      db.prepare('DELETE FROM wo_stock_locks WHERE id = ?').run(current.id);
    }
    return 0;
  }
  if (current) {
    db.prepare(
      `UPDATE wo_stock_locks SET qty = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
    ).run(q, current.id);
    return q;
  }
  db.prepare(
    `INSERT INTO wo_stock_locks (work_order_id, material_id, qty) VALUES (?, ?, ?)`
  ).run(Number(workOrderId), Number(materialId), q);
  return q;
}

function lineView(workOrderId, materialId, requiredQty, maps, issued) {
  const mid = Number(materialId);
  const book = maps.book[mid] || 0;
  const locked = maps.lockedByWo[mid]?.[Number(workOrderId)] || 0;
  const lockedTotal = maps.locked[mid] || 0;
  const lockedByOthers = Math.max(0, lockedTotal - locked);
  const available = maps.available[mid] || 0;
  const issuedQty = issued[mid] || 0;
  const remainingNeed = Math.max(0, pos(requiredQty) - issuedQty);
  const availableForThis = Math.max(0, (maps.unfrozen[mid] || 0) - lockedByOthers);
  const shortageQty = Math.max(0, remainingNeed - availableForThis);
  return {
    bookQty: book,
    availableQty: available,
    lockedQty: locked,
    lockedByOthersQty: lockedByOthers,
    issuedQty,
    remainingNeed,
    shortageQty,
    availableForThis,
    canSendQty: Math.min(remainingNeed, availableForThis),
  };
}

export function snapshotLockLines(workOrderId) {
  const demand = demandMap(workOrderId);
  const issued = issuedQtyMap(workOrderId);
  const ids = Object.keys(demand).map(Number);
  const maps = loadLockMaps(ids);
  const lines = ids.map((materialId) => ({
    materialId,
    requiredQty: demand[materialId] || 0,
    ...lineView(workOrderId, materialId, demand[materialId], maps, issued),
  }));
  return {
    lines,
    shortageCount: lines.filter((l) => l.shortageQty > 0).length,
    lockedCount: lines.filter((l) => l.lockedQty > 0).length,
  };
}

export function qtyViewForMaterial(workOrderId, materialId, requiredQty) {
  const maps = loadLockMaps([materialId]);
  const issued = issuedQtyMap(workOrderId);
  return lineView(workOrderId, materialId, requiredQty, maps, issued);
}

export function lockFromStock(workOrderId, operatorId, { inTransaction } = {}) {
  const wo = getWo(workOrderId);
  assertOpenForLock(wo);
  const db = getDb();
  return runTx(db, inTransaction, () => {
    const demand = demandMap(workOrderId);
    const issued = issuedQtyMap(workOrderId);
    const ids = Object.keys(demand).map(Number);
    let lockedKinds = 0;
    let lockedQtyTotal = 0;
    for (const materialId of ids) {
      const remainingNeed = Math.max(0, (demand[materialId] || 0) - (issued[materialId] || 0));
      const current = lockedQtyForWo(workOrderId, materialId);
      const need = Math.max(0, remainingNeed - current);
      if (!(need > 0)) continue;
      const add = Math.min(need, availableQty(materialId));
      if (!(add > 0)) continue;
      writeLockQty(db, workOrderId, materialId, current + add);
      appendLog(db, {
        workOrderId,
        materialId,
        qty: add,
        action: 'lock',
        reason: '从可用库存锁定',
        operatorId,
      });
      lockedKinds += 1;
      lockedQtyTotal += add;
    }
    if (!lockedKinds) throw new AppError('没有可锁定的可用库存，或需求已全部锁定', 400);
    return { lockedKinds, lockedQtyTotal, ...snapshotLockLines(workOrderId) };
  });
}

export function adjustLock(workOrderId, body = {}, operatorId, { inTransaction } = {}) {
  const wo = getWo(workOrderId);
  assertOpenForLock(wo);
  const materialId = Number(body.materialId);
  const delta = qty(body.qty);
  const action = body.action === 'release' ? 'release' : 'lock';
  if (!materialId) throw new AppError('请选择物料', 400);
  if (!(delta > 0)) throw new AppError('数量必须大于 0', 400);
  const mat = getDb().prepare('SELECT id FROM materials WHERE id = ?').get(materialId);
  if (!mat) throw new AppError('物料不存在', 400);

  const db = getDb();
  return runTx(db, inTransaction, () => {
    const current = lockedQtyForWo(workOrderId, materialId);
    if (action === 'release') {
      if (delta > current + 1e-9) throw new AppError(`本单锁定仅 ${current}，不能释放更多`, 400);
      writeLockQty(db, workOrderId, materialId, current - delta);
      appendLog(db, {
        workOrderId,
        materialId,
        qty: delta,
        action: 'release',
        reason: body.reason || '手动释放',
        operatorId,
      });
    } else {
      writeLockQty(db, workOrderId, materialId, current + delta);
      appendLog(db, {
        workOrderId,
        materialId,
        qty: delta,
        action: 'lock',
        reason: body.reason || '手动锁定',
        operatorId,
      });
    }
    return snapshotLockLines(workOrderId);
  });
}

/** 一次性写入本单锁定参考。不限制 BOM，不限制可用库存。 */
export function saveLocks(workOrderId, body = {}, operatorId, { inTransaction } = {}) {
  const wo = getWo(workOrderId);
  assertOpenForLock(wo);
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw new AppError('请填写锁定数量', 400);
  const reason = body.reason ? String(body.reason).trim() : '备料锁定调整';
  const db = getDb();
  return runTx(db, inTransaction, () => {
    const warnings = [];
    const changed = [];
    for (const it of items) {
      const materialId = Number(it.materialId);
      const nextQty = pos(it.qty);
      if (!materialId) throw new AppError('请选择物料', 400);
      if (!Number.isFinite(Number(it.qty)) || Number(it.qty) < 0) {
        throw new AppError('锁定数量不能为负数', 400);
      }
      const mat = db.prepare('SELECT id FROM materials WHERE id = ?').get(materialId);
      if (!mat) throw new AppError('物料不存在', 400);
      const current = lockedQtyForWo(workOrderId, materialId);
      const delta = nextQty - current;
      if (Math.abs(delta) <= 1e-9) continue;
      const availForThis = unfrozenQty(materialId) - totalOpenLockedQty(materialId, workOrderId);
      if (nextQty > availForThis + 1e-9) {
        warnings.push({
          materialId,
          message: `锁定 ${nextQty} 超过当前可用参考 ${Math.max(0, availForThis)}（已扣其他生产单锁定）`,
        });
      }
      writeLockQty(db, workOrderId, materialId, nextQty);
      appendLog(db, {
        workOrderId,
        materialId,
        qty: Math.abs(delta),
        action: delta > 0 ? 'lock' : 'release',
        reason,
        operatorId,
      });
      changed.push({ materialId, fromQty: current, toQty: nextQty });
    }
    if (!changed.length) throw new AppError('锁定数量没有变化', 400);
    return { changed, warnings, ...snapshotLockLines(workOrderId) };
  });
}

export function transferLock(fromWorkOrderId, body = {}, operatorId, { inTransaction } = {}) {
  const from = getWo(fromWorkOrderId);
  assertOpenForLock(from);
  const toId = Number(body.toWorkOrderId);
  const materialId = Number(body.materialId);
  const delta = qty(body.qty);
  if (!toId) throw new AppError('请选择调入生产单', 400);
  if (toId === Number(fromWorkOrderId)) throw new AppError('不能调拨到本单', 400);
  if (!materialId) throw new AppError('请选择物料', 400);
  if (!(delta > 0)) throw new AppError('数量必须大于 0', 400);
  const to = getWo(toId);
  assertOpenForLock(to);

  const db = getDb();
  return runTx(db, inTransaction, () => {
    const current = lockedQtyForWo(fromWorkOrderId, materialId);
    if (delta > current + 1e-9) throw new AppError(`本单锁定仅 ${current}，不能调出更多`, 400);
    const toCurrent = lockedQtyForWo(toId, materialId);
    writeLockQty(db, fromWorkOrderId, materialId, current - delta);
    writeLockQty(db, toId, materialId, toCurrent + delta);
    appendLog(db, {
      workOrderId: fromWorkOrderId,
      materialId,
      qty: delta,
      action: 'transfer_out',
      relatedWorkOrderId: toId,
      reason: body.reason || `调拨到 ${to.order_no}`,
      operatorId,
    });
    appendLog(db, {
      workOrderId: toId,
      materialId,
      qty: delta,
      action: 'transfer_in',
      relatedWorkOrderId: fromWorkOrderId,
      reason: body.reason || `从 ${from.order_no} 调入`,
      operatorId,
    });
    return snapshotLockLines(fromWorkOrderId);
  });
}

/** 出库后按实际数量减少本单锁定参考。出库可以超过锁定；超过时锁定归零，不报错。 */
export function consumeLocks(workOrderId, items = [], operatorId, ref = {}, { inTransaction } = {}) {
  const db = getDb();
  return runTx(db, inTransaction, () => {
    for (const it of items) {
      const materialId = Number(it.materialId);
      const outboundQty = pos(it.quantity);
      if (!materialId || !(outboundQty > 0)) continue;
      const current = lockedQtyForWo(workOrderId, materialId);
      const consume = Math.min(current, outboundQty);
      if (!(consume > 0)) continue;
      writeLockQty(db, workOrderId, materialId, current - consume);
      appendLog(db, {
        workOrderId,
        materialId,
        qty: consume,
        action: 'consume',
        refType: ref.refType || 'outbound_order',
        refId: ref.refId,
        reason: ref.reason || '确认寄送出库核销',
        operatorId,
      });
    }
    return snapshotLockLines(workOrderId);
  });
}

/** 已停用：到货只增加库存，不自动补锁。保留函数以免旧调用崩溃。 */
export function relockFromInbound() {
  return { skipped: true };
}

export function releaseAllForWorkOrder(workOrderId, operatorId, reason, { inTransaction } = {}) {
  const db = getDb();
  return runTx(db, inTransaction, () => {
    const rows = db
      .prepare('SELECT material_id, qty FROM wo_stock_locks WHERE work_order_id = ? AND qty > 0')
      .all(Number(workOrderId));
    for (const row of rows) {
      writeLockQty(db, workOrderId, row.material_id, 0);
      appendLog(db, {
        workOrderId,
        materialId: row.material_id,
        qty: row.qty,
        action: 'release',
        reason: reason || '生产单关闭释放锁定',
        operatorId,
      });
    }
    return { releasedKinds: rows.length };
  });
}

export function listLockLogs(workOrderId, query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 50));
  const offset = (page - 1) * pageSize;
  const db = getDb();
  const total = db
    .prepare('SELECT COUNT(*) AS c FROM wo_stock_lock_logs WHERE work_order_id = ?')
    .get(Number(workOrderId)).c;
  const rows = db
    .prepare(
      `SELECT l.*, m.material_code, m.material_name, m.spec,
              wo.order_no AS related_order_no,
              u.display_name AS operator_name
       FROM wo_stock_lock_logs l
       JOIN materials m ON m.id = l.material_id
       LEFT JOIN work_orders wo ON wo.id = l.related_work_order_id
       LEFT JOIN users u ON u.id = l.operator_id
       WHERE l.work_order_id = ?
       ORDER BY l.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(Number(workOrderId), pageSize, offset);
  return {
    list: rows.map((r) => ({
      id: r.id,
      workOrderId: r.work_order_id,
      materialId: r.material_id,
      materialCode: r.material_code,
      materialName: r.material_name,
      spec: r.spec,
      qty: r.qty,
      action: r.action,
      actionLabel: ACTION_LABEL[r.action] || r.action,
      relatedWorkOrderId: r.related_work_order_id,
      relatedOrderNo: r.related_order_no,
      refType: r.ref_type,
      refId: r.ref_id,
      reason: r.reason,
      operatorName: r.operator_name,
      createdAt: r.created_at,
    })),
    total,
    page,
    pageSize,
  };
}

export function listLocksByMaterial(materialId) {
  const rows = getDb()
    .prepare(
      `SELECT l.*, wo.order_no, wo.status, wo.flow_status, p.product_name
       FROM wo_stock_locks l
       JOIN work_orders wo ON wo.id = l.work_order_id
       LEFT JOIN products p ON p.id = wo.product_id
       WHERE l.material_id = ? AND l.qty > 0
       ORDER BY l.updated_at DESC, l.id DESC`
    )
    .all(Number(materialId));
  return {
    ...inventoryLockView(materialId),
    list: rows.map((r) => ({
      id: r.id,
      workOrderId: r.work_order_id,
      orderNo: r.order_no,
      productName: r.product_name,
      qty: r.qty,
      open: isOpenWorkOrder(r),
    })),
  };
}
