import { getDb } from '../db/index.js';
import { listPendingStock } from './pendingStockService.js';
import { listWorkOrderStats } from './workOrderService.js';

export function getDashboardSummary() {
  const db = getDb();
  const products = db.prepare(`SELECT COUNT(*) AS c FROM products WHERE status=1`).get().c;
  const boms = db.prepare(`SELECT COUNT(*) AS c FROM boms WHERE status='active'`).get().c;
  const purchases = db
    .prepare(`SELECT status, COUNT(*) AS c FROM purchase_orders GROUP BY status`)
    .all();
  const kits = db
    .prepare(`SELECT status, COUNT(*) AS c FROM kit_orders GROUP BY status`)
    .all();
  const pending = listPendingStock({});
  const stats = listWorkOrderStats();

  return {
    counts: {
      products,
      boms,
      workOrders: stats.counts,
      purchases: Object.fromEntries(purchases.map((r) => [r.status, r.c])),
      kits: Object.fromEntries(kits.map((r) => [r.status, r.c])),
      purchasePendingLines: pending.purchaseCount,
      productionPendingLines: pending.productionCount,
    },
  };
}
