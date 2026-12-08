import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {installSubcontract} from '../src/db/subcontractSchema.js';
import {installPlanning} from '../src/db/subcontractPlanningSchema.js';
import {installReference,referenceAvailable} from '../src/db/subcontractReferenceSchema.js';
import * as stock from '../src/services/subcontractService.js';
test('new reference HTTP: normal startup does not migrate, viewer cannot write, concurrent full-demand confirmations revalidate and do not alter formal tables',async()=>{
 const {config}=await import('../src/config/index.js');config.dbPath=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'reference-api-')),'isolated.db');config.existingDatabaseOnly=false;
 const {bootstrapDatabase}=await import('../src/db/init.js'),{getDb,closeDatabase}=await import('../src/db/index.js'),{createApp}=await import('../src/app.js'),{signToken}=await import('../src/middleware/auth.js');
 bootstrapDatabase();const db=getDb();assert.equal(referenceAvailable(db),false);installSubcontract(db);installPlanning(db);installReference(db);
 const user=db.prepare("SELECT * FROM users WHERE role='admin' LIMIT 1").get(),fid=stock.saveFactory({name:'isolated'},user.id).id;
 const matrix=[['料号','型号','规格','单位','数量'],['C1','电容0402','10nF/50V','PCS',100]],body={factoryId:fid,matrix,headerRow:0,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},filename:'stock.xlsx',fileBase64:Buffer.from('isolated').toString('base64'),sheetName:'库存',asOf:'2026-10-01T10:00',requestKey:randomUUID()};stock.confirm({...body,token:stock.preview(body,db).token},user.id);
 const formal=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'subcontract_%' AND name!='sqlite_sequence' ORDER BY name").all(),fingerprint=()=>JSON.stringify(formal.map(({name})=>[name,db.prepare(`SELECT * FROM "${name}"`).all()])),before=fingerprint();
 const server=await new Promise(resolve=>{const s=createApp().listen(0,'127.0.0.1',()=>resolve(s));});
 try{const url=`http://127.0.0.1:${server.address().port}/api/subcontract/planning`,headers={Authorization:'Bearer '+signToken(user),'Content-Type':'application/json'},viewer={...headers,Authorization:'Bearer '+signToken({...user,role:'viewer'})};
  const send=async(p,b,h=headers)=>{const r=await fetch(url+p,{method:b===undefined?'GET':'POST',headers:h,...(b===undefined?{}:{body:JSON.stringify(b)})});return {status:r.status,...await r.json()};};
  for(const p of ['/shipments/preview','/shipments/confirm'])assert.equal((await send(p,{},viewer)).status,403);
  assert.equal((await send('/capability')).data.referenceAvailable,true);
  const requests=[];for(const no of ['A','B']){const b={factoryId:fid,orderNo:no,orderQuantity:1,matrix:[['型号','Footprint','单用量'],['10nF-50V','C0402',70]],mapping:{model:0,package:1,per:2},headerRow:0,filename:'bom.xlsx',fileBase64:Buffer.from('BOM').toString('base64'),sheetName:'BOM',requestKey:randomUUID()};const preview=await send('/demand/preview',b),saved=await send('/orders',{...b,token:preview.data.token});assert.equal(saved.status,200);const p=await send(`/orders/${saved.data.id}/allocation/preview`,{});requests.push({id:saved.data.id,body:{token:p.data.token,requestKey:randomUUID()}});}
  const results=await Promise.all(requests.map(r=>send(`/orders/${r.id}/allocation/confirm`,r.body)));assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const index=results.findIndex(r=>r.status===409),second=requests[index];const fresh=await send(`/orders/${second.id}/allocation/preview`,{});assert.equal(fresh.data.rows[0].referenceProjected,'-40');assert.equal((await send(`/orders/${second.id}/allocation/confirm`,{token:fresh.data.token,requestKey:randomUUID()})).status,200);
  const inv=await send('/reference-inventory?factoryId='+fid);assert.equal(inv.data[0].referenceNet,'-40');assert.equal(inv.data[0].referenceAvailable,'0');assert.equal(inv.data[0].referenceGap,'40');
  const history=await send('/reference-events?factoryId='+fid);assert.equal(history.status,200);assert.equal(history.data.length,2);assert.equal(history.data[0].lines[0].delta,'-70');
  assert.equal(fingerprint(),before);assert.equal(db.prepare('SELECT COUNT(*) n FROM subcontract_allocation_runs').get().n,0);
 }finally{await new Promise(resolve=>server.close(resolve));closeDatabase();}
});
