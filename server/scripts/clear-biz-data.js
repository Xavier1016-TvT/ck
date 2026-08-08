/**
 * 清空业务数据，保留物料档案与用户
 */
import path from 'path';
import { fileURLToPath } from 'url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.resolve(__dirname, '../data/inventory.db');
const db = new DatabaseSync(dbPath);

db.exec('PRAGMA foreign_keys = OFF;');
db.exec('BEGIN');

const counts = {};
function wipe(table) {
  const before = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
  db.exec(`DELETE FROM ${table}`);
  counts[table] = before;
}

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

  // 库存汇总保留物料行，数量清零
  const invBefore = db.prepare('SELECT COUNT(*) AS c FROM inventory').get().c;
  db.exec(`UPDATE inventory SET quantity = 0, updated_at = datetime('now', 'localtime')`);
  counts.inventory_zeroed = invBefore;

  // 确保每个物料都有 inventory 行且为 0
  db.exec(`
    INSERT INTO inventory (material_id, quantity)
    SELECT m.id, 0 FROM materials m
    WHERE NOT EXISTS (SELECT 1 FROM inventory i WHERE i.material_id = m.id)
  `);

  db.exec('COMMIT');
  db.exec('PRAGMA foreign_keys = ON;');

  const materials = db.prepare('SELECT COUNT(*) AS c FROM materials').get().c;
  const users = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  const qtySum = db.prepare('SELECT IFNULL(SUM(quantity),0) AS s FROM inventory').get().s;
  const batches = db.prepare('SELECT COUNT(*) AS c FROM inventory_batches').get().c;
  const txns = db.prepare('SELECT COUNT(*) AS c FROM stock_transactions').get().c;

  console.log('[clear] deleted:', JSON.stringify(counts));
  console.log(`[clear] kept materials=${materials} users=${users}`);
  console.log(`[clear] verify inventory_sum=${qtySum} batches=${batches} txns=${txns}`);
} catch (err) {
  db.exec('ROLLBACK');
  db.exec('PRAGMA foreign_keys = ON;');
  console.error('[clear] failed:', err.message);
  process.exit(1);
}
