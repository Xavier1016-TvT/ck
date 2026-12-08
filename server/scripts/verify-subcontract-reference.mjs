// Production is opened READ ONLY solely for SQLite Backup API. All writes target a newly created isolated directory.
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import * as planning from '../src/services/subcontractPlanningService.js';
import * as reference from '../src/services/subcontractReferenceService.js';
import * as baseline from '../src/services/subcontractService.js';
const root=path.resolve(fileURLToPath(new URL('../../',import.meta.url))),out=path.join(root,'outputs',`subcontract-reference-verification-${new Date().toISOString().replace(/[:.]/g,'-')}`);
fs.mkdirSync(out,{recursive:false});
const production='C:/韩/仓库/server/data/inventory.db',copy=path.join(out,'isolated.db'),rollback=path.join(out,'rollback-test.db');
const reader=new DatabaseSync(production,{readOnly:true});try{await backup(reader,copy);await backup(reader,rollback);}finally{reader.close();}
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const snapshot=db=>({definitions:db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),tables:Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name})=>{const rows=db.prepare(`SELECT * FROM ${quote(name)}`).all().map(r=>JSON.stringify(r)).sort();return [name,{count:rows.length,hash:createHash('sha256').update(JSON.stringify(rows)).digest('hex')}];}))});
const readSnapshot=file=>{const db=new DatabaseSync(file,{readOnly:true});try{return snapshot(db);}finally{db.close();}};
const before=readSnapshot(copy),beforeRollback=readSnapshot(rollback),script=fileURLToPath(new URL('./migrate-subcontract-reference.mjs',import.meta.url));
function migrate(file,args=[],name='migration'){const r=spawnSync(process.execPath,[script,...args],{cwd:root,env:{...process.env,DB_PATH:file},encoding:'utf8'});fs.writeFileSync(path.join(out,`${name}.log`),r.stdout+r.stderr);return r;}
assert.equal(migrate(copy).status,0);const after=readSnapshot(copy);
for(const [name,value] of Object.entries(before.tables))assert.deepEqual(after.tables[name],value,name);
for(const def of before.definitions)assert.deepEqual(after.definitions.find(r=>r.type===def.type&&r.name===def.name),def,def.name);
assert.equal(Object.keys(after.tables).length-Object.keys(before.tables).length,3);
assert.equal(migrate(copy,[],'repeat').status,0);assert.deepEqual(readSnapshot(copy),after);
assert.notEqual(migrate(rollback,['--test-fail-before-commit'],'rollback').status,0);assert.deepEqual(readSnapshot(rollback),beforeRollback);
const db=new DatabaseSync(copy);db.exec('PRAGMA foreign_keys=ON');const user=db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
const originalOrder=db.prepare('SELECT id,status,current_revision,revision FROM subcontract_reference_orders ORDER BY id').all();
const originalDemandRows=db.prepare('SELECT * FROM subcontract_order_lines ORDER BY id').all();
const factory=db.prepare('SELECT id FROM subcontract_factories ORDER BY id LIMIT 1').get().id;
const oldData=snapshot(db);
const actual=db.prepare("SELECT l.*,v.order_quantity FROM subcontract_order_lines l JOIN subcontract_order_revisions v ON v.id=l.revision_id WHERE l.model='10nF-50V' AND l.package='C0402' ORDER BY l.id LIMIT 1").get();assert.ok(actual,'必须从一致性副本提取真实C0402来源，而非假定用户Footprint');
const sourceRow=[actual.model,actual.specification,actual.package,reference.decimalUnits(actual.per_units),'C1'];
const matrix=[['型号','规格','Footprint','单用量','位号'],sourceRow,[...sourceRow]];
const body={factoryId:factory,orderNo:'ISOLATED-REFERENCE-'+randomUUID(),orderQuantity:actual.order_quantity,matrix,headerRow:0,mapping:{model:0,specification:1,package:2,per:3,designator:4},filename:'C0402-10nF-real-source-duplicated-regression.xlsx',fileBase64:Buffer.from(JSON.stringify(matrix)).toString('base64'),sheetName:'BOM',requestKey:randomUUID()};
const preview=planning.previewDemand(body,db);assert.equal(preview.rows[0].package,'C0402');assert.equal(preview.rows[0].parsed.properties.package,'0402');
const external=preview.rows[0].external.candidates.filter(c=>c.classification==='complete'),erp=preview.rows[0].erp.candidates.filter(c=>c.classification==='complete');assert.equal(external.length,1);assert.equal(erp.length,1);
body.matches=Object.fromEntries(preview.rows.map(r=>[r.source_row,{targetId:external[0].id,erpId:erp[0].id,remember:true,rememberErp:true}]));
const resolved=planning.previewDemand(body,db);const oid=planning.saveDemand({...body,token:resolved.token},user,null,db).id,p=planning.previewAllocation(oid,{},db),m=p.rows[0].external.targetId,beforeQty=reference.balance(db,factory,m),total=actual.demand_units*2;
assert.equal(p.rows[0].referenceGroupDemand,reference.decimalUnits(total));planning.confirmAllocation(oid,{token:p.token,requestKey:randomUUID()},user,db);assert.equal(reference.balance(db,factory,m),beforeQty-total);
planning.cancel(oid,{kind:'order',revision:planning.orderDetail(oid,db).revision},user,db);assert.equal(reference.balance(db,factory,m),beforeQty);
for(const row of originalOrder)assert.deepEqual(db.prepare('SELECT id,status,current_revision,revision FROM subcontract_reference_orders WHERE id=?').get(row.id),row);
assert.deepEqual(db.prepare('SELECT * FROM subcontract_order_lines WHERE id<=? ORDER BY id').all(originalDemandRows.at(-1)?.id||0),originalDemandRows);
const protectedTables=Object.keys(oldData.tables).filter(n=>!['subcontract_reference_orders','subcontract_bom_imports','subcontract_order_revisions','subcontract_order_lines','subcontract_bom_mappings','subcontract_audit_logs','subcontract_reference_events','subcontract_reference_event_lines','subcontract_reference_snapshot_coverage'].includes(n)&&n!=='sqlite_sequence');
const tested=snapshot(db);for(const name of protectedTables)assert.deepEqual(tested.tables[name],oldData.tables[name],name);
// Exercise shipment and snapshot on a new isolated factory using an existing formal source READ ONLY.
const protectedExisting=['subcontract_factories','subcontract_materials','subcontract_documents','subcontract_document_lines','subcontract_mappings'];
const originalRows=Object.fromEntries(protectedExisting.map(t=>[t,db.prepare(`SELECT * FROM ${t} ORDER BY id`).all()]));
const source=db.prepare(`SELECT i.id item_id,i.quantity,o.id outbound_id,m.* FROM outbound_items i JOIN outbound_orders o ON o.id=i.outbound_order_id JOIN materials m ON m.id=i.material_id
 WHERE o.status='confirmed' AND o.outbound_type!='scrap' AND o.correction_type IS NULL AND o.ref_inbound_order_id IS NULL AND o.ref_outbound_order_id IS NULL
 AND COALESCE(m.manufacturer,'')='' AND m.unit='PCS' AND m.package='0402' AND m.spec LIKE '%10nF/50V%'
 AND NOT EXISTS(SELECT 1 FROM outbound_orders c WHERE c.ref_outbound_order_id=o.id AND c.status='confirmed')
 AND NOT EXISTS(SELECT 1 FROM inbound_orders c WHERE c.ref_outbound_order_id=o.id AND c.status='confirmed') LIMIT 1`).get();
assert.ok(source,'一致性副本需要普通已确认0402寄料来源用于只读关联测试');
const tf=baseline.saveFactory({name:'ISOLATED-REFERENCE-FLOW-'+randomUUID()},user,null,db).id;
const stockBody=(qty,date)=>{const matrix=[['料号','型号','规格','单位','数量'],['ISOLATED-C0402',source.mpn||source.spec,source.mpn?source.spec+' '+source.package:source.package,'PCS',qty]];return {factoryId:tf,matrix,headerRow:0,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},filename:'isolated-stock.xlsx',fileBase64:Buffer.from(JSON.stringify(matrix)).toString('base64'),sheetName:'库存',asOf:date,requestKey:randomUUID()};};
let sb=stockBody(100,'2026-10-01T10:00');baseline.confirm({...sb,token:baseline.preview(sb,db).token},user,db);
const sendQty=reference.exactUnits(String(source.quantity))>=60000000?'60':String(source.quantity);
const shipping={factoryId:tf,outboundId:source.outbound_id,actuallySent:true,occurredAt:'2026-10-27T12:00',lines:Object.fromEntries(db.prepare('SELECT id FROM outbound_items WHERE outbound_order_id=?').all(source.outbound_id).map(r=>[r.id,r.id===source.item_id?{quantity:sendQty}:{skip:true}])),requestKey:randomUUID()};
const sp=reference.shipmentPreview(shipping,db);assert.deepEqual(sp.errors,[]);const sr=reference.confirmShipment({...shipping,token:sp.token},user,db);assert.equal(reference.confirmShipment({...shipping,token:sp.token},user,db).id,sr.id);
sb=stockBody(75,'2026-10-28T10:00');const unknown=baseline.preview(sb,db);assert.ok(unknown.errors.length);sb.coverage=Object.fromEntries(unknown.coverage.lines.map(l=>[l.lineId,{quantity:l.total,reason:'隔离测试核对快照已包含寄料'}]));baseline.confirm({...sb,token:baseline.preview(sb,db).token},user,db);
const tm=db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=?').get(tf).id;assert.equal(reference.balance(db,tf,tm),75000000);
for(const [name,rows] of Object.entries(originalRows))assert.deepEqual(db.prepare(`SELECT * FROM ${name} WHERE id<=? ORDER BY id`).all(rows.at(-1)?.id||0),rows,name+' original rows');
const finalData=snapshot(db);for(const name of Object.keys(before.tables).filter(n=>!n.startsWith('subcontract_')&&n!=='sqlite_sequence'))assert.deepEqual(finalData.tables[name],before.tables[name],name);
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
const results={isolatedDatabase:copy,rollbackDatabase:rollback,originalTables:Object.keys(before.tables).length,newTables:3,originalSchemaAndDataUnchangedAfterMigration:true,idempotentMigration:true,rollbackVerified:true,originalOrders:originalOrder,originalDemandCount:originalDemandRows.length,originalDemandsUnchanged:true,realC0402:{originalOrderId:actual.order_id,originalSourceRow:actual.source_row,raw:preview.rows[0].package,normalized:preview.rows[0].parsed.properties.package,externalStatus:preview.rows[0].external.status,erpStatus:preview.rows[0].erp.status,reason:'真实档案同时有普通规格与10%精度候选，首次核对后复用映射；不自动批准替代',confirmedExternal:p.rows[0].external,confirmedErp:p.rows[0].erp,mergedDemand:reference.decimalUnits(total),companyAvailable:p.rows[0].companyAvailable},shipmentAndSnapshotOnIsolatedFactory:true,originalBaselineRowsUnchanged:true,protectedBusinessTablesUnchanged:true,integrity:'ok',productionWrites:false};
db.close();fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({output:out,...results},null,2));
