-- SMT 物料库存管理系统 - 数据库结构 (SQLite)
-- 一期：物料档案、入库、出库、盘点调整、库存、流水
-- 批次库存 + FIFO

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

-- 物料级汇总缓存（= SUM(batches.remaining_qty)）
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
  supplier_name TEXT,  -- 兼容旧数据；新单供应商写在明细
  warehouse_remark TEXT,
  ref_inbound_order_id INTEGER,  -- 补录关联的原入库单
  ref_outbound_order_id INTEGER, -- 冲减关联的原出库单
  correction_type TEXT CHECK (correction_type IN ('add', 'cut')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'cancelled')),
  operator_id INTEGER,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (operator_id) REFERENCES users(id),
  FOREIGN KEY (ref_inbound_order_id) REFERENCES inbound_orders(id)
);

CREATE INDEX IF NOT EXISTS idx_inbound_status ON inbound_orders(status);
CREATE INDEX IF NOT EXISTS idx_inbound_created ON inbound_orders(created_at);

CREATE TABLE IF NOT EXISTS inbound_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inbound_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  lot_no TEXT,
  supplier_name TEXT,  -- 供应商（明细）
  brand TEXT,          -- 品牌（明细）
  express_no TEXT,     -- 快递单号（明细）
  location_remark TEXT, -- 库位备注，如 A区 / A-01-03
  ref_inbound_item_id INTEGER,  -- 补录关联的原入库明细
  ref_outbound_item_id INTEGER, -- 冲减关联的原出库明细
  remark TEXT,
  FOREIGN KEY (inbound_order_id) REFERENCES inbound_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (ref_inbound_item_id) REFERENCES inbound_items(id)
);

CREATE INDEX IF NOT EXISTS idx_inbound_items_order ON inbound_items(inbound_order_id);

-- 批次库存（真相来源）
CREATE TABLE IF NOT EXISTS inventory_batches (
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

CREATE TABLE IF NOT EXISTS outbound_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  outbound_type TEXT NOT NULL CHECK (outbound_type IN ('production', 'scrap', 'other')),
  department TEXT,
  express_no TEXT,     -- 快递单号
  brand TEXT,          -- 兼容旧数据：整单品牌（新单请用明细 brand）
  warehouse_remark TEXT,
  ref_inbound_order_id INTEGER,  -- 冲减关联的原入库单
  ref_outbound_order_id INTEGER, -- 补录关联的原出库单
  correction_type TEXT CHECK (correction_type IN ('add', 'cut')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'cancelled')),
  operator_id INTEGER,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (operator_id) REFERENCES users(id),
  FOREIGN KEY (ref_inbound_order_id) REFERENCES inbound_orders(id),
  FOREIGN KEY (ref_outbound_order_id) REFERENCES outbound_orders(id)
);

CREATE INDEX IF NOT EXISTS idx_outbound_status ON outbound_orders(status);
CREATE INDEX IF NOT EXISTS idx_outbound_created ON outbound_orders(created_at);

CREATE TABLE IF NOT EXISTS outbound_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  outbound_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  lot_no TEXT,
  batch_id INTEGER,          -- 指定批次；空则确认时 FIFO
  brand TEXT,                -- 品牌（明细，每料可不同）
  ref_inbound_item_id INTEGER,  -- 冲减关联的原入库明细
  ref_outbound_item_id INTEGER, -- 补录关联的原出库明细
  remark TEXT,
  FOREIGN KEY (outbound_order_id) REFERENCES outbound_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (batch_id) REFERENCES inventory_batches(id)
);

CREATE INDEX IF NOT EXISTS idx_outbound_items_order ON outbound_items(outbound_order_id);

-- 出库 FIFO 拆批明细
CREATE TABLE IF NOT EXISTS outbound_batch_allocs (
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
  location_remark TEXT, -- 库位备注，如 A区 / A-01-03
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

-- 流水批次明细
CREATE TABLE IF NOT EXISTS stock_txn_batch_lines (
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

-- 单号序号（按业务类型 + 日期）
CREATE TABLE IF NOT EXISTS sequence_counters (
  biz_type TEXT NOT NULL,
  biz_date TEXT NOT NULL,
  current_value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (biz_type, biz_date)
);

-- ========== 二期雏形：产品 / BOM / 生产 / 采购 ==========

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
