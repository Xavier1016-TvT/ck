import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID,createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DatabaseSync,backup } from 'node:sqlite';
import { installSubcontract } from '../src/db/subcontractSchema.js';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'subcontract-test-'));
process.env.DB_PATH=path.join(dir,'isolated.db');
if(process.env.SUBCONTRACT_TEST_BACKUP){fs.copyFileSync(process.env.SUBCONTRACT_TEST_BACKUP,process.env.DB_PATH);process.env.DB_OPEN_EXISTING_ONLY='1';}
else process.env.DB_OPEN_EXISTING_ONLY='0';
const {bootstrapDatabase}=await import('../src/db/init.js');
const {getDb,closeDatabase}=await import('../src/db/index.js');
const svc=await import('../src/services/subcontractService.js');
const {createApp}=await import('../src/app.js');
const {signToken}=await import('../src/middleware/auth.js');

test('independent baseline, isolation, zeros, conflicts, omissions, concurrency, idempotency, rollback, trace and API permissions',async()=>{
  bootstrapDatabase();const db=getDb();
  const actor=db.prepare("SELECT * FROM users WHERE role='admin' LIMIT 1").get();assert.ok(actor);
  const originals=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'subcontract_%' ORDER BY name").all();
  const fingerprint=()=>{const h=createHash('sha256');for(const {name} of originals)h.update(name).update(JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()));return h.digest('hex');};
  const before=fingerprint();assert.equal(svc.factories().available,false);
  await backup(db,path.join(dir,'before-module.db'));
  db.exec('BEGIN');installSubcontract(db);db.exec('COMMIT');assert.equal(svc.factories().factories.length,0);
  const a=svc.saveFactory({name:'工厂A'},actor.id),b=svc.saveFactory({name:'工厂B'},actor.id);
  const body=(factoryId,matrix,date='2026-10-01T10:00',mapping={code:0,model:1,specification:2,unit:3,quantity:4})=>({factoryId,matrix,headerRow:0,mapping,asOf:date,filename:'库存.xlsx',fileBase64:Buffer.from(JSON.stringify(matrix)).toString('base64'),sheetName:'库存',requestKey:randomUUID(),rememberTemplate:true});
  const header=['编码','型号','规格','单位','数量'];
  const confirm=body=>svc.confirm({...body,token:svc.preview(body).token},actor.id);
  const first=body(a.id,[header,['001','STM32','QFP','PCS','1,000'],['002','MOS','SOT','PCS',0]]);
  const p=svc.preview(first);assert.equal(p.errors.length,0);const result=svc.confirm({...first,token:p.token},actor.id);
  assert.equal(svc.confirm({...first,token:p.token},actor.id).replayed,true);
  assert.throws(()=>svc.confirm({...first,requestKey:randomUUID(),token:p.token},actor.id),/不能再次入账/);
  assert.deepEqual(svc.inventory({factoryId:a.id}).map(r=>r.quantity),[1000,0]);
  confirm(body(b.id,[header,['001','DIFFERENT','OTHER','PCS',9]]));
  assert.equal(svc.inventory({factoryId:b.id})[0].quantity,9);
  const next=body(a.id,[header,['001','STM32','QFP','PCS',200]],'2026-10-02T10:00');
  assert.equal(svc.preview(next).omitted.length,1);confirm(next);
  const inv=svc.inventory({factoryId:a.id});assert.deepEqual(inv.map(r=>r.quantity),[200,0]);assert.equal(inv[0].material_id,null);
  assert.deepEqual(svc.ledger(inv[0].id).map(r=>[r.before,r.change,r.after]),[[1000,-800,200],[0,1000,1000]]);
  assert.equal(svc.document(result.id).lines[0].factory_code,'002');
  assert.equal(svc.sourceFile(result.id).file_blob.length,Buffer.from(first.fileBase64,'base64').length);
  assert.equal(svc.confirm({...first,token:p.token},actor.id).replayed,true,'late retry after newer baseline remains idempotent');
  const variants=[
    [header,['001','STM32','QFP','PCS','']],
    [header,['001','STM32','QFP','PCS','abc']],
    [header,['001','STM32','QFP','PCS',-1]],
    [header,['001','STM32','QFP','PCS',1],['001','OTHER','QFP','PCS',1]],
    [header,['001','WRONG','QFP','PCS',1]],
    [header,['001','STM32','WRONG','PCS',1]],
    [header,['001','STM32','QFP','卷',1]],
  ];
  for(const matrix of variants){const bad=body(a.id,matrix,'2026-10-03T10:00');assert.ok(svc.preview(bad).errors.length);assert.throws(()=>confirm(bad));assert.equal(svc.inventory({factoryId:a.id})[0].quantity,200);}
  assert.throws(()=>confirm(body(a.id,[header,['001','STM32','QFP','PCS',1]],'2026-09-01T10:00')),/早于/);
  const stale=body(a.id,[header,['001','STM32','QFP','PCS',2]],'2026-10-04T10:00');const token=svc.preview(stale).token;
  const current=svc.factories().factories.find(f=>f.id===a.id);svc.saveFactory({name:'工厂A改名',note:'test',revision:current.revision},actor.id,a.id);
  assert.throws(()=>svc.confirm({...stale,token},actor.id),/已变化/);
  const rollback=body(a.id,[header,['001','STM32','QFP','PCS',77],['NEW','TEST','X','PCS',33]],'2026-10-04T10:00');
  const counts=()=>db.prepare('SELECT (SELECT count(*) FROM subcontract_documents) d,(SELECT count(*) FROM subcontract_materials) m,(SELECT count(*) FROM subcontract_document_lines) l').get();const oldCounts=counts();
  db.exec("CREATE TRIGGER test_fail BEFORE INSERT ON subcontract_document_lines WHEN NEW.factory_code='NEW' BEGIN SELECT RAISE(ABORT,'forced rollback'); END");
  assert.throws(()=>confirm(rollback),/forced rollback/);db.exec('DROP TRIGGER test_fail');assert.deepEqual(counts(),oldCounts);assert.equal(svc.inventory({factoryId:a.id})[0].quantity,200);
  const reordered=body(a.id,[['Qty','Part','Pkg','Model'],['12.500001','003','0603','R']], '2026-10-05T10:00',{quantity:0,code:1,specification:2,model:3,unit:null});confirm(reordered);
  assert.equal(svc.inventory({factoryId:a.id,q:'003'})[0].quantity,12.500001);
  assert.equal(svc.inventory({factoryId:a.id,q:'001'})[0].quantity,200,'unreported nonzero balance is preserved');
  const reused={...reordered,requestKey:randomUUID(),asOf:'2026-10-05T11:00'};
  assert.ok(svc.preview(reused).errors.length,'same file at another time needs explicit acknowledgement');
  confirm({...reused,acknowledgeSameFile:true});
  assert.equal(svc.inventory({factoryId:a.id,q:'003'})[0].quantity,12.500001,'same file recalibrates rather than adds');
  assert.ok(Object.keys(svc.factories().factories.find(f=>f.id===a.id).templates).length>=2);
  const noCode=body(a.id,[header,['','UNMARKED','0805','PCS',0]],'2026-10-06T10:00');confirm(noCode);assert.equal(svc.inventory({factoryId:a.id,q:'UNMARKED'}).length,1);
  // The actual Excel reader -> mapped quantity -> preview/commit path, on the isolated DB only.
  const XLSX=await import('../../web/node_modules/xlsx/xlsx.mjs');
  const {readSubcontractWorkbook,subcontractImportMatrix}=await import('../../web/src/utils/subcontractImport.js');
  const formattedFactory=svc.saveFactory({name:'数字格式回归'},actor.id);
  const quantities=[97667.1,635,2000,2031309.54,0.47,0];
  const ws=XLSX.utils.aoa_to_sheet([['料号','品名','规格','现存量（库存单位）'],...quantities.map((v,i)=>[`N${i}`,'MODEL','0603',v])],{origin:'F3'});
  quantities.forEach((v,i)=>{ws[`I${i+4}`].z='#,##0.00000000';if(i===3)ws[`I${i+4}`].f='2031309.54';});
  const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'库存');const bytes=XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
  const parsed=readSubcontractWorkbook(bytes)[0];
  const excelBody={...body(formattedFactory.id,subcontractImportMatrix(parsed,8,2),'2026-10-07T10:00',{code:5,model:6,specification:7,quantity:8,unit:null}),headerRow:2,fileBase64:bytes.toString('base64')};
  assert.equal(svc.preview(excelBody).errors.length,0);confirm(excelBody);
  assert.deepEqual(svc.inventory({factoryId:formattedFactory.id}).map(r=>r.quantity),quantities);
  const mergedFactory=svc.saveFactory({name:'重复汇总回归'},actor.id);
  const mh=[...header,'库存口径'];
  const mm={code:0,model:1,specification:2,unit:3,quantity:4,stockBasis:5};
  const merged=body(mergedFactory.id,[mh,['00001','R','0603','PCS','0.1','库存单位'],['00001','R','0603','PCS','0.2','库存单位'],['00001','R','0603','PCS','0.000001','库存单位']],'2026-10-08T10:00',mm);
  const mp=svc.preview(merged);assert.equal(mp.errors.length,0);
  assert.deepEqual(mp.stats,{originalRowCount:3,materialCount:1,mergedRowCount:2,conflictCount:0});
  assert.equal(mp.rows[0].units,300001);assert.equal(mp.rows[0].code,'00001');
  const md=confirm(merged);const trace=svc.document(md.id).lines[0].raw;
  assert.deepEqual(trace.sources.map(r=>[r.sourceRow,r.quantity]),[[2,'0.1'],[3,'0.2'],[4,'0.000001']]);
  assert.deepEqual(trace.sources[0].raw,merged.matrix[1]);
  const again={...merged,asOf:'2026-10-09T10:00',requestKey:randomUUID(),acknowledgeSameFile:true};confirm(again);
  assert.equal(svc.inventory({factoryId:mergedFactory.id})[0].quantity_units,300001,'replace baseline, never add old balance');
  for(const [column,value] of [[1,'X'],[2,'0805'],[3,'卷'],[5,'可用量']]){
    const matrix=structuredClone(merged.matrix);matrix[2][column]=value;
    const bad=body(mergedFactory.id,matrix,'2026-10-10T10:00',mm);
    assert.ok(svc.preview(bad).errors.some(e=>/冲突/.test(e.message)));
    assert.throws(()=>confirm(bad),/冲突/);
  }
  for(const row of [['','R','','PCS',1],['','R','0603','',1]]){
    const bad=body(mergedFactory.id,[header,row],'2026-10-10T10:00');
    assert.ok(svc.preview(bad).errors.some(e=>/人工核实/.test(e.message)));assert.throws(()=>confirm(bad));
  }
  const overflow=body(mergedFactory.id,[header,['MAX','R','0603','PCS','9000000000'],['MAX','R','0603','PCS','0.000001']],'2026-10-10T10:00');
  assert.throws(()=>confirm(overflow),/安全范围/);
  assert.equal(svc.parseUnits('8999999999.999999'),8999999999999999);
  const noCodeMerge=body(mergedFactory.id,[header,['','FULL','0603','PCS','0.1'],['','FULL','0603','PCS','0.2']],'2026-10-10T10:00');
  assert.equal(svc.preview(noCodeMerge).rows[0].units,300000);
  assert.equal(svc.preview(noCodeMerge).stats.mergedRowCount,1);
  assert.throws(()=>confirm({...noCodeMerge,stockBasis:''}),/库存口径为空/);
  assert.throws(()=>db.exec('DELETE FROM subcontract_documents'),/不可/);
  await backup(db,path.join(dir,'populated-snapshot.db'));
  const server=await new Promise(resolve=>{const s=createApp().listen(0,'127.0.0.1',()=>resolve(s));});
  try{
    const base=`http://127.0.0.1:${server.address().port}/api/subcontract`;
    assert.equal((await fetch(base+'/factories')).status,401);
    const headers={Authorization:'Bearer '+signToken({...actor,role:'viewer'}),'Content-Type':'application/json'};
    assert.equal((await fetch(base+'/factories',{headers})).status,200);
    assert.equal((await fetch(base+'/factories',{method:'POST',headers,body:JSON.stringify({name:'no'})})).status,403);
    assert.equal((await fetch(base+'/imports/confirm',{method:'POST',headers,body:JSON.stringify(first)})).status,403);
    const capability=await fetch(base+'/planning/capability',{headers});assert.equal(capability.status,200);assert.equal((await capability.json()).data.available,false,'phase two never auto-installs');
    for(const route of ['/planning/demand/preview','/planning/orders','/planning/orders/1/allocation/confirm','/planning/orders/1/matches/confirm','/planning/orders/1/cancel'])assert.equal((await fetch(base+route,{method:'POST',headers,body:'{}'})).status,403);
    assert.equal((await fetch(`${base}/documents/${result.id}/source`,{headers})).status,200);
  }finally{await new Promise(resolve=>server.close(resolve));}
  assert.equal(fingerprint(),before,'all original tables, including inventory, batches, locks, transactions, purchase, production, materials and code history unchanged');
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);closeDatabase();
});

test('explicit upgrade backs up, is repeatable, rejects missing/incompatible databases and does not alter original schema/data',()=>{
  const file=path.join(dir,'upgrade.db');
  fs.copyFileSync(path.join(dir,'before-module.db'),file);
  const script=fileURLToPath(new URL('../scripts/migrate-subcontract.mjs',import.meta.url));
  const run=p=>spawnSync(process.execPath,[script],{env:{...process.env,DB_PATH:p},encoding:'utf8'});
  const first=run(file);assert.equal(first.status,0,first.stderr);const second=run(file);assert.equal(second.status,0,second.stderr);
  assert.equal(fs.readdirSync(dir).filter(n=>n.includes('.before-subcontract-')&&n.endsWith('.db')).length,2);
  const populated=path.join(dir,'populated.db');fs.copyFileSync(path.join(dir,'populated-snapshot.db'),populated);const populatedResult=run(populated);assert.equal(populatedResult.status,0,populatedResult.stderr);
  const absent=path.join(dir,'absent.db');assert.notEqual(run(absent).status,0);assert.equal(fs.existsSync(absent),false);
  const broken=path.join(dir,'broken.db');const d=new DatabaseSync(broken);d.exec('CREATE TABLE sentinel(id INTEGER)');d.close();assert.notEqual(run(broken).status,0);
  const check=new DatabaseSync(broken);assert.equal(check.prepare("SELECT count(*) n FROM sqlite_master WHERE name LIKE 'subcontract_%'").get().n,0);check.close();
});
