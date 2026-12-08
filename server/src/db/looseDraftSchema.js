// Explicit upgrade only. Existing coded registrations and their history stay intact.
export function looseDraftAvailable(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='loose_material_drafts'").get();
}
export function installLooseDrafts(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS loose_material_notes (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL CHECK(length(trim(name))>0),
      specification TEXT NOT NULL DEFAULT '', package TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '',
      zone_id INTEGER NOT NULL REFERENCES loose_material_zones(id), remark TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','empty')),
      created_by INTEGER NOT NULL REFERENCES users(id), updated_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS loose_material_drafts (
      id INTEGER PRIMARY KEY, payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
      revision INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','discarded')),
      result_key TEXT, created_by INTEGER NOT NULL REFERENCES users(id),
      updated_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_loose_drafts_status ON loose_material_drafts(status,id);
    CREATE TABLE IF NOT EXISTS loose_material_note_logs (
      id INTEGER PRIMARY KEY, note_id INTEGER NOT NULL REFERENCES loose_material_notes(id),
      before_json TEXT, after_json TEXT NOT NULL CHECK(json_valid(after_json)),
      operator_id INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
}
