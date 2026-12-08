import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { DatabaseSync, backup } from 'node:sqlite';
import { installBatchFreeze } from '../src/db/batchFreezeSchema.js';

const authorized = 'C:/韩/仓库/server/data/inventory.db';
const file = path.resolve(authorized);
assert.equal(fs.realpathSync(file).toLowerCase(), file.toLowerCase());
assert.deepEqual(process.argv.slice(2), ['--apply-authorized-production']);
const snapshot = path.resolve('outputs', 'inventory-before-batch-freeze-' + new Date().toISOString().replaceAll(':','-') + '-' + randomUUID() + '.db');
const reference = 'outputs/freeze-prod-compat-pHvPDE/isolated.db.before-freeze-1793936275022.db';
const read = file => new DatabaseSync(file, {readOnly:true});
const schema = db => db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').all();
const check = db => {
  assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map(r=>r.integrity_check), ['ok']);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
};
const quote = s => '"' + s.replaceAll('"','""') + '"';
function compare(original, current) {
  for (const {name} of schema(original).filter(row=>row.type==='table')) {
    const table = quote(name);
    const columns = original.prepare('PRAGMA table_info('+table+')').all().map(row=>quote(row.name)).join(',');
    const sql = 'SELECT '+columns+' FROM '+table+' ORDER BY '+columns;
    assert.deepEqual(current.prepare(sql).all(),original.prepare(sql).all(),name);
  }
}
function totals(db) {
  const tables=['materials','inventory','inventory_batches','inbound_orders','inbound_items','outbound_orders','outbound_items','outbound_batch_allocs','wo_stock_locks'];
  return {...Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT count(*) AS n FROM '+t).get().n])),
    book:db.prepare('SELECT sum(quantity) AS n FROM inventory').get().n,
    remaining:db.prepare('SELECT sum(remaining_qty) AS n FROM inventory_batches').get().n,
    locked:db.prepare('SELECT coalesce(sum(qty),0) AS n FROM wo_stock_locks').get().n};
}
const db=new DatabaseSync(file);
let committed=false, transaction=false, verified;
try {
  db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
  transaction=true;
  check(db);
  const baseline=schema(db);
  const expected=read(reference);
  try {assert.deepEqual(baseline,schema(expected),'正式库结构偏离最新兼容性副本');} finally {expected.close();}
  const before=totals(db);
  const source=read(file);
  try {await backup(source,snapshot);} finally {source.close();}
  verified=read(snapshot);
  check(verified);
  assert.deepEqual(schema(verified),baseline);
  compare(verified,db);
  console.log(JSON.stringify({backup:snapshot,bytes:fs.statSync(snapshot).size,before,backupVerified:true}));
  installBatchFreeze(db);
  const verify=()=>{
    check(db);
    const actual=schema(db);
    assert.deepEqual(baseline.filter(x=>!actual.some(y=>JSON.stringify(x)===JSON.stringify(y))).map(x=>x.name),['inventory_batches']);
    assert.deepEqual(actual.filter(x=>!baseline.some(y=>y.name===x.name)).map(x=>x.name).sort(),['idx_batch_freeze_events_batch','inventory_batch_freeze_events']);
    assert.equal(db.prepare('SELECT count(*) n FROM inventory_batches WHERE frozen_qty<>0').get().n,0);
    assert.equal(db.prepare('SELECT count(*) n FROM inventory_batch_freeze_events').get().n,0);
    compare(verified,db);
    assert.deepEqual(totals(db),before);
  };
  verify();
  db.exec('COMMIT');transaction=false;committed=true;
  verify();
  console.log(JSON.stringify({file,committed,after:totals(db),integrity:'ok',foreignKeyViolations:0,allOriginalRowsEqual:true}));
} catch(error) {
  if(transaction) db.exec('ROLLBACK');
  console.error(JSON.stringify({file,snapshot,committed,error:error.message}));
  process.exitCode=1;
} finally {verified?.close();db.close();}
