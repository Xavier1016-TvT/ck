import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {checkCorrespondence,sourceKey,dualMatch,matchContext} from '../src/services/subcontractComparisonMatching.js';
import {installComparison} from '../src/db/subcontractComparisonSchema.js';
import {installSubcontract} from '../src/db/subcontractSchema.js';
import {installPlanning} from '../src/db/subcontractPlanningSchema.js';
import {installReference} from '../src/db/subcontractReferenceSchema.js';
import * as stock from '../src/services/subcontractService.js';
import * as comparison from '../src/services/subcontractComparisonService.js';
import * as reference from '../src/services/subcontractReferenceService.js';
import {engine} from '../src/services/subcontractComparisonMatching.js';
import {randomUUID} from 'node:crypto';
function fixture(){
 process.env.SUBCONTRACT_MODE='comparison';const db=new DatabaseSync(':memory:');db.exec(`PRAGMA foreign_keys=ON; CREATE TABLE users(id INTEGER PRIMARY KEY); INSERT INTO users VALUES(1);
 CREATE TABLE materials(id INTEGER PRIMARY KEY,material_code TEXT,material_name TEXT,spec TEXT,package TEXT,manufacturer TEXT,unit TEXT,status INTEGER,mpn TEXT,correction_revision INTEGER DEFAULT 0);INSERT INTO materials VALUES(1,'ERP1','电容','10nF/50V','0402','','PCS',1,NULL,0);
 CREATE TABLE inventory(id INTEGER PRIMARY KEY,material_id INTEGER,quantity REAL);INSERT INTO inventory VALUES(1,1,100);
 CREATE TABLE work_orders(id INTEGER PRIMARY KEY,status TEXT,flow_status TEXT);INSERT INTO work_orders VALUES(1,'confirmed','active');CREATE TABLE wo_stock_locks(id INTEGER PRIMARY KEY,work_order_id INTEGER,material_id INTEGER,qty REAL);INSERT INTO wo_stock_locks VALUES(1,1,1,30);
 CREATE TABLE outbound_orders(id INTEGER PRIMARY KEY,order_no TEXT,status TEXT,outbound_type TEXT,department TEXT,express_no TEXT,confirmed_at TEXT,ref_inbound_order_id INTEGER,ref_outbound_order_id INTEGER,correction_type TEXT);INSERT INTO outbound_orders VALUES(1,'OUT1','confirmed','other','厂一','','2026-10-28',NULL,NULL,NULL);
 CREATE TABLE outbound_items(id INTEGER PRIMARY KEY,outbound_order_id INTEGER,material_id INTEGER,quantity REAL);INSERT INTO outbound_items VALUES(1,1,1,60);`);
 installSubcontract(db);installPlanning(db);installReference(db);installComparison(db);
 const f=stock.saveFactory({name:'厂一'},1,null,db);const b={factoryId:f.id,matrix:[['编码','型号','规格','单位','数量'],['0001','电容0402','10nF/50V','PCS','100']],headerRow:0,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},filename:'基准.xlsx',fileBase64:Buffer.from('stock').toString('base64'),sheetName:'库存',asOf:'2026-10-01T10:00',requestKey:randomUUID()};stock.confirm({...b,token:stock.preview(b,db).token},1,db);
 const target=db.prepare('SELECT id FROM subcontract_materials').get().id;
 const body=(no='A',per=140)=>({factoryId:f.id,orderNo:no,orderQuantity:1,matrix:[['型号','封装','单用量'],['10nF-50V','C0402',per]],headerRow:0,mapping:{model:0,package:1,per:2},filename:'BOM.xlsx',fileBase64:Buffer.from('bom').toString('base64'),sheetName:'BOM',requestKey:randomUUID()});
 const protectedData=()=>JSON.stringify(['materials','inventory','wo_stock_locks','work_orders','outbound_orders','outbound_items'].map(n=>db.prepare(`SELECT * FROM ${n}`).all()));return {db,f,target,body,protectedData};
}

test('shared matching permits independent manual choices and partial orders; original BOM designators determine demand',()=>{
 const x=fixture();x.db.exec('CREATE TABLE material_aliases(id INTEGER PRIMARY KEY,alias_key TEXT,bom_name TEXT,bom_spec TEXT,bom_brand TEXT,bom_package TEXT,material_id INTEGER)');try{const {db}=x,before=x.protectedData(),b={...x.body('PARTIAL'),orderQuantity:5,matrix:[['型号','封装','单用量','位号','备注'],['10nF-50V','C_0402_ShortPads',9,'C1,C2','原始备注'],['NO-SUCH-MATERIAL','Unknown',3,'','无编码保留'],['NC','',1,'','不贴']],mapping:{model:0,package:1,per:2,designator:3,remark:4}};
 const p=comparison.preview(b,db);assert.deepEqual(p.errors,[]);assert.equal(p.rows[0].per_units,2000000);assert.equal(p.rows[0].demand_units,10000000);assert.equal(p.rows[1].external.targetId,null);
 const matches={2:{targetId:x.target,erpId:null},3:{targetId:null,erpId:1}},picked=comparison.preview({...b,matches},db);assert.equal(picked.rows[0].erp.targetId,null);assert.equal(picked.rows[1].erp.targetId,1);assert.equal(picked.rows[1].companyAvailable,70);assert.equal(picked.rows[1].external.targetId,null);
 const id=comparison.save({...b,matches,token:picked.token,correspondenceToken:picked.correspondenceToken},1,null,db).id;
 assert.equal(comparison.detail(id,db).lines.length,3);const preview=comparison.previewOrder(id,{},db);assert.deepEqual(preview.errors,[]);assert.equal(preview.rows[0].erp.targetId,null,'saved single-sided selection remains missing');assert.equal(preview.rows[1].external.targetId,null);
 const request={token:preview.token,requestKey:randomUUID()};comparison.confirmOrder(id,request,1,db);assert.equal(comparison.confirmOrder(id,request,1,db).replayed,true);assert.equal(reference.balance(db,x.f.id,x.target),90000000);assert.equal(db.prepare('SELECT count(*) n FROM subcontract_reference_event_lines').get().n,1);assert.equal(x.protectedData(),before);
 const empty={...x.body('UNMATCHED-ONLY'),matrix:[['型号','封装','单用量'],['UNRECORDED-MATERIAL','UNKNOWN',1]]},ep=comparison.preview(empty,db),eid=comparison.save({...empty,token:ep.token},1,null,db).id,eplan=comparison.previewOrder(eid,{},db);
 assert.deepEqual(eplan.errors,[]);comparison.confirmOrder(eid,{token:eplan.token,requestKey:randomUUID()},1,db);assert.equal(db.prepare('SELECT count(*) n FROM subcontract_reference_event_lines').get().n,1,'fully unmatched order never deducts inventory');
 const oneSide={...x.body('ONE-SIDE'),matches:{2:{erpId:1}}},op=comparison.preview(oneSide,db),osid=comparison.save({...oneSide,token:op.token,correspondenceToken:op.correspondenceToken},1,null,db).id;
 assert.equal(comparison.previewOrder(osid,{},db).rows[0].external.targetId,x.target,'saved ERP-only edit must not invalidate the unchanged external relation');
 const tiny=comparison.preview(x.body('SIX-DECIMAL',0.000001),db);assert.deepEqual(tiny.errors,[]);assert.equal(tiny.rows[0].demand_units,1,'original numeric parser must preserve six-decimal quantities without scientific-notation rejection');
 }finally{x.db.close();delete process.env.SUBCONTRACT_MODE;}
});
test('new engine alone: inventory, independent memory, stale archives, once-only orders/shipments and auditable edits',()=>{
 const x=fixture();try{const {db}=x,before=x.protectedData(),b=x.body(),p=comparison.preview(b,db);assert.equal(p.rows[0].external.targetId,x.target);assert.equal(p.rows[0].companyAvailable,70);assert.equal(p.rows[0].referenceProjected,'-40');
 const pick={targetId:x.target,verified:true,targetFingerprint:p.rows[0].external.fingerprint,erpId:1,erpVerified:true,erpFingerprint:p.rows[0].erp.fingerprint};const reviewed=comparison.preview({...b,matches:{2:pick}},db);
 const map={...b,matches:{2:pick},token:reviewed.token,correspondenceToken:reviewed.correspondenceToken,mappingRequestKey:randomUUID()};comparison.saveMappings(map,1,db);assert.equal(comparison.saveMappings(map,1,db).replayed,true);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM subcontract_reference_orders').get().n,0,'mapping can save without creating an order');assert.equal(comparison.preview(x.body('B'),db).rows[0].external.status,'remembered');
 db.prepare("UPDATE materials SET package='0603' WHERE id=1").run();const changed=comparison.preview(x.body('C'),db);assert.equal(changed.rows[0].erp.targetId,null);assert.equal(changed.rows[0].companyAvailable,70);assert.throws(()=>comparison.saveMappings({...map,mappingRequestKey:randomUUID()},1,db),/变化|冲突/);db.prepare("UPDATE materials SET package='0402' WHERE id=1").run();
 const fresh=comparison.preview(b,db),oid=comparison.save({...b,token:fresh.token},1,null,db).id;const planned=comparison.previewOrder(oid,{},db),request={token:planned.token,requestKey:randomUUID()};comparison.confirmOrder(oid,request,1,db);assert.equal(reference.balance(db,x.f.id,x.target),-40000000);assert.equal(comparison.confirmOrder(oid,request,1,db).replayed,true);assert.throws(()=>comparison.confirmOrder(oid,{token:comparison.previewOrder(oid,{},db).token,requestKey:randomUUID()},1,db),/已经确认/);
 const ship={factoryId:x.f.id,outboundId:1,occurredAt:'2026-10-28T12:00',actuallySent:true,lines:{},requestKey:randomUUID()},sp=comparison.shipmentPreview(ship,db);assert.deepEqual(sp.errors,[]);const sr={...ship,token:sp.token};comparison.confirmShipment(sr,1,db);assert.equal(reference.balance(db,x.f.id,x.target),20000000);assert.equal(comparison.confirmShipment(sr,1,db).replayed,true);assert.throws(()=>comparison.confirmShipment({...sr,requestKey:randomUUID()},1,db),/重复|变化|已关联/);
 const detail=comparison.detail(oid,db),edit={...x.body('A',100),id:oid,revision:detail.revision},ep=comparison.preview(edit,db);comparison.save({...edit,token:ep.token},1,oid,db);const adjust=comparison.previewOrder(oid,{},db);comparison.confirmOrder(oid,{token:adjust.token,requestKey:randomUUID()},1,db);assert.equal(reference.balance(db,x.f.id,x.target),60000000);
 const latest=comparison.detail(oid,db);comparison.cancelOrder(oid,{revision:latest.revision,requestKey:randomUUID()},1,db);assert.equal(reference.balance(db,x.f.id,x.target),160000000);assert.equal(x.protectedData(),before);assert.equal(db.prepare('SELECT COUNT(*) n FROM subcontract_allocation_runs').get().n,0);
 }finally{x.db.close();delete process.env.SUBCONTRACT_MODE;}
});
test('raw descriptions are not inferred MPNs; only explicit incompatible facts block',()=>{
 assert.deepEqual(checkCorrespondence({model:'47uF-35V固态电容UMU1V470M0604UXU',unit:'PCS'},{model:'固态电容47uF-35V',specification:'UMU1V470M0604UXU',unit:'PCS'}).conflicts,[]);
 assert.ok(checkCorrespondence({model:'47uF-35V固态电容UMU1V470M0604UXU',unit:'PCS'},{model:'47UF/35V UMV1V470MD604UXU 黑金',unit:'PCS'}).conflicts.length,'raw explicit identifiers cannot be approved as substitutes; category/brand words are not models');
 assert.deepEqual(checkCorrespondence({model:'LED Blue',package:'LED_0402_1005Metric',unit:'PCS'},{model:'发光管0402',specification:'LEDB',unit:'PCS'}).conflicts,[]);
 const cap={model:'10nF-50V',package:'C0402',unit:'PCS'};
 for(const m of ['10nF/50V','10NF\\50v','10NF / 50v'])assert.equal(checkCorrespondence(cap,{...cap,model:m}).safe,true);
 for(const patch of [{model:'10nF/25V'},{model:'100nF/50V'},{package:'0603'},{model:'10nF/50V 10%',specification:'5%'}])assert.ok(checkCorrespondence(cap,{...cap,...patch}).conflicts.length);
 assert.ok(checkCorrespondence({model:'CH32V203F8U6',package:'QFN20'},{model:'CH32V203F6U6',package:'QFN20'}).conflicts.length);
 assert.deepEqual(checkCorrespondence({model:'MAX15462AATA+T',package:'DFN8',unit:'PCS'},{model:'MAX15462AATA',package:'DFN8',unit:'PCS'}).conflicts,[]);
 assert.ok(checkCorrespondence({model:'CH32V203F8U6',package:'QFN-20_L3.0'},{model:'CH32V203F8U6',package:'QFN-20_L4.0'}).conflicts.length);
 assert.ok(checkCorrespondence({model:'1K',package:'R0201'},{model:'AT32F421K8U7',package:'QFN-32'}).conflicts.length,'known incompatible package namespaces cannot be approved');
 assert.notEqual(sourceKey({model:'ABC',unit:'PCS'}),sourceKey({model:'ABD',unit:'PCS'}));
 assert.equal(sourceKey({model:'ABC',unit:'PCS',orderNo:'A',demand:10}),sourceKey({model:'ABC',unit:'PCS',orderNo:'B',demand:20}));
});
test('mapping schema enforces independent destinations, factory isolation and unique source',()=>{
 const db=new DatabaseSync(':memory:');try{db.exec('PRAGMA foreign_keys=ON; CREATE TABLE subcontract_factories(id INTEGER PRIMARY KEY); CREATE TABLE users(id INTEGER PRIMARY KEY); CREATE TABLE materials(id INTEGER PRIMARY KEY); CREATE TABLE subcontract_materials(id INTEGER, factory_id INTEGER, UNIQUE(id,factory_id)); INSERT INTO subcontract_factories VALUES(1),(2); INSERT INTO users VALUES(1); INSERT INTO materials VALUES(1); INSERT INTO subcontract_materials VALUES(1,1);');installComparison(db);
 const insert=db.prepare('INSERT INTO subcontract_comparison_mappings(factory_id,source_key,source_json,external_material_id,external_fingerprint,erp_material_id,erp_fingerprint,confirmed_by) VALUES(?,?,?,?,?,?,?,1)');
 insert.run(1,'ERP-only','{}',null,null,1,'fp');insert.run(1,'external-only','{}',1,'fp',null,null);
 assert.throws(()=>insert.run(1,'none','{}',null,null,null,null));assert.throws(()=>insert.run(2,'wrong-factory','{}',1,'fp',null,null));assert.throws(()=>insert.run(1,'ERP-only','{}',null,null,1,'fp'));
 }finally{db.close();}
});
test('generic BOM codes are looked up in each archive; installing new mode cannot revive old writes',()=>{
 const x=fixture();try{const b=x.body('coded',1);b.matrix[0].push('物料编码');b.matrix[1].push('0001');b.mapping.bom_code=3;const p=comparison.preview(b,x.db);assert.equal(p.rows[0].external.code,'0001');assert.equal(p.rows[0].external.status,'auto');assert.equal(p.rows[0].erp.code,'ERP1');
  delete process.env.SUBCONTRACT_MODE;assert.equal(comparison.comparisonMode(x.db),true,'new table latches the new backend mode');process.env.SUBCONTRACT_COMPARISON_READ_ONLY='1';assert.equal(comparison.capability(x.db).enabled,false);assert.throws(()=>comparison.save({...b,token:p.token},1,null,x.db),/只读/);
 }finally{delete process.env.SUBCONTRACT_COMPARISON_READ_ONLY;delete process.env.SUBCONTRACT_MODE;x.db.close();}
});
test('shipment checks the actual factory marker and old official source dates require snapshot coverage',()=>{
 const x=fixture();try{const {db}=x;db.prepare("UPDATE outbound_orders SET confirmed_at='2026-09-30' WHERE id=1").run();const b={factoryId:x.f.id,outboundId:1,actuallySent:true,occurredAt:'2026-10-28T12:00',lines:{},requestKey:randomUUID()};const p=comparison.shipmentPreview(b,db);assert.ok(p.errors.some(e=>/快照/.test(e.message)),'new manually entered time cannot silently bypass an older source');assert.equal(p.rows[0].companyAvailable,70);
  const included={...b,snapshotTreatment:'included',coverageReason:'隔离模拟：原快照已包含此寄料'},checked=comparison.shipmentPreview(included,db);assert.deepEqual(checked.errors,[]);assert.equal(checked.rows[0].referenceIncrease,'0');comparison.confirmShipment({...included,token:checked.token},1,db);assert.equal(reference.balance(db,x.f.id,x.target),100000000);
  stock.saveFactory({name:'厂二'},1,null,db);db.prepare("UPDATE outbound_orders SET department='厂二' WHERE id=1").run();assert.throws(()=>comparison.shipmentPreview(b,db),/工厂不同/);assert.throws(()=>comparison.confirmShipment({...b,token:p.token,requestKey:randomUUID()},1,db),/工厂不同/);assert.equal(db.prepare('SELECT COUNT(*) n FROM subcontract_reference_events').get().n,1);
 }finally{delete process.env.SUBCONTRACT_MODE;x.db.close();}
});
