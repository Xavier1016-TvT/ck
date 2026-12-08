import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
process.env.DB_PATH=path.join(mkdtempSync(path.join(tmpdir(),'outbound-display-')),'test.db');
process.env.DB_OPEN_EXISTING_ONLY='0';
const {initDatabase,closeDatabase}=await import('../src/db/index.js');
const {createInbound,confirmInbound}=await import('../src/services/inboundService.js');
const {createOutbound,confirmOutbound,getOutbound,listOutbounds}=await import('../src/services/outboundService.js');
const {captureSqliteSnapshot,assertStructuredEqual}=await import('../scripts/lib/sqliteSnapshotCheck.mjs');

test('actual FIFO and restricted batches supply brand, lot, quantities and recorded order without read side effects',()=>{
 const db=initDatabase();
 try{
  const mid=Number(db.prepare("INSERT INTO materials(material_code,material_name,category,manufacturer) VALUES('DISPLAY','TEST','passive','WRONG DEFAULT')").run().lastInsertRowid);
  function inbound(quantity,brand,lotNo){return confirmInbound(createInbound({inboundType:'other',items:[{materialId:mid,quantity,brand,lotNo}]}).id);}
  inbound(3,'A','LOT-A');inbound(4,'B','LOT-B');inbound(5,null,'LOT-EMPTY');
  const out=confirmOutbound(createOutbound({outboundType:'other',items:[{materialId:mid,quantity:5,brand:'WRONG INPUT'}]}).id);
  const allocations=out.items[0].batchAllocs;
  assert.deepEqual(allocations.map(a=>[a.brand,a.lotNo,a.quantity,a.sequence]),[['A','LOT-A',3,1],['B','LOT-B',2,2]]);
  assert.equal(db.prepare('SELECT remaining_qty FROM inventory_batches WHERE lot_no=?').get('LOT-A').remaining_qty,0);
  assert.deepEqual(getOutbound(out.id).items[0].batchAllocs,allocations,'closed batch is retained');
  const restricted=confirmOutbound(createOutbound({outboundType:'other',items:[{materialId:mid,quantity:1,selectionMode:'restricted',selectionBrand:'B'}]}).id);
  assert.deepEqual(restricted.items[0].batchAllocs.map(a=>[a.brand,a.lotNo,a.quantity]),[['B','LOT-B',1]]);
  const bid=db.prepare('SELECT id FROM inventory_batches WHERE lot_no=?').get('LOT-EMPTY').id;
  const specified=confirmOutbound(createOutbound({outboundType:'other',items:[{materialId:mid,quantity:1,selectionMode:'restricted',batchId:bid}]}).id);
  assert.equal(specified.items[0].batchAllocs[0].brand,null,'never use material or outbound default brand');
  assert.equal(specified.items[0].batchAllocs[0].lotNo,'LOT-EMPTY');
  const before=captureSqliteSnapshot(db);
  assert.deepEqual(listOutbounds({pageSize:100}).list.find(o=>o.id===out.id).batchAllocs,allocations);
  getOutbound(specified.id);getOutbound(restricted.id);
  assertStructuredEqual(captureSqliteSnapshot(db),before,'display reads must not write');
  // Simulate an old incomplete trace only in this disposable test database.
  db.prepare('DELETE FROM outbound_batch_allocs WHERE outbound_item_id=?').run(specified.items[0].id);
  const old=getOutbound(specified.id).items[0];
  assert.deepEqual(old.batchAllocs,[]);assert.equal(old.batchTraceStatus,'unrecorded','no current-stock reconstruction');
  const draft=createOutbound({outboundType:'other',items:[{materialId:mid,quantity:1}]});
  assert.equal(draft.items[0].batchTraceStatus,'pending');
 }finally{closeDatabase();}
});
