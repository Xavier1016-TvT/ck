import { historicalCode } from './materialCorrectionService.js';
import { frozenTotalSql } from './batchFreezeService.js';
import { getDb } from '../db/index.js';
import { getCategoryLabel, resolveCategoryCode } from '../constants/categories.js';
import { listTxnBatchLines } from './inventoryService.js';

const ZONE_PRESETS = ['A区', 'B区', 'C区', 'D区', 'E区', 'G区', 'H区', 'N区'];

function parseFilterList(raw) {
  if (raw == null || raw === '') return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(',');
  return [...new Set(arr.map((v) => String(v).trim()).filter(Boolean))];
}

function pushInFilter(where, params, columnSql, values) {
  if (!values.length) return;
  where.push(`${columnSql} IN (${values.map(() => '?').join(',')})`);
  params.push(...values);
}

/** 库存行库位：优先在库批次入库备注，其次最近盘点/入库 */
export const LOCATION_EXPR = `COALESCE(
  (SELECT GROUP_CONCAT(DISTINCT ii.location_remark)
   FROM inventory_batches b
   JOIN inbound_items ii ON ii.id = b.inbound_item_id
   WHERE b.material_id = m.id
     AND b.remaining_qty > 0
     AND IFNULL(ii.location_remark, '') != ''),
  (SELECT ai.location_remark
   FROM adjust_items ai
   JOIN adjust_orders ao ON ao.id = ai.adjust_order_id
   WHERE ai.material_id = m.id
     AND ao.status = 'confirmed'
     AND IFNULL(ai.location_remark, '') != ''
   ORDER BY ao.id DESC, ai.id DESC
   LIMIT 1),
  (SELECT ii.location_remark
   FROM inbound_items ii
   JOIN inbound_orders io ON io.id = ii.inbound_order_id
   WHERE ii.material_id = m.id
     AND io.status = 'confirmed'
     AND IFNULL(ii.location_remark, '') != ''
   ORDER BY io.id DESC, ii.id DESC
   LIMIT 1)
)`;

export function listInventoryFilterOptions() {
  const db = getDb();
  const packages = db
    .prepare(
      `SELECT DISTINCT TRIM(m.package) AS v
       FROM inventory i
       JOIN materials m ON m.id = i.material_id
       WHERE m.status = 1 AND IFNULL(i.quantity, 0) > 0 AND IFNULL(TRIM(m.package), '') != ''
       ORDER BY v COLLATE NOCASE
       LIMIT 800`
    )
    .all()
    .map((r) => r.v);
  const specs = db
    .prepare(
      `SELECT DISTINCT TRIM(m.spec) AS v
       FROM inventory i
       JOIN materials m ON m.id = i.material_id
       WHERE m.status = 1 AND IFNULL(i.quantity, 0) > 0 AND IFNULL(TRIM(m.spec), '') != ''
       ORDER BY v COLLATE NOCASE
       LIMIT 800`
    )
    .all()
    .map((r) => r.v);
  const subcategories = db
    .prepare(
      `SELECT DISTINCT TRIM(m.subcategory) AS v
       FROM inventory i
       JOIN materials m ON m.id = i.material_id
       WHERE m.status = 1 AND IFNULL(i.quantity, 0) > 0 AND IFNULL(TRIM(m.subcategory), '') != ''
       ORDER BY v COLLATE NOCASE
       LIMIT 400`
    )
    .all()
    .map((r) => r.v);
  const funcTypes = db
    .prepare(
      `SELECT DISTINCT TRIM(m.func_type) AS v
       FROM inventory i
       JOIN materials m ON m.id = i.material_id
       WHERE m.status = 1 AND IFNULL(i.quantity, 0) > 0 AND IFNULL(TRIM(m.func_type), '') != ''
       ORDER BY v COLLATE NOCASE
       LIMIT 400`
    )
    .all()
    .map((r) => r.v);
  const fromStock = db
    .prepare(
      `SELECT DISTINCT TRIM(ii.location_remark) AS v
       FROM inventory_batches b
       JOIN inbound_items ii ON ii.id = b.inbound_item_id
       WHERE b.remaining_qty > 0 AND IFNULL(TRIM(ii.location_remark), '') != ''
       ORDER BY v COLLATE NOCASE
       LIMIT 800`
    )
    .all()
    .map((r) => r.v);
  const fromAdjust = db
    .prepare(
      `SELECT DISTINCT TRIM(ai.location_remark) AS v
       FROM adjust_items ai
       JOIN adjust_orders ao ON ao.id = ai.adjust_order_id
       JOIN inventory i ON i.material_id = ai.material_id
       WHERE ao.status = 'confirmed'
         AND IFNULL(i.quantity, 0) > 0
         AND IFNULL(TRIM(ai.location_remark), '') != ''
       ORDER BY v COLLATE NOCASE
       LIMIT 400`
    )
    .all()
    .map((r) => r.v);
  const locations = [...new Set([...ZONE_PRESETS, ...fromStock, ...fromAdjust])];
  return { packages, specs, locations, subcategories, funcTypes };
}

export function listInventory(query = {}, { all = false } = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;

  // 只显示实际有库存的物料（数量 > 0），物料档案仅作编码辅助
  const where = ['m.status = 1', 'IFNULL(i.quantity, 0) > 0'];
  const params = [];

  const keyword = String(query.q || '').trim();
  if (keyword) {
    where.push(
      `(m.material_code LIKE ? OR m.material_name LIKE ? OR IFNULL(m.spec,'') LIKE ? OR IFNULL(m.package,'') LIKE ?
        OR IFNULL(m.subcategory,'') LIKE ? OR IFNULL(m.manufacturer,'') LIKE ?
        OR IFNULL(m.func_type,'') LIKE ? OR IFNULL(m.remark,'') LIKE ?)`
    );
    const like = `%${keyword}%`;
    params.push(like, like, like, like, like, like, like, like);
  }
  if (query.category) {
    const cats = parseFilterList(query.category).map((c) => resolveCategoryCode(c));
    if (cats.length === 1) {
      where.push('m.category = ?');
      params.push(cats[0]);
    } else if (cats.length > 1) {
      where.push(`m.category IN (${cats.map(() => '?').join(',')})`);
      params.push(...cats);
    }
  }
  pushInFilter(where, params, `IFNULL(TRIM(m.package), '')`, parseFilterList(query.package));
  pushInFilter(where, params, `IFNULL(TRIM(m.spec), '')`, parseFilterList(query.spec));
  pushInFilter(where, params, `IFNULL(TRIM(m.subcategory), '')`, parseFilterList(query.subcategory));
  pushInFilter(where, params, `IFNULL(TRIM(m.func_type), '')`, parseFilterList(query.funcType || query.func_type));

  const locations = parseFilterList(query.location || query.locationRemark);
  if (locations.length) {
    where.push(
      `(${locations.map(() => `IFNULL(${LOCATION_EXPR}, '') LIKE ?`).join(' OR ')})`
    );
    params.push(...locations.map((loc) => `%${loc}%`));
  }

  const whereSql = `WHERE ${where.join(' AND ')}`;
  const db = getDb();

  const total = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM inventory i
       JOIN materials m ON m.id = i.material_id
       ${whereSql}`
    )
    .get(...params).cnt;

  const rows = db
    .prepare(
      `SELECT m.id AS material_id, m.material_code, m.material_name, m.spec, m.package, m.manufacturer,
              m.category, m.subcategory, m.func_type, m.unit, m.min_stock,
              i.quantity AS quantity, i.updated_at AS stock_updated_at,
              ${frozenTotalSql(db, 'm.id')} AS frozen_qty,
              IFNULL((
                SELECT SUM(l.qty) FROM wo_stock_locks l
                JOIN work_orders wo ON wo.id = l.work_order_id
                WHERE l.material_id = m.id
                  AND wo.status != 'closed'
                  AND IFNULL(wo.flow_status, '') NOT IN ('closed', 'aborted')
              ), 0) AS locked_qty,
              (SELECT COUNT(*) FROM inventory_batches b
                WHERE b.material_id = m.id AND b.remaining_qty > 0) AS open_batch_count,
              ${LOCATION_EXPR} AS location_remark
       FROM inventory i
       JOIN materials m ON m.id = i.material_id
       ${whereSql}
       ORDER BY m.material_code ASC
       ${all ? '' : 'LIMIT ? OFFSET ?'}`
    )
    .all(...params, ...(all ? [] : [pageSize, offset]));

  return {
    list: rows.map((r) => ({
      materialId: r.material_id,
      materialCode: r.material_code,
      materialName: r.material_name,
      spec: r.spec,
      brand: r.manufacturer || null,
      package: r.package,
      category: r.category,
      categoryLabel: getCategoryLabel(r.category),
      subcategory: r.subcategory,
      funcType: r.func_type || null,
      unit: r.unit,
      minStock: r.min_stock,
      quantity: r.quantity,
      bookQty: r.quantity,
      lockedQty: Number(r.locked_qty) || 0,
      frozenQty: r.frozen_qty,
      unfrozenQty: Math.max(0, r.quantity - r.frozen_qty),
      availableQty: Math.max(0, r.quantity - r.frozen_qty - (Number(r.locked_qty) || 0)),
      openBatchCount: r.open_batch_count,
      locationRemark: r.location_remark || null,
      stockUpdatedAt: r.stock_updated_at,
    })),
    total,
    page,
    pageSize,
  };
}



export function listStockTransactions(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;

  const where = [];
  const params = [];

  if (query.materialId) {
    where.push('t.material_id = ?');
    params.push(Number(query.materialId));
  }
  const keyword = String(query.q || '').trim();
  if (keyword) {
    where.push(
      `(m.material_code LIKE ? OR IFNULL(m.spec,'') LIKE ? OR IFNULL(m.package,'') LIKE ? OR t.txn_no LIKE ?)`
    );
    const like = `%${keyword}%`;
    params.push(like, like, like, like);
  }
  if (query.txnType) {
    where.push('t.txn_type = ?');
    params.push(query.txnType);
  }
  if (query.dateFrom) {
    where.push('t.created_at >= ?');
    params.push(String(query.dateFrom));
  }
  if (query.dateTo) {
    where.push('t.created_at <= ?');
    params.push(`${String(query.dateTo)} 23:59:59`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();

  const total = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM stock_transactions t
       JOIN materials m ON m.id = t.material_id
       ${whereSql}`
    )
    .get(...params).cnt;

  const rows = db
    .prepare(
      `SELECT t.*, m.material_code, m.material_name, m.spec, m.package,
              u.display_name AS operator_name
       FROM stock_transactions t
       JOIN materials m ON m.id = t.material_id
       LEFT JOIN users u ON u.id = t.operator_id
       ${whereSql}
       ORDER BY t.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  const txnIds = rows.map((r) => r.id);
  const batchLines = listTxnBatchLines(txnIds);
  const linesByTxn = {};
  for (const line of batchLines) {
    if (!linesByTxn[line.txnId]) linesByTxn[line.txnId] = [];
    linesByTxn[line.txnId].push(line);
  }

  return {
    list: rows.map((r) => ({
      id: r.id,
      txnNo: r.txn_no,
      materialId: r.material_id,
      materialCode: historicalCode(getDb(), 'stock_transactions', r.id, r.material_code),
      currentMaterialCode: r.material_code,
      materialName: r.material_name,
      spec: r.spec,
      package: r.package,
      txnType: r.txn_type,
      direction: r.direction,
      quantity: r.quantity,
      beforeQty: r.before_qty,
      afterQty: r.after_qty,
      refType: r.ref_type,
      refId: r.ref_id,
      refNo: r.ref_no,
      operatorId: r.operator_id,
      operatorName: r.operator_name,
      remark: r.remark,
      createdAt: r.created_at,
      batchLines: linesByTxn[r.id] || [],
    })),
    total,
    page,
    pageSize,
  };
}
