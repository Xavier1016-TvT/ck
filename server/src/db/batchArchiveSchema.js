export function archiveAvailable(db){
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='batch_archive_files'").get();
}
export function installBatchArchive(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS batch_archive_info(
      batch_id INTEGER PRIMARY KEY REFERENCES inventory_batches(id),
      supplier_lot TEXT NOT NULL DEFAULT '',production_date TEXT,
      complete INTEGER NOT NULL DEFAULT 0 CHECK(complete IN(0,1)),
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS batch_archive_files(
      id INTEGER PRIMARY KEY,batch_id INTEGER NOT NULL REFERENCES inventory_batches(id),
      kind TEXT NOT NULL CHECK(kind IN('photo','attachment')),category TEXT NOT NULL,
      filename TEXT NOT NULL,path TEXT NOT NULL UNIQUE,mime TEXT NOT NULL,size INTEGER NOT NULL,
      sha256 TEXT NOT NULL,deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN(0,1)),
      operator_id INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT(datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_batch_archive_files ON batch_archive_files(batch_id,deleted,kind);
    CREATE TABLE IF NOT EXISTS batch_archive_logs(
      id INTEGER PRIMARY KEY,batch_id INTEGER NOT NULL REFERENCES inventory_batches(id),
      action TEXT NOT NULL,before_json TEXT,after_json TEXT NOT NULL,
      operator_id INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT(datetime('now','localtime'))
    );
    CREATE TRIGGER IF NOT EXISTS batch_archive_logs_no_update BEFORE UPDATE ON batch_archive_logs
      BEGIN SELECT RAISE(ABORT,'照片档案日志不可修改'); END;
    CREATE TRIGGER IF NOT EXISTS batch_archive_logs_no_delete BEFORE DELETE ON batch_archive_logs
      BEGIN SELECT RAISE(ABORT,'照片档案日志不可删除'); END;
  `);
}
