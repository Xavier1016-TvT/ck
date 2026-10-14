import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const dir = mkdtempSync(path.join(tmpdir(), 'order-name-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.DB_OPEN_EXISTING_ONLY = '0';
const { initDatabase, closeDatabase } = await import('../src/db/index.js');
const { createOutbound, updateOutbound, getOutbound, listOutbounds } = await import('../src/services/outboundService.js');

test('independent optional name persists; upgrade leaves history and existing data untouched', () => {
  const db = initDatabase();
  try {
    const mid = Number(db.prepare("INSERT INTO materials(material_code,material_name,category) VALUES('TEST','TEST','passive')").run().lastInsertRowid);
    const items = [{ materialId: mid, quantity: 1 }];
    const order = createOutbound({ items, orderName: '睿思凯 F4V4 飞控 10000套', warehouseRemark: '发浙江' });
    assert.equal(getOutbound(order.id).orderName, '睿思凯 F4V4 飞控 10000套');
    assert.equal(listOutbounds().list[0].orderName, order.orderName);
    updateOutbound(order.id, { items, orderName: '重庆返修补料' });
    assert.equal(listOutbounds().list[0].orderName, '重庆返修补料');
    assert.equal(getOutbound(order.id).warehouseRemark, '发浙江');
    updateOutbound(order.id, { items, warehouseRemark: '只修改备注' });
    assert.equal(getOutbound(order.id).orderName, '重庆返修补料');
    updateOutbound(order.id, { items, orderName: '' });
    assert.equal(getOutbound(order.id).orderName, null);
    db.exec('ALTER TABLE outbound_orders DROP COLUMN order_name');
    assert.equal(getOutbound(order.id).orderName, null);
    assert.equal(listOutbounds().list[0].orderName, null);
    assert.throws(() => updateOutbound(order.id, { items, orderName: '未升级不能保存', warehouseRemark: '不得写入' }), /尚未升级/);
    assert.equal(getOutbound(order.id).warehouseRemark, '只修改备注');
  } finally { closeDatabase(); }
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/migrate-outbound-order-name.mjs', import.meta.url))], { env: process.env, encoding: 'utf8' });
  const first = run(); assert.equal(first.status, 0, first.stderr);
  assert.equal(readdirSync(dir).filter((f) => f.includes('before-outbound-order-name') && f.endsWith('.db')).length, 1);
  let check = new DatabaseSync(process.env.DB_PATH);
  assert.equal(check.prepare('SELECT order_name FROM outbound_orders').get().order_name, null);
  assert.equal(check.prepare('SELECT warehouse_remark FROM outbound_orders').get().warehouse_remark, '只修改备注');
  check.prepare('UPDATE outbound_orders SET order_name=?').run('保留已有名称'); check.close();
  const repeat = run(); assert.equal(repeat.status, 0, repeat.stderr);
  check = new DatabaseSync(process.env.DB_PATH, { readOnly: true });
  assert.equal(check.prepare('SELECT order_name FROM outbound_orders').get().order_name, '保留已有名称');
  assert.equal(check.prepare('PRAGMA integrity_check').get().integrity_check, 'ok'); check.close();
});
