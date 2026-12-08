import { historySources } from './materialCorrectionSchema.js';

export function archiveCorrectionAvailable(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='material_archive_corrections'").get();
}

export function installArchiveCorrection(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS material_archive_corrections (
      source_id INTEGER PRIMARY KEY REFERENCES materials(id),
      target_id INTEGER NOT NULL REFERENCES materials(id),
      mode TEXT NOT NULL CHECK(mode IN ('existing','new')),
      source_before TEXT NOT NULL CHECK(json_valid(source_before)),
      source_after TEXT NOT NULL CHECK(json_valid(source_after)),
      target_snapshot TEXT NOT NULL CHECK(json_valid(target_snapshot)),
      reason TEXT NOT NULL CHECK(length(trim(reason))>0),
      operator_id INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT(datetime('now','localtime')),
      CHECK(source_id<>target_id)
    );
    CREATE INDEX IF NOT EXISTS idx_archive_correction_target ON material_archive_corrections(target_id);
    CREATE TRIGGER IF NOT EXISTS archive_correction_immutable_update BEFORE UPDATE ON material_archive_corrections
      BEGIN SELECT RAISE(ABORT,'档案纠正记录不可修改'); END;
    CREATE TRIGGER IF NOT EXISTS archive_correction_immutable_delete BEFORE DELETE ON material_archive_corrections
      BEGIN SELECT RAISE(ABORT,'档案纠正记录不可删除'); END;
    CREATE TRIGGER IF NOT EXISTS archive_correction_source_guard BEFORE UPDATE ON materials
      WHEN EXISTS(SELECT 1 FROM material_archive_corrections WHERE source_id=OLD.id)
      BEGIN SELECT RAISE(ABORT,'已纠正的原档案不可修改或重新启用'); END;
    CREATE TRIGGER IF NOT EXISTS archive_correction_material_delete BEFORE DELETE ON materials
      WHEN EXISTS(SELECT 1 FROM material_archive_corrections WHERE source_id=OLD.id OR target_id=OLD.id)
      BEGIN SELECT RAISE(ABORT,'纠正关联的档案必须保留'); END;
  `);
  const tables = [...historySources, 'material_aliases', 'wo_stock_locks', 'inventory_batches', 'products', 'loose_material_records', 'wo_purchase_arrived', 'wo_stock_lock_logs'];
  for (const table of tables) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name);
    for (const column of ['material_id', 'stock_material_id'].filter(name => columns.includes(name))) {
      const inactive = `EXISTS(SELECT 1 FROM materials WHERE id=NEW.${column} AND status=0)`;
      for (const [suffix, event, condition] of [
        ['insert', 'INSERT', inactive],
        ['update', `UPDATE OF ${column}`, `NEW.${column} IS NOT OLD.${column} AND ${inactive}`],
      ]) {
        db.exec(`CREATE TRIGGER IF NOT EXISTS archive_active_${table}_${column}_${suffix}
          BEFORE ${event} ON ${table} WHEN ${condition}
          BEGIN SELECT RAISE(ABORT,'物料已停用，不能新增业务引用'); END;`);
      }
    }
  }
}
