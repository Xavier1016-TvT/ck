// Explicit installation only: never imported by database bootstrap.
export const planningTables = ['subcontract_reference_orders','subcontract_bom_imports','subcontract_order_revisions','subcontract_order_lines','subcontract_bom_mappings','subcontract_allocation_runs','subcontract_allocation_lines'];
export const planningSchema = `
CREATE TABLE IF NOT EXISTS subcontract_reference_orders (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL REFERENCES subcontract_factories(id),
 order_no TEXT NOT NULL, order_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','cancelled')),
 current_revision INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0,
 priority INTEGER NOT NULL DEFAULT 0, external_refs_json TEXT NOT NULL DEFAULT '{}',
 created_by INTEGER NOT NULL, updated_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(factory_id,order_key), UNIQUE(id,factory_id)
);
CREATE TABLE IF NOT EXISTS subcontract_bom_imports (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL, order_id INTEGER NOT NULL,
 request_key TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL,
 filename TEXT NOT NULL, file_sha256 TEXT NOT NULL, file_blob BLOB NOT NULL,
 sheet_name TEXT NOT NULL, header_row INTEGER NOT NULL, mapping_json TEXT NOT NULL, original_json TEXT NOT NULL,
 operator_id INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(id,order_id,factory_id), FOREIGN KEY(order_id,factory_id) REFERENCES subcontract_reference_orders(id,factory_id)
);
CREATE TABLE IF NOT EXISTS subcontract_order_revisions (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL, order_id INTEGER NOT NULL, revision_no INTEGER NOT NULL,
 import_id INTEGER NOT NULL, order_quantity INTEGER NOT NULL CHECK(typeof(order_quantity)='integer' AND order_quantity>0 AND order_quantity<=1000000000),
 content_hash TEXT NOT NULL, operator_id INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(order_id,revision_no), UNIQUE(id,order_id,factory_id),
 FOREIGN KEY(order_id,factory_id) REFERENCES subcontract_reference_orders(id,factory_id),
 FOREIGN KEY(import_id,order_id,factory_id) REFERENCES subcontract_bom_imports(id,order_id,factory_id)
);
CREATE TABLE IF NOT EXISTS subcontract_order_lines (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL, order_id INTEGER NOT NULL, revision_id INTEGER NOT NULL,
 source_row INTEGER NOT NULL, factory_code TEXT NOT NULL, bom_code TEXT NOT NULL,
 model TEXT NOT NULL, specification TEXT NOT NULL, package TEXT NOT NULL, brand TEXT NOT NULL, unit TEXT NOT NULL,
 stock_basis TEXT NOT NULL, per_units INTEGER NOT NULL CHECK(typeof(per_units)='integer' AND per_units>=0),
 demand_units INTEGER NOT NULL CHECK(typeof(demand_units)='integer' AND demand_units>=0 AND demand_units<=9000000000000000),
 dnp INTEGER NOT NULL CHECK(dnp IN (0,1)), source_json TEXT NOT NULL,
 UNIQUE(revision_id,source_row), UNIQUE(id,revision_id,order_id,factory_id),
 FOREIGN KEY(revision_id,order_id,factory_id) REFERENCES subcontract_order_revisions(id,order_id,factory_id)
);
CREATE TABLE IF NOT EXISTS subcontract_bom_mappings (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL, source_key TEXT NOT NULL, source_json TEXT NOT NULL,
 target_id INTEGER NOT NULL, target_fingerprint TEXT NOT NULL, evidence_json TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0, confirmed_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(factory_id,source_key), FOREIGN KEY(target_id,factory_id) REFERENCES subcontract_materials(id,factory_id)
);
CREATE TABLE IF NOT EXISTS subcontract_allocation_runs (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL, order_id INTEGER NOT NULL, revision_id INTEGER NOT NULL,
 baseline_document_id INTEGER NOT NULL, request_key TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('building','confirmed','released','superseded')),
 priority_snapshot INTEGER NOT NULL DEFAULT 0, batch_key TEXT, reason TEXT NOT NULL DEFAULT '',
 operator_id INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 released_at TEXT, UNIQUE(id,revision_id,order_id,factory_id),
 FOREIGN KEY(revision_id,order_id,factory_id) REFERENCES subcontract_order_revisions(id,order_id,factory_id),
 FOREIGN KEY(baseline_document_id,factory_id) REFERENCES subcontract_documents(id,factory_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_subcontract_one_confirmed_order ON subcontract_allocation_runs(order_id) WHERE status='confirmed';
CREATE INDEX IF NOT EXISTS idx_subcontract_allocation_factory ON subcontract_allocation_runs(factory_id,baseline_document_id,status);
CREATE TABLE IF NOT EXISTS subcontract_allocation_lines (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL, order_id INTEGER NOT NULL, revision_id INTEGER NOT NULL,
 run_id INTEGER NOT NULL, order_line_id INTEGER NOT NULL, target_id INTEGER,
 demand_units INTEGER NOT NULL CHECK(typeof(demand_units)='integer' AND demand_units>=0),
 allocated_units INTEGER NOT NULL CHECK(typeof(allocated_units)='integer' AND allocated_units>=0),
 shortage_units INTEGER NOT NULL CHECK(typeof(shortage_units)='integer' AND shortage_units>=0),
 book_units INTEGER NOT NULL, other_units INTEGER NOT NULL, match_json TEXT NOT NULL,
 CHECK(allocated_units+shortage_units=demand_units), CHECK(target_id IS NOT NULL OR allocated_units=0),
 UNIQUE(run_id,order_line_id), FOREIGN KEY(target_id,factory_id) REFERENCES subcontract_materials(id,factory_id),
 FOREIGN KEY(run_id,revision_id,order_id,factory_id) REFERENCES subcontract_allocation_runs(id,revision_id,order_id,factory_id),
 FOREIGN KEY(order_line_id,revision_id,order_id,factory_id) REFERENCES subcontract_order_lines(id,revision_id,order_id,factory_id)
);
CREATE INDEX IF NOT EXISTS idx_subcontract_allocation_target ON subcontract_allocation_lines(target_id,run_id);
CREATE INDEX IF NOT EXISTS idx_subcontract_order_factory ON subcontract_reference_orders(factory_id,status,id);
CREATE VIEW IF NOT EXISTS subcontract_valid_allocations AS
 SELECT l.* FROM subcontract_allocation_lines l JOIN subcontract_allocation_runs r ON r.id=l.run_id
 JOIN subcontract_reference_orders o ON o.id=r.order_id JOIN subcontract_order_revisions v ON v.id=r.revision_id
 WHERE r.status='confirmed' AND o.status='open' AND o.current_revision=v.revision_no
 AND r.baseline_document_id=(SELECT MAX(d.id) FROM subcontract_documents d WHERE d.factory_id=r.factory_id AND d.kind='baseline');
CREATE TRIGGER IF NOT EXISTS subcontract_allocation_insert_guard BEFORE INSERT ON subcontract_allocation_lines
 BEGIN SELECT CASE WHEN (SELECT status FROM subcontract_allocation_runs WHERE id=NEW.run_id)!='building'
 THEN RAISE(ABORT,'分配明细只能写入待确认批次') END; END;
CREATE TRIGGER IF NOT EXISTS subcontract_allocation_confirm_guard AFTER UPDATE OF status ON subcontract_allocation_runs WHEN NEW.status='confirmed'
 BEGIN
 SELECT CASE WHEN OLD.status!='building' THEN RAISE(ABORT,'历史分配不能重新激活') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM subcontract_reference_orders o JOIN subcontract_order_revisions v ON v.id=NEW.revision_id
 WHERE o.id=NEW.order_id AND o.status='open' AND o.current_revision=v.revision_no)
 OR NEW.baseline_document_id!=(SELECT MAX(id) FROM subcontract_documents WHERE factory_id=NEW.factory_id AND kind='baseline')
 THEN RAISE(ABORT,'需求或库存基准已变化') END;
 SELECT CASE WHEN EXISTS(SELECT a.target_id FROM subcontract_valid_allocations a JOIN subcontract_materials m ON m.id=a.target_id
 WHERE a.factory_id=NEW.factory_id GROUP BY a.target_id HAVING SUM(a.allocated_units)>MAX(m.quantity_units))
 THEN RAISE(ABORT,'参考分配超过库存') END;
 END;
CREATE TRIGGER IF NOT EXISTS subcontract_allocation_run_insert_guard BEFORE INSERT ON subcontract_allocation_runs WHEN NEW.status!='building'
 BEGIN SELECT RAISE(ABORT,'分配批次必须先预建'); END;
CREATE TRIGGER IF NOT EXISTS subcontract_allocation_run_fields_guard BEFORE UPDATE ON subcontract_allocation_runs
 WHEN NEW.factory_id!=OLD.factory_id OR NEW.order_id!=OLD.order_id OR NEW.revision_id!=OLD.revision_id
 OR NEW.baseline_document_id!=OLD.baseline_document_id OR NEW.request_key!=OLD.request_key OR NEW.payload_hash!=OLD.payload_hash
 BEGIN SELECT RAISE(ABORT,'分配依据不可改写'); END;
CREATE TRIGGER IF NOT EXISTS subcontract_allocation_run_no_delete BEFORE DELETE ON subcontract_allocation_runs
 BEGIN SELECT RAISE(ABORT,'分配历史不可删除'); END;
CREATE TRIGGER IF NOT EXISTS subcontract_allocation_status_guard BEFORE UPDATE OF status ON subcontract_allocation_runs
 WHEN NOT ((OLD.status='building' AND NEW.status='confirmed') OR (OLD.status='confirmed' AND NEW.status IN ('released','superseded')))
 BEGIN SELECT RAISE(ABORT,'历史分配不能重新激活'); END;
`;
export function installPlanning(db) {
 db.exec(planningSchema);
 for(const table of ['subcontract_bom_imports','subcontract_order_revisions','subcontract_order_lines','subcontract_allocation_lines'])
  for(const action of ['UPDATE','DELETE']) db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_no_${action.toLowerCase()} BEFORE ${action} ON ${table} BEGIN SELECT RAISE(ABORT,'外协参考历史不可改写或删除'); END;`);
}
export function planningAvailable(db) {
 return planningTables.every(name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)) && !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='view' AND name='subcontract_valid_allocations'").get();
}
