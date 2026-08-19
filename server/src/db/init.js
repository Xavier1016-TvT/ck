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

  // 物料知识卡扩展：包装容量、图片
  if (tableExists(db, 'material_knowledge')) {
    const knCols = db.prepare(`PRAGMA table_info(material_knowledge)`).all().map((c) => c.name);
    if (!knCols.includes('pack_qty')) {
      db.exec(`ALTER TABLE material_knowledge ADD COLUMN pack_qty TEXT`);
      console.log('[db] 已迁移: material_knowledge.pack_qty');
    }
    if (!knCols.includes('image_path')) {
      db.exec(`ALTER TABLE material_knowledge ADD COLUMN image_path TEXT`);
      console.log('[db] 已迁移: material_knowledge.image_path');
    }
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
  if (!inboundItemCols.includes('location_remark')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN location_remark TEXT`);
    console.log('[db] 已迁移: inbound_items.location_remark');
  }
  if (!inboundItemCols.includes('ref_inbound_item_id')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN ref_inbound_item_id INTEGER`);
    console.log('[db] 已迁移: inbound_items.ref_inbound_item_id');
  }
  if (!inboundItemCols.includes('ref_outbound_item_id')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN ref_outbound_item_id INTEGER`);
    console.log('[db] 已迁移: inbound_items.ref_outbound_item_id');
  }

  const inboundOrderCols = db.prepare(`PRAGMA table_info(inbound_orders)`).all().map((c) => c.name);
  if (!inboundOrderCols.includes('ref_inbound_order_id')) {
    db.exec(`ALTER TABLE inbound_orders ADD COLUMN ref_inbound_order_id INTEGER`);
    console.log('[db] 已迁移: inbound_orders.ref_inbound_order_id');
  }
  if (!inboundOrderCols.includes('correction_type')) {
    db.exec(`ALTER TABLE inbound_orders ADD COLUMN correction_type TEXT`);
    console.log('[db] 已迁移: inbound_orders.correction_type');
  }
  if (!inboundOrderCols.includes('ref_outbound_order_id')) {
    db.exec(`ALTER TABLE inbound_orders ADD COLUMN ref_outbound_order_id INTEGER`);
    console.log('[db] 已迁移: inbound_orders.ref_outbound_order_id');
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_inbound_ref ON inbound_orders(ref_inbound_order_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_inbound_ref_out ON inbound_orders(ref_outbound_order_id)`);

  if (tableExists(db, 'adjust_items')) {
    const adjustItemCols = db.prepare(`PRAGMA table_info(adjust_items)`).all().map((c) => c.name);
    if (!adjustItemCols.includes('location_remark')) {
      db.exec(`ALTER TABLE adjust_items ADD COLUMN location_remark TEXT`);
      console.log('[db] 已迁移: adjust_items.location_remark');
    }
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
  if (!outboundCols.includes('brand')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN brand TEXT`);
    console.log('[db] 已迁移: outbound_orders.brand');
  }
  if (!outboundCols.includes('ref_inbound_order_id')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN ref_inbound_order_id INTEGER`);
    console.log('[db] 已迁移: outbound_orders.ref_inbound_order_id');
  }
  if (!outboundCols.includes('correction_type')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN correction_type TEXT`);
    console.log('[db] 已迁移: outbound_orders.correction_type');
  }
  if (!outboundCols.includes('ref_outbound_order_id')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN ref_outbound_order_id INTEGER`);
    console.log('[db] 已迁移: outbound_orders.ref_outbound_order_id');
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_outbound_ref ON outbound_orders(ref_inbound_order_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_outbound_ref_out ON outbound_orders(ref_outbound_order_id)`);

  const outboundItemCols = db.prepare(`PRAGMA table_info(outbound_items)`).all().map((c) => c.name);
  if (!outboundItemCols.includes('batch_id')) {
    db.exec(`ALTER TABLE outbound_items ADD COLUMN batch_id INTEGER`);
    console.log('[db] 已迁移: outbound_items.batch_id');
  }
  if (!outboundItemCols.includes('brand')) {
    db.exec(`ALTER TABLE outbound_items ADD COLUMN brand TEXT`);
    console.log('[db] 已迁移: outbound_items.brand');
    db.exec(`
      UPDATE outbound_items
      SET brand = (
        SELECT o.brand FROM outbound_orders o WHERE o.id = outbound_items.outbound_order_id
      )
      WHERE IFNULL(brand, '') = ''
        AND EXISTS (
          SELECT 1 FROM outbound_orders o
          WHERE o.id = outbound_items.outbound_order_id
            AND IFNULL(o.brand, '') != ''
        )
        AND (
          SELECT COUNT(*) FROM outbound_items oi2
          WHERE oi2.outbound_order_id = outbound_items.outbound_order_id
        ) = 1
    `);
  }
  if (!outboundItemCols.includes('ref_inbound_item_id')) {
    db.exec(`ALTER TABLE outbound_items ADD COLUMN ref_inbound_item_id INTEGER`);
    console.log('[db] 已迁移: outbound_items.ref_inbound_item_id');
  }
  if (!outboundItemCols.includes('ref_outbound_item_id')) {
    db.exec(`ALTER TABLE outbound_items ADD COLUMN ref_outbound_item_id INTEGER`);
    console.log('[db] 已迁移: outbound_items.ref_outbound_item_id');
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

  migratePhase2Tables(db);
  migrateProductBoardColumns(db);
}

/** 产品：material_id = PCB 空板；stock_material_id = 成品 PCBA（贴回入库） */
function migrateProductBoardColumns(db) {
  if (!tableExists(db, 'products')) return;
  const cols = db.prepare(`PRAGMA table_info(products)`).all().map((c) => c.name);
  if (!cols.includes('stock_material_id')) {
    db.exec(`ALTER TABLE products ADD COLUMN stock_material_id INTEGER`);
    console.log('[db] 已迁移: products.stock_material_id');
  }

  db.exec(`
    UPDATE products
    SET stock_material_id = material_id
    WHERE stock_material_id IS NULL
      AND material_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM materials m
        WHERE m.id = products.material_id
          AND LOWER(IFNULL(m.category, '')) = 'pcba'
      );

    UPDATE products
    SET material_id = NULL
    WHERE stock_material_id IS NOT NULL
      AND material_id = stock_material_id
      AND EXISTS (
        SELECT 1 FROM materials m
        WHERE m.id = products.stock_material_id
          AND LOWER(IFNULL(m.category, '')) = 'pcba'
      );
  `);
}

/** 二期雏形表：产品 / BOM / 生产 / 采购 / 配料 / 贴回 */
function migratePhase2Tables(db) {
  const needed = [
    'products',
    'product_knowledge',
    'material_knowledge',
    'material_aliases',
    'boms',
    'bom_items',
    'work_orders',
    'work_order_bom_snapshot',
    'work_order_milestones',
    'purchase_orders',
    'purchase_items',
    'kit_orders',
    'kit_items',
    'work_order_shipments',
  ];
  const missing = needed.filter((t) => !tableExists(db, t));
  if (!missing.length) return;

  db.exec(`
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_code TEXT NOT NULL UNIQUE,
  category TEXT,
  product_name TEXT NOT NULL,
  model TEXT,
  spec TEXT,
  package TEXT,
  unit TEXT NOT NULL DEFAULT 'PCS',
  brand TEXT,
  material_id INTEGER,
  stock_material_id INTEGER,
  remark TEXT,
  status INTEGER NOT NULL DEFAULT 1 CHECK (status IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (stock_material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_products_name ON products(product_name);

CREATE TABLE IF NOT EXISTS product_knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL UNIQUE,
  description TEXT,
  datasheet_path TEXT,
  alternate_parts TEXT,
  notes TEXT,
  applications TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS material_knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL UNIQUE,
  description TEXT,
  datasheet_path TEXT,
  alternate_parts TEXT,
  notes TEXT,
  applications TEXT,
  pack_qty TEXT,
  image_path TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (material_id) REFERENCES materials(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS material_aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alias_key TEXT NOT NULL UNIQUE,
  bom_name TEXT,
  bom_spec TEXT,
  bom_brand TEXT,
  bom_package TEXT,
  material_id INTEGER NOT NULL,
  material_code TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_material_aliases_spec ON material_aliases(bom_spec);
CREATE INDEX IF NOT EXISTS idx_material_aliases_material ON material_aliases(material_id);

CREATE TABLE IF NOT EXISTS boms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bom_name TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT 'V1',
  product_id INTEGER,
  source_file_path TEXT,
  source_file_name TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  remark TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_boms_product ON boms(product_id);

CREATE TABLE IF NOT EXISTS bom_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bom_id INTEGER NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  material_id INTEGER,
  material_code TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  designator TEXT,
  remark TEXT,
  match_status TEXT NOT NULL DEFAULT 'matched' CHECK (match_status IN ('matched', 'unmatched')),
  FOREIGN KEY (bom_id) REFERENCES boms(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_bom_items_bom ON bom_items(bom_id);

CREATE TABLE IF NOT EXISTS work_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  customer_project TEXT,
  product_id INTEGER NOT NULL,
  bom_id INTEGER,
  plan_qty REAL NOT NULL CHECK (plan_qty > 0),
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'preparing', 'in_production', 'partial_shipped', 'closed')),
  material_ready TEXT,
  stop_ship INTEGER NOT NULL DEFAULT 0 CHECK (stop_ship IN (0, 1)),
  stop_ship_reason TEXT,
  remark TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (bom_id) REFERENCES boms(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_work_orders_status ON work_orders(status);

CREATE TABLE IF NOT EXISTS work_order_bom_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  material_id INTEGER,
  material_code TEXT NOT NULL,
  material_name TEXT,
  spec TEXT,
  package TEXT,
  qty_per REAL NOT NULL CHECK (qty_per > 0),
  required_qty REAL NOT NULL CHECK (required_qty > 0),
  designator TEXT,
  remark TEXT,
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_snap_wo ON work_order_bom_snapshot(work_order_id);

CREATE TABLE IF NOT EXISTS work_order_milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL UNIQUE,
  prep_done INTEGER NOT NULL DEFAULT 0,
  prep_at TEXT,
  prep_remark TEXT,
  ship_factory INTEGER NOT NULL DEFAULT 0,
  ship_at TEXT,
  ship_express_no TEXT,
  ship_remark TEXT,
  factory_recv INTEGER NOT NULL DEFAULT 0,
  factory_recv_at TEXT,
  factory_recv_remark TEXT,
  factory_ready INTEGER NOT NULL DEFAULT 0,
  factory_ready_at TEXT,
  factory_ready_remark TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  supplier_name TEXT,
  order_date TEXT,
  expect_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'ordering', 'done')),
  source_type TEXT NOT NULL DEFAULT 'manual'
    CHECK (source_type IN ('manual', 'shortage')),
  work_order_id INTEGER,
  remark TEXT,
  inbound_order_id INTEGER,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id),
  FOREIGN KEY (inbound_order_id) REFERENCES inbound_orders(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(status);

CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price REAL,
  remark TEXT,
  FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_po_items_order ON purchase_items(purchase_order_id);

CREATE TABLE IF NOT EXISTS kit_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  work_order_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'issued', 'cancelled')),
  outbound_order_id INTEGER,
  remark TEXT,
  created_by INTEGER,
  issued_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id),
  FOREIGN KEY (outbound_order_id) REFERENCES outbound_orders(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_kit_wo ON kit_orders(work_order_id);

CREATE TABLE IF NOT EXISTS kit_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kit_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  remark TEXT,
  FOREIGN KEY (kit_order_id) REFERENCES kit_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_kit_items_order ON kit_items(kit_order_id);

CREATE TABLE IF NOT EXISTS work_order_shipments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL,
  ship_date TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  express_no TEXT,
  remark TEXT,
  outbound_order_id INTEGER,
  stocked INTEGER NOT NULL DEFAULT 0 CHECK (stocked IN (0, 1)),
  operator_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (outbound_order_id) REFERENCES outbound_orders(id),
  FOREIGN KEY (operator_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_ship_wo ON work_order_shipments(work_order_id);
  `);
  console.log(`[db] 已迁移二期表: ${missing.join(', ')}`);
}

const runningDirectly =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (runningDirectly) {
  bootstrapDatabase();
  closeDatabase();
}
