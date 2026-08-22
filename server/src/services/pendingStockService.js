import { getDb } from '../db/index.js';
import { listPurchasePending } from './purchaseService.js';

/** 生产待入库：贴回未入库，按单板成品 PCBA 编码（与批量贴回同一条 work_order_shipments） */
export function listProductionPending(query = {}) {
  const q = String(query.q || '').trim();
  const params = [];
  let filter = '';
  if (q) {
    filter = ` AND (
      wo.order_no LIKE ?
      OR IFNULL(p.product_code,'') LIKE ?
      OR IFNULL(p.product_name,'') LIKE ?
      OR IFNULL(a.product_name,'') LIKE ?
      OR IFNULL(i.name,'') LIKE ?
      OR IFNULL(m.material_code,'') LIKE ?
      OR IFNULL(m.spec,'') LIKE ?
    )`;
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like, like);
  }
  const rows = getDb()
    .prepare(
      `SELECT s.id AS shipment_id, s.work_order_id, s.quantity AS pending_qty, s.ship_date,
              wo.order_no,
              p.product_code, p.product_name,
              COALESCE(a.product_name, i.name) AS assembly_name,
              a.product_code AS assembly_code,
              m.id AS material_id, m.material_code, m.material_name, m.spec, m.package, m.unit,
              IFNULL(inv.quantity, 0) AS stock_qty
       FROM work_order_shipments s
       JOIN work_orders wo ON wo.id = s.work_order_id
       JOIN products p ON p.id = wo.product_id
       LEFT JOIN work_order_items i ON i.id = s.work_order_item_id
       LEFT JOIN products a ON a.id = i.assembly_id
       LEFT JOIN materials m ON m.id = COALESCE(a.stock_material_id, p.stock_material_id)
       LEFT JOIN inventory inv ON inv.material_id = m.id
       WHERE IFNULL(s.stocked, 0) = 0 ${filter}
       ORDER BY s.ship_date DESC, s.id DESC`
    )
    .all(...params);

  return {
    list: rows.map((r) => ({
      shipmentId: r.shipment_id,
      workOrderId: r.work_order_id,
      orderNo: r.order_no,
      productCode: r.product_code,
      productName: r.product_name,
      assemblyName: r.assembly_name || null,
      assemblyCode: r.assembly_code || null,
      shipDate: r.ship_date || null,
      materialId: r.material_id || null,
      materialCode: r.material_code || null,
      materialName: r.material_name || null,
      spec: r.spec || null,
      package: r.package || null,
      unit: r.unit || null,
      pendingQty: Number(r.pending_qty) || 0,
      stockQty: Number(r.stock_qty) || 0,
      canStock: !!r.material_id,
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
