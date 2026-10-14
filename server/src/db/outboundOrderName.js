export function hasOutboundOrderName(db) {
  return db.prepare('PRAGMA table_info(outbound_orders)').all().some((c) => c.name === 'order_name');
}

export function ensureOutboundOrderName(db) {
  const columns = db.prepare('PRAGMA table_info(outbound_orders)').all();
  if (!columns.length) throw new Error('缺少 outbound_orders 表，禁止创建空库');
  const existing = columns.find((c) => c.name === 'order_name');
  if (existing && (existing.type.toUpperCase() !== 'TEXT' || existing.notnull)) throw new Error('已有 order_name 字段不兼容');
  if (!existing) db.exec('ALTER TABLE outbound_orders ADD COLUMN order_name TEXT');
}
