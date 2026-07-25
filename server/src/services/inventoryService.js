import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';

export function getInventoryQty(materialId) {
  const row = getDb()
    .prepare('SELECT quantity FROM inventory WHERE material_id = ?')
    .get(Number(materialId));
  return row ? Number(row.quantity) : 0;
}

export function ensureInventoryRow(materialId) {
  const db = getDb();
  const id = Number(materialId);
  const existing = db.prepare('SELECT id FROM inventory WHERE material_id = ?').get(id);
  if (!existing) {
    db.prepare('INSERT INTO inventory (material_id, quantity) VALUES (?, 0)').run(id);
  }
}

/**
 * 唯一库存写入入口（调用方需自行处于事务中，或单独调用）
 * delta > 0 增加；delta < 0 减少；delta = 0 不写流水
 * 减少时若不足则抛错（禁止负库存）
 */
export function applyStockChange({
  materialId,
  delta,
  txnType,
  refType,
  refId,
  refNo,
  operatorId,
  remark,
}) {
  const amount = Number(delta);
  if (!Number.isFinite(amount) || amount === 0) {
    return getInventoryQty(materialId);
  }

  const db = getDb();
  const mid = Number(materialId);
  ensureInventoryRow(mid);

  const row = db.prepare('SELECT quantity FROM inventory WHERE material_id = ?').get(mid);
  const before = Number(row.quantity);
  const after = before + amount;

  if (after < 0) {
    throw new AppError(`库存不足，当前 ${before}，本次需出库 ${Math.abs(amount)}`, 400);
  }

  db.prepare(
    `UPDATE inventory SET quantity = ?, updated_at = datetime('now', 'localtime')
     WHERE material_id = ?`
  ).run(after, mid);

  const txnNo = nextBizNo('TXN', 'TXN', 6);
  db.prepare(
    `INSERT INTO stock_transactions (
      txn_no, material_id, txn_type, direction, quantity,
      before_qty, after_qty, ref_type, ref_id, ref_no, operator_id, remark
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    txnNo,
    mid,
    txnType,
    amount > 0 ? 1 : -1,
    Math.abs(amount),
    before,
    after,
    refType,
    refId ?? null,
    refNo ?? null,
    operatorId ?? null,
    remark ?? null
  );

  return after;
}
