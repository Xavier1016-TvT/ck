import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), 'outbound-policy-')), 'test.db');
process.env.DB_OPEN_EXISTING_ONLY = '0';
const { initDatabase, closeDatabase } = await import('../src/db/index.js');
const { createInbound, confirmInbound } = await import('../src/services/inboundService.js');
const { createOutbound, updateOutbound, confirmOutbound, getOutbound } = await import('../src/services/outboundService.js');

test('ordinary FIFO, explicit filters, persistence and atomic failures', () => {
  const db = initDatabase();
  let sequence = 0;
  function fixture(rows = [[3000, 'A', '供应商一', '测试'], [1000, 'B', '供应商二', '特殊'], [1000, 'B', '供应商一', '特殊']]) {
    const materialId = Number(db.prepare("INSERT INTO materials(material_code,material_name,category) VALUES(?, 'TEST','passive')").run(`M${++sequence}`).lastInsertRowid);
    const batches = rows.map(([quantity, brand, supplierName, remark]) => {
      const order = confirmInbound(createInbound({ inboundType: 'other', items: [{ materialId, quantity, brand, supplierName, remark }] }).id);
      return db.prepare('SELECT id FROM inventory_batches WHERE inbound_item_id=?').get(order.items[0].id).id;
    });
    return { materialId, batches };
  }
  const balances = (f) => db.prepare('SELECT remaining_qty FROM inventory_batches WHERE material_id=? ORDER BY id').all(f.materialId).map((r) => r.remaining_qty);
  function draft(f, quantity, extra = {}) {
    return createOutbound({ outboundType: 'other', items: [{ materialId: f.materialId, quantity, ...extra }] });
  }
  function rejected(f, order, pattern) {
    const before = balances(f);
    const txns = db.prepare('SELECT count(*) AS n FROM stock_transactions').get().n;
    assert.throws(() => confirmOutbound(order.id), pattern);
    assert.deepEqual(balances(f), before);
    assert.equal(db.prepare('SELECT count(*) AS n FROM stock_transactions').get().n, txns);
    assert.equal(getOutbound(order.id).status, 'draft');
  }
  try {
    const normal = fixture([[3000, 'A', '供应商一', '备注A'], [2000, 'B', '供应商二', '备注B']]);
    const order = confirmOutbound(draft(normal, 5000, { brand: 'A', remark: '默认', batchId: normal.batches[0], selectionBrand: 'A' }).id);
    assert.deepEqual(balances(normal), [0, 0]);
    assert.deepEqual(order.items[0].batchAllocs.map((a) => a.quantity), [3000, 2000]);
    assert.equal(order.items[0].selectionMode, 'fifo');
    const brand = fixture();
    const limited = draft(brand, 5000, { selectionMode: 'restricted', selectionBrand: 'B' });
    rejected(brand, limited, /总库存：5000；符合指定条件：2000；不足：3000/);
    updateOutbound(limited.id, { items: [{ materialId: brand.materialId, quantity: 1500, selectionMode: 'restricted', selectionBrand: 'B' }] });
    assert.equal(getOutbound(limited.id).items[0].selectionBrand, 'B');
    confirmOutbound(limited.id);
    assert.deepEqual(balances(brand), [3000, 0, 500]);
    const batch = fixture();
    rejected(batch, draft(batch, 1001, { selectionMode: 'restricted', batchId: batch.batches[1] }), /符合指定条件：1000；不足：1/);
    confirmOutbound(draft(batch, 600, { selectionMode: 'restricted', batchId: batch.batches[1] }).id);
    assert.deepEqual(balances(batch), [3000, 400, 1000]);
    const combined = fixture();
    rejected(combined, draft(combined, 1500, { selectionMode: 'restricted', selectionBrand: 'B', selectionSupplier: '供应商一' }), /符合指定条件：1000/);
    confirmOutbound(draft(combined, 1000, { selectionMode: 'restricted', selectionBrand: 'B', selectionSupplier: '供应商一', selectionRemark: '特殊' }).id);
    assert.deepEqual(balances(combined), [3000, 1000, 0]);
    rejected(combined, draft(combined, 1, { selectionMode: 'restricted', selectionBrand: 'B', batchId: combined.batches[0] }), /符合指定条件：0/);
    rejected(combined, draft(combined, 1, { selectionMode: 'restricted', selectionRemark: '默认' }), /符合指定条件：0/);
    const toggled = draft(combined, 4000, { selectionMode: 'restricted', selectionBrand: 'B' });
    updateOutbound(toggled.id, { items: [{ materialId: combined.materialId, quantity: 4000, selectionMode: 'fifo', selectionBrand: 'B', batchId: combined.batches[1] }] });
    assert.equal(getOutbound(toggled.id).items[0].selectionBrand, null);
    confirmOutbound(toggled.id);
    assert.deepEqual(balances(combined), [0, 0, 0]);
    const duplicate = fixture();
    const multi = createOutbound({ items: [1, 2].map(() => ({ materialId: duplicate.materialId, quantity: 1500, selectionMode: 'restricted', selectionBrand: 'B' })) });
    rejected(duplicate, multi, /符合指定条件：500/);
    // Production-linked callers keep their original brand/remark prevention strategy.
    const productId = Number(db.prepare("INSERT INTO products(product_code,product_name) VALUES('P','P')").run().lastInsertRowid);
    const workOrderId = Number(db.prepare("INSERT INTO work_orders(order_no,product_id,plan_qty) VALUES('WO',?,1)").run(productId).lastInsertRowid);
    const production = fixture();
    const produced = createOutbound({ workOrderId, items: [{ materialId: production.materialId, quantity: 1500, brand: 'B' }] });
    confirmOutbound(produced.id);
    assert.deepEqual(balances(production), [3000, 0, 500]);
    // Existing databases are not auto-upgraded: ordinary mode works; restrictions fail closed.
    db.exec('DROP TABLE outbound_item_selection');
    const legacy = fixture();
    confirmOutbound(draft(legacy, 5000, { brand: 'A', remark: '默认' }).id);
    assert.deepEqual(balances(legacy), [0, 0, 0]);
    assert.throws(() => draft(legacy, 1, { selectionMode: 'restricted' }), /结构升级/);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { closeDatabase(); }
});
