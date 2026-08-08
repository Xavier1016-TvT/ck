import { getDb } from '../db/index.js';

/**
 * 清空入出库/盘点/批次/流水等业务数据，保留物料档案与用户
 */
export function clearBusinessData() {
  const db = getDb();
  const counts = {};

  function wipe(table) {
    const before = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
    db.exec(`DELETE FROM ${table}`);
    counts[table] = before;
  }

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN');
  try {
    wipe('stock_txn_batch_lines');
    wipe('outbound_batch_allocs');
    wipe('stock_transactions');
    wipe('outbound_items');
    wipe('outbound_orders');
    wipe('inbound_items');
    wipe('inbound_orders');
    wipe('adjust_items');
    wipe('adjust_orders');
    wipe('inventory_batches');
    wipe('sequence_counters');

    const invBefore = db.prepare('SELECT COUNT(*) AS c FROM inventory').get().c;
    db.exec(`UPDATE inventory SET quantity = 0, updated_at = datetime('now', 'localtime')`);
    counts.inventory_zeroed = invBefore;

    db.exec(`
      INSERT INTO inventory (material_id, quantity)
      SELECT m.id, 0 FROM materials m
      WHERE NOT EXISTS (SELECT 1 FROM inventory i WHERE i.material_id = m.id)
    `);

    db.exec('COMMIT');
    db.exec('PRAGMA foreign_keys = ON;');
  } catch (err) {
    db.exec('ROLLBACK');
    db.exec('PRAGMA foreign_keys = ON;');
    throw err;
  }

  return {
    deleted: counts,
    kept: {
      materials: db.prepare('SELECT COUNT(*) AS c FROM materials').get().c,
      users: db.prepare('SELECT COUNT(*) AS c FROM users').get().c,
    },
    verify: {
      inventorySum: db.prepare('SELECT IFNULL(SUM(quantity),0) AS s FROM inventory').get().s,
      batches: db.prepare('SELECT COUNT(*) AS c FROM inventory_batches').get().c,
      transactions: db.prepare('SELECT COUNT(*) AS c FROM stock_transactions').get().c,
      inbounds: db.prepare('SELECT COUNT(*) AS c FROM inbound_orders').get().c,
      outbounds: db.prepare('SELECT COUNT(*) AS c FROM outbound_orders').get().c,
      adjusts: db.prepare('SELECT COUNT(*) AS c FROM adjust_orders').get().c,
    },
  };
}
