import path from 'path';
import { pathToFileURL } from 'url';
import bcrypt from 'bcryptjs';
import { config } from '../config/index.js';
import { initDatabase, getDb, closeDatabase } from './index.js';

/**
 * 初始化数据库结构，并确保存在默认管理员账号
 */
export function seedAdminUser() {
  const database = getDb();
  const existing = database
    .prepare('SELECT id FROM users WHERE username = ?')
    .get(config.adminUsername);

  if (existing) {
    console.log(`[db] 管理员已存在: ${config.adminUsername}`);
    return;
  }

  const passwordHash = bcrypt.hashSync(config.adminPassword, 10);
  database
    .prepare(
      `INSERT INTO users (username, password_hash, display_name, role, status)
       VALUES (?, ?, ?, 'admin', 1)`
    )
    .run(config.adminUsername, passwordHash, '系统管理员');

  console.log(`[db] 已创建管理员: ${config.adminUsername} / ${config.adminPassword}`);
}

export function bootstrapDatabase() {
  initDatabase();
  migrateSchema();
  seedAdminUser();
  console.log(`[db] 数据库就绪: ${config.dbPath}`);
}

function tableExists(db, name) {
  return !!db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(name);
}

/** 兼容已有库：补齐新增列 / 批次表 / 期初批次 */
function migrateSchema() {
  const db = getDb();
  const materialCols = db.prepare(`PRAGMA table_info(materials)`).all().map((c) => c.name);
  if (!materialCols.includes('package')) {
    db.exec(`ALTER TABLE materials ADD COLUMN package TEXT`);
    console.log('[db] 已迁移: materials.package');
  }

  const inboundItemCols = db.prepare(`PRAGMA table_info(inbound_items)`).all().map((c) => c.name);
  if (!inboundItemCols.includes('supplier_name')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN supplier_name TEXT`);
    console.log('[db] 已迁移: inbound_items.supplier_name');
  }
  if (!inboundItemCols.includes('brand')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN brand TEXT`);
    console.log('[db] 已迁移: inbound_items.brand');
  }
  if (!inboundItemCols.includes('express_no')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN express_no TEXT`);
    console.log('[db] 已迁移: inbound_items.express_no');
  }

  db.exec(`
    UPDATE inbound_items
    SET supplier_name = (
      SELECT o.supplier_name FROM inbound_orders o WHERE o.id = inbound_items.inbound_order_id
    )
    WHERE IFNULL(supplier_name, '') = ''
      AND EXISTS (
        SELECT 1 FROM inbound_orders o
        WHERE o.id = inbound_items.inbound_order_id
          AND IFNULL(o.supplier_name, '') != ''
      )
  `);

  const outboundCols = db.prepare(`PRAGMA table_info(outbound_orders)`).all().map((c) => c.name);
  if (!outboundCols.includes('express_no')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN express_no TEXT`);
    console.log('[db] 已迁移: outbound_orders.express_no');
  }

  const outboundItemCols = db.prepare(`PRAGMA table_info(outbound_items)`).all().map((c) => c.name);
  if (!outboundItemCols.includes('batch_id')) {
    db.exec(`ALTER TABLE outbound_items ADD COLUMN batch_id INTEGER`);
    console.log('[db] 已迁移: outbound_items.batch_id');
  }

  // 批次相关表（已有库可能缺）
  if (!tableExists(db, 'inventory_batches')) {
    db.exec(`
      CREATE TABLE inventory_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        material_id INTEGER NOT NULL,
        lot_no TEXT NOT NULL,
        inbound_date TEXT NOT NULL,
        inbound_qty REAL NOT NULL CHECK (inbound_qty > 0),
        remaining_qty REAL NOT NULL CHECK (remaining_qty >= 0),
        inbound_item_id INTEGER,
        source_type TEXT NOT NULL CHECK (source_type IN ('inbound', 'opening', 'adjust')),
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (material_id) REFERENCES materials(id),
        FOREIGN KEY (inbound_item_id) REFERENCES inbound_items(id)
      );
      CREATE INDEX IF NOT EXISTS idx_batches_fifo ON inventory_batches(material_id, inbound_date, id);
      CREATE INDEX IF NOT EXISTS idx_batches_remaining ON inventory_batches(material_id, remaining_qty);
    `);
    console.log('[db] 已迁移: inventory_batches');
  }

  if (!tableExists(db, 'outbound_batch_allocs')) {
    db.exec(`
      CREATE TABLE outbound_batch_allocs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        outbound_item_id INTEGER NOT NULL,
        batch_id INTEGER NOT NULL,
        quantity REAL NOT NULL CHECK (quantity > 0),
        before_qty REAL NOT NULL,
        after_qty REAL NOT NULL,
        FOREIGN KEY (outbound_item_id) REFERENCES outbound_items(id) ON DELETE CASCADE,
        FOREIGN KEY (batch_id) REFERENCES inventory_batches(id)
      );
      CREATE INDEX IF NOT EXISTS idx_outbound_allocs_item ON outbound_batch_allocs(outbound_item_id);
      CREATE INDEX IF NOT EXISTS idx_outbound_allocs_batch ON outbound_batch_allocs(batch_id);
    `);
    console.log('[db] 已迁移: outbound_batch_allocs');
  }

  if (!tableExists(db, 'stock_txn_batch_lines')) {
    db.exec(`
      CREATE TABLE stock_txn_batch_lines (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        txn_id INTEGER NOT NULL,
        batch_id INTEGER NOT NULL,
        quantity REAL NOT NULL CHECK (quantity > 0),
        before_qty REAL NOT NULL,
        after_qty REAL NOT NULL,
        FOREIGN KEY (txn_id) REFERENCES stock_transactions(id) ON DELETE CASCADE,
        FOREIGN KEY (batch_id) REFERENCES inventory_batches(id)
      );
      CREATE INDEX IF NOT EXISTS idx_txn_batch_lines_txn ON stock_txn_batch_lines(txn_id);
    `);
    console.log('[db] 已迁移: stock_txn_batch_lines');
  }

  // 旧库存迁为期初批次（仅当该物料尚无批次且数量 > 0）
  const openingRows = db
    .prepare(
      `SELECT i.material_id, i.quantity
       FROM inventory i
       WHERE i.quantity > 0
         AND NOT EXISTS (
           SELECT 1 FROM inventory_batches b WHERE b.material_id = i.material_id
         )`
    )
    .all();
  if (openingRows.length) {
    const insert = db.prepare(
      `INSERT INTO inventory_batches (
         material_id, lot_no, inbound_date, inbound_qty, remaining_qty,
         inbound_item_id, source_type, status
       ) VALUES (?, ?, date('now', 'localtime'), ?, ?, NULL, 'opening', 'open')`
    );
    db.exec('BEGIN');
    try {
      for (const r of openingRows) {
        insert.run(r.material_id, `OPENING-${r.material_id}`, r.quantity, r.quantity);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    console.log(`[db] 已迁移期初批次: ${openingRows.length} 个物料`);
  }
}

const runningDirectly =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (runningDirectly) {
  bootstrapDatabase();
  closeDatabase();
}
