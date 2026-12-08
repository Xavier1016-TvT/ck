import { getDb } from '../db/index.js';
import { batchFreezeAvailable } from '../db/batchFreezeSchema.js';
import { AppError } from '../utils/AppError.js';

export function frozenTotalSql(db, materialSql) {
  return batchFreezeAvailable(db)
    ? `COALESCE((SELECT SUM(frozen_qty) FROM inventory_batches WHERE material_id = ${materialSql}), 0)`
    : '0';
}

export function batchFreezeHistory(batchId, db = getDb()) {
  if (!batchFreezeAvailable(db)) return [];
  return db.prepare('SELECT * FROM inventory_batch_freeze_events WHERE batch_id=? ORDER BY id DESC').all(batchId);
}

export function changeBatchFreeze(batchId, body, operatorId, db = getDb()) {
  if (!batchFreezeAvailable(db)) throw new AppError('批次冻结尚未升级', 409);
  const { action, whole } = body;
  const reason = String(body.reason ?? '').trim();
  if (!['freeze', 'unfreeze'].includes(action) || !reason || reason.length > 500) {
    throw new AppError('请选择冻结或解冻，并填写原因（最多500字）', 400);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const batch = db.prepare('SELECT remaining_qty, frozen_qty FROM inventory_batches WHERE id=?').get(batchId);
    if (!batch) throw new AppError('批次不存在', 404);
    const before = batch.frozen_qty;
    if (body.expectedFrozenQty !== before || body.expectedRemainingQty !== batch.remaining_qty) {
      throw new AppError('批次余额或冻结量已变化，请刷新后重试', 409);
    }
    const limit = action === 'freeze' ? batch.remaining_qty - before : before;
    const quantity = whole === true ? limit : Number(body.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > limit) {
      throw new AppError('操作数量超出批次可冻结或可解冻数量', 400);
    }
    const after = action === 'freeze'
      ? (quantity === limit ? batch.remaining_qty : before + quantity)
      : before - quantity;
    if (after === before) throw new AppError('数量精度不足', 400);
    db.prepare('UPDATE inventory_batches SET frozen_qty=?, updated_at=datetime(\'now\',\'localtime\') WHERE id=?').run(after, batchId);
    const event = db.prepare(`INSERT INTO inventory_batch_freeze_events
      (batch_id, action, quantity, reason, operator_id, before_qty, after_qty)
      VALUES (?,?,?,?,?,?,?) RETURNING *`).get(batchId, action, Math.abs(after-before), reason, operatorId, before, after);
    db.exec('COMMIT');
    return event;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
