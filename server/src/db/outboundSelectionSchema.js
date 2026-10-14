export const outboundSelectionSchema = `CREATE TABLE IF NOT EXISTS outbound_item_selection (
  outbound_item_id INTEGER PRIMARY KEY REFERENCES outbound_items(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK(mode IN ('fifo', 'restricted')),
  brand TEXT,
  supplier TEXT,
  remark TEXT
);`;

export function createOutboundSelectionSchema(db) { db.exec(outboundSelectionSchema); }
