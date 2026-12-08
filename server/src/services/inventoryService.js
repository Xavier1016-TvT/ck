import { batchFreezeAvailable } from '../db/batchFreezeSchema.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';

function todayDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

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

function updateSummary(materialId, afterQty) {
  const db = getDb();
  const mid = Number(materialId);
  ensureInventoryRow(mid);
  db.prepare(
    `UPDATE inventory SET quantity = ?, updated_at = datetime('now', 'localtime')
     WHERE material_id = ?`
  ).run(afterQty, mid);
}

function insertMaterialTxn({
  materialId,
  txnType,
  direction,
  quantity,
  beforeQty,
  afterQty,
  refType,
  refId,
  refNo,
  operatorId,
  remark,
}) {
  const db = getDb();
  const txnNo = nextBizNo('TXN', 'ls', 3);
  const result = db
    .prepare(
      `INSERT INTO stock_transactions (
        txn_no, material_id, txn_type, direction, quantity,
        before_qty, after_qty, ref_type, ref_id, ref_no, operator_id, remark
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      txnNo,
      Number(materialId),
      txnType,
      direction,
      quantity,
      beforeQty,
      afterQty,
      refType,
      refId ?? null,
      refNo ?? null,
      operatorId ?? null,
      remark ?? null
    );
  return Number(result.lastInsertRowid);
}

function insertTxnBatchLine(txnId, batchId, quantity, beforeQty, afterQty) {
  getDb()
    .prepare(
      `INSERT INTO stock_txn_batch_lines (txn_id, batch_id, quantity, before_qty, after_qty)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(txnId, batchId, quantity, beforeQty, afterQty);
}

function resolveLotNo(lotNo) {
  const trimmed = lotNo ? String(lotNo).trim() : '';
  return trimmed || nextBizNo('LOT', 'B', 3);
}

/**
 * 入库建批：新建批次 + 汇总增加 + 物料流水 + 批次流水行
 */
export function applyInboundToBatch({
  materialId,
  quantity,
  lotNo,
  inboundItemId,
  inboundDate,
  sourceType = 'inbound',
  txnType = 'inbound',
  refType,
  refId,
  refNo,
  operatorId,
  remark,
}) {
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new AppError('入库数量必须大于 0', 400);
  }

  const db = getDb();
  const mid = Number(materialId);
  const before = getInventoryQty(mid);
  const after = before + qty;
  const lot = resolveLotNo(lotNo);
  const date = inboundDate || todayDate();

  const batchResult = db
    .prepare(
      `INSERT INTO inventory_batches (
         material_id, lot_no, inbound_date, inbound_qty, remaining_qty,
         inbound_item_id, source_type, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`
    )
    .run(mid, lot, date, qty, qty, inboundItemId ?? null, sourceType);

  const batchId = Number(batchResult.lastInsertRowid);
  updateSummary(mid, after);

  const txnId = insertMaterialTxn({
    materialId: mid,
    txnType,
    direction: 1,
    quantity: qty,
    beforeQty: before,
    afterQty: after,
    refType,
    refId,
    refNo,
    operatorId,
    remark,
  });
  insertTxnBatchLine(txnId, batchId, qty, 0, qty);

  return { batchId, lotNo: lot, afterQty: after, txnId };
}

/** 入库没填备注或填 0：算出库时的「默认」批次 */
export function isDefaultInboundRemark(v) {
  if (v == null) return true;
  const s = String(v).trim();
  return s === '' || s === '0';
}

const INBOUND_REMARK_SQL = `COALESCE(
  ii.remark,
  (
    SELECT st.remark
    FROM stock_txn_batch_lines bl
    JOIN stock_transactions st ON st.id = bl.txn_id
    WHERE bl.batch_id = b.id AND st.direction = 1
    ORDER BY st.id ASC
    LIMIT 1
  )
)`;

export function applyOutboundFifo({
  materialId,
  quantity,
  outboundItemId,
  refType,
  refId,
  refNo,
  operatorId,
  remark,
  txnType = 'outbound',
  inboundRemarkMatch,
  inboundBrandMatch,
  eligibleBatchIds,
}) {
  const needQty = Number(quantity);
  if (!Number.isFinite(needQty) || needQty <= 0) {
    throw new AppError('出库数量必须大于 0', 400);
  }

  const db = getDb();
  const mid = Number(materialId);
  const before = getInventoryQty(mid);
  if (before < needQty) {
    throw new AppError(`库存不足，当前 ${before}，本次需出库 ${needQty}`, 400);
  }

  const rows = db
    .prepare(
      `SELECT b.id, b.lot_no, b.remaining_qty,
              ${batchFreezeAvailable(db) ? 'b.frozen_qty' : '0'} AS frozen_qty,
              ${INBOUND_REMARK_SQL} AS inbound_remark,
              ii.brand AS inbound_brand
       FROM inventory_batches b
       LEFT JOIN inbound_items ii ON ii.id = b.inbound_item_id
       WHERE b.material_id = ? AND b.remaining_qty > 0
       ORDER BY b.inbound_date ASC, b.id ASC`
    )
    .all(mid);

  let batches = rows;
  if (inboundBrandMatch != null && String(inboundBrandMatch).trim() !== '') {
    const want = String(inboundBrandMatch).trim();
    batches = rows.filter((b) => String(b.inbound_brand || '').trim() === want);
  } else if (inboundRemarkMatch === 'default') {
    batches = rows.filter(
      (b) => isDefaultInboundRemark(b.inbound_remark) && isDefaultInboundRemark(b.inbound_brand)
    );
  } else if (inboundRemarkMatch != null && String(inboundRemarkMatch).trim() !== '') {
    const want = String(inboundRemarkMatch).trim();
    batches = rows.filter((b) => String(b.inbound_remark || '').trim() === want);
  }

  // Optional candidate policy only; FIFO ordering and allocation remain unchanged.
  if (eligibleBatchIds) batches = batches.filter((b) => eligibleBatchIds.includes(b.id));

  const usable = batches.reduce((sum, batch) => sum + (batch.remaining_qty - batch.frozen_qty), 0);
  if (usable < needQty && batches.some(batch => batch.frozen_qty > 0)) {
    throw new AppError(`排除冻结数量后批次余额不足，可扣 ${usable}，需扣 ${needQty}`, 400);
  }
  let left = needQty;
  const allocs = [];
  const updateBatch = db.prepare(
    `UPDATE inventory_batches SET
       remaining_qty = ?, status = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  );
  const insertAlloc = db.prepare(
    `INSERT INTO outbound_batch_allocs (
       outbound_item_id, batch_id, quantity, before_qty, after_qty
     ) VALUES (?, ?, ?, ?, ?)`
  );

  for (const batch of batches) {
    if (left <= 0) break;
    const batchBefore = Number(batch.remaining_qty);
    const avail = batchBefore - batch.frozen_qty;
    if (avail <= 0) continue;
    const take = Math.min(avail, left);
    const batchAfter = take === avail ? batch.frozen_qty : batchBefore - take;
    updateBatch.run(batchAfter, batchAfter === 0 ? 'closed' : 'open', batch.id);

    const alloc = {
      batchId: batch.id,
      lotNo: batch.lot_no,
      quantity: take,
      beforeQty: batchBefore,
      afterQty: batchAfter,
    };
    allocs.push(alloc);

    if (outboundItemId) {
      insertAlloc.run(outboundItemId, batch.id, take, batchBefore, batchAfter);
    }
    left -= take;
  }

  if (left > 0) {
    if (inboundBrandMatch) {
      throw new AppError(`品牌「${inboundBrandMatch}」对应批次剩余不足，仍差 ${left}`, 400);
    }
    if (inboundRemarkMatch === 'default') {
      throw new AppError(
        `默认批次剩余不足，仍差 ${left}（有品牌或特殊备注的批次请先选品牌/备注）`,
        400
      );
    }
    if (inboundRemarkMatch) {
      throw new AppError(`备注「${inboundRemarkMatch}」对应批次剩余不足，仍差 ${left}`, 400);
    }
    throw new AppError(`库存批次不足，仍差 ${left}`, 400);
  }

  const after = before - needQty;
  updateSummary(mid, after);

  const txnId = insertMaterialTxn({
    materialId: mid,
    txnType,
    direction: -1,
    quantity: needQty,
    beforeQty: before,
    afterQty: after,
    refType,
    refId,
    refNo,
    operatorId,
    remark,
  });

  for (const a of allocs) {
    insertTxnBatchLine(txnId, a.batchId, a.quantity, a.beforeQty, a.afterQty);
  }

  return { afterQty: after, allocs, txnId };
}

/**
 * 指定批次出库（数量不得超过该批剩余）
 */
export function applyOutboundFromBatch({
  materialId,
  batchId,
  quantity,
  outboundItemId,
  refType,
  refId,
  refNo,
  operatorId,
  remark,
  txnType = 'outbound',
}) {
  const needQty = Number(quantity);
  const bid = Number(batchId);
  if (!Number.isFinite(needQty) || needQty <= 0) {
    throw new AppError('出库数量必须大于 0', 400);
  }
  if (!bid) throw new AppError('请选择批次', 400);

  const db = getDb();
  const mid = Number(materialId);
  const batch = db
    .prepare(
      `SELECT id, material_id, lot_no, remaining_qty, ${batchFreezeAvailable(db) ? 'frozen_qty' : '0'} AS frozen_qty FROM inventory_batches WHERE id = ?`
    )
    .get(bid);
  if (!batch) throw new AppError('批次不存在', 400);
  if (Number(batch.material_id) !== mid) {
    throw new AppError('所选批次不属于该物料', 400);
  }
  const avail = Number(batch.remaining_qty) - batch.frozen_qty;
  if (avail < needQty) {
    throw new AppError(
      `批次 ${batch.lot_no} 剩余不足：当前 ${avail}，出库 ${needQty}`,
      400
    );
  }

  const before = getInventoryQty(mid);
  if (before < needQty) {
    throw new AppError(`库存不足，当前 ${before}，本次需出库 ${needQty}`, 400);
  }

  const batchBefore = Number(batch.remaining_qty);
  const batchAfter = needQty === avail ? batch.frozen_qty : batchBefore - needQty;
  db.prepare(
    `UPDATE inventory_batches SET
       remaining_qty = ?, status = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(batchAfter, batchAfter === 0 ? 'closed' : 'open', bid);

  if (outboundItemId) {
    db.prepare(
      `INSERT INTO outbound_batch_allocs (
         outbound_item_id, batch_id, quantity, before_qty, after_qty
       ) VALUES (?, ?, ?, ?, ?)`
    ).run(outboundItemId, bid, needQty, batchBefore, batchAfter);
  }

  const after = before - needQty;
  updateSummary(mid, after);

  const txnId = insertMaterialTxn({
    materialId: mid,
    txnType,
    direction: -1,
    quantity: needQty,
    beforeQty: before,
    afterQty: after,
    refType,
    refId,
    refNo,
    operatorId,
    remark,
  });
  insertTxnBatchLine(txnId, bid, needQty, batchBefore, batchAfter);

  return {
    afterQty: after,
    allocs: [
      {
        batchId: bid,
        lotNo: batch.lot_no,
        quantity: needQty,
        beforeQty: batchBefore,
        afterQty: batchAfter,
      },
    ],
    txnId,
  };
}

/**
 * 出库入口：有 batchId 则指定批次，否则 FIFO
 */
export function applyOutbound({
  materialId,
  quantity,
  batchId,
  outboundItemId,
  refType,
  refId,
  refNo,
  operatorId,
  remark,
  txnType = 'outbound',
  inboundRemarkMatch,
  inboundBrandMatch,
  eligibleBatchIds,
}) {
  if (batchId) {
    return applyOutboundFromBatch({
      materialId,
      batchId,
      quantity,
      outboundItemId,
      refType,
      refId,
      refNo,
      operatorId,
      remark,
      txnType,
    });
  }
  return applyOutboundFifo({
    materialId,
    quantity,
    outboundItemId,
    refType,
    refId,
    refNo,
    operatorId,
    remark,
    txnType,
    inboundRemarkMatch,
    inboundBrandMatch,
    eligibleBatchIds,
  });
}

/**
 * 盘点差额：盘盈建调整批；盘亏 FIFO 扣批（不写 outbound_batch_allocs）
 */
export function applyAdjustDiff({
  materialId,
  diff,
  refType,
  refId,
  refNo,
  operatorId,
  remark,
}) {
  const amount = Number(diff);
  if (!Number.isFinite(amount) || amount === 0) {
    return { afterQty: getInventoryQty(materialId), allocs: [] };
  }

  if (amount > 0) {
    const result = applyInboundToBatch({
      materialId,
      quantity: amount,
      lotNo: null,
      inboundItemId: null,
      sourceType: 'adjust',
      txnType: 'adjust',
      refType,
      refId,
      refNo,
      operatorId,
      remark,
    });
    return { afterQty: result.afterQty, batchId: result.batchId, allocs: [] };
  }

  return applyOutboundFifo({
    materialId,
    quantity: Math.abs(amount),
    outboundItemId: null,
    refType,
    refId,
    refNo,
    operatorId,
    remark,
    txnType: 'adjust',
  });
}

/**
 * 兼容旧调用：按正负分别走建批 / FIFO
 * @deprecated 优先使用 applyInboundToBatch / applyOutboundFifo / applyAdjustDiff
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

  if (txnType === 'adjust') {
    const r = applyAdjustDiff({
      materialId,
      diff: amount,
      refType,
      refId,
      refNo,
      operatorId,
      remark,
    });
    return r.afterQty;
  }

  if (amount > 0) {
    const r = applyInboundToBatch({
      materialId,
      quantity: amount,
      refType,
      refId,
      refNo,
      operatorId,
      remark,
      sourceType: 'inbound',
    });
    return r.afterQty;
  }

  const r = applyOutboundFifo({
    materialId,
    quantity: Math.abs(amount),
    refType,
    refId,
    refNo,
    operatorId,
    remark,
    txnType: txnType || 'outbound',
  });
  return r.afterQty;
}

export function listBatchesByMaterial(materialId, { includeClosed = false } = {}) {
  const db = getDb();
  const mid = Number(materialId);
  const where = includeClosed
    ? 'WHERE b.material_id = ?'
    : 'WHERE b.material_id = ? AND b.remaining_qty > 0';
  const rows = db
    .prepare(
      `SELECT b.*, m.material_code, m.material_name,
              COALESCE(
                ii.remark,
                (
                  SELECT st.remark
                  FROM stock_txn_batch_lines bl
                  JOIN stock_transactions st ON st.id = bl.txn_id
                  WHERE bl.batch_id = b.id AND st.direction = 1
                  ORDER BY st.id ASC
                  LIMIT 1
                )
              ) AS inbound_remark,
              ii.supplier_name AS inbound_supplier,
              ii.brand AS inbound_brand,
              ii.express_no AS inbound_express_no,
              ii.location_remark AS inbound_location_remark
       FROM inventory_batches b
       JOIN materials m ON m.id = b.material_id
       LEFT JOIN inbound_items ii ON ii.id = b.inbound_item_id
       ${where}
       ORDER BY b.inbound_date ASC, b.id ASC`
    )
    .all(mid);

  return rows.map((r) => ({
    id: r.id,
    materialId: r.material_id,
    materialCode: r.material_code,
    materialName: r.material_name,
    lotNo: r.lot_no,
    inboundDate: r.inbound_date,
    inboundQty: r.inbound_qty,
    remainingQty: r.remaining_qty,
    freezeAvailable: r.frozen_qty != null,
    frozenQty: r.frozen_qty ?? 0,
    unfrozenQty: r.remaining_qty - (r.frozen_qty ?? 0),
    inboundItemId: r.inbound_item_id,
    inboundRemark: r.inbound_remark || null,
    inboundSupplier: r.inbound_supplier || null,
    inboundBrand: r.inbound_brand || null,
    inboundExpressNo: r.inbound_express_no || null,
    locationRemark: r.inbound_location_remark || null,
    sourceType: r.source_type,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function listAllocsByOutboundItemIds(itemIds) {
  if (!itemIds?.length) return [];
  const db = getDb();
  const placeholders = itemIds.map(() => '?').join(',');
  const sequenceByItem = new Map();
  return db
    .prepare(
      `SELECT a.*, b.lot_no, b.inbound_date, ii.brand AS inbound_brand
       FROM outbound_batch_allocs a
       LEFT JOIN inventory_batches b ON b.id = a.batch_id
       LEFT JOIN inbound_items ii ON ii.id = b.inbound_item_id
       WHERE a.outbound_item_id IN (${placeholders})
       ORDER BY a.id ASC`
    )
    .all(...itemIds.map(Number))
    .map((r) => ({
      id: r.id,
      sequence: sequenceByItem.set(r.outbound_item_id, (sequenceByItem.get(r.outbound_item_id) || 0) + 1).get(r.outbound_item_id),
      brand: r.inbound_brand || null,
      outboundItemId: r.outbound_item_id,
      batchId: r.batch_id,
      lotNo: r.lot_no,
      inboundDate: r.inbound_date,
      quantity: r.quantity,
      beforeQty: r.before_qty,
      afterQty: r.after_qty,
    }));
}

export function listTxnBatchLines(txnIds) {
  if (!txnIds?.length) return [];
  const db = getDb();
  const placeholders = txnIds.map(() => '?').join(',');
  return db
    .prepare(
      `SELECT l.*, b.lot_no, b.inbound_date
       FROM stock_txn_batch_lines l
       JOIN inventory_batches b ON b.id = l.batch_id
       WHERE l.txn_id IN (${placeholders})
       ORDER BY l.id ASC`
    )
    .all(...txnIds.map(Number))
    .map((r) => ({
      id: r.id,
      txnId: r.txn_id,
      batchId: r.batch_id,
      lotNo: r.lot_no,
      inboundDate: r.inbound_date,
      quantity: r.quantity,
      beforeQty: r.before_qty,
      afterQty: r.after_qty,
    }));
}

/**
 * 物料转换：把错误编码上的库存转到正确编码（FIFO 扣源物料，目标建调整批）
 */
export function convertMaterialStock({
  fromMaterialId,
  toMaterialId,
  quantity,
  operatorId,
  remark,
}) {
  const fromId = Number(fromMaterialId);
  const toId = Number(toMaterialId);
  const qty = Number(quantity);

  if (!fromId || !toId) throw new AppError('请选择源物料与目标物料', 400);
  if (fromId === toId) throw new AppError('源物料与目标物料不能相同', 400);
  if (!Number.isFinite(qty) || qty <= 0) throw new AppError('转换数量必须大于 0', 400);

  const db = getDb();
  const fromMat = db
    .prepare('SELECT id, material_code, material_name, status FROM materials WHERE id = ?')
    .get(fromId);
  const toMat = db
    .prepare('SELECT id, material_code, material_name, status FROM materials WHERE id = ?')
    .get(toId);
  if (!fromMat) throw new AppError('源物料不存在', 404);
  if (!toMat) throw new AppError('目标物料不存在', 404);
  if (fromMat.status !== 1) throw new AppError('源物料已停用', 400);
  if (toMat.status !== 1) throw new AppError('目标物料已停用', 400);

  const available = getInventoryQty(fromId);
  if (qty > available) {
    throw new AppError(`源物料库存不足，当前 ${available}，转换 ${qty}`, 400);
  }

  const convertNo = nextBizNo('CVT', 'CV');
  const note =
    remark && String(remark).trim()
      ? String(remark).trim()
      : `物料转换 ${fromMat.material_code} → ${toMat.material_code}`;

  db.exec('BEGIN');
  try {
    const out = applyOutboundFifo({
      materialId: fromId,
      quantity: qty,
      outboundItemId: null,
      refType: 'material_convert',
      refId: null,
      refNo: convertNo,
      operatorId,
      remark: `${note}（转出）`,
      txnType: 'adjust',
    });

    const inn = applyInboundToBatch({
      materialId: toId,
      quantity: qty,
      lotNo: null,
      inboundItemId: null,
      sourceType: 'adjust',
      txnType: 'adjust',
      refType: 'material_convert',
      refId: null,
      refNo: convertNo,
      operatorId,
      remark: `${note}（转入）`,
    });

    db.exec('COMMIT');
    return {
      convertNo,
      quantity: qty,
      from: {
        materialId: fromId,
        materialCode: fromMat.material_code,
        materialName: fromMat.material_name,
        afterQty: out.afterQty,
      },
      to: {
        materialId: toId,
        materialCode: toMat.material_code,
        materialName: toMat.material_name,
        afterQty: inn.afterQty,
        batchId: inn.batchId,
      },
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
