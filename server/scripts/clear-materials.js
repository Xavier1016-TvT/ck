import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('E:/仓库系统/server/data/inventory.db');
db.exec('PRAGMA foreign_keys = OFF;');

const before = db.prepare('SELECT COUNT(*) AS c FROM materials').get().c;

db.exec('BEGIN');
try {
  db.exec('DELETE FROM stock_transactions');
  db.exec('DELETE FROM inbound_items');
  db.exec('DELETE FROM outbound_items');
  db.exec('DELETE FROM adjust_items');
  db.exec('DELETE FROM inbound_orders');
  db.exec('DELETE FROM outbound_orders');
  db.exec('DELETE FROM adjust_orders');
  db.exec('DELETE FROM inventory');
  db.exec('DELETE FROM materials');
  try {
    db.exec(`DELETE FROM sqlite_sequence WHERE name IN (
      'materials','inventory','stock_transactions',
      'inbound_orders','inbound_items',
      'outbound_orders','outbound_items',
      'adjust_orders','adjust_items'
    )`);
  } catch {
    // sqlite_sequence may not exist
  }
  db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}

db.exec('PRAGMA foreign_keys = ON;');
const after = db.prepare('SELECT COUNT(*) AS c FROM materials').get().c;
console.log(`cleared materials: ${before} -> ${after}`);
db.close();
