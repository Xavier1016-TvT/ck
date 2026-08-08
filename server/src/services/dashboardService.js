import { getDb } from '../db/index.js';
import { listPendingStock } from './pendingStockService.js';

export function getDashboardSummary() {
  const db = getDb();
  const products = db.prepare(`SELECT COUNT(*) AS c FROM products WHERE status=1`).get().c;
  const boms = db.prepare(`SELECT COUNT(*) AS c FROM boms WHERE status='active'`).get().c;
  const workOrders = db
    .prepare(`SELECT status, COUNT(*) AS c FROM work_orders GROUP BY status`)
    .all();
  const purchases = db
    .prepare(`SELECT status, COUNT(*) AS c FROM purchase_orders GROUP BY status`)
    .all();
  const kits = db
    .prepare(`SELECT status, COUNT(*) AS c FROM kit_orders GROUP BY status`)
    .all();
  const pending = listPendingStock({});

  const recentWo = db
    .prepare(
      `SELECT wo.id, wo.order_no, wo.status, wo.material_ready, wo.plan_qty, wo.due_date,
              p.product_code, p.product_name
       FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       ORDER BY wo.updated_at DESC
       LIMIT 8`
    )
    .all()
    .map((r) => ({
      id: r.id,
      orderNo: r.order_no,
      status: r.status,
      materialReady: r.material_ready,
      planQty: r.plan_qty,
      dueDate: r.due_date,
      productCode: r.product_code,
      productName: r.product_name,
    }));

  return {
    counts: {
      products,
      boms,
      workOrders: Object.fromEntries(workOrders.map((r) => [r.status, r.c])),
      purchases: Object.fromEntries(purchases.map((r) => [r.status, r.c])),
      kits: Object.fromEntries(kits.map((r) => [r.status, r.c])),
      purchasePendingLines: pending.purchaseCount,
      productionPendingLines: pending.productionCount,
    },
    recentWorkOrders: recentWo,
    steps: [
      { key: 'bom', title: '导入生产资料', path: '/boms', desc: 'BOM 上传/关联产品' },
      { key: 'match', title: '库存匹配', path: '/production', desc: '生产单算缺料/可配' },
      { key: 'purchase', title: '采购联动', path: '/purchases', desc: '缺料转采购，待入库同步' },
      { key: 'kit', title: '仓库配料', path: '/kits', desc: '生成配料单并发料扣库' },
      { key: 'ship', title: '贴回结单', path: '/production', desc: '批次贴回与结单归档' },
    ],
  };
}
