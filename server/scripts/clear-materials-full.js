/**
 * 清空物料档案及依赖数据（库存/入出库/批次/二期关联明细）
 * 保留：用户、产品档案头、BOM 头（明细会清）
 */
import path from 'path';
import { fileURLToPath } from 'url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.resolve(__dirname, '../data/inventory.db');
const db = new DatabaseSync(dbPath);

db.exec('PRAGMA foreign_keys = OFF;');

const before = db.prepare('SELECT COUNT(*) AS c FROM materials').get().c;
const invBefore = db.prepare('SELECT COUNT(*) AS c FROM inventory').get().c;

db.exec('BEGIN');
try {
  const tables = [
    'stock_txn_batch_lines',
    'outbound_batch_allocs',
    'stock_transactions',
    'kit_items',
    'kit_orders',
    'purchase_items',
    'purchase_orders',
    'work_order_shipments',
    'work_order_bom_snapshot',
    'work_order_milestones',
    'work_orders',
    'bom_items',
    'outbound_items',
    'inbound_items',
    'adjust_items',
    'outbound_orders',
    'inbound_orders',
    'adjust_orders',
    'inventory_batches',
    'inventory',
  ];

  for (const t of tables) {
    const exists = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
      .get(t);
    if (exists) db.exec(`DELETE FROM ${t}`);
  }

  if (db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='products'`).get()) {
    db.exec('UPDATE products SET material_id = NULL');
    try {
      db.exec('UPDATE products SET stock_material_id = NULL');
    } catch {
      /* 旧库无此列 */
    }
  }

  db.exec('DELETE FROM materials');

  try {
    db.exec(`DELETE FROM sqlite_sequence WHERE name IN (
      'materials','inventory','inventory_batches','stock_transactions','stock_txn_batch_lines',
      'outbound_batch_allocs','inbound_orders','inbound_items','outbound_orders','outbound_items',
      'adjust_orders','adjust_items','bom_items','work_orders','work_order_bom_snapshot',
      'work_order_milestones','work_order_shipments','purchase_orders','purchase_items',
      'kit_orders','kit_items'
    )`);
  } catch {
    // sqlite_sequence may not exist
  }

  db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  db.exec('PRAGMA foreign_keys = ON;');
  console.error('[clear-materials] failed:', err.message);
  process.exit(1);
}

db.exec('PRAGMA foreign_keys = ON;');
const after = db.prepare('SELECT COUNT(*) AS c FROM materials').get().c;
const invAfter = db.prepare('SELECT COUNT(*) AS c FROM inventory').get().c;
console.log(`[clear-materials] materials ${before} -> ${after}`);
console.log(`[clear-materials] inventory ${invBefore} -> ${invAfter}`);
db.close();
