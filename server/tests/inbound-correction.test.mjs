import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Always use a fresh isolated database, never the configured business database.
process.env.DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), 'inbound-cut-')), 'test.db');
const { initDatabase, closeDatabase } = await import('../src/db/index.js');
const { createInbound, confirmInbound } = await import('../src/services/inboundService.js');
const { createOutbound, confirmOutbound } = await import('../src/services/outboundService.js');

test('inbound correction is batch-bound; failures are atomic; ordinary and production FIFO remain intact', () => {
  const db = initDatabase();
  try {
    const materialId = Number(db.prepare("INSERT INTO materials (material_code, material_name, category) VALUES ('TEST', 'TEST', 'passive')").run().lastInsertRowid);
    function inbound(quantity) {
      const order = createInbound({ inboundType: 'other', items: [{ materialId, quantity }] });
      return confirmInbound(order.id);
    }
    const old = inbound(100);
    const source = inbound(20);
    const batchFor = (order) => db.prepare('SELECT * FROM inventory_batches WHERE inbound_item_id = ?').get(order.items[0].id);
    const oldBatch = batchFor(old);
    const sourceBatch = batchFor(source);
    const balances = () => db.prepare('SELECT remaining_qty FROM inventory_batches ORDER BY id').all().map((r) => r.remaining_qty);
    function cut(quantity, overrides = {}, extraItems = []) {
      return createOutbound({ outboundType: 'other', correctionType: 'cut', refInboundOrderId: source.id,
        items: [{ materialId, quantity, refInboundItemId: source.items[0].id, ...overrides }, ...extraItems] });
    }
    const correction = cut(5);
    confirmOutbound(correction.id);
    assert.deepEqual(balances(), [100, 15]);
    const allocations = db.prepare('SELECT batch_id, quantity FROM outbound_batch_allocs WHERE outbound_item_id = ?').all(correction.items[0].id);
    assert.deepEqual(allocations.map((r) => [r.batch_id, r.quantity]), [[sourceBatch.id, 5]]);
    assert.equal(db.prepare('SELECT batch_id FROM outbound_items WHERE id = ?').get(correction.items[0].id).batch_id, sourceBatch.id);

    function rejected(order, pattern) {
      const before = balances();
      const transactions = db.prepare('SELECT COUNT(*) AS n FROM stock_transactions').get().n;
      assert.throws(() => confirmOutbound(order.id), pattern);
      assert.deepEqual(balances(), before);
      assert.equal(db.prepare('SELECT status FROM outbound_orders WHERE id = ?').get(order.id).status, 'draft');
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stock_transactions').get().n, transactions);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outbound_batch_allocs a JOIN outbound_items i ON i.id = a.outbound_item_id WHERE i.outbound_order_id = ?').get(order.id).n, 0);
    }
    rejected(cut(16), /余额不足/);
    rejected(cut(1, { refInboundItemId: old.items[0].id }), /无法唯一确定/);
    rejected(cut(1, { refInboundItemId: null }), /无法唯一确定/);
    rejected(cut(1, { batchId: oldBatch.id }), /批次与原入库明细不符/);
    rejected(cut(8, {}, [{ materialId, quantity: 8, refInboundItemId: source.items[0].id }]), /余额不足/);
    const ordinary = createOutbound({ outboundType: 'other', items: [{ materialId, quantity: 10 }] });
    confirmOutbound(ordinary.id);
    assert.deepEqual(balances(), [90, 15]);
    const production = createOutbound({ outboundType: 'production', items: [{ materialId, quantity: 95 }] });
    confirmOutbound(production.id);
    assert.deepEqual(balances(), [0, 10]);
    confirmOutbound(cut(10).id);
    assert.deepEqual(balances(), [0, 0]);
    inbound(50);
    rejected(cut(1), /余额不足/);
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE material_id = ?').get(materialId).quantity, 50);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally {
    closeDatabase();
  }
});
