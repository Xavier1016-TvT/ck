// Independent presence/location register. Never references inventory quantities.
export const looseMaterialsSchema = `
CREATE TABLE IF NOT EXISTS loose_material_zones (
 id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE CHECK(length(trim(name))>0),
 created_by INTEGER NOT NULL REFERENCES users(id), updated_by INTEGER NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS loose_material_records (
 id INTEGER PRIMARY KEY, material_id INTEGER NOT NULL REFERENCES materials(id),
 zone_id INTEGER NOT NULL REFERENCES loose_material_zones(id), remark TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','empty')),
 created_by INTEGER NOT NULL REFERENCES users(id), updated_by INTEGER NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(material_id,zone_id)
);
CREATE TABLE IF NOT EXISTS loose_material_logs (
 id INTEGER PRIMARY KEY, record_id INTEGER REFERENCES loose_material_records(id),
 zone_id INTEGER REFERENCES loose_material_zones(id),
 action TEXT NOT NULL CHECK(action IN ('create','move','remark','empty','restore','rename_zone')),
 before_json TEXT, after_json TEXT NOT NULL, operator_id INTEGER NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_loose_records_zone_status ON loose_material_records(zone_id,status);
CREATE INDEX IF NOT EXISTS idx_loose_records_status ON loose_material_records(status,updated_at);
CREATE INDEX IF NOT EXISTS idx_loose_logs_record ON loose_material_logs(record_id,id);
CREATE INDEX IF NOT EXISTS idx_loose_logs_zone ON loose_material_logs(zone_id,id);
`;

export function createLooseMaterialsSchema(db) { db.exec(looseMaterialsSchema); }
