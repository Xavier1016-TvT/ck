import { getDb } from '../db/index.js';
import { listPurchasePending } from './purchaseService.js';

/** 生产待入库：贴回未入库，且产品已关联成品 PCBA 库存物料 */
export function listProductionPending(query = {}) {
  const q = String(query.q || '').trim();
  const params = [];
  let filter = '';
  if (q) {
    filter = ` AND (m.material_code LIKE ? OR m.material_name LIKE ? OR p.product_code LIKE ? OR wo.order_no LIKE ?)`;
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const rows = getDb()
    .prepare(
      `SELECT m.id AS material_id, m.material_code, m.material_name, m.spec, m.package, m.unit,
              SUM(s.quantity) AS pending_qty,
              IFNULL(inv.quantity, 0) AS stock_qty,
              GROUP_CONCAT(DISTINCT wo.order_no) AS work_order_nos
       FROM work_order_shipments s
       JOIN work_orders wo ON wo.id = s.work_order_id
       JOIN products p ON p.id = wo.product_id
       JOIN materials m ON m.id = COALESCE(p.stock_material_id, p.material_id)
       LEFT JOIN inventory inv ON inv.material_id = m.id
       WHERE s.stocked = 0 ${filter}
       GROUP BY m.id
       ORDER BY m.material_code`
    )
    .all(...params);

  return {
    list: rows.map((r) => ({
      materialId: r.material_id,
      materialCode: r.material_code,
      materialName: r.material_name,
      spec: r.spec,
      package: r.package,
      unit: r.unit,
      pendingQty: r.pending_qty,
      stockQty: r.stock_qty,
      workOrderNos: r.work_order_nos,
      type: 'production',
      typeLabel: '生产待入库',
    })),
  };
}

export function listPendingStock(query = {}) {
  const type = query.type || 'all';
  const purchase = type === 'all' || type === 'purchase' ? listPurchasePending(query).list : [];
  const production =
    type === 'all' || type === 'production' ? listProductionPending(query).list : [];
  return {
    list: [...purchase, ...production],
    purchaseCount: purchase.length,
    productionCount: production.length,
  };
}
