import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {installSubcontract} from '../src/db/subcontractSchema.js';
import {installPlanning,planningAvailable} from '../src/db/subcontractPlanningSchema.js';
import * as stock from '../src/services/subcontractService.js';
import * as plan from '../src/services/subcontractPlanningService.js';

function fixture(file=':memory:'){
 const db=new DatabaseSync(file);db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE users(id INTEGER PRIMARY KEY); INSERT INTO users VALUES(1);
 CREATE TABLE materials(id INTEGER PRIMARY KEY, material_code TEXT); INSERT INTO materials VALUES(1,'ERP');
 CREATE TABLE inventory(id INTEGER PRIMARY KEY,quantity INTEGER); INSERT INTO inventory VALUES(1,999);
 CREATE TABLE production_sentinel(id INTEGER PRIMARY KEY,value TEXT); INSERT INTO production_sentinel VALUES(1,'untouched');`);
 installSubcontract(db);const f=stock.saveFactory({name:'厂一'},1,null,db),g=stock.saveFactory({name:'厂二'},1,null,db);
 const baseline=(fid,qty,date='2026-10-01T10:00')=>{
  const matrix=[['料号','型号','规格','单位','数量'],['0001','MODEL','0603','PCS',qty],['0002','OTHER','0805','PCS',40]];
  const body={factoryId:fid,matrix,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},headerRow:0,filename:'库存.xlsx',fileBase64:Buffer.from(JSON.stringify(matrix)).toString('base64'),sheetName:'库存',asOf:date,requestKey:randomUUID()};
  return stock.confirm({...body,token:stock.preview(body,db).token},1,db);
 };
 baseline(f.id,100);baseline(g.id,500);installPlanning(db);
 const target=db.prepare("SELECT id FROM subcontract_materials WHERE factory_id=? AND factory_code='0001'").get(f.id).id;
 const foreignTarget=db.prepare("SELECT id FROM subcontract_materials WHERE factory_id=? AND factory_code='0001'").get(g.id).id;
 const body=(no,per=70,quantity=1)=>{
  const matrix=[['工厂料号','BOM编码','型号','规格','封装','品牌','单位','单套用量','不贴'],['0001','B001','MODEL','0603','SMD0603','BRAND','PCS',per,'']];
  return {factoryId:f.id,orderNo:no,orderQuantity:quantity,filename:'BOM.xlsx',fileBase64:Buffer.from(JSON.stringify(matrix)).toString('base64'),sheetName:'BOM',headerRow:0,matrix,mapping:{factory_code:0,bom_code:1,model:2,specification:3,package:4,brand:5,unit:6,per:7,dnp:8},defaults:{unit:'PCS',stock_basis:'库存单位'},requestKey:randomUUID()};
 };
 const save=(b,oid=null)=>plan.saveDemand({...b,token:plan.previewDemand(b,db).token},1,oid,db).id;
 const matches=oid=>Object.fromEntries(plan.orderDetail(oid,db).lines.filter(r=>!r.dnp).map(r=>[r.id,{targetId:target,targetPackage:r.package,targetBrand:r.brand,verified:true,reason:'核对原始库存资料和厂家标识',remember:true}]));
 const confirm=(oid,m=matches(oid))=>{const p=plan.previewAllocation(oid,{matches:m},db);return plan.confirmAllocation(oid,{matches:m,token:p.token,requestKey:randomUUID()},1,db);};
 const protectedHash=()=>{
  const names=['users','materials','inventory','production_sentinel','subcontract_materials','subcontract_documents','subcontract_document_lines','subcontract_mappings'];
  return createHash('sha256').update(JSON.stringify(names.map(n=>db.prepare(`SELECT * FROM ${n} ORDER BY id`).all()))).digest('hex');
 };
 return {db,f,g,target,foreignTarget,baseline,body,save,matches,confirm,protectedHash};
}

test('A/B/C share capacity, exact decimal demand, idempotency, shortages, factory isolation and no stock writes',()=>{
 const x=fixture();try{
  const before=x.protectedHash();const a=x.save(x.body('A',70)),b=x.save(x.body('B',50)),c=x.save(x.body('C',10));
  const m=x.matches(a),p=plan.previewAllocation(a,{matches:m},x.db);assert.equal(p.rows[0].allocated,'70');
  const req={matches:m,token:p.token,requestKey:randomUUID()};const first=plan.confirmAllocation(a,req,1,x.db);
  assert.equal(plan.confirmAllocation(a,req,1,x.db).replayed,true);
  assert.throws(()=>plan.confirmAllocation(a,{...req,matches:{}},1,x.db),/其他内容/);
  const bp=plan.previewAllocation(b,{},x.db);assert.equal(bp.rows[0].status,'已确认映射');assert.equal(bp.rows[0].other,'70');assert.equal(bp.rows[0].allocated,'30');assert.equal(bp.rows[0].shortage,'20');
  x.confirm(b,{});x.confirm(c,{});assert.equal(plan.previewAllocation(c,{},x.db).rows[0].shortage,'10');
  assert.equal(x.db.prepare('SELECT SUM(allocated_units) n FROM subcontract_valid_allocations').get().n,100000000);
  x.confirm(a,{});assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_allocation_runs WHERE order_id=? AND status=\'confirmed\'').get(a).n,1);
  assert.ok(plan.orderDetail(a,x.db).history.some(r=>r.id===first.id&&r.status==='superseded'));
  const exact=x.body('精确','0.100001',3);const pp=plan.previewDemand(exact,x.db);assert.equal(pp.rows[0].demand,'0.300003');
  assert.equal(x.protectedHash(),before,'formal tables and all baseline stock/source/mappings unchanged');
 }finally{x.db.close();}
});

test('preview races require a fresh token, duplicate target rows share a single capacity, confirmations rollback atomically',()=>{
 const x=fixture();try{
  const a=x.save(x.body('A')),b=x.save(x.body('B',80));const m=x.matches(b),stale=plan.previewAllocation(b,{matches:m},x.db);
  x.confirm(a);assert.throws(()=>plan.confirmAllocation(b,{matches:m,token:stale.token,requestKey:randomUUID()},1,x.db),/重新预览/);
  const double=x.body('D',20);double.matrix.push([...double.matrix[1]]);const d=x.save(double),dp=plan.previewAllocation(d,{matches:x.matches(d)},x.db);
  assert.deepEqual(dp.rows.map(r=>r.allocated),['20','10']);assert.equal(dp.rows[1].shortage,'10');
  x.db.exec("CREATE TRIGGER forced_plan_fail BEFORE INSERT ON subcontract_allocation_lines WHEN NEW.order_id="+d+" BEGIN SELECT RAISE(ABORT,'forced failure'); END");
  assert.throws(()=>x.confirm(d),/forced failure/);assert.equal(plan.orderDetail(d,x.db).history.length,0);
  assert.equal(x.db.prepare('SELECT SUM(allocated_units) n FROM subcontract_valid_allocations').get().n,70000000);
 }finally{x.db.close();}
});

test('demand changes, same-order reimports, cancel/reallocate and cancelled order histories',()=>{
 const x=fixture();try{
  const b=x.body('A'),a=x.save(b);x.confirm(a);assert.equal(x.save(b),a,'same request replay');
  assert.throws(()=>x.save(x.body('a')),/编号已存在/);
  const d=plan.orderDetail(a,x.db),changed={...x.body('A',25),revision:d.revision};x.save(changed,a);
  assert.equal(plan.orderDetail(a,x.db).revisions.length,2);assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_valid_allocations').get().n,0);
  x.confirm(a);plan.cancel(a,{kind:'allocation',revision:plan.orderDetail(a,x.db).revision},1,x.db);
  assert.equal(plan.orderDetail(a,x.db).lines[0].demand,'25');x.confirm(a);
  plan.cancel(a,{kind:'order',revision:plan.orderDetail(a,x.db).revision},1,x.db);
  assert.equal(plan.orderDetail(a,x.db).status,'cancelled');assert.ok(plan.orderDetail(a,x.db).history.length>=3);assert.throws(()=>x.confirm(a),/已取消/);
 }finally{x.db.close();}
});

test('new baseline invalidates entire factory allocation epoch without touching demands/history or other factories',()=>{
 const x=fixture();try{
  const a=x.save(x.body('A'));x.confirm(a);const prior=plan.orderDetail(a,x.db);
  const b={...x.body('另一厂',20),factoryId:x.g.id};const other=x.save(b);
  const om=Object.fromEntries(Object.entries(x.matches(other)).map(([id,m])=>[id,{...m,targetId:x.foreignTarget}]));x.confirm(other,om);
  x.baseline(x.f.id,10,'2026-10-02T10:00');const after=plan.orderDetail(a,x.db);
  assert.equal(after.history[0].effective,false);assert.equal(after.history[0].status,'confirmed');assert.deepEqual(after.lines,prior.lines);assert.deepEqual(after.revisions,prior.revisions);
  assert.equal(plan.orderDetail(other,x.db).history[0].effective,true);
  assert.equal(plan.listOrders(x.f.id,x.db)[0].allocation_state,'基准变更已失效');
  assert.equal(plan.previewAllocation(a,{},x.db).rows[0].allocated,'10');x.confirm(a,{});assert.equal(plan.orderDetail(a,x.db).history.length,2);
 }finally{x.db.close();}
});

test('strict matching never grants substitution; package/brand evidence required; unknown rows retain shortage',()=>{
 const x=fixture();try{
  for(const [field,value] of [['specification','0805'],['unit','卷'],['stock_basis','可用量'],['factory_code','OTHER']]){
   const b=x.body('冲突'+field);if(field==='stock_basis')b.defaults.stock_basis=value;else b.matrix[1][b.mapping[field]]=value;
   const a=x.save(b),p=plan.previewAllocation(a,{matches:x.matches(a)},x.db);assert.ok(p.errors.length,field);assert.throws(()=>x.confirm(a),/冲突|替代/);
  }
  const a=x.save(x.body('证据'));
  for(const patch of [{targetPackage:'SOT23'},{targetBrand:'OTHER'},{verified:false},{reason:''},{targetId:x.foreignTarget}]){
   const m=x.matches(a);m[Object.keys(m)[0]]={...Object.values(m)[0],...patch};assert.ok(plan.previewAllocation(a,{matches:m},x.db).errors.length);assert.throws(()=>x.confirm(a,m));
  }
  const noMatch=plan.previewAllocation(a,{},x.db);assert.equal(noMatch.rows[0].allocated,'0');assert.equal(noMatch.rows[0].shortage,'70');
  x.confirm(a,{});assert.equal(plan.orderDetail(a,x.db).history[0].lines[0].target_id,null);
  const mixed=x.body('同料号不同品牌',1);mixed.matrix.push([...mixed.matrix[1]]);mixed.matrix[2][5]='OTHER';
  const mixedId=x.save(mixed);assert.ok(plan.previewAllocation(mixedId,{matches:x.matches(mixedId)},x.db).errors.some(e=>/品牌/.test(e.message)));
  x.confirm(a);const later=x.body('已核实品牌冲突',1);later.matrix[1][5]='OTHER';const laterId=x.save(later);
  assert.ok(plan.previewAllocation(laterId,{matches:x.matches(laterId)},x.db).errors.some(e=>/已有核实记录/.test(e.message)));
 }finally{x.db.close();}
});

test('BOM validation, original rows and adjustments, leading zeros, DNP and overflow',()=>{
 const x=fixture();try{
  const b=x.body('调整',1);b.overrides={2:{per:'0.000001',brand:'NEW'}};const a=x.save(b);const detail=plan.orderDetail(a,x.db);
  assert.equal(detail.lines[0].factory_code,'0001');assert.equal(detail.lines[0].demand,'0.000001');assert.equal(detail.lines[0].source.originalQuantity,1);assert.equal(detail.lines[0].source.adjustment.brand,'NEW');assert.deepEqual(detail.lines[0].source.raw,b.matrix[1]);
  for(const value of ['',-1,'1.0000001','1 PCS']){const bad=x.body('invalid',value);assert.equal(plan.previewDemand(bad,x.db).errors.length,1);}
  const bad=x.body('OVER','9000000000',2);assert.equal(plan.previewDemand(bad,x.db).errors.length,1);
  assert.throws(()=>plan.previewDemand({...x.body('fraction'),orderQuantity:1.5},x.db),/整数/);
  const dnp=x.body('不贴','DNP'),d=x.save(dnp);x.confirm(d,{});assert.equal(plan.orderDetail(d,x.db).lines[0].demand,'0');
 }finally{x.db.close();}
});

test('database guards reject cross-factory references and mutations to historical demand/allocation rows',()=>{
 const x=fixture();try{
  const a=x.save(x.body('A'));x.confirm(a);
  assert.throws(()=>x.db.exec('UPDATE subcontract_order_lines SET demand_units=1'),/不可改写/);
  assert.throws(()=>x.db.exec('DELETE FROM subcontract_allocation_lines'),/不可改写/);
  assert.throws(()=>x.db.exec('DELETE FROM subcontract_allocation_runs'),/不可删除/);
  assert.throws(()=>x.db.exec('UPDATE subcontract_allocation_runs SET factory_id='+x.g.id),/不可改写/);
  const detail=plan.orderDetail(a,x.db);plan.cancel(a,{kind:'allocation',revision:detail.revision},1,x.db);
  assert.throws(()=>x.db.exec("UPDATE subcontract_allocation_runs SET status='confirmed'"),/重新激活/);
  assert.throws(()=>x.db.prepare('INSERT INTO subcontract_bom_mappings(factory_id,source_key,source_json,target_id,target_fingerprint,evidence_json,confirmed_by) VALUES(?,?,?,?,?,?,?)').run(x.f.id,'cross','{}',x.foreignTarget,'x','{}',1),/FOREIGN KEY/);
  assert.equal(x.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.deepEqual(x.db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{x.db.close();}
});

test('independent migration: backup, all original data/schema unchanged, populated replay, incompatible rollback and missing file rejection',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'subcontract-planning-test-'));
 const file=path.join(dir,'isolated.db'),x=fixture(file);const a=x.save(x.body('已登记'));x.confirm(a);
 const originalSchema=x.db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
 const hash=()=>JSON.stringify(originalSchema.filter(r=>r.type==='table').map(({name})=>[name,x.db.prepare(`SELECT * FROM "${name}" ORDER BY id`).all()]));
 const before=hash();const snapshot=path.join(dir,'populated.db');await backup(x.db,snapshot);x.db.close();
 const script=fileURLToPath(new URL('../scripts/migrate-subcontract-planning.mjs',import.meta.url));
 const run=f=>spawnSync(process.execPath,[script],{env:{...process.env,DB_PATH:f},encoding:'utf8'});
 for(let i=0;i<2;i++){const r=run(snapshot);assert.equal(r.status,0,r.stderr);}
 const db=new DatabaseSync(snapshot,{readOnly:true});assert.equal(planningAvailable(db),true);
 assert.equal(JSON.stringify(originalSchema.filter(r=>r.type==='table').map(({name})=>[name,db.prepare(`SELECT * FROM "${name}" ORDER BY id`).all()])),before);db.close();
 // Fresh phase-one-only fixture, then inject an incompatible definition after install.
 const fresh=path.join(dir,'fresh.db'),f=new DatabaseSync(fresh);f.exec('PRAGMA foreign_keys=ON; CREATE TABLE materials(id INTEGER PRIMARY KEY)');installSubcontract(f);f.close();
 const first=run(fresh);assert.equal(first.status,0,first.stderr);assert.equal(run(fresh).status,0);
 const broken=new DatabaseSync(fresh);broken.exec("DROP TRIGGER subcontract_order_lines_no_delete; CREATE TRIGGER subcontract_order_lines_no_delete BEFORE DELETE ON subcontract_order_lines BEGIN SELECT RAISE(ABORT,'wrong'); END; DROP INDEX idx_subcontract_allocation_target;");
 const brokenBefore=JSON.stringify(broken.prepare('SELECT * FROM sqlite_master ORDER BY type,name').all());broken.close();
 assert.notEqual(run(fresh).status,0);const check=new DatabaseSync(fresh,{readOnly:true});assert.equal(JSON.stringify(check.prepare('SELECT * FROM sqlite_master ORDER BY type,name').all()),brokenBefore);check.close();
 const missing=path.join(dir,'missing.db');assert.notEqual(run(missing).status,0);assert.equal(fs.existsSync(missing),false);
 assert.ok(fs.readdirSync(dir).filter(n=>n.includes('before-subcontract-planning')).length>=5);
});

test('HTTP integration: role permissions, actual endpoints, competing confirmations and formal database isolation',async()=>{
 const {config}=await import('../src/config/index.js');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'planning-api-test-'));
 config.dbPath=path.join(dir,'isolated.db');config.existingDatabaseOnly=false;
 const {bootstrapDatabase}=await import('../src/db/init.js');
 const {getDb,closeDatabase}=await import('../src/db/index.js');
 const {createApp}=await import('../src/app.js');
 const {signToken}=await import('../src/middleware/auth.js');
 bootstrapDatabase();const db=getDb();assert.equal(planningAvailable(db),false,'normal startup never installs planning');
 installSubcontract(db);installPlanning(db);
 const user=db.prepare("SELECT * FROM users WHERE role='admin' LIMIT 1").get();
 const formalTables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'subcontract_%' ORDER BY name").all();
 const fingerprint=()=>JSON.stringify(formalTables.map(({name})=>[name,db.prepare(`SELECT * FROM "${name}"`).all()]));const before=fingerprint();
 const fid=stock.saveFactory({name:'HTTP临时厂'},user.id).id;
 const matrix=[['编码','型号','规格','单位','数量'],['0001','M','10K','PCS',100]];
 const initial={factoryId:fid,matrix,headerRow:0,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},filename:'stock.xlsx',fileBase64:Buffer.from('sample').toString('base64'),sheetName:'库存',asOf:'2026-10-01T10:00',requestKey:randomUUID()};
 stock.confirm({...initial,token:stock.preview(initial).token},user.id);
 const server=await new Promise(resolve=>{const s=createApp().listen(0,'127.0.0.1',()=>resolve(s));});
 try{
  const base=`http://127.0.0.1:${server.address().port}/api/subcontract/planning`;
  const headers={Authorization:'Bearer '+signToken(user),'Content-Type':'application/json'},viewer={...headers,Authorization:'Bearer '+signToken({...user,role:'viewer'})};
  const send=async(url,body,h=headers,method='POST')=>{const options={method,headers:h};if(body!==undefined&&method!=='GET')options.body=JSON.stringify(body);const res=await fetch(base+url,options);return {status:res.status,...await res.json()};};
  assert.equal((await fetch(base+'/capability')).status,401);
  assert.equal((await send('/orders',{},viewer)).status,403);
  assert.equal((await send('/capability',undefined,viewer,'GET')).data.available,true);
  const mapping={factory_code:0,model:1,specification:2,package:3,brand:4,unit:5,per:6};
  const orders=[];
  for(const no of ['A','B']){
   const b={factoryId:fid,orderNo:no,orderQuantity:1,matrix:[['工厂编码','型号','规格','封装','品牌','单位','用量'],['0001','M','10K','0603','BR','PCS',70]],mapping,headerRow:0,filename:'BOM.xlsx',fileBase64:Buffer.from('BOM').toString('base64'),sheetName:'BOM',requestKey:randomUUID()};
   const preview=await send('/demand/preview',b);assert.equal(preview.status,200);
   const saved=await send('/orders',{...b,token:preview.data.token});assert.equal(saved.status,200);orders.push(saved.data.id);
  }
  const target=db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=?').get(fid).id,requests=[];
  for(const oid of orders){
   const d=(await send(`/orders/${oid}`,undefined,viewer,'GET')).data;
   const matches={[d.lines[0].id]:{targetId:target,targetPackage:'0603',targetBrand:'BR',verified:true,reason:'隔离核对物料档案参数一致'}};
   const p=await send(`/orders/${oid}/allocation/preview`,{matches});requests.push({oid,body:{matches,token:p.data.token,requestKey:randomUUID()}});
  }
  const results=await Promise.all(requests.map(r=>send(`/orders/${r.oid}/allocation/confirm`,r.body)));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(db.prepare('SELECT SUM(allocated_units) n FROM subcontract_valid_allocations').get().n,70000000);
  assert.equal(fingerprint(),before);
 }finally{await new Promise(resolve=>server.close(resolve));closeDatabase();}
});
