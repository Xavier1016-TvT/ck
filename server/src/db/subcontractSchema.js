// Independent warehouse. Never installed from application startup.
export const subcontractTables = ['subcontract_factories','subcontract_materials','subcontract_mappings','subcontract_documents','subcontract_document_lines','subcontract_audit_logs'];
export const subcontractSchema = `
CREATE TABLE IF NOT EXISTS subcontract_factories (
 id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, note TEXT NOT NULL DEFAULT '',
 templates_json TEXT NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 0,
 created_by INTEGER NOT NULL, updated_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS subcontract_materials (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL REFERENCES subcontract_factories(id), identity_key TEXT NOT NULL,
 factory_code TEXT NOT NULL, model TEXT NOT NULL, specification TEXT NOT NULL, unit TEXT NOT NULL,
 material_id INTEGER REFERENCES materials(id) ON DELETE RESTRICT,
 quantity_units INTEGER NOT NULL DEFAULT 0 CHECK(quantity_units>=0), revision INTEGER NOT NULL DEFAULT 0,
 last_document_id INTEGER REFERENCES subcontract_documents(id),
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(factory_id,identity_key), UNIQUE(id,factory_id)
);
CREATE TABLE IF NOT EXISTS subcontract_mappings (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL REFERENCES subcontract_factories(id), source_kind TEXT NOT NULL CHECK(source_kind='baseline'),
 source_key TEXT NOT NULL, target_id INTEGER NOT NULL, confirmed_by INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(factory_id,source_kind,source_key), FOREIGN KEY(target_id,factory_id) REFERENCES subcontract_materials(id,factory_id)
);
CREATE TABLE IF NOT EXISTS subcontract_documents (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL REFERENCES subcontract_factories(id), kind TEXT NOT NULL CHECK(kind='baseline'),
 request_key TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL, as_of TEXT NOT NULL,
 filename TEXT NOT NULL, file_sha256 TEXT NOT NULL, file_blob BLOB NOT NULL,
 sheet_name TEXT NOT NULL, header_row INTEGER NOT NULL, mapping_json TEXT NOT NULL, original_json TEXT NOT NULL,
 operator_id INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(factory_id,as_of,file_sha256), UNIQUE(id,factory_id)
);
CREATE TABLE IF NOT EXISTS subcontract_document_lines (
 id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL, factory_id INTEGER NOT NULL, material_id INTEGER NOT NULL,
 source_row INTEGER NOT NULL, raw_json TEXT NOT NULL, factory_code TEXT NOT NULL, model TEXT NOT NULL, specification TEXT NOT NULL, unit TEXT NOT NULL,
 erp_code_snapshot TEXT, reported_units INTEGER NOT NULL CHECK(reported_units>=0), before_units INTEGER NOT NULL CHECK(before_units>=0),
 delta_units INTEGER NOT NULL, after_units INTEGER NOT NULL CHECK(after_units>=0),
 CHECK(after_units=before_units+delta_units), CHECK(after_units=reported_units),
 UNIQUE(document_id,material_id), UNIQUE(document_id,source_row),
 FOREIGN KEY(document_id,factory_id) REFERENCES subcontract_documents(id,factory_id),
 FOREIGN KEY(material_id,factory_id) REFERENCES subcontract_materials(id,factory_id)
);
CREATE TABLE IF NOT EXISTS subcontract_audit_logs (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL REFERENCES subcontract_factories(id), action TEXT NOT NULL,
 before_json TEXT, after_json TEXT NOT NULL, operator_id INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_subcontract_material_factory ON subcontract_materials(factory_id,factory_code,model);
CREATE INDEX IF NOT EXISTS idx_subcontract_document_factory ON subcontract_documents(factory_id,id);
CREATE INDEX IF NOT EXISTS idx_subcontract_line_material ON subcontract_document_lines(material_id,id);
`;
export function subcontractAvailable(db) { return subcontractTables.every(name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)); }
export function installSubcontract(db) {
  db.exec(subcontractSchema);
  for (const name of ['subcontract_documents','subcontract_document_lines','subcontract_audit_logs']) {
    for (const action of ['UPDATE','DELETE']) db.exec(`CREATE TRIGGER IF NOT EXISTS ${name}_no_${action.toLowerCase()} BEFORE ${action} ON ${name} BEGIN SELECT RAISE(ABORT,'已确认外协记录不可改写或删除'); END;`);
  }
}
