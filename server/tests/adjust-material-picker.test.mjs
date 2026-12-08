import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';

process.env.DB_PATH = path.join(mkdtempSync(path.join(tmpdir(),'adjust-picker-')), 'test.db');
process.env.DB_OPEN_EXISTING_ONLY = '0';
const {initDatabase,closeDatabase}=await import('../src/db/index.js');
const {installBatchFreeze}=await import('../src/db/batchFreezeSchema.js');
const {listInventory}=await import('../src/services/stockQueryService.js');
const {createAdjust,confirmAdjust,getAdjust}=await import('../src/services/adjustService.js');
const {createInbound,confirmInbound}=await import('../src/services/inboundService.js');

test('complete selection, location filtering and count confirmation safeguards',()=>{
  const db=initDatabase();
  try {
    installBatchFreeze(db);
    const addMaterial=db.prepare("INSERT INTO materials(material_code,material_name,category,spec) VALUES (?,'盘点样本','passive','TEST-SPEC') RETURNING id");
    const ids=Array.from({length:105},(_,i)=>addMaterial.get('COUNT-'+String(i).padStart(3,'0')).id);
    const inbound=createInbound({inboundType:'other',items:ids.map((materialId,i)=>({materialId,quantity:10,locationRemark:i===0?'A-01-03':'B区'}))});
    confirmInbound(inbound.id);
    assert.equal(listInventory({q:'COUNT-',pageSize:20}).list.length,20);
    assert.equal(listInventory({q:'COUNT-',page:2},{all:true}).list.length,105);
    assert.deepEqual(listInventory({location:'A-01-03'},{all:true}).list.map(r=>r.materialId),[ids[0]]);
    const materialId=ids[0];
    const draft=items=>createAdjust({adjustType:'inventory_check',items});
    const row=(actualQuantity,bookQuantity=10)=>({materialId,bookQuantity,actualQuantity});
    for(const value of [null,undefined,'',' ']) assert.throws(()=>draft([row(value)]),/填写实盘/);
    assert.throws(()=>draft([row(0),row(2)]),/重复/);
    const zero=draft([row(0)]);
    assert.equal(getAdjust(zero.id).items[0].actualQuantity,0);
    const stale=draft([row(7,9)]);
    assert.throws(()=>confirmAdjust(stale.id),/账面库存已变化/);
    assert.equal(getAdjust(stale.id).status,'draft');
    db.prepare('UPDATE inventory_batches SET frozen_qty=4 WHERE material_id=?').run(materialId);
    assert.equal(listInventory({q:'COUNT-000'}).list[0].quantity,10);
    assert.throws(()=>confirmAdjust(zero.id),/冻结/);
    assert.equal(getAdjust(zero.id).status,'draft');
    const unchanged=draft([row(10)]);
    assert.equal(confirmAdjust(unchanged.id).status,'confirmed');
    db.prepare('UPDATE inventory_batches SET frozen_qty=0 WHERE material_id=?').run(materialId);
    assert.equal(confirmAdjust(zero.id).status,'confirmed');
    assert.equal(db.prepare('SELECT quantity FROM inventory WHERE material_id=?').get(materialId).quantity,0);
  } finally { closeDatabase(); }
});

test('picker and confirmation reject a viewer', async () => {
  const {createApp}=await import('../src/app.js');
  const {signToken}=await import('../src/middleware/auth.js');
  const db=initDatabase();
  const server=createApp().listen(0,'127.0.0.1');
  try {
    await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
    const base='http://127.0.0.1:'+server.address().port;
    const token=signToken({id:1,username:'test-viewer',role:'viewer'});
    for(const [method,route] of [['GET','material-candidates'],['POST','material-snapshot'],['POST','1/confirm']]){
      const response=await fetch(base+'/api/adjusts/'+route,{method,headers:{Authorization:'Bearer '+token}});
      assert.equal(response.status,403);
      await response.text();
    }
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  } finally {
    await new Promise(resolve=>server.close(resolve));
    closeDatabase();
  }
});
