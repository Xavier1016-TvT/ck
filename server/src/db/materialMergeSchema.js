export function installMaterialMerge(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS material_merges (
      source_id INTEGER PRIMARY KEY REFERENCES materials(id),
      target_id INTEGER NOT NULL REFERENCES materials(id),
      operator_id INTEGER NOT NULL REFERENCES users(id),
      reason TEXT NOT NULL CHECK(length(trim(reason))>0),
      before_json TEXT NOT NULL,
      after_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT(datetime('now','localtime')),
      CHECK(source_id<>target_id)
    );
    CREATE TRIGGER IF NOT EXISTS material_merge_no_update BEFORE UPDATE ON material_merges
      BEGIN SELECT RAISE(ABORT,'合并记录不可修改'); END;
    CREATE TRIGGER IF NOT EXISTS material_merge_no_delete BEFORE DELETE ON material_merges
      BEGIN SELECT RAISE(ABORT,'合并记录不可删除'); END;
    CREATE TRIGGER IF NOT EXISTS material_merge_source_guard BEFORE UPDATE ON materials
      WHEN EXISTS(SELECT 1 FROM material_merges WHERE source_id=OLD.id)
      BEGIN SELECT RAISE(ABORT,'已合并物料不可修改'); END;
  `);
  for (const table of ['inventory','inventory_batches','stock_transactions','inbound_items','outbound_items',
    'adjust_items','bom_items','purchase_items','work_order_bom_snapshot','work_order_prep_items',
    'kit_items','material_aliases','wo_stock_locks','purchase_receipt_items','purchase_request_items']) {
    for (const [suffix,event] of [['insert','INSERT'],['update','UPDATE OF material_id']]) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS merge_guard_${table}_${suffix} BEFORE ${event} ON ${table}
        WHEN EXISTS(SELECT 1 FROM material_merges WHERE source_id=NEW.material_id)
        BEGIN SELECT RAISE(ABORT,'物料已合并，请使用目标物料'); END`);
    }
  }
}
