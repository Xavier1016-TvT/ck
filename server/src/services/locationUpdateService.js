import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';

function normalizeLocation(value) {
  if (value == null) return '';
  return String(value).trim();
}

/** 在库批次（可改库位） */
export function listUpdatableBatches(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50));
  const offset = (page - 1) * pageSize;

  const where = ['b.remaining_qty > 0', 'm.status = 1'];
  const params = [];

  const location = normalizeLocation(query.location || query.locationRemark);
  if (location) {
    where.push(`IFNULL(TRIM(ii.location_remark), '') LIKE ?`);
    params.push(`%${location}%`);
  }

  const keyword = normalizeLocation(query.q);
  if (keyword) {
    where.push(
      `(m.material_code LIKE ? OR IFNULL(m.spec,'') LIKE ? OR IFNULL(m.package,'') LIKE ? OR IFNULL(m.material_name,'') LIKE ?)`
    );
    const like = `%${keyword}%`;
    params.push(like, like, like, like);
  }

  const whereSql = `WHERE ${where.join(' AND ')}`;
  const db = getDb();

  const total = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM inventory_batches b
       JOIN materials m ON m.id = b.material_id
       JOIN inbound_items ii ON ii.id = b.inbound_item_id
       ${whereSql}`
    )
    .get(...params).cnt;

  const rows = db
    .prepare(
      `SELECT b.id AS batch_id, b.material_id, b.remaining_qty, b.inbound_date, b.lot_no,
              m.material_code, m.material_name, m.spec, m.package,
              ii.id AS inbound_item_id, ii.location_remark
       FROM inventory_batches b
       JOIN materials m ON m.id = b.material_id
       JOIN inbound_items ii ON ii.id = b.inbound_item_id
       ${whereSql}
       ORDER BY IFNULL(TRIM(ii.location_remark), '') COLLATE NOCASE, m.material_code ASC, b.id ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  return {
    list: rows.map((r) => ({
      batchId: r.batch_id,
      materialId: r.material_id,
      materialCode: r.material_code,
      materialName: r.material_name,
      spec: r.spec,
      package: r.package,
      lotNo: r.lot_no,
      inboundDate: r.inbound_date,
      remainingQty: r.remaining_qty,
      inboundItemId: r.inbound_item_id,
      locationRemark: r.location_remark || null,
    })),
    total,
    page,
    pageSize,
  };
}

/**
 * 更新在库批次库位（只改 inbound_items.location_remark，不动数量）
 * updates: [{ batchId, locationRemark }]
 */
export function updateBatchLocations(body = {}) {
  const updates = Array.isArray(body.updates) ? body.updates : [];
  if (!updates.length) throw new AppError('请选择要更新的批次', 400);

  const db = getDb();
  const findBatch = db.prepare(
    `SELECT b.id, b.remaining_qty, b.inbound_item_id
     FROM inventory_batches b
     WHERE b.id = ? AND b.remaining_qty > 0`
  );
  const patchItem = db.prepare(
    `UPDATE inbound_items SET location_remark = ? WHERE id = ?`
  );

  const resolved = [];
  const seenBatch = new Set();

  for (const row of updates) {
    const batchId = Number(row.batchId);
    if (!batchId || seenBatch.has(batchId)) continue;
    seenBatch.add(batchId);

    const batch = findBatch.get(batchId);
    if (!batch) {
      throw new AppError(`批次 ${batchId} 不存在或已无库存`, 400);
    }

    const locationRemark = normalizeLocation(row.locationRemark) || null;
    resolved.push({
      batchId,
      inboundItemId: batch.inbound_item_id,
      locationRemark,
    });
  }

  if (!resolved.length) throw new AppError('没有有效的更新项', 400);

  db.exec('BEGIN');
  try {
    for (const it of resolved) {
      patchItem.run(it.locationRemark, it.inboundItemId);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { updated: resolved.length, items: resolved };
}
