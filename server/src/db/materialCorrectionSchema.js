export const historySources = ['inbound_items', 'outbound_items', 'adjust_items', 'stock_transactions', 'purchase_items', 'purchase_receipt_items', 'purchase_request_items', 'kit_items', 'bom_items', 'work_order_bom_snapshot', 'work_order_prep_items', 'work_order_factory_send_items'];
export function correctionAvailable(db) {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE name='material_corrections'").get();
}
export function installMaterialCorrection(db) {
  if (!db.prepare('PRAGMA table_info(materials)').all().some((c) => c.name === 'correction_revision')) {
    db.exec('ALTER TABLE materials ADD COLUMN correction_revision INTEGER NOT NULL DEFAULT 0');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS material_code_registry (
    code TEXT PRIMARY KEY COLLATE NOCASE, material_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
    CREATE TABLE IF NOT EXISTS material_corrections (
    id INTEGER PRIMARY KEY, material_id INTEGER NOT NULL, before_revision INTEGER NOT NULL, after_revision INTEGER NOT NULL,
    before_json TEXT NOT NULL, after_json TEXT NOT NULL, reason TEXT NOT NULL, operator_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(material_id,after_revision));
    CREATE TABLE IF NOT EXISTS material_code_snapshots (
    source_type TEXT NOT NULL, source_id INTEGER NOT NULL, material_id INTEGER NOT NULL, code TEXT NOT NULL,
    PRIMARY KEY(source_type,source_id));
    CREATE INDEX IF NOT EXISTS idx_code_registry_material ON material_code_registry(material_id);
    CREATE INDEX IF NOT EXISTS idx_code_snapshots_material ON material_code_snapshots(material_id);`);
  const register = db.prepare('INSERT OR IGNORE INTO material_code_registry(code,material_id) VALUES(?,?)');
  const owner = db.prepare('SELECT material_id FROM material_code_registry WHERE code=? COLLATE NOCASE');
  const reserve = (code, id) => {
    if (!String(code || '').trim() || !id) return;
    const normalized = String(code).trim().toUpperCase();
    if (owner.get(normalized)?.material_id && owner.get(normalized).material_id !== id) throw new Error(`历史编码归属冲突：${normalized}，停止升级`);
    register.run(normalized, id);
  };
  for (const m of db.prepare('SELECT id,material_code FROM materials').all()) reserve(m.material_code, m.id);
  for (const table of historySources) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.length) continue;
    const native = cols.some((c) => c.name === 'material_code');
    const code = native ? "COALESCE(NULLIF(TRIM(s.material_code),''),m.material_code)" : 'm.material_code';
    // Freeze display evidence only. No existing business row or quantity is rewritten.
    for (const r of db.prepare(`SELECT s.id,s.material_id,${code} AS code FROM ${table} s JOIN materials m ON m.id=s.material_id`).all()) {
      if (native) reserve(r.code, r.material_id);
      db.prepare('INSERT OR IGNORE INTO material_code_snapshots VALUES(?,?,?,?)').run(table, r.id, r.material_id, r.code);
    }
    const newCode = native ? "COALESCE(NULLIF(TRIM(NEW.material_code),''),(SELECT material_code FROM materials WHERE id=NEW.material_id))" : '(SELECT material_code FROM materials WHERE id=NEW.material_id)';
    db.exec(`CREATE TRIGGER IF NOT EXISTS mc_snapshot_${table} AFTER INSERT ON ${table}
      WHEN NEW.material_id IS NOT NULL AND EXISTS(SELECT 1 FROM materials WHERE id=NEW.material_id)
      BEGIN INSERT OR REPLACE INTO material_code_snapshots VALUES('${table}',NEW.id,NEW.material_id,${newCode}); END;`);
  }
  for (const [header, detail, fk] of [['inbound_orders','inbound_items','inbound_order_id'],['outbound_orders','outbound_items','outbound_order_id']]) {
    const tables = db.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='table' AND name IN (?,?)").get(header, detail).n;
    if (!tables) continue;
    if (tables !== 2) throw new Error(`单据结构不完整：${header} / ${detail}`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS mc_confirm_${header} AFTER UPDATE OF status ON ${header}
      WHEN OLD.status!='confirmed' AND NEW.status='confirmed'
      BEGIN UPDATE material_code_snapshots SET code=(SELECT material_code FROM materials WHERE id=material_code_snapshots.material_id)
      WHERE source_type='${detail}' AND source_id IN(SELECT id FROM ${detail} WHERE ${fk}=NEW.id); END;`);
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS mc_material_insert_guard BEFORE INSERT ON materials
    WHEN EXISTS(SELECT 1 FROM material_code_registry WHERE code=TRIM(NEW.material_code) COLLATE NOCASE)
    BEGIN SELECT RAISE(ABORT,'编码已被当前或历史物料永久占用'); END;
    CREATE TRIGGER IF NOT EXISTS mc_material_insert AFTER INSERT ON materials
    BEGIN INSERT INTO material_code_registry(code,material_id) VALUES(UPPER(TRIM(NEW.material_code)),NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS mc_material_change_guard BEFORE UPDATE OF material_code,category,subcategory ON materials
    WHEN NEW.material_code IS NOT OLD.material_code OR NEW.category IS NOT OLD.category OR NEW.subcategory IS NOT OLD.subcategory
    BEGIN
      SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM material_corrections WHERE material_id=OLD.id AND before_revision=OLD.correction_revision
        AND after_revision=NEW.correction_revision AND after_revision=before_revision+1
        AND json_extract(after_json,'$.material_code')=NEW.material_code AND json_extract(after_json,'$.category')=NEW.category
        AND json_extract(after_json,'$.subcategory') IS NEW.subcategory)
        THEN RAISE(ABORT,'分类和编码请通过分类/编码纠正入口修改') END;
      SELECT CASE WHEN EXISTS(SELECT 1 FROM material_code_registry WHERE code=TRIM(NEW.material_code) COLLATE NOCASE AND material_id!=OLD.id)
        THEN RAISE(ABORT,'编码已被当前或历史物料永久占用') END;
    END;
    CREATE TRIGGER IF NOT EXISTS mc_material_change AFTER UPDATE OF material_code ON materials
    BEGIN INSERT OR IGNORE INTO material_code_registry(code,material_id) VALUES(UPPER(TRIM(NEW.material_code)),NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS mc_material_revision AFTER UPDATE ON materials
    WHEN NEW.correction_revision=OLD.correction_revision
    BEGIN UPDATE materials SET correction_revision=OLD.correction_revision+1 WHERE id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS mc_registry_no_delete BEFORE DELETE ON material_code_registry BEGIN SELECT RAISE(ABORT,'历史编码不可删除'); END;
    CREATE TRIGGER IF NOT EXISTS mc_registry_no_update BEFORE UPDATE ON material_code_registry BEGIN SELECT RAISE(ABORT,'历史编码不可重分配'); END;
    CREATE TRIGGER IF NOT EXISTS mc_audit_no_delete BEFORE DELETE ON material_corrections BEGIN SELECT RAISE(ABORT,'纠正审计不可删除'); END;
    CREATE TRIGGER IF NOT EXISTS mc_audit_no_update BEFORE UPDATE ON material_corrections BEGIN SELECT RAISE(ABORT,'纠正审计不可修改'); END;`);
}
