// Standalone reference data. No triggers or migrations on ERP business tables.
export const factoryStockSchema = `
CREATE TABLE IF NOT EXISTS external_factories (
 id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS external_factory_aliases (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL REFERENCES external_factories(id),
 kind TEXT NOT NULL CHECK(kind IN ('production','direct')), name TEXT NOT NULL,
 created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(kind,name)
);
CREATE TABLE IF NOT EXISTS factory_stock_events (
 id INTEGER PRIMARY KEY, source_key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('send','direct','return','adjust')),
 factory_id INTEGER REFERENCES external_factories(id), raw_factory TEXT, work_order_id INTEGER, work_order_item_id INTEGER,
 happened_at TEXT NOT NULL, source_created_at TEXT, status TEXT NOT NULL CHECK(status IN ('ready','pending')),
 warning TEXT, return_qty REAL, cumulative_before REAL, cumulative_after REAL, reason TEXT, note TEXT,
 source_json TEXT NOT NULL, operator_id INTEGER, resolved_by INTEGER, resolved_at TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS factory_stock_event_items (
 id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES factory_stock_events(id), material_id INTEGER NOT NULL,
 source_line TEXT NOT NULL, delta REAL NOT NULL, qty_per REAL, basis_json TEXT NOT NULL DEFAULT '[]',
 UNIQUE(event_id,source_line)
);
CREATE TABLE IF NOT EXISTS factory_stock_reports (
 id INTEGER PRIMARY KEY, request_key TEXT NOT NULL UNIQUE, factory_id INTEGER NOT NULL REFERENCES external_factories(id),
 as_of TEXT NOT NULL, file_name TEXT, file_sha256 TEXT, original_json TEXT NOT NULL, note TEXT,
 event_watermark INTEGER NOT NULL, created_by INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS factory_stock_report_items (
 id INTEGER PRIMARY KEY, report_id INTEGER NOT NULL REFERENCES factory_stock_reports(id), material_id INTEGER NOT NULL,
 reported_qty REAL NOT NULL CHECK(reported_qty>=0), before_qty REAL, difference REAL, previous_item_id INTEGER,
 UNIQUE(report_id,material_id)
);
CREATE TABLE IF NOT EXISTS factory_stock_report_coverage (
 id INTEGER PRIMARY KEY, report_id INTEGER NOT NULL REFERENCES factory_stock_reports(id), work_order_item_id INTEGER NOT NULL,
 included_production REAL NOT NULL CHECK(included_production>=0), returned_at_confirmation REAL NOT NULL,
 basis_json TEXT NOT NULL, UNIQUE(report_id,work_order_item_id)
);
CREATE TABLE IF NOT EXISTS factory_stock_report_inclusions (
 id INTEGER PRIMARY KEY, report_id INTEGER NOT NULL REFERENCES factory_stock_reports(id),
 event_item_id INTEGER NOT NULL REFERENCES factory_stock_event_items(id), included INTEGER NOT NULL CHECK(included IN (0,1)),
 operator_id INTEGER NOT NULL, note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(report_id,event_item_id)
);
CREATE INDEX IF NOT EXISTS idx_factory_events_factory ON factory_stock_events(factory_id,status,id);
CREATE INDEX IF NOT EXISTS idx_factory_event_material ON factory_stock_event_items(material_id,event_id);
CREATE INDEX IF NOT EXISTS idx_factory_report_factory ON factory_stock_reports(factory_id,id);
CREATE INDEX IF NOT EXISTS idx_factory_report_material ON factory_stock_report_items(material_id,report_id);
`;
export const factoryStockTables = ['external_factories','external_factory_aliases','factory_stock_events','factory_stock_event_items',
  'factory_stock_reports','factory_stock_report_items','factory_stock_report_coverage','factory_stock_report_inclusions'];
export function createFactoryStockSchema(db) { db.exec(factoryStockSchema); }
