import { readSubcontractWorkbook, subcontractImportMatrix } from '../../web/src/utils/subcontractImport.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {installSubcontract} from '../src/db/subcontractSchema.js';
import {installPlanning} from '../src/db/subcontractPlanningSchema.js';
import {installReference} from '../src/db/subcontractReferenceSchema.js';
import * as stock from '../src/services/subcontractService.js';
import * as plan from '../src/services/subcontractPlanningService.js';
import * as ref from '../src/services/subcontractReferenceService.js';

function fixture(){
 const db=new DatabaseSync(':memory:');db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE users(id INTEGER PRIMARY KEY,display_name TEXT); INSERT INTO users VALUES(1,'test');
 CREATE TABLE materials(id INTEGER PRIMARY KEY,material_code TEXT,material_name TEXT,spec TEXT,package TEXT,manufacturer TEXT,unit TEXT,status INTEGER,mpn TEXT,category TEXT);
 INSERT INTO materials VALUES(1,'PC0084','电容','10nF/50V','0402',NULL,'PCS',1,NULL,'capacitor');
 CREATE TABLE inventory(id INTEGER PRIMARY KEY,material_id INTEGER,quantity REAL);INSERT INTO inventory VALUES(1,1,100);
 CREATE TABLE work_orders(id INTEGER PRIMARY KEY,status TEXT,flow_status TEXT);INSERT INTO work_orders VALUES(1,'confirmed','active');
 CREATE TABLE wo_stock_locks(id INTEGER PRIMARY KEY,material_id INTEGER,work_order_id INTEGER,qty REAL);INSERT INTO wo_stock_locks VALUES(1,1,1,30);
 CREATE TABLE outbound_orders(id INTEGER PRIMARY KEY,order_no TEXT,status TEXT,outbound_type TEXT,department TEXT,express_no TEXT,confirmed_at TEXT,ref_inbound_order_id INTEGER,ref_outbound_order_id INTEGER,correction_type TEXT);
 INSERT INTO outbound_orders VALUES(1,'OUT-1','confirmed','other','外协厂一','EXP','2026-10-27',NULL,NULL,NULL),(2,'DRAFT','draft','other','外协厂一',NULL,NULL,NULL,NULL,NULL);
 CREATE TABLE outbound_items(id INTEGER PRIMARY KEY,outbound_order_id INTEGER,material_id INTEGER,quantity REAL);
 INSERT INTO outbound_items VALUES(1,1,1,100),(2,2,1,10);`);
 installSubcontract(db);installPlanning(db);
 const f=stock.saveFactory({name:'外协厂一'},1,null,db),g=stock.saveFactory({name:'外协厂二'},1,null,db);
 const baselineBody=(qty,date='2026-10-01T10:00',omit=false)=>{const matrix=[['料号','型号','规格','单位','数量'],['0001010123','电容0402','10nF/50V','PCS',qty],...(!omit?[['OTHER','OTHER','SOT23','PCS',25]]:[])];const file=Buffer.from(matrix.map(row=>row.join(',')).join('\n'));const sheet=readSubcontractWorkbook(file)[0];return {mode:'full-replacement',confirmFullReplacement:true,factoryId:f.id,matrix:subcontractImportMatrix(sheet,4,0),headerRow:0,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},filename:'stock.csv',fileBase64:file.toString('base64'),sheetName:sheet.name,asOf:date,requestKey:randomUUID()};};
 const baseline=b=>stock.confirm({...b,token:stock.preview(b,db).token},1,db);
 baseline(baselineBody(100));installReference(db);
 const target=db.prepare("SELECT id FROM subcontract_materials WHERE factory_code='0001010123'").get().id;
 const body=(no='A',per=140)=>{const matrix=[['型号','规格','Footprint','单用量','位号'],['10nF-50V','','C0402',per,'C1']];return {factoryId:f.id,orderNo:no,orderQuantity:1,filename:'reported-C0402.xlsx',fileBase64:Buffer.from(JSON.stringify(matrix)).toString('base64'),sheetName:'BOM',headerRow:0,matrix,mapping:{model:0,specification:1,package:2,per:3,designator:4},requestKey:randomUUID()};};
 const save=(b,oid=null)=>plan.saveDemand({...b,token:plan.previewDemand(b,db).token},1,oid,db).id;
 const confirm=(oid,matches={})=>{const p=plan.previewAllocation(oid,{matches},db);return plan.confirmAllocation(oid,{matches,token:p.token,requestKey:randomUUID()},1,db);};
 const shipment=(quantity=60,extra={})=>({factoryId:f.id,outboundId:1,actuallySent:true,occurredAt:'2026-10-27T12:00',lines:{1:{quantity:String(quantity)}},requestKey:randomUUID(),...extra});
 const ship=b=>ref.confirmShipment({...b,token:ref.shipmentPreview(b,db).token},1,db);
 const cancel=oid=>plan.cancel(oid,{kind:'order',revision:plan.orderDetail(oid,db).revision},1,db);
 const protectedHash=()=>createHash('sha256').update(JSON.stringify(['materials','inventory','work_orders','wo_stock_locks','outbound_orders','outbound_items'].map(t=>db.prepare(`SELECT * FROM ${t}`).all()))).digest('hex');
 return {db,f,g,target,baselineBody,baseline,body,save,confirm,shipment,ship,cancel,protectedHash};
}
test('reported C0402 / 10nF-50V: full demand creates negative net, other orders see it, shipments fill gap and ERP remains read-only',()=>{
 const x=fixture();try{const before=x.protectedHash(),b=x.body(),p=plan.previewDemand(b,x.db);assert.equal(p.rows[0].package,'C0402');assert.equal(p.rows[0].external.code,'0001010123');assert.equal(p.rows[0].erp.code,'PC0084');assert.equal(p.rows[0].companyAvailable,70);assert.equal(p.rows[0].referenceCurrent,'100');assert.equal(p.rows[0].referenceProjected,'-40');assert.equal(p.rows[0].referenceGap,'40');assert.equal(ref.balance(x.db,x.f.id,x.target),100000000);
 const oid=x.save(b);x.confirm(oid);assert.equal(ref.balance(x.db,x.f.id,x.target),-40000000);assert.equal(plan.previewDemand(x.body('B',10),x.db).rows[0].referenceProjected,'-50');
 x.ship(x.shipment(60));assert.equal(ref.balance(x.db,x.f.id,x.target),20000000);assert.equal(x.protectedHash(),before);assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_allocation_runs').get().n,0);
 }finally{x.db.close();}
});
test('duplicate confirmations, stale previews, edits and cancellation create auditable differences without duplicate deductions',()=>{
 const x=fixture();try{const oid=x.save(x.body('A',60)),p=plan.previewAllocation(oid,{},x.db),request={token:p.token,requestKey:randomUUID()};const a=plan.confirmAllocation(oid,request,1,x.db);assert.equal(plan.confirmAllocation(oid,request,1,x.db).id,a.id);assert.throws(()=>x.confirm(oid),/已经确认/);assert.equal(ref.balance(x.db,x.f.id,x.target),40000000);
 const next={...x.body('A',80),id:oid,revision:plan.orderDetail(oid,x.db).revision};x.save(next,oid);assert.equal(ref.balance(x.db,x.f.id,x.target),40000000,'saving does not release prior confirmation');x.confirm(oid);assert.equal(ref.balance(x.db,x.f.id,x.target),20000000);
 const other=x.save(x.body('B',5)),stale=plan.previewAllocation(other,{},x.db);x.ship(x.shipment(10));assert.throws(()=>plan.confirmAllocation(other,{token:stale.token,requestKey:randomUUID()},1,x.db),/已变化/);
 x.cancel(oid);assert.equal(ref.balance(x.db,x.f.id,x.target),110000000);x.cancel(oid);assert.equal(ref.balance(x.db,x.f.id,x.target),110000000);
 assert.equal(x.db.prepare("SELECT COUNT(*) n FROM subcontract_reference_events WHERE kind='order_cancel'").get().n,1);
 }finally{x.db.close();}
});
test('unmatched or conflicting BOM cannot confirm, duplicated BOM lines share one total demand and one stock change',()=>{
 const x=fixture();try{const b=x.body('A',30);b.matrix.push([...b.matrix[1]]);const oid=x.save(b),p=plan.previewAllocation(oid,{},x.db);assert.equal(p.rows[0].referenceGroupDemand,'60');assert.equal(p.rows[1].referenceProjected,'40');x.confirm(oid);assert.equal(ref.balance(x.db,x.f.id,x.target),40000000);assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_reference_event_lines').get().n,1);
 const bad=x.body('bad');bad.matrix[1][2]='C0603';const badId=x.save(bad);assert.throws(()=>x.confirm(badId),/待匹配|冲突/);assert.equal(ref.balance(x.db,x.f.id,x.target),40000000);
 }finally{x.db.close();}
});
test('shipment idempotency, partial increments, cross-factory double linking, stale token and source quantity guards',()=>{
 const x=fixture();try{const b=x.shipment(40),p=ref.shipmentPreview(b,x.db),r={...b,token:p.token};const first=ref.confirmShipment(r,1,x.db);assert.equal(ref.confirmShipment(r,1,x.db).id,first.id);assert.throws(()=>x.ship(x.shipment(40)),/重复|没有增加/);x.ship(x.shipment(60));assert.equal(ref.balance(x.db,x.f.id,x.target),160000000);assert.throws(()=>x.ship(x.shipment(101)),/不能超过/);
 assert.throws(()=>x.ship({...x.shipment(),factoryId:x.g.id}),/其他工厂|待匹配/);assert.throws(()=>ref.shipmentPreview({...x.shipment(),outboundId:2},x.db),/已确认/);
 x.db.prepare("UPDATE outbound_orders SET status='draft' WHERE id=1").run();assert.throws(()=>x.ship(x.shipment(70)),/已确认/);
 }finally{x.db.close();}
});
test('snapshot unknown coverage blocks, partial coverage and omission reset the baseline; cancel never credits absorbed consumption',()=>{
 const x=fixture();try{const oid=x.save(x.body('A',60));x.confirm(oid);const line=x.db.prepare('SELECT id FROM subcontract_reference_event_lines').get().id;
 const b=x.baselineBody(70,'2026-10-28T10:00',true);assert.ok(stock.preview(b,x.db).errors.some(e=>e.message.includes('待核对')));assert.throws(()=>x.baseline(b),/待核对/);
 b.coverage={[line]:{quantity:'30',reason:'新基准已包含30实际消耗'}};x.baseline(b);assert.equal(ref.balance(x.db,x.f.id,x.target),40000000);assert.equal(x.db.prepare("SELECT quantity_units FROM subcontract_materials WHERE factory_code='OTHER'").get().quantity_units,0);
 x.cancel(oid);assert.equal(ref.balance(x.db,x.f.id,x.target),70000000,'only remaining30 restored');
 const bad=x.baselineBody(0,'2026-10-29T10:00');bad.coverage={[line]:{quantity:'0',reason:'wrong'}};assert.ok(stock.preview(bad,x.db).errors.length,'cannot undo covered facts');
 const valid=x.baselineBody(0,'2026-10-29T10:00');const preview=stock.preview(valid,x.db);valid.coverage=Object.fromEntries(preview.coverage.lines.map(l=>[l.lineId,{quantity:l.total,reason:'全部已包含'}]));x.baseline(valid);assert.equal(ref.balance(x.db,x.f.id,x.target),0);
 assert.equal(x.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.deepEqual(x.db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{x.db.close();}
});
test('immutable history and database coverage/shipment guards reject invalid writes',()=>{
 const x=fixture();try{const oid=x.save(x.body());x.confirm(oid);assert.throws(()=>x.db.exec('UPDATE subcontract_reference_event_lines SET delta_units=0'),/不可改写/);assert.throws(()=>x.db.exec('DELETE FROM subcontract_reference_events'),/不可改写/);assert.equal(ref.decimalUnits(-1),'-0.000001');assert.equal(ref.exactUnits('0.000001'),1);assert.throws(()=>ref.exactUnits('0.0000001'),/六位/);
 }finally{x.db.close();}
});
test('historical shipment requires explicit snapshot decision; included shipment is recorded without duplicate credit',()=>{
 const x=fixture();try{const old=x.shipment(40,{occurredAt:'2026-09-20T12:00'});assert.throws(()=>x.ship(old),/是否已包含/);
 x.ship({...old,snapshotTreatment:'included',coverageReason:'核对基准已包含此前寄料'});assert.equal(ref.balance(x.db,x.f.id,x.target),100000000);
 x.ship(x.shipment(60));assert.equal(ref.balance(x.db,x.f.id,x.target),120000000,'new post-baseline20 added once');
 const none={...x.shipment(70),lines:{1:{skip:true}}};assert.ok(ref.shipmentPreview(none,x.db).rows[0].skipped);assert.throws(()=>x.ship(none),/未选择/);
 }finally{x.db.close();}
});
test('snapshot stale preview, late failures and closed-event line append cannot alter accounting history',()=>{
 const x=fixture();try{const oid=x.save(x.body('A',60));x.confirm(oid);const line=x.db.prepare('SELECT * FROM subcontract_reference_event_lines').get();
 assert.throws(()=>x.db.prepare('INSERT INTO subcontract_reference_event_lines(event_id,factory_id,material_id,delta_units,before_units,after_units,source_json) VALUES(?,?,?,?,?,?,?)').run(line.event_id,x.f.id,x.target,1,0,1,'{}'),/不能追加/);
 const b=x.baselineBody(100,'2026-10-28T10:00');b.coverage={[line.id]:{quantity:'0',reason:'未包含'}};const p=stock.preview(b,x.db);x.ship(x.shipment(10));assert.throws(()=>stock.confirm({...b,token:p.token},1,x.db),/已变化|待核对/);
 const before=JSON.stringify(x.db.prepare('SELECT * FROM subcontract_reference_events').all());x.db.exec("CREATE TRIGGER isolated_fault BEFORE INSERT ON subcontract_reference_event_lines BEGIN SELECT RAISE(ABORT,'isolated fault'); END;");
 const second=x.save(x.body('B',1));assert.throws(()=>x.confirm(second),/isolated fault/);assert.equal(JSON.stringify(x.db.prepare('SELECT * FROM subcontract_reference_events').all()),before);
 }finally{x.db.close();}
});
test('old effective allocations block both new accounting and migration without automatic conversion',async()=>{
 const x=fixture();try{const oid=x.save(x.body('OLD',60)),v=x.db.prepare('SELECT * FROM subcontract_order_revisions WHERE order_id=?').get(oid),line=x.db.prepare('SELECT id FROM subcontract_order_lines WHERE order_id=?').get(oid),bid=x.db.prepare('SELECT MAX(id) id FROM subcontract_documents WHERE factory_id=?').get(x.f.id).id;
 const run=Number(x.db.prepare("INSERT INTO subcontract_allocation_runs(factory_id,order_id,revision_id,baseline_document_id,request_key,payload_hash,status,operator_id) VALUES(?,?,?,?,?,?,'building',1)").run(x.f.id,oid,v.id,bid,randomUUID(),'test-old').lastInsertRowid);
 x.db.prepare('INSERT INTO subcontract_allocation_lines(factory_id,order_id,revision_id,run_id,order_line_id,target_id,demand_units,allocated_units,shortage_units,book_units,other_units,match_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(x.f.id,oid,v.id,run,line.id,x.target,60000000,60000000,0,100000000,0,'{}');x.db.prepare("UPDATE subcontract_allocation_runs SET status='confirmed' WHERE id=?").run(run);
 assert.throws(()=>plan.previewDemand(x.body('NEW'),x.db),/旧有效占用/);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reference-legacy-')),file=path.join(dir,'isolated.db');await backup(x.db,file);
 const result=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/migrate-subcontract-reference.mjs',import.meta.url))],{env:{...process.env,DB_PATH:file},encoding:'utf8'});assert.notEqual(result.status,0);assert.match(result.stderr,/旧有效占用/);
 const copy=new DatabaseSync(file,{readOnly:true});try{assert.equal(copy.prepare('SELECT SUM(allocated_units) n FROM subcontract_valid_allocations').get().n,60000000);assert.equal(copy.prepare('SELECT COUNT(*) n FROM subcontract_reference_events').get().n,0);}finally{copy.close();}
 }finally{x.db.close();}
});
test('snapshot cannot cover a deduction while leaving its prior reversal as a second stock credit',()=>{
 const x=fixture();try{const oid=x.save(x.body('A',60));x.confirm(oid);x.cancel(oid);const rows=x.db.prepare('SELECT id,delta_units FROM subcontract_reference_event_lines ORDER BY id').all(),b=x.baselineBody(40,'2026-10-28T10:00');b.coverage={[rows[0].id]:{quantity:'60',reason:'included'},[rows[1].id]:{quantity:'0',reason:'not included'}};
 assert.ok(stock.preview(b,x.db).errors.some(e=>e.message.includes('冲回覆盖不一致')));assert.throws(()=>x.baseline(b),/冲回覆盖不一致/);assert.equal(ref.balance(x.db,x.f.id,x.target),100000000);
 b.coverage[rows[1].id].quantity='60';x.baseline(b);assert.equal(ref.balance(x.db,x.f.id,x.target),40000000);
 }finally{x.db.close();}
});
test('snapshot omission clears the balance and excludes the material from current stock',()=>{
 const x=fixture();try{
  const oid=x.save(x.body('A',60));x.confirm(oid);
  const omitted=x.baselineBody(100,'2099-10-28T10:00');
  const file=Buffer.from(omitted.matrix.filter(row=>row[0]!=='0001010123').map(row=>row.join(',')).join('\n'));
  omitted.fileBase64=file.toString('base64');
  omitted.matrix=subcontractImportMatrix(readSubcontractWorkbook(file)[0],4,0);
  x.baseline(omitted);
  assert.equal(ref.balance(x.db,x.f.id,x.target),0);
  assert.ok(!stock.inventory({factoryId:x.f.id},x.db).some(row=>row.id===x.target));
 }finally{x.db.close();}
});
