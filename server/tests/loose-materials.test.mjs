import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'erp-loose-'));
process.env.DB_PATH=path.join(dir,'test.db');
process.env.DB_OPEN_EXISTING_ONLY='0';
const {bootstrapDatabase}=await import('../src/db/init.js');
const {getDb,closeDatabase}=await import('../src/db/index.js');
const loose=await import('../src/services/looseMaterialService.js');
const {globalSearch}=await import('../src/services/searchService.js');
const {createInbound,confirmInbound}=await import('../src/services/inboundService.js');
const {createOutbound,confirmOutbound}=await import('../src/services/outboundService.js');
const {deleteMaterial}=await import('../src/services/materialService.js');
const {createApp}=await import('../src/app.js');
const {signToken}=await import('../src/middleware/auth.js');
function stockSnapshot(db) {
  const output={};
  for(const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'loose_material_%' ORDER BY name").all()) output[name]=db.prepare(`SELECT * FROM "${name}"`).all();
  return JSON.stringify(output);
}
test('presence operations and API permissions cannot change any pre-existing business table',async()=>{
  bootstrapDatabase();const db=getDb();let server;
  try {
    const admin=db.prepare("SELECT id FROM users WHERE role='admin'").get().id;
    const user=(name,role)=>Number(db.prepare('INSERT INTO users(username,password_hash,display_name,role) VALUES(?,?,?,?)').run(name,'unused',name,role).lastInsertRowid);
    const warehouse=user('warehouse-test','warehouse'),viewer=user('viewer-test','viewer');
    const material=(code)=>Number(db.prepare("INSERT INTO materials(material_code,material_name,spec,package,manufacturer,category) VALUES(?,?,?,?,?,'passive')").run(code,code,'MODEL-'+code,'0603','TEST-BRAND').lastInsertRowid);
    const zero=material('LOOSE-ZERO'),stock=material('LOOSE-STOCK');
    const incoming=createInbound({inboundType:'other',items:[{materialId:stock,quantity:40}]},admin);confirmInbound(incoming.id,admin);
    const normal=createOutbound({outboundType:'production',items:[{materialId:zero,quantity:1}]},admin);
    const before=stockSnapshot(db);
    assert.equal(loose.zones().length,0,'No initial areas');
    const a=loose.saveZone({name:'维修抽屉'},admin),b=loose.saveZone({name:'测试盒'},warehouse);
    assert.equal(loose.logs().length,0,'Zone creation is not an extra log action');
    const r=loose.saveRecord({materialId:zero,zoneId:a.id,remark:'贴样'},warehouse);
    const second=loose.saveRecord({materialId:zero,zoneId:b.id},admin);
    const stocked=loose.saveRecord({materialId:stock,zoneId:a.id},admin);
    assert.equal(loose.summary(zero).zones.length,2);
    assert.throws(()=>loose.saveRecord({materialId:zero,zoneId:a.id},admin),/已有登记/);
    assert.throws(()=>loose.saveRecord({zoneId:b.id},admin,r.id),/已有登记/);
    loose.saveRecord({remark:'维修优先'},admin,r.id);
    loose.saveRecord({status:'empty'},warehouse,r.id);
    assert.throws(()=>loose.saveRecord({materialId:zero,zoneId:a.id},admin),/恢复原记录/);
    loose.saveRecord({status:'available'},admin,r.id);
    loose.saveRecord({zoneId:b.id},warehouse,stocked.id);
    loose.saveZone({name:'测试盒二'},admin,b.id);
    assert.ok(loose.summary(zero).zones.some(z=>z.name==='测试盒二'));
    loose.saveRecord({status:'empty'},admin,second.id);
    loose.saveRecord({status:'empty'},admin,r.id);
    assert.deepEqual(loose.summary(zero),{hasAvailable:false,zones:[]});
    loose.saveRecord({status:'available'},admin,r.id);
    const priorLogs=loose.logs().length;
    const priorRemark=db.prepare('SELECT remark FROM loose_material_records WHERE id=?').get(r.id).remark;
    assert.throws(()=>loose.saveRecord({remark:'Must roll back'},999999,r.id));
    assert.equal(loose.logs().length,priorLogs);
    assert.equal(db.prepare('SELECT remark FROM loose_material_records WHERE id=?').get(r.id).remark,priorRemark);
    const rows=loose.list({q:'MODEL-LOOSE-ZERO'});
    assert.equal(rows.total,2);assert.equal(rows.items[0].status,'available');
    assert.equal(loose.list({q:'0603',zoneId:b.id,status:'empty'}).total,1);
    const hit=globalSearch({q:'LOOSE-ZERO'}).materials[0];
    assert.equal(hit.formalStock.quantity,0);assert.equal(hit.looseMaterials.hasAvailable,true);
    assert.throws(()=>confirmOutbound(normal.id,admin),/库存不足/);
    assert.throws(()=>deleteMaterial(zero),/散料登记/);
    assert.equal(stockSnapshot(db),before,'ALL non-loose table contents remain identical');
    assert.equal(loose.logs({recordId:r.id}).find(l=>l.action==='create').operator_id,warehouse);
    assert.deepEqual([...new Set(loose.logs().map(l=>l.action))].sort(),['create','empty','move','remark','rename_zone','restore']);
    assert.equal(db.prepare('PRAGMA table_info(loose_material_records)').all().some(c=>c.name==='quantity'),false);
    server=createApp().listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
    const base=`http://127.0.0.1:${server.address().port}/api/loose-materials`;
    const request=async(method,suffix,body,role)=>{
      const token=role?signToken({id:role==='viewer'?viewer:warehouse,username:role,role}):null;
      const res=await fetch(base+suffix,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});return {status:res.status,data:await res.json()};
    };
    assert.equal((await request('GET','',null,null)).status,401);
    assert.equal((await request('GET','',null,'viewer')).status,200);
    assert.equal((await request('POST','/zones',{name:'Forbidden'},'viewer')).status,403);
    assert.equal((await request('PATCH','/'+r.id,{status:'empty'},'viewer')).status,403);
    assert.equal((await request('POST','',{materialId:stock,zoneId:a.id},'warehouse')).status,200);
    assert.equal(stockSnapshot(db),before,'API writes do not touch stock, FIFO, locks, production, purchasing or stocktake');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  } finally {if(server)await new Promise(resolve=>server.close(resolve));closeDatabase();}
});

test('standalone migration only creates module tables, backs up and seeds no zones; repeat is harmless',()=>{
  const filename=path.join(dir,'upgrade.db');const db=new DatabaseSync(filename);
  db.exec('CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE materials(id INTEGER PRIMARY KEY); CREATE TABLE inventory(material_id INTEGER,quantity REAL); INSERT INTO inventory VALUES(1,123);');db.close();
  const script=new URL('../scripts/migrate-loose-materials.mjs',import.meta.url);
  for(let i=0;i<2;i++){
    const run=spawnSync(process.execPath,[script.pathname.startsWith('/')?decodeURIComponent(script.pathname).slice(process.platform==='win32'?1:0):script.pathname],{env:{...process.env,DB_PATH:filename},encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
  }
  const after=new DatabaseSync(filename,{readOnly:true});
  assert.equal(after.prepare('SELECT quantity FROM inventory').get().quantity,123);
  assert.equal(after.prepare('SELECT COUNT(*) n FROM loose_material_zones').get().n,0);
  assert.equal(after.prepare('SELECT COUNT(*) n FROM loose_material_logs').get().n,0);
  assert.equal(after.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table'").get().n,6);
  after.close();assert.equal(fs.readdirSync(dir).filter(n=>n.startsWith('upgrade.db.before-loose-')).length,2);
});
