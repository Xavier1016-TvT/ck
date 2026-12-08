import { historicalCode, findMaterialByCode } from './materialCorrectionService.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import { hasOutboundOrderName } from '../db/outboundOrderName.js';
import { normalizeSelection, readSelection, saveSelection, selectOutboundBatches } from './outboundSelection.js';
import { applyOutbound, getInventoryQty, listAllocsByOutboundItemIds, listBatchesByMaterial } from './inventoryService.js';
import {
  loadCorrectionsForOutbound,
  optionalItemRefId,
  validateOutboundCorrectionRef,
} from './correctionRef.js';

const TYPE_LABEL = { production: '生产领料', scrap: '报废', other: '其他出' };
function saveOrderName(db, id, body) {
  if (body.orderName === undefined) return;
  const value = String(body.orderName ?? '').trim() || null;
  if (!hasOutboundOrderName(db)) {
    if (value) throw new AppError('订单名称字段尚未升级，请先执行 migrate-outbound-order-name.mjs', 400);
    return;
  }
  db.prepare('UPDATE outbound_orders SET order_name=? WHERE id=?').run(value, id);
}
export const WO_ISSUE_KIND_LABEL = { first_kit: '首次备料', replenish: '补料' };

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

export function nextWorkOrderIssueKind(workOrderId) {
  const db = getDb();
  const outCnt =
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM outbound_orders
         WHERE work_order_id = ? AND outbound_type = 'production' AND status = 'confirmed'`
      )
      .get(Number(workOrderId))?.c || 0;
  let sendCnt = 0;
  const sendTable = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='work_order_factory_sends'`)
    .get();
  if (sendTable) {
    sendCnt =
      db
        .prepare(`SELECT COUNT(*) AS c FROM work_order_factory_sends WHERE work_order_id = ?`)
        .get(Number(workOrderId))?.c || 0;
  }
  return Number(outCnt) + Number(sendCnt) > 0 ? 'replenish' : 'first_kit';
}

function resolveWorkOrderLink(db, body, correctionRef = {}) {
  let workOrderId =
    body.workOrderId != null && body.workOrderId !== '' ? Number(body.workOrderId) : null;
  let woIssueKind = body.woIssueKind ? String(body.woIssueKind).trim() : null;
  const refOutId = correctionRef.refOutboundOrderId || null;
  if (refOutId) {
    const orig = db
      .prepare('SELECT work_order_id, wo_issue_kind FROM outbound_orders WHERE id = ?')
      .get(Number(refOutId));
    if (orig?.work_order_id) {
      if (!workOrderId) workOrderId = Number(orig.work_order_id);
      if (!woIssueKind) woIssueKind = orig.wo_issue_kind || null;
    }
  }
  if (!workOrderId) return { workOrderId: null, woIssueKind: null };
  const wo = db.prepare('SELECT id FROM work_orders WHERE id = ?').get(workOrderId);
  if (!wo) throw new AppError('关联生产单不存在', 400);
  if (!woIssueKind) woIssueKind = nextWorkOrderIssueKind(workOrderId);
  if (!['first_kit', 'replenish'].includes(woIssueKind)) {
    throw new AppError('出库种类须为首次备料或补料', 400);
  }
  return { workOrderId, woIssueKind };
}

function mapOrder(row, items = [], allocsByItemId = {}, extras = {}) {
  if (!row) return null;
  return {
    id: row.id,
    orderNo: row.order_no,
    outboundType: row.outbound_type,
    outboundTypeLabel: TYPE_LABEL[row.outbound_type] || row.outbound_type,
    department: row.department,
    expressNo: row.express_no,
    warehouseRemark: row.warehouse_remark,
    orderName: row.order_name ?? null,
    refInboundOrderId: row.ref_inbound_order_id ?? null,
    refInboundOrderNo: row.ref_inbound_order_no ?? null,
    refOutboundOrderId: row.ref_outbound_order_id ?? null,
    refOutboundOrderNo: row.ref_outbound_order_no ?? null,
    correctionType: row.correction_type ?? null,
    workOrderId: row.work_order_id ?? null,
    workOrderNo: row.work_order_no ?? null,
    woIssueKind: row.wo_issue_kind ?? null,
    woIssueKindLabel: row.wo_issue_kind ? WO_ISSUE_KIND_LABEL[row.wo_issue_kind] || row.wo_issue_kind : null,
    status: row.status,
    operatorId: row.operator_id,
    operatorName: row.operator_name || null,
    confirmedAt: row.confirmed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    correctionAddCount: extras.correctionAddCount ?? null,
    correctionCutCount: extras.correctionCutCount ?? null,
    corrections: extras.corrections ?? null,
    items: items.map((it) => ({
      id: it.id,
      materialId: it.material_id,
      materialCode: historicalCode(getDb(), 'outbound_items', it.id, it.material_code),
      currentMaterialCode: it.material_code,
      materialName: it.material_name,
      spec: it.spec,
      package: it.package,
      quantity: it.quantity,
      lotNo: it.lot_no,
      batchId: it.batch_id,
      batchLotNo: it.batch_lot_no || null,
      batchInboundDate: it.batch_inbound_date || null,
      batchRemainingQty: it.batch_remaining_qty,
      brand: it.brand || null,
      refInboundItemId: it.ref_inbound_item_id ?? null,
      refOutboundItemId: it.ref_outbound_item_id ?? null,
      remark: it.remark,
      currentQty: it.current_qty,
      batchAllocs: allocsByItemId[it.id] || [],
      batchTraceStatus: row.status === 'confirmed' ? ((allocsByItemId[it.id] || []).length ? 'recorded' : 'unrecorded') : 'pending',
      ...readSelection(getDb(), it),
    })),
  };
}

function batchMatchForOutboundItem(it) {
  if (it.batch_id) return {};
  const brand = String(it.brand || '').trim();
  if (brand && brand !== '0') {
    return { inboundBrandMatch: brand };
  }
  const remark = String(it.remark || '').trim();
  if (remark === '默认') return { inboundRemarkMatch: 'default' };
  if (!remark || remark === '0') return {};
  const batches = listBatchesByMaterial(it.material_id);
  const hit = (batches || []).some((b) => String(b.inboundRemark || '').trim() === remark);
  return hit ? { inboundRemarkMatch: remark } : {};
}

function loadItems(orderId) {
  return getDb()
    .prepare(
      `SELECT oi.*, m.material_code, m.material_name, m.spec, m.package,
              IFNULL(inv.quantity, 0) AS current_qty,
              b.lot_no AS batch_lot_no,
              b.inbound_date AS batch_inbound_date,
              b.remaining_qty AS batch_remaining_qty
       FROM outbound_items oi
       JOIN materials m ON m.id = oi.material_id
       LEFT JOIN inventory inv ON inv.material_id = m.id
       LEFT JOIN inventory_batches b ON b.id = oi.batch_id
       WHERE oi.outbound_order_id = ?
       ORDER BY oi.id ASC`
    )
    .all(Number(orderId));
}

function validateItems(items, preserveBatch = false) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('请至少添加一条明细', 400);
  }
  const db = getDb();
  return items.map((it, idx) => {
    const materialId = Number(it.materialId);
    const quantity = Number(it.quantity);
    if (!materialId) throw new AppError(`第 ${idx + 1} 行请选择物料`, 400);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError(`第 ${idx + 1} 行数量必须大于 0`, 400);
    }
    const mat = db.prepare('SELECT id, status FROM materials WHERE id = ?').get(materialId);
    if (!mat || mat.status !== 1) throw new AppError(`第 ${idx + 1} 行物料无效或已停用`, 400);

    let batchId = null;
    const selection = normalizeSelection(it);
    if ((preserveBatch || selection.selectionMode === 'restricted') && it.batchId !== undefined && it.batchId !== null && it.batchId !== '') {
      batchId = Number(it.batchId);
      if (!batchId) throw new AppError(`第 ${idx + 1} 行批次无效`, 400);
      const batch = db
        .prepare('SELECT id, material_id, remaining_qty, lot_no FROM inventory_batches WHERE id = ?')
        .get(batchId);
      if (!batch) throw new AppError(`第 ${idx + 1} 行批次不存在`, 400);
      if (Number(batch.material_id) !== materialId) {
        throw new AppError(`第 ${idx + 1} 行批次与物料不匹配`, 400);
      }
    }

    return {
      ...selection,
      materialId,
      quantity,
      batchId,
      lotNo: it.lotNo ? String(it.lotNo).trim() : null,
      brand: it.brand ? String(it.brand).trim() : null,
      refInboundItemId: optionalItemRefId(it.refInboundItemId),
      refOutboundItemId: optionalItemRefId(it.refOutboundItemId),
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
    where.push(
      `(
        IFNULL(o.department,'') LIKE ?
        OR IFNULL(o.express_no,'') LIKE ?
        OR IFNULL(o.warehouse_remark,'') LIKE ?
        OR o.order_no LIKE ?
        OR EXISTS (
          SELECT 1 FROM outbound_items oi2
          JOIN materials m2 ON m2.id = oi2.material_id
          WHERE oi2.outbound_order_id = o.id
            AND (
              m2.material_code LIKE ?
              OR m2.material_name LIKE ?
              OR IFNULL(m2.spec,'') LIKE ?
              OR IFNULL(m2.package,'') LIKE ?
              OR IFNULL(oi2.brand,'') LIKE ?
            )
        )
      )`
    );
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like, like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db
    .prepare(`SELECT COUNT(*) AS cnt FROM outbound_orders o ${whereSql}`)
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT o.id AS order_id, o.order_no, o.status, o.outbound_type, o.department, o.express_no, o.created_at,
              o.ref_inbound_order_id, o.ref_outbound_order_id, o.correction_type,
              o.work_order_id, o.wo_issue_kind, wo.order_no AS work_order_no,
              ${hasOutboundOrderName(db) ? 'o.order_name' : 'NULL'} AS order_name, o.warehouse_remark,
              ref_in.order_no AS ref_inbound_order_no,
              ref_out.order_no AS ref_outbound_order_no,
              (SELECT COUNT(*) FROM outbound_orders c
               WHERE c.ref_outbound_order_id = o.id AND c.correction_type = 'add') AS correction_add_count,
              (SELECT COUNT(*) FROM inbound_orders c
               WHERE c.ref_outbound_order_id = o.id AND c.correction_type = 'cut') AS correction_cut_count,
              cnt.item_count, cnt.total_qty,
              oi.id AS item_id, oi.quantity, oi.remark, oi.batch_id, oi.brand,
              m.material_code, m.material_name, m.spec, m.package
       FROM outbound_orders o
       LEFT JOIN work_orders wo ON wo.id = o.work_order_id
       LEFT JOIN inbound_orders ref_in ON ref_in.id = o.ref_inbound_order_id
       LEFT JOIN outbound_orders ref_out ON ref_out.id = o.ref_outbound_order_id
       LEFT JOIN (
         SELECT outbound_order_id, COUNT(*) AS item_count, SUM(quantity) AS total_qty
         FROM outbound_items
         GROUP BY outbound_order_id
       ) cnt ON cnt.outbound_order_id = o.id
       LEFT JOIN outbound_items oi
         ON oi.outbound_order_id = o.id AND IFNULL(cnt.item_count, 0) = 1
       LEFT JOIN materials m ON m.id = oi.material_id
       ${whereSql}
       ORDER BY o.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  const actualAllocs = listAllocsByOutboundItemIds(rows.filter((r) => r.item_id).map((r) => r.item_id));
  return {
    list: rows.map((r) => {
      const itemCount = Number(r.item_count || 0);
      const single = itemCount === 1;
      return {
        id: r.order_id,
        itemId: single ? r.item_id : null,
        itemCount,
        orderNo: r.order_no,
        status: r.status,
        outboundType: r.outbound_type,
        outboundTypeLabel: TYPE_LABEL[r.outbound_type] || r.outbound_type,
        materialCode: single ? historicalCode(getDb(), 'outbound_items', r.item_id, r.material_code) : null,
        currentMaterialCode: single ? r.material_code : null,
        materialName: single ? r.material_name : null,
        spec: single ? r.spec : null,
        package: single ? r.package : null,
        quantity: single ? r.quantity : null,
        totalQuantity: r.total_qty != null ? Number(r.total_qty) : null,
        department: r.department,
        expressNo: r.express_no,
        brand: single ? r.brand : null,
        batchAllocs: single ? actualAllocs.filter((a) => a.outboundItemId === r.item_id) : [],
        remark: single ? r.remark : null,
        batchId: single ? r.batch_id : null,
        refInboundOrderId: r.ref_inbound_order_id ?? null,
        refInboundOrderNo: r.ref_inbound_order_no ?? null,
        refOutboundOrderId: r.ref_outbound_order_id ?? null,
        refOutboundOrderNo: r.ref_outbound_order_no ?? null,
        correctionType: r.correction_type ?? null,
        workOrderId: r.work_order_id ?? null,
        workOrderNo: r.work_order_no ?? null,
        orderName: r.order_name ?? null,
        warehouseRemark: r.warehouse_remark ?? null,
        woIssueKind: r.wo_issue_kind ?? null,
        woIssueKindLabel: r.wo_issue_kind ? WO_ISSUE_KIND_LABEL[r.wo_issue_kind] || r.wo_issue_kind : null,
        correctionAddCount: Number(r.correction_add_count || 0),
        correctionCutCount: Number(r.correction_cut_count || 0),
        createdAt: r.created_at,
      };
    }),
    total,
    page,
    pageSize,
  };
}

export function getOutbound(id) {
  const row = getDb()
    .prepare(
      `SELECT o.*, u.display_name AS operator_name,
              wo.order_no AS work_order_no,
              ref_in.order_no AS ref_inbound_order_no,
              ref_out.order_no AS ref_outbound_order_no
       FROM outbound_orders o
       LEFT JOIN users u ON u.id = o.operator_id
       LEFT JOIN work_orders wo ON wo.id = o.work_order_id
       LEFT JOIN inbound_orders ref_in ON ref_in.id = o.ref_inbound_order_id
       LEFT JOIN outbound_orders ref_out ON ref_out.id = o.ref_outbound_order_id
       WHERE o.id = ?`
    )
    .get(Number(id));
  if (!row) throw new AppError('出库单不存在', 404);
  const items = loadItems(id);
  const allocs = listAllocsByOutboundItemIds(items.map((it) => it.id));
  const allocsByItemId = {};
  for (const a of allocs) {
    if (!allocsByItemId[a.outboundItemId]) allocsByItemId[a.outboundItemId] = [];
    allocsByItemId[a.outboundItemId].push(a);
  }
  const corrections = loadCorrectionsForOutbound(id);
  return mapOrder(row, items, allocsByItemId, {
    correctionAddCount: corrections.adds.length,
    correctionCutCount: corrections.cuts.length,
    corrections: corrections.all,
  });
}

export function createOutbound(body, operatorId, { inTransaction } = {}) {
  const outboundType = body.outboundType || 'production';
  if (!['production', 'scrap', 'other'].includes(outboundType)) {
    throw new AppError('出库类型无效', 400);
  }
  const items = validateItems(body.items || [], !!body.workOrderId || !!body.refInboundOrderId || body.correctionType === 'cut');
  const db = getDb();
  const correctionRef = validateOutboundCorrectionRef(db, body);
  const woLink = resolveWorkOrderLink(db, body, correctionRef);

  return runTx(db, inTransaction, () => {
    const orderNo = nextBizNo('OUT', 'OUT', 3);
    const result = db
      .prepare(
        `INSERT INTO outbound_orders (
          order_no, outbound_type, department, express_no, brand, warehouse_remark,
          ref_inbound_order_id, ref_outbound_order_id, correction_type, status, operator_id,
          work_order_id, wo_issue_kind
        ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, 'draft', ?, ?, ?)`
      )
      .run(
        orderNo,
        outboundType,
        body.department ? String(body.department).trim() : null,
        body.expressNo ? String(body.expressNo).trim() : null,
        body.warehouseRemark ? String(body.warehouseRemark).trim() : null,
        correctionRef.refInboundOrderId,
        correctionRef.refOutboundOrderId,
        correctionRef.correctionType,
        operatorId || null,
        woLink.workOrderId,
        woLink.woIssueKind
      );
    const orderId = Number(result.lastInsertRowid);
    saveOrderName(db, orderId, body);
    const insertItem = db.prepare(
      `INSERT INTO outbound_items (
         outbound_order_id, material_id, quantity, lot_no, batch_id, brand,
         ref_inbound_item_id, ref_outbound_item_id, remark
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      const inserted = insertItem.run(
        orderId,
        it.materialId,
        it.quantity,
        it.lotNo,
        it.batchId,
        it.brand,
        it.refInboundItemId,
        it.refOutboundItemId,
        it.remark
      );
      saveSelection(db, Number(inserted.lastInsertRowid), it);
    }
    return getOutbound(orderId);
  });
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
  const items = validateItems(body.items || [], !!current.work_order_id || !!current.ref_inbound_order_id);

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE outbound_orders SET
        outbound_type = ?, department = ?, express_no = ?, warehouse_remark = ?,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      outboundType,
      body.department != null ? String(body.department).trim() : current.department,
      body.expressNo != null ? String(body.expressNo).trim() : current.express_no,
      body.warehouseRemark != null
        ? String(body.warehouseRemark).trim()
        : current.warehouse_remark,
      Number(id)
    );
    saveOrderName(db, Number(id), body);
    db.prepare('DELETE FROM outbound_items WHERE outbound_order_id = ?').run(Number(id));
    const insertItem = db.prepare(
      `INSERT INTO outbound_items (outbound_order_id, material_id, quantity, lot_no, batch_id, brand, remark, ref_inbound_item_id, ref_outbound_item_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      const inserted = insertItem.run(Number(id), it.materialId, it.quantity, it.lotNo, it.batchId, it.brand, it.remark, it.refInboundItemId, it.refOutboundItemId);
      saveSelection(db, Number(inserted.lastInsertRowid), it);
    }
    db.exec('COMMIT');
    return getOutbound(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function confirmOutbound(id, operatorId, { inTransaction } = {}) {
  const db = getDb();
  return runTx(db, inTransaction, () => {
    const order = db.prepare('SELECT * FROM outbound_orders WHERE id = ?').get(Number(id));
    if (!order) throw new AppError('出库单不存在', 404);
    if (order.status !== 'draft') throw new AppError('单据已确认或不可确认', 400);
    const items = db
      .prepare('SELECT * FROM outbound_items WHERE outbound_order_id = ?')
      .all(Number(id));
    if (!items.length) throw new AppError('明细为空，无法确认', 400);

    // 入库冲减只能扣原入库明细的批次，关联缺失或余额不足时禁止回退 FIFO。
    if (order.ref_inbound_order_id || order.correction_type === 'cut') {
      const source = db.prepare('SELECT status FROM inbound_orders WHERE id = ?')
        .get(order.ref_inbound_order_id);
      if (order.correction_type !== 'cut' || source?.status !== 'confirmed') {
        throw new AppError('入库冲减须关联已确认的原入库单', 400);
      }
      const required = new Map();
      for (const it of items) {
        const batches = db.prepare(`
          SELECT b.id, b.remaining_qty, b.lot_no
          FROM inventory_batches b
          JOIN inbound_items ii ON ii.id = b.inbound_item_id
          WHERE ii.id = ? AND ii.inbound_order_id = ?
            AND ii.material_id = ? AND b.material_id = ?
        `).all(it.ref_inbound_item_id, order.ref_inbound_order_id, it.material_id, it.material_id);
        if (batches.length !== 1) {
          throw new AppError('无法唯一确定原入库明细批次，请核对冲减关联；不允许扣减其他批次', 400);
        }
        const batch = batches[0];
        if (it.batch_id && Number(it.batch_id) !== Number(batch.id)) {
          throw new AppError('冲减指定批次与原入库明细不符，不允许扣减其他批次', 400);
        }
        const quantity = (required.get(batch.id) || 0) + Number(it.quantity);
        if (quantity > Number(batch.remaining_qty)) {
          throw new AppError(`原入库批次 ${batch.lot_no} 余额不足：剩余 ${batch.remaining_qty}，冲减 ${quantity}；不允许转扣其他批次`, 400);
        }
        required.set(batch.id, quantity);
        it.batch_id = batch.id;
      }
      for (const it of items) {
        db.prepare('UPDATE outbound_items SET batch_id = ? WHERE id = ?').run(it.batch_id, it.id);
      }
    }

    // 先汇总校验，避免部分成功
    for (const it of items) {
      if (!order.work_order_id && !order.ref_inbound_order_id && order.correction_type !== 'cut'
        && readSelection(db, it).selectionMode === 'restricted') continue;
      if (it.batch_id) {
        const batch = db
          .prepare('SELECT remaining_qty, lot_no, material_id FROM inventory_batches WHERE id = ?')
          .get(it.batch_id);
        if (!batch || Number(batch.material_id) !== Number(it.material_id)) {
          throw new AppError('指定批次无效', 400);
        }
        if (Number(batch.remaining_qty) < it.quantity) {
          throw new AppError(
            `批次 ${batch.lot_no} 剩余不足：当前 ${batch.remaining_qty}，出库 ${it.quantity}`,
            400
          );
        }
      } else {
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
    }

    for (const it of items) {
      const protectedFlow = !!order.work_order_id || !!order.ref_inbound_order_id || order.correction_type === 'cut';
      const match = protectedFlow ? batchMatchForOutboundItem(it) : {};
      let eligibleBatchIds;
      if (!protectedFlow) {
        const selection = readSelection(db, it);
        if (selection.selectionMode === 'restricted') {
          const batches = listBatchesByMaterial(it.material_id);
          const eligible = selectOutboundBatches(batches, selection, it.batch_id);
          const total = batches.reduce((sum, b) => sum + Number(b.remainingQty), 0);
          const available = eligible.reduce((sum, b) => sum + Number(b.unfrozenQty), 0);
          if (available < it.quantity) throw new AppError(`总库存：${total}；符合指定条件：${available}；不足：${it.quantity - available}`, 400);
          eligibleBatchIds = eligible.map((b) => b.id);
        }
      }
      applyOutbound({
        materialId: it.material_id,
        quantity: it.quantity,
        batchId: it.batch_id,
        outboundItemId: it.id,
        refType: 'outbound_order',
        refId: order.id,
        refNo: order.order_no,
        operatorId,
        remark: it.remark,
        txnType: 'outbound',
        inboundRemarkMatch: match.inboundRemarkMatch,
        inboundBrandMatch: match.inboundBrandMatch,
        eligibleBatchIds,
      });
    }

    db.prepare(
      `UPDATE outbound_orders SET
        status = 'confirmed', operator_id = ?, confirmed_at = datetime('now', 'localtime'),
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(operatorId || null, Number(id));

    return getOutbound(id);
  });
}

export function createAndConfirmOutbound(body, operatorId, { inTransaction } = {}) {
  return runTx(getDb(), inTransaction, () => {
    const created = createOutbound(body, operatorId, { inTransaction: true });
    return confirmOutbound(created.id, operatorId, { inTransaction: true });
  });
}

export function listConfirmedProductionIssues(workOrderId) {
  const rows = getDb()
    .prepare(
      `SELECT o.id AS outbound_order_id, o.order_no, o.wo_issue_kind, o.confirmed_at, o.created_at,
              o.express_no, oi.id AS item_id, oi.material_id, oi.quantity,
              m.material_code, m.material_name, m.spec, m.package
       FROM outbound_orders o
       JOIN outbound_items oi ON oi.outbound_order_id = o.id
       JOIN materials m ON m.id = oi.material_id
       WHERE o.work_order_id = ?
         AND o.outbound_type = 'production'
         AND o.status = 'confirmed'
       ORDER BY o.confirmed_at ASC, o.id ASC, oi.id ASC`
    )
    .all(Number(workOrderId));
  const lines = rows.map((r) => ({
    id: r.item_id,
    outboundOrderId: r.outbound_order_id,
    outboundOrderNo: r.order_no,
    issueKind: r.wo_issue_kind,
    issueKindLabel: r.wo_issue_kind ? WO_ISSUE_KIND_LABEL[r.wo_issue_kind] || r.wo_issue_kind : null,
    confirmedAt: r.confirmed_at || r.created_at,
    expressNo: r.express_no || null,
    materialId: r.material_id,
    materialCode: r.material_code,
    materialName: r.material_name,
    spec: r.spec,
    package: r.package,
    quantity: Number(r.quantity) || 0,
  }));
  const summary = {
    firstKitQty: 0,
    replenishQty: 0,
    totalQty: 0,
  };
  for (const line of lines) {
    summary.totalQty += line.quantity;
    if (line.issueKind === 'replenish') summary.replenishQty += line.quantity;
    else summary.firstKitQty += line.quantity;
  }
  return { list: lines, summary };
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

/**
 * 表格导入出库：按编码匹配物料，生成出库单并直接确认（库存不足整单失败）
 * rows: [{ materialCode, quantity, spec?, package?, recipient?, remark? }]
 */
export function importOutbound(body, operatorId) {
  const rows = Array.isArray(body?.items) ? body.items : [];
  if (!rows.length) throw new AppError('没有可导入的数据', 400);

  const db = getDb();
  const resolved = [];
  const failed = [];

  rows.forEach((row, idx) => {
    const code = String(row.materialCode || row.material_code || '').trim();
    const quantity = Number(row.quantity);
    if (!code) {
      failed.push({ line: idx + 1, materialCode: code, message: '编码为空' });
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      failed.push({ line: idx + 1, materialCode: code, message: '数量必须大于 0' });
      return;
    }
    const mat = findMaterialByCode(db, code);
    if (!mat) {
      failed.push({ line: idx + 1, materialCode: code, message: '物料档案中不存在该编码' });
      return;
    }
    if (mat.status !== 1) {
      failed.push({ line: idx + 1, materialCode: code, message: '物料已停用' });
      return;
    }

    const tipSpec = row.spec != null ? String(row.spec).trim() : '';
    const tipPkg = row.package != null ? String(row.package).trim() : '';
    if (tipSpec && mat.spec && tipSpec !== String(mat.spec).trim()) {
      failed.push({
        line: idx + 1,
        materialCode: code,
        message: `规格不一致（表：${tipSpec}，档案：${mat.spec}）`,
      });
      return;
    }
    if (tipPkg && mat.package && tipPkg !== String(mat.package).trim()) {
      failed.push({
        line: idx + 1,
        materialCode: code,
        message: `封装不一致（表：${tipPkg}，档案：${mat.package}）`,
      });
      return;
    }

    const stock = getInventoryQty(mat.id);
    if (stock < quantity) {
      failed.push({
        line: idx + 1,
        materialCode: code,
        message: `库存不足（当前 ${stock}，出库 ${quantity}）`,
      });
      return;
    }

    const recipient = row.recipient ? String(row.recipient).trim() : '';
    const remarkParts = [row.remark ? String(row.remark).trim() : '', recipient ? `领用:${recipient}` : ''].filter(
      Boolean
    );

    resolved.push({
      materialId: mat.id,
      quantity,
      brand: row.brand ? String(row.brand).trim() : null,
      remark: remarkParts.length ? remarkParts.join('；') : null,
    });
  });

  if (failed.length) {
    throw new AppError(
      `导入校验失败 ${failed.length} 条，已取消。例：${failed[0].materialCode} ${failed[0].message}`,
      400
    );
  }
  if (!resolved.length) throw new AppError('没有有效明细可导入', 400);

  const firstRecipient = rows.map((r) => (r.recipient ? String(r.recipient).trim() : '')).find(Boolean);

  const order = createOutbound(
    {
      outboundType: body.outboundType || 'production',
      department: body.department || firstRecipient || null,
      expressNo: body.expressNo || null,
      warehouseRemark: body.warehouseRemark || '表格导入',
      items: resolved,
    },
    operatorId
  );

  const confirmed = confirmOutbound(order.id, operatorId);
  return {
    order: confirmed,
    imported: resolved.length,
    failed,
  };
}
