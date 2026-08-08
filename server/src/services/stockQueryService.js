import { getDb } from '../db/index.js';
import { getCategoryLabel, resolveCategoryCode } from '../constants/categories.js';
import { listTxnBatchLines } from './inventoryService.js';

export function listInventory(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;

  // 只显示实际有库存的物料（数量 > 0），物料档案仅作编码辅助
  const where = ['m.status = 1', 'IFNULL(i.quantity, 0) > 0'];
  const params = [];

  const keyword = String(query.q || '').trim();
  if (keyword) {
    where.push(
      `(m.material_code LIKE ? OR m.material_name LIKE ? OR IFNULL(m.spec,'') LIKE ? OR IFNULL(m.package,'') LIKE ?)`
    );
    const like = `%${keyword}%`;
    params.push(like, like, like, like);
  }
  if (query.category) {
    where.push('m.category = ?');
    params.push(resolveCategoryCode(query.category));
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
      `SELECT m.id AS material_id, m.material_code, m.material_name, m.spec, m.package,
              m.category, m.subcategory, m.unit, m.min_stock,
              i.quantity AS quantity, i.updated_at AS stock_updated_at,
              (SELECT COUNT(*) FROM inventory_batches b
                WHERE b.material_id = m.id AND b.remaining_qty > 0) AS open_batch_count
       FROM inventory i
       JOIN materials m ON m.id = i.material_id
       ${whereSql}
       ORDER BY m.material_code ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  return {
    list: rows.map((r) => ({
      materialId: r.material_id,
      materialCode: r.material_code,
      materialName: r.material_name,
      spec: r.spec,
      package: r.package,
      category: r.category,
      categoryLabel: getCategoryLabel(r.category),
      subcategory: r.subcategory,
      unit: r.unit,
      minStock: r.min_stock,
      quantity: r.quantity,
      openBatchCount: r.open_batch_count,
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
      materialCode: r.material_code,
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
