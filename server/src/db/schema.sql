-- SMT 物料库存管理系统 - 数据库结构 (SQLite)
-- 一期：物料档案、入库、出库、盘点调整、库存、流水
-- lot_no 可空；不做 FIFO

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'warehouse', 'viewer')),
  status INTEGER NOT NULL DEFAULT 1 CHECK (status IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_code TEXT NOT NULL UNIQUE,
  material_name TEXT NOT NULL,
  spec TEXT,                 -- 规格型号
  package TEXT,              -- 封装
  -- 固定分类：passive / semiconductor / connector / switch_fuse / pcb / pcba
  category TEXT NOT NULL,
  subcategory TEXT,
  unit TEXT NOT NULL DEFAULT 'PCS',
  manufacturer TEXT,         -- 品牌
  mpn TEXT,
  min_stock REAL NOT NULL DEFAULT 0,
  remark TEXT,
  status INTEGER NOT NULL DEFAULT 1 CHECK (status IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_materials_category ON materials(category);
CREATE INDEX IF NOT EXISTS idx_materials_name ON materials(material_name);

CREATE TABLE IF NOT EXISTS inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL UNIQUE,
  quantity REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (material_id) REFERENCES materials(id)
);

CREATE TABLE IF NOT EXISTS inbound_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  inbound_type TEXT NOT NULL CHECK (inbound_type IN ('purchase', 'return', 'other')),
  supplier_name TEXT,
  warehouse_remark TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'cancelled')),
  operator_id INTEGER,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (operator_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_inbound_status ON inbound_orders(status);
CREATE INDEX IF NOT EXISTS idx_inbound_created ON inbound_orders(created_at);

CREATE TABLE IF NOT EXISTS inbound_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inbound_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  lot_no TEXT,
  remark TEXT,
  FOREIGN KEY (inbound_order_id) REFERENCES inbound_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);

CREATE INDEX IF NOT EXISTS idx_inbound_items_order ON inbound_items(inbound_order_id);

CREATE TABLE IF NOT EXISTS outbound_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  outbound_type TEXT NOT NULL CHECK (outbound_type IN ('production', 'scrap', 'other')),
  department TEXT,
  warehouse_remark TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'cancelled')),
  operator_id INTEGER,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (operator_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_outbound_status ON outbound_orders(status);
CREATE INDEX IF NOT EXISTS idx_outbound_created ON outbound_orders(created_at);

CREATE TABLE IF NOT EXISTS outbound_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  outbound_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  lot_no TEXT,
  remark TEXT,
  FOREIGN KEY (outbound_order_id) REFERENCES outbound_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);

CREATE INDEX IF NOT EXISTS idx_outbound_items_order ON outbound_items(outbound_order_id);

-- 盘点 / 库存调整单
CREATE TABLE IF NOT EXISTS adjust_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  adjust_type TEXT NOT NULL CHECK (adjust_type IN ('inventory_check', 'manual')),
  reason TEXT,
  warehouse_remark TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'cancelled')),
  operator_id INTEGER,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (operator_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_adjust_status ON adjust_orders(status);

CREATE TABLE IF NOT EXISTS adjust_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  adjust_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  book_quantity REAL NOT NULL,   -- 账面数量（开单时快照）
  actual_quantity REAL NOT NULL, -- 实盘数量
  -- diff = actual - book；确认时按此差额改库存
  remark TEXT,
  FOREIGN KEY (adjust_order_id) REFERENCES adjust_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);

CREATE INDEX IF NOT EXISTS idx_adjust_items_order ON adjust_items(adjust_order_id);

CREATE TABLE IF NOT EXISTS stock_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  txn_no TEXT NOT NULL UNIQUE,
  material_id INTEGER NOT NULL,
  txn_type TEXT NOT NULL CHECK (txn_type IN ('inbound', 'outbound', 'adjust')),
  direction INTEGER NOT NULL CHECK (direction IN (1, -1)),
  quantity REAL NOT NULL CHECK (quantity > 0),
  before_qty REAL NOT NULL,
  after_qty REAL NOT NULL,
  ref_type TEXT NOT NULL CHECK (ref_type IN ('inbound_order', 'outbound_order', 'adjust_order', 'manual')),
  ref_id INTEGER,
  ref_no TEXT,
  operator_id INTEGER,
  remark TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (operator_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_txn_material_time ON stock_transactions(material_id, created_at);
CREATE INDEX IF NOT EXISTS idx_txn_ref ON stock_transactions(ref_type, ref_id);
CREATE INDEX IF NOT EXISTS idx_txn_created ON stock_transactions(created_at);

-- 单号序号（按业务类型 + 日期）
CREATE TABLE IF NOT EXISTS sequence_counters (
  biz_type TEXT NOT NULL,
  biz_date TEXT NOT NULL,
  current_value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (biz_type, biz_date)
);
