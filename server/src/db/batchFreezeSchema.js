export function batchFreezeAvailable(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='inventory_batch_freeze_events'").get();
}

export function installBatchFreeze(db) {
  if (batchFreezeAvailable(db)) return;
  db.exec(`
    ALTER TABLE inventory_batches ADD COLUMN frozen_qty REAL NOT NULL DEFAULT 0
      CHECK (frozen_qty >= 0 AND frozen_qty <= remaining_qty);
    CREATE TABLE inventory_batch_freeze_events (
      id INTEGER PRIMARY KEY,
      batch_id INTEGER NOT NULL REFERENCES inventory_batches(id),
      action TEXT NOT NULL CHECK (action IN ('freeze','unfreeze')),
      quantity REAL NOT NULL CHECK (quantity > 0),
      reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
      operator_id INTEGER NOT NULL REFERENCES users(id),
      before_qty REAL NOT NULL,
      after_qty REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX idx_batch_freeze_events_batch ON inventory_batch_freeze_events(batch_id,id);
  `);
}
