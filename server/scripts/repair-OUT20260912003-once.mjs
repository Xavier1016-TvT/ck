/** One-off repair. Run manually with Node.js 24+. Never imported by the server. */
import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const databasePath = 'C:\\韩\\仓库\\server\\data\\inventory.db';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupDir = path.join(path.dirname(databasePath), 'repair-backups');
const backupPath = path.join(backupDir, `inventory-before-OUT20260912003-${stamp}.db`);
const reportPath = path.join(backupDir, `repair-OUT20260912003-${stamp}.json`);
let db;
let transaction = false;
let committed = false;
let backupComplete = false;
let before;
let after;
const quote = (s) => '"' + s.replaceAll('"', '""') + '"';
const all = (connection, sql, ...params) => connection.prepare(sql).all(...params);
const one = (sql, ...params) => db.prepare(sql).get(...params);
function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}
function equal(actual, expected, label) {
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, label);
}
function healthy(connection) {
  const integrity = all(connection, 'PRAGMA integrity_check');
  requireThat(integrity.length === 1 && Object.values(integrity[0])[0] === 'ok', 'integrity_check 未通过');
  equal(all(connection, 'PRAGMA foreign_key_check'), [], 'foreign_key_check 未通过');
}
function summariesAgree() {
  const mismatches = all(db, `
    WITH ids AS (SELECT material_id FROM inventory UNION SELECT material_id FROM inventory_batches),
    batches AS (SELECT material_id, SUM(remaining_qty) quantity FROM inventory_batches GROUP BY material_id)
    SELECT ids.material_id, i.quantity summary, COALESCE(b.quantity,0) batch_sum
    FROM ids LEFT JOIN inventory i USING(material_id) LEFT JOIN batches b USING(material_id)
    WHERE i.material_id IS NULL OR ABS(i.quantity-COALESCE(b.quantity,0)) > 0.000001
  `);
  equal(mismatches, [], '全库 inventory 与批次汇总不一致');
}
// Canonical logical snapshot, including schema: detects any concurrent changes
// between online backup and transaction, and any unintended repair changes.
function fingerprint(connection, excludeRepairRows = false) {
  const schema = all(connection, "SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name");
  const excluded = {
    inventory_batches: 'id NOT IN (362,363)',
    outbound_items: 'id <> 945',
    outbound_batch_allocs: 'id <> 296',
    stock_txn_batch_lines: 'id <> 660',
  };
  const hash = createHash('sha256').update(JSON.stringify(schema));
  for (const table of schema.filter((s) => s.type === 'table')) {
    const where = excludeRepairRows && excluded[table.name] ? ` WHERE ${excluded[table.name]}` : '';
    const rows = all(connection, `SELECT * FROM ${quote(table.name)}${where}`);
    hash.update(table.name).update(JSON.stringify(rows.map((r) => JSON.stringify(r)).sort()));
  }
  return hash.digest('hex');
}
function snapshot() {
  return {
    batches: all(db, 'SELECT * FROM inventory_batches WHERE material_id=1095 ORDER BY id'),
    allocation: one('SELECT * FROM outbound_batch_allocs WHERE id=296'),
    batchLine: one('SELECT * FROM stock_txn_batch_lines WHERE id=660'),
    outboundItem: one('SELECT * FROM outbound_items WHERE id=945'),
    inventory: one('SELECT * FROM inventory WHERE material_id=1095'),
  };
}
function preflight() {
  equal(one('SELECT material_code FROM materials WHERE id=1095'), { material_code: 'SI-T0031' }, '物料不符');
  equal(one("SELECT id,status FROM inbound_orders WHERE order_no='IN20260912004'"), { id: 58, status: 'confirmed' }, '原入库单不符');
  equal(one("SELECT id,status,ref_inbound_order_id,correction_type FROM outbound_orders WHERE order_no='OUT20260912003'"),
    { id: 46, status: 'confirmed', ref_inbound_order_id: 58, correction_type: 'cut' }, '冲减单不符');
  equal(all(db, 'SELECT id,material_id,quantity FROM inbound_items WHERE inbound_order_id=58 ORDER BY id'),
    [{ id: 372, material_id: 1095, quantity: 1200 }], '入库明细变化');
  equal(all(db, 'SELECT id,material_id,quantity,batch_id,ref_inbound_item_id FROM outbound_items WHERE outbound_order_id=46 ORDER BY id'),
    [{ id: 945, material_id: 1095, quantity: 1200, batch_id: null, ref_inbound_item_id: 372 }], '出库明细变化（也可能已修复）');
  equal(all(db, 'SELECT id,lot_no,inbound_qty,remaining_qty,inbound_item_id,source_type,status FROM inventory_batches WHERE material_id=1095 ORDER BY id'), [
    { id: 362, lot_no: 'B20260912011', inbound_qty: 6358, remaining_qty: 5158, inbound_item_id: null, source_type: 'adjust', status: 'open' },
    { id: 363, lot_no: 'B20260912012', inbound_qty: 1200, remaining_qty: 1200, inbound_item_id: 372, source_type: 'inbound', status: 'open' },
    // The later inbound batch must still exist unchanged in quantity.
    { id: 364, lot_no: 'B20260912013', inbound_qty: 1200, remaining_qty: 1200,
      inbound_item_id: one('SELECT inbound_item_id FROM inventory_batches WHERE id=364')?.inbound_item_id,
      source_type: 'inbound', status: 'open' },
  ], '批次或余额变化');
  equal(all(db, 'SELECT * FROM outbound_batch_allocs WHERE outbound_item_id=945 OR batch_id IN (362,363) ORDER BY id'),
    [{ id: 296, outbound_item_id: 945, batch_id: 362, quantity: 1200, before_qty: 6358, after_qty: 5158 }], '扣减分配或后续分配变化');
  equal(all(db, 'SELECT id,txn_id,batch_id,quantity,before_qty,after_qty FROM stock_txn_batch_lines WHERE batch_id IN (362,363) OR txn_id=612 ORDER BY id'), [
    { id: 658, txn_id: 610, batch_id: 362, quantity: 6358, before_qty: 0, after_qty: 6358 },
    { id: 659, txn_id: 611, batch_id: 363, quantity: 1200, before_qty: 0, after_qty: 1200 },
    { id: 660, txn_id: 612, batch_id: 362, quantity: 1200, before_qty: 6358, after_qty: 5158 },
  ], '批次流水变化');
  equal(one('SELECT material_id,direction,quantity,before_qty,after_qty,ref_type,ref_id,ref_no FROM stock_transactions WHERE id=612'),
    { material_id: 1095, direction: -1, quantity: 1200, before_qty: 7558, after_qty: 6358, ref_type: 'outbound_order', ref_id: 46, ref_no: 'OUT20260912003' }, '原库存总流水不符');
  equal(all(db, 'SELECT id,txn_type,direction,quantity,ref_no FROM stock_transactions WHERE material_id=1095 AND id>612 ORDER BY id'),
    [{ id: 613, txn_type: 'inbound', direction: 1, quantity: 1200, ref_no: 'IN20260912005' }], '出现新的后续库存流水');
  equal(all(db, "SELECT i.id FROM outbound_items i JOIN outbound_orders o ON o.id=i.outbound_order_id WHERE i.material_id=1095 AND o.status='draft'"), [], '出现出库草稿');
  // Also reject new references in any table with a batch_id column.
  for (const { name } of all(db, "SELECT name FROM sqlite_master WHERE type='table'")) {
    if (['outbound_batch_allocs', 'stock_txn_batch_lines'].includes(name)) continue;
    const columns = all(db, `PRAGMA table_info(${quote(name)})`);
    if (columns.some((c) => c.name === 'batch_id')) {
      equal(all(db, `SELECT * FROM ${quote(name)} WHERE batch_id IN (362,363)`), [], `出现新的批次引用：${name}`);
    }
  }
  requireThat(one('SELECT quantity FROM inventory WHERE material_id=1095')?.quantity === 7558, 'inventory 数量变化');
  summariesAgree();
  healthy(db);
}

try {
  requireThat(existsSync(databasePath), `数据库不存在：${databasePath}`);
  mkdirSync(backupDir, { recursive: true });
  requireThat(!existsSync(backupPath), '备份路径已存在，停止以免覆盖');
  const reader = new DatabaseSync(databasePath, { readOnly: true });
  try {
    // SQLite online backup includes committed WAL data; do not copy only the .db file.
    await backup(reader, backupPath);
  } finally { reader.close(); }
  const saved = new DatabaseSync(backupPath, { readOnly: true });
  let backupFingerprint;
  try { healthy(saved); backupFingerprint = fingerprint(saved); }
  finally { saved.close(); }
  backupComplete = true;
  console.log(`完整备份已生成：${backupPath}`);

  db = new DatabaseSync(databasePath);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  transaction = true;
  requireThat(fingerprint(db) === backupFingerprint, '备份后数据库发生变化，停止；请重新核查');
  preflight();
  before = snapshot();
  const untouched = fingerprint(db, true);
  const updates = [
    'UPDATE inventory_batches SET remaining_qty=6358 WHERE id=362 AND remaining_qty=5158',
    "UPDATE inventory_batches SET remaining_qty=0,status='closed' WHERE id=363 AND remaining_qty=1200",
    'UPDATE outbound_batch_allocs SET batch_id=363,before_qty=1200,after_qty=0 WHERE id=296 AND batch_id=362',
    'UPDATE stock_txn_batch_lines SET batch_id=363,before_qty=1200,after_qty=0 WHERE id=660 AND batch_id=362',
    'UPDATE outbound_items SET batch_id=363 WHERE id=945 AND batch_id IS NULL',
  ];
  for (const sql of updates) requireThat(db.prepare(sql).run().changes === 1, `更新行数异常：${sql}`);
  after = snapshot();
  const expected = JSON.parse(JSON.stringify(before));
  expected.batches[0].remaining_qty = 6358;
  expected.batches[1].remaining_qty = 0;
  expected.batches[1].status = 'closed';
  for (const key of ['allocation', 'batchLine']) {
    expected[key].batch_id = 363;
    expected[key].before_qty = 1200;
    expected[key].after_qty = 0;
  }
  expected.outboundItem.batch_id = 363;
  equal(after, expected, '修复后对照不符或出现非预期字段变动');
  requireThat(after.batches.reduce((sum, b) => sum + b.remaining_qty, 0) === 7558, '批次合计不为7558');
  requireThat(after.inventory.quantity === 7558, 'inventory 被改变');
  requireThat(fingerprint(db, true) === untouched, '修复范围之外的数据发生变化');
  summariesAgree();
  healthy(db);
  db.exec('COMMIT');
  transaction = false;
  committed = true;
  console.log('修复成功，事务已 COMMIT。');
  console.log(JSON.stringify({ databasePath, backupPath, before, after }, null, 2));
  try {
    writeFileSync(reportPath, JSON.stringify({ committed: true, time: new Date().toISOString(), databasePath, backupPath, before, after }, null, 2), { flag: 'wx' });
    console.log(`修复对照报告：${reportPath}`);
  } catch (error) {
    console.error(`数据库已提交，但报告文件写入失败，请保存上方输出：${error.message}`);
  }
} catch (error) {
  console.error(`停止：${error.message}`);
  if (transaction) {
    try { db.exec('ROLLBACK'); transaction = false; console.error('已 ROLLBACK，未提交修复。'); }
    catch (rollbackError) { console.error(`回滚命令失败：${rollbackError.message}；关闭连接，不自动补救。`); }
  } else if (!committed) console.error('未提交任何修复。');
  console.error(backupComplete ? `备份保留于：${backupPath}` : '备份未完成或未通过校验，不可作为已验证备份。');
  process.exitCode = 1;
} finally {
  db?.close();
}
