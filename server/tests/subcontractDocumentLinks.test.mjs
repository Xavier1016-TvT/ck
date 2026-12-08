import {readSubcontractWorkbook,subcontractImportMatrix} from '../../web/src/utils/subcontractImport.js';
function fullBaseline(body){
 const file=Buffer.from(body.matrix.map(row=>row.join(',')).join('\n'));
 const sheet=readSubcontractWorkbook(file)[0];
 Object.assign(body,{mode:'full-replacement',confirmFullReplacement:true,filename:'baseline.csv',fileBase64:file.toString('base64'),sheetName:sheet.name,matrix:subcontractImportMatrix(sheet,4,0)});
 return body;
}
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
process.env.DB_PATH=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'document-links-')),'test.db');process.env.DB_OPEN_EXISTING_ONLY='0';process.env.SUBCONTRACT_MODE='comparison';
const {initDatabase,closeDatabase}=await import('../src/db/index.js');
const {installSubcontract}=await import('../src/db/subcontractSchema.js'),{installPlanning}=await import('../src/db/subcontractPlanningSchema.js'),{installReference}=await import('../src/db/subcontractReferenceSchema.js'),{installComparison}=await import('../src/db/subcontractComparisonSchema.js'),{installDocumentLinks}=await import('../src/db/subcontractDocumentLinksSchema.js');
const stock=await import('../src/services/subcontractService.js'),reference=await import('../src/services/subcontractReferenceService.js'),service=await import('../src/services/subcontractComparisonService.js'),inbound=await import('../src/services/inboundService.js'),outbound=await import('../src/services/outboundService.js');
const {captureSqliteSnapshot,assertStructuredEqual,assertSqliteIntegrity}=await import('../scripts/lib/sqliteSnapshotCheck.mjs');

test('partial explicit document links, shared source limits, returns, immutable reversal and snapshot coverage',()=>{
 const db=initDatabase();try{
 installSubcontract(db);installPlanning(db);installReference(db);installComparison(db);for(const name of ['purchase_order_id','purchase_receipt_id'])if(!db.prepare('PRAGMA table_info(inbound_orders)').all().some(c=>c.name===name))db.exec('ALTER TABLE inbound_orders ADD COLUMN '+name+' INTEGER');db.prepare("INSERT INTO users(username,password_hash,display_name,role) VALUES('isolated','unused','隔离测试','admin')").run();const actor=db.prepare("SELECT id FROM users WHERE role='admin'").get().id;
 const mid=Number(db.prepare("INSERT INTO materials(material_code,material_name,spec,package,unit,category) VALUES('LINK-ERP','电阻','1K','0201','PCS','passive')").run().lastInsertRowid);
 const inc=(type,qty,extra={})=>inbound.confirmInbound(inbound.createInbound({inboundType:type,...extra,items:[{materialId:mid,quantity:qty,supplierName:'外协测试A'}]} ,actor).id,actor);
 inc('purchase',1000);const out=outbound.confirmOutbound(outbound.createOutbound({outboundType:'other',department:'外协测试A',items:[{materialId:mid,quantity:20}]} ,actor).id,actor),ret=inc('return',12);
 const factories=['外协测试A','外协测试B'].map(name=>stock.saveFactory({name},actor,null,db));
 const baseline=(f,quantity,asOf='2020-01-01T00:00',coverage)=>{const body={factoryId:f.id,matrix:[['编码','型号','规格','单位','数量'],['EXT','电阻0201','1K','PCS',quantity]],headerRow:0,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},filename:'隔离基准.xlsx',fileBase64:Buffer.from(randomUUID()).toString('base64'),sheetName:'库存',asOf,coverage,requestKey:randomUUID()};fullBaseline(body);return {...body,token:stock.preview(body,db).token};};
 for(const f of factories){const b=baseline(f,100);stock.confirm(b,actor,db);}
 const [a,b]=factories,targets=factories.map(f=>db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=?').get(f.id).id),[ta,tb]=targets;
 // Seed an old-format historical shipment before rebuilding; its ID and data must survive.
 const legacyEvent=Number(db.prepare("INSERT INTO subcontract_reference_events(factory_id,kind,request_key,payload_hash,source_outbound_order_id,occurred_at,operator_id) VALUES(?,'shipment',?,'legacy',?,'2026-01-01',?)").run(a.id,randomUUID(),out.id,actor).lastInsertRowid);
 const legacyLine=Number(db.prepare("INSERT INTO subcontract_reference_event_lines(event_id,factory_id,material_id,delta_units,before_units,after_units,source_outbound_item_id,source_quantity_units,source_json) VALUES(?,?,?,3000000,100000000,103000000,?,20000000,'{}')").run(legacyEvent,a.id,ta,out.items[0].id).lastInsertRowid);db.prepare("UPDATE subcontract_reference_events SET status='confirmed' WHERE id=?").run(legacyEvent);
 const oldRow=db.prepare('SELECT * FROM subcontract_reference_event_lines WHERE id=?').get(legacyLine);
 db.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON; BEGIN IMMEDIATE');installDocumentLinks(db);db.exec('COMMIT; PRAGMA foreign_keys=ON; PRAGMA legacy_alter_table=OFF');
 const rebuilt=db.prepare('SELECT * FROM subcontract_reference_event_lines WHERE id=?').get(legacyLine);for(const key of Object.keys(oldRow))assert.deepEqual(rebuilt[key],oldRow[key]);assertSqliteIntegrity(db);
 const finishedId=Number(db.prepare("INSERT INTO materials(material_code,material_name,unit,category) VALUES('FINISHED-TEST','成品PCBA','PCS','pcba')").run().lastInsertRowid);
 const mixed=inbound.confirmInbound(inbound.createInbound({inboundType:'other',items:[{materialId:mid,quantity:2},{materialId:finishedId,quantity:1}]},actor).id,actor);
 const production=inc('other',1,{warehouseRemark:'生产贴回入库 WO-TEST'});
 const protectedBefore=captureSqliteSnapshot(db);
 const make=(factory,target,type,order,quantity)=>({factoryId:factory.id,type,orderId:order.id,rawReturnConfirmed:true,reason:'隔离测试来源核对',occurredAt:'2026-12-01T12:00',lines:{[order.items[0].id]:{selected:true,targetId:target,quantity:String(quantity)}},requestKey:randomUUID()});
 function confirm(body){const p=service.documentLinkPreview(body,db);assert.deepEqual(p.errors,[]);const request={...body,token:p.token},result=service.confirmDocumentLink(request,actor,db);assert.equal(service.confirmDocumentLink(request,actor,db).replayed,true);return result;}
 const none=service.documentLinkPreview({...make(a,ta,'outbound',out,4),lines:{}},db);assert.ok(none.errors.some(e=>/主动勾选/.test(e.message)));assert.equal(none.rows[0].selected,false);assert.equal(none.rows[0].linkedQuantity,'3');
 assert.deepEqual(service.documentLinkPreview({...make(a,ta,'inbound',ret,1),rawReturnConfirmed:false,reason:''},db).errors,[],'row selection acknowledges raw return; no master switch or long reason');
 assert.throws(()=>service.documentLinkPreview({...make(a,ta,'inbound',ret,1),orderId:production.id},db),/贴回/);
 const mixedPreview=service.documentLinkPreview(make(a,ta,'inbound',mixed,1),db);assert.deepEqual(mixedPreview.errors,[]);assert.equal(mixedPreview.rows[1].blocked,true);assert.equal(mixedPreview.rows[1].selected,false);
 assert.ok(service.documentLinkPreview({...make(a,ta,'inbound',mixed,1),lines:{[mixed.items[1].id]:{selected:true,targetId:ta,quantity:'1'}}},db).errors.some(e=>/成品/.test(e.message)));
 assert.deepEqual(service.documentLinkPreview({...make(b,tb,'outbound',out,1),actualFactoryConfirmed:false},db).errors,[],'document header is not a whole-document factory restriction, nor a master switch');
 const sent=confirm(make(a,ta,'outbound',out,4));assert.equal(reference.balance(db,a.id,ta),107000000);
 const tooMuch=service.documentLinkPreview(make(b,tb,'outbound',out,14),db);assert.ok(tooMuch.errors.some(e=>/超过/.test(e.message)));confirm(make(b,tb,'outbound',out,13));assert.ok(service.documentLinkPreview(make(a,ta,'outbound',out,1),db).errors.some(e=>/超过/.test(e.message)));
 const returned=confirm(make(a,ta,'inbound',ret,5));confirm(make(b,tb,'inbound',ret,1));assert.equal(reference.balance(db,a.id,ta),102000000);assert.ok(service.documentLinkPreview(make(b,tb,'inbound',ret,8),db).errors.some(e=>/超过/.test(e.message)));
 const sentLine=db.prepare('SELECT * FROM subcontract_reference_event_lines WHERE event_id=?').get(sent.id),reverse={factoryId:a.id,lineId:sentLine.id,reason:'误关联，隔离撤销',requestKey:randomUUID()};service.reverseDocumentLink(reverse,actor,db);assert.equal(service.reverseDocumentLink(reverse,actor,db).replayed,true);assert.equal(reference.balance(db,a.id,ta),98000000);assert.throws(()=>service.reverseDocumentLink({...reverse,requestKey:randomUUID()},actor,db),/已经撤销/);
 const sentAgain=confirm(make(a,ta,'outbound',out,4)),againLine=db.prepare('SELECT * FROM subcontract_reference_event_lines WHERE event_id=?').get(sentAgain.id);
 const movements=reference.materialLines(db,a.id,ta),coverage=Object.fromEntries(movements.map(l=>[l.id,{quantity:'0',reason:'隔离核对未包含'}]));coverage[againLine.id]={quantity:'4',reason:'隔离核对已包含'};
 const invalid={...coverage,[sentLine.id]:{quantity:'4',reason:'故意不一致'}};assert.ok(stock.preview(baseline(a,77,'2027-01-01T00:00',invalid),db).errors.some(e=>/成组/.test(e.message)));
 const next=baseline(a,77,'2027-01-01T00:00',coverage);assert.deepEqual(stock.preview(next,db).errors,[]);stock.confirm(next,actor,db);
 const beforeCovered=reference.balance(db,a.id,ta);assert.throws(()=>service.reverseDocumentLink({factoryId:a.id,lineId:againLine.id,reason:'测试',requestKey:randomUUID()},actor,db),/基准包含/);
 service.reverseDocumentLink({factoryId:a.id,lineId:againLine.id,reason:'只撤销未覆盖部分',coveredAcknowledged:true,requestKey:randomUUID()},actor,db);assert.equal(reference.balance(db,a.id,ta),beforeCovered);
 service.reverseDocumentLink({factoryId:a.id,lineId:legacyLine,reason:'撤销历史格式寄料',requestKey:randomUUID()},actor,db);assert.equal(reference.balance(db,a.id,ta),beforeCovered-3000000);
 assert.ok(service.documentLinkHistory(a.id,db).some(l=>l.id===legacyLine&&l.reversal_id));
 const purchased=db.prepare("SELECT id FROM inbound_orders WHERE inbound_type='purchase' LIMIT 1").get();assert.throws(()=>service.documentLinkPreview({...make(a,ta,'inbound',ret,1),orderId:purchased.id},db),/采购/);
 const after=captureSqliteSnapshot(db);for(const [name,record]of Object.entries(protectedBefore.typedTables))if(!name.startsWith('subcontract_')&&name!=='sqlite_sequence')assertStructuredEqual(after.typedTables[name],record,name+'公司业务不得改变');assertSqliteIntegrity(db);
 assert.throws(()=>db.prepare("DELETE FROM subcontract_reference_event_lines WHERE id=?").run(sentLine.id),/不可改写/);
 assert.throws(()=>service.confirmShipment({},actor,db),/旧寄料/);
 assert.equal(db.prepare('SELECT linked_quantity_units FROM subcontract_reference_event_lines WHERE id=?').get(sentLine.id).linked_quantity_units,4000000);
 const returnLine=db.prepare('SELECT id FROM subcontract_reference_event_lines WHERE event_id=?').get(returned.id).id,laterCoverage=Object.fromEntries(reference.materialLines(db,a.id,ta).map(l=>[l.id,{quantity:reference.decimalUnits(l.covered_units),reason:'沿用已核实事实'}]));laterCoverage[returnLine]={quantity:'2',reason:'两件退料已包含于新基准'};
 const later=baseline(a,80,'2028-01-01T00:00',laterCoverage);assert.deepEqual(stock.preview(later,db).errors,[]);stock.confirm(later,actor,db);const beforeReturnReversal=reference.balance(db,a.id,ta);
 service.reverseDocumentLink({factoryId:a.id,lineId:returnLine,reason:'部分覆盖退料撤销',coveredAcknowledged:true,requestKey:randomUUID()},actor,db);assert.equal(reference.balance(db,a.id,ta),beforeReturnReversal+3000000,'only the three uncovered returns are restored');
 const included={...make(a,ta,'outbound',out,1),snapshotTreatment:'included',coverageReason:'隔离核对这件已在基准中'},includedBalance=reference.balance(db,a.id,ta),includedEvent=confirm(included);assert.equal(reference.balance(db,a.id,ta),includedBalance,'already included movement is recorded without counting twice');const includedLine=db.prepare('SELECT id FROM subcontract_reference_event_lines WHERE event_id=?').get(includedEvent.id).id;
 assert.throws(()=>service.reverseDocumentLink({factoryId:a.id,lineId:includedLine,reason:'测试',requestKey:randomUUID()},actor,db),/基准包含/);service.reverseDocumentLink({factoryId:a.id,lineId:includedLine,reason:'撤销已包含记录，不改变基准',coveredAcknowledged:true,requestKey:randomUUID()},actor,db);assert.equal(reference.balance(db,a.id,ta),includedBalance);
 const balanceBeforeOrder=reference.balance(db,a.id,ta),bom={factoryId:a.id,orderNo:'BOM-AFTER-LINK-UPGRADE',orderQuantity:1,matrix:[['外协编码','型号','封装','单用量'],['EXT','1K','0201',1]],headerRow:0,mapping:{factory_code:0,model:1,package:2,per:3},filename:'隔离BOM.xlsx',fileBase64:Buffer.from('bom').toString('base64'),sheetName:'BOM',requestKey:randomUUID()},bp=service.preview(bom,db),oid=service.save({...bom,token:bp.token},actor,null,db).id,op=service.previewOrder(oid,{},db);
 service.confirmOrder(oid,{token:op.token,requestKey:randomUUID()},actor,db);assert.equal(reference.balance(db,a.id,ta),balanceBeforeOrder-1000000);service.cancelOrder(oid,{revision:service.detail(oid,db).revision,requestKey:randomUUID()},actor,db);assert.equal(reference.balance(db,a.id,ta),balanceBeforeOrder,'BOM confirm/cancel behavior is unchanged after upgrade');
 assertStructuredEqual(captureSqliteSnapshot(db).typedTables.inventory,protectedBefore.typedTables.inventory);
 assert.ok(returned.id);
 }finally{closeDatabase();}
});

test('HTTP concurrent cross-factory claims revalidate and replay once; viewers cannot write',async()=>{
 const db=initDatabase();let api;
 try{const actor=db.prepare("SELECT * FROM users WHERE role='admin' LIMIT 1").get(),factories=db.prepare("SELECT * FROM subcontract_factories WHERE name IN ('外协测试A','外协测试B') ORDER BY id").all();
 const mid=Number(db.prepare("INSERT INTO materials(material_code,material_name,spec,package,unit,category) VALUES('CONCURRENT-LINK','电阻','1K','0201','PCS','passive')").run().lastInsertRowid),ins=inbound.createInbound({inboundType:'other',items:[{materialId:mid,quantity:10}]},actor.id);inbound.confirmInbound(ins.id,actor.id);const out=outbound.confirmOutbound(outbound.createOutbound({outboundType:'other',items:[{materialId:mid,quantity:10}]},actor.id).id,actor.id);
 const bodies=factories.map(f=>({factoryId:f.id,type:'outbound',orderId:out.id,occurredAt:'2026-12-01T12:00',snapshotTreatment:'not_included',coverageReason:'隔离并发模拟，未包含于基准',lines:{[out.items[0].id]:{selected:true,targetId:db.prepare("SELECT id FROM subcontract_materials WHERE factory_id=? AND factory_code='EXT'").get(f.id).id,quantity:'7'}},requestKey:randomUUID()})).map(b=>({...b,token:service.documentLinkPreview(b,db).token}));
 const before=captureSqliteSnapshot(db),{createApp}=await import('../src/app.js'),{signToken}=await import('../src/middleware/auth.js');api=await new Promise(resolve=>{const s=createApp().listen(0,'127.0.0.1',()=>resolve(s));});
 const send=(body,role='admin')=>fetch('http://127.0.0.1:'+api.address().port+'/api/subcontract/comparison/document-links/confirm',{method:'POST',headers:{Authorization:'Bearer '+signToken({...actor,role}),'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await send(bodies[0],'viewer')).status,403);
 const results=await Promise.all(bodies.map(b=>send(b)));assert.equal(results.filter(r=>r.status===200).length,1);assert.ok(results.some(r=>[400,409].includes(r.status)));
 const winner=results.findIndex(r=>r.status===200),replayed=await send(bodies[winner]);assert.equal(replayed.status,200);assert.equal((await replayed.json()).data.replayed,true);
 assert.equal(db.prepare('SELECT SUM(linked_quantity_units) n FROM subcontract_reference_event_lines WHERE linked_outbound_item_id=?').get(out.items[0].id).n,7000000);
 const after=captureSqliteSnapshot(db);for(const [name,record]of Object.entries(before.typedTables))if(!name.startsWith('subcontract_')&&name!=='sqlite_sequence')assertStructuredEqual(after.typedTables[name],record,name+'并发关联不能写正式业务');assertSqliteIntegrity(db);
 }finally{if(api)await new Promise(resolve=>api.close(resolve));closeDatabase();}
});

test('simple return coverage: pending reserves quantity without deduction, resolves append-only and permits negative net',()=>{
 const db=initDatabase();try{
 const actor=db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get().id;
 const m1=Number(db.prepare("INSERT INTO materials(material_code,material_name,spec,package,unit,category) VALUES('RETURN-SIMPLE-1','电容','10nF/50V','0402','PCS','passive')").run().lastInsertRowid),m2=Number(db.prepare("INSERT INTO materials(material_code,material_name,spec,package,unit,category) VALUES('RETURN-SIMPLE-2','MOS管','2N7002T','SOT-523','PCS','active')").run().lastInsertRowid);
 const source=inbound.confirmInbound(inbound.createInbound({inboundType:'other',items:[{materialId:m1,quantity:10},{materialId:m2,quantity:3}]},actor).id,actor);
 const factories=['退料简化A','退料简化B'].map(name=>stock.saveFactory({name},actor,null,db));
 function baseline(f,date,coverage){const body={factoryId:f.id,coverage,matrix:[['编码','型号','规格','单位','数量'],['SIMPLE-1','电容类目','10NF-50V','PCS',0],['SIMPLE-2','晶体管','2N7002T','PCS',0]],headerRow:0,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},filename:'隔离退料基准.xlsx',fileBase64:Buffer.from(randomUUID()).toString('base64'),sheetName:'库存',asOf:date,requestKey:randomUUID()};const p=stock.preview(fullBaseline(body),db);assert.deepEqual(p.errors,[]);stock.confirm({...body,token:p.token},actor,db);}
 for(const f of factories)baseline(f,'2030-01-01T00:00');
 const [a,b]=factories,targets=f=>db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=? ORDER BY id').all(f.id).map(r=>r.id),[t1,t2]=targets(a),[bt1,bt2]=targets(b),[i1,i2]=source.items.map(r=>r.id);
 const body=(fid,lines)=>({factoryId:fid,type:'inbound',orderId:source.id,occurredAt:'2029-01-01T12:00',lines,requestKey:randomUUID()});
 const choose=(targetId,quantity,snapshotTreatment)=>({selected:true,targetId,quantity:String(quantity),...(snapshotTreatment?{snapshotTreatment}:{})});
 const apply=body=>{const p=service.documentLinkPreview(body,db);assert.deepEqual(p.errors,[]);const request={...body,token:p.token},r=service.confirmDocumentLink(request,actor,db);assert.equal(service.confirmDocumentLink(request,actor,db).replayed,true);return r;};
 const protectedBefore=captureSqliteSnapshot(db),missing=service.documentLinkPreview(body(a.id,{[i1]:choose(t1,2)}),db);assert.ok(missing.errors.some(e=>/已包含.*未包含.*暂不确定/.test(e.message)));assert.ok(!missing.errors.some(e=>/来源依据|本厂退回/.test(e.message)));
 const mixed=apply(body(a.id,{[i1]:choose(t1,2,'included'),[i2]:choose(t2,3,'pending')}));assert.equal(mixed.pendingCount,1);assert.equal(reference.balance(db,a.id,t1),0);assert.equal(reference.balance(db,a.id,t2),0);
 const pending=service.documentLinkHistory(a.id,db).find(r=>r.pendingCoverage&&!r.reversal_id),pendingOriginal=db.prepare('SELECT * FROM subcontract_reference_event_lines WHERE id=?').get(pending.id);assert.equal(pending.quantity,'3');assert.equal(pending.delta,'0');
 assert.ok(service.documentLinkPreview(body(b.id,{[i2]:choose(bt2,1,'pending')}),db).errors.some(e=>/超过/.test(e.message)),'pending reserves source quantity globally');
 const resolved={factoryId:a.id,lineId:pending.id,treatment:'included',requestKey:randomUUID()};service.resolveDocumentLink(resolved,actor,db);assert.equal(service.resolveDocumentLink(resolved,actor,db).replayed,true);assert.equal(reference.balance(db,a.id,t2),0);assertStructuredEqual(db.prepare('SELECT * FROM subcontract_reference_event_lines WHERE id=?').get(pending.id),pendingOriginal,'pending original is immutable');assert.throws(()=>service.resolveDocumentLink({...resolved,requestKey:randomUUID()},actor,db),/已处理/);
 const settled=service.documentLinkHistory(a.id,db).find(r=>r.resolutionOf===pending.id);assert.equal(settled.coverageMode,'included');assert.ok(service.documentLinkHistory(a.id,db).find(r=>r.id===pending.id).settledBy);
 service.reverseDocumentLink({factoryId:a.id,lineId:settled.id,reason:'隔离撤销已含基准登记',coveredAcknowledged:true,requestKey:randomUUID()},actor,db);
 const auto=service.documentLinkPreview(body(a.id,{[i2]:choose(t2,1)}),db);assert.deepEqual(auto.errors,[]);assert.equal(auto.rows.find(r=>r.sourceItemId===i2).coverageMode,'included');assert.equal(auto.rows.find(r=>r.sourceItemId===i2).coverageAutomatic,true);
 apply(body(a.id,{[i1]:choose(t1,8,'pending')}));const later=service.documentLinkHistory(a.id,db).find(r=>r.pendingCoverage&&!r.reversal_id);
 db.exec(`CREATE TRIGGER isolated_resolution_failure BEFORE INSERT ON subcontract_reference_event_lines WHEN json_extract(NEW.source_json,'$.resolutionOf')=${later.id} BEGIN SELECT RAISE(ABORT,'isolated injected failure'); END`);
 assert.throws(()=>service.resolveDocumentLink({factoryId:a.id,lineId:later.id,treatment:'not_included',requestKey:randomUUID()},actor,db),/isolated injected/);db.exec('DROP TRIGGER isolated_resolution_failure');assert.equal(db.prepare('SELECT count(*) n FROM subcontract_reference_event_lines WHERE reversal_of_line_id=?').get(later.id).n,0,'failed resolution rolls back the release too');assert.ok(service.documentLinkPreview(body(b.id,{[i1]:choose(bt1,1,'pending')}),db).errors.some(e=>/超过/.test(e.message)));
 baseline(a,'2031-01-01T00:00');assert.equal(reference.balance(db,a.id,t1),0);assert.ok(service.documentLinkHistory(a.id,db).find(r=>r.id===later.id).pendingCoverage,'new baseline retains pending history');
 const negative=service.resolveDocumentLink({factoryId:a.id,lineId:later.id,treatment:'not_included',requestKey:randomUUID()},actor,db);assert.equal(reference.balance(db,a.id,t1),-8000000,'zero stock does not block an actual raw return');const negativeLine=db.prepare('SELECT id FROM subcontract_reference_event_lines WHERE event_id=?').get(negative.id);service.reverseDocumentLink({factoryId:a.id,lineId:negativeLine.id,reason:'隔离撤销',requestKey:randomUUID()},actor,db);assert.equal(reference.balance(db,a.id,t1),0);
 const whole=apply(body(b.id,{[i2]:choose(bt2,3,'not_included')})),wholeLine=db.prepare('SELECT id FROM subcontract_reference_event_lines WHERE event_id=?').get(whole.id);baseline(b,'2032-01-01T00:00',{[wholeLine.id]:{quantity:'3',reason:'隔离真实覆盖记录测试'}});service.reverseDocumentLink({factoryId:b.id,lineId:wholeLine.id,reason:'覆盖后撤销只释放来源数量',coveredAcknowledged:true,requestKey:randomUUID()},actor,db);const fromCoverage=service.documentLinkPreview(body(b.id,{[i2]:choose(bt2,1)}),db);assert.deepEqual(fromCoverage.errors,[]);assert.equal(fromCoverage.rows.find(r=>r.sourceItemId===i2).coverageMode,'included');assert.equal(fromCoverage.rows.find(r=>r.sourceItemId===i2).coverageAutomatic,true,'reuse actual snapshot coverage without a new explanation');
 const after=captureSqliteSnapshot(db);for(const [name,record]of Object.entries(protectedBefore.typedTables))if(!name.startsWith('subcontract_')&&name!=='sqlite_sequence')assertStructuredEqual(after.typedTables[name],record,name+'退料只读公司数据');assertSqliteIntegrity(db);
 }finally{closeDatabase();}
});

test('CW0011 manual archive acknowledgement is server-persisted, reusable and invalidated by target changes',()=>{
 const db=initDatabase();try{
 const actor=db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get().id;
 const mid=Number(db.prepare("INSERT INTO materials(material_code,material_name,spec,package,unit,category) VALUES('CW0011','连接器','GH1.25-4P卧贴','SMD,P=1.25mm,卧贴','PCS','connector')").run().lastInsertRowid);
 const returns=[327,2].map(quantity=>inbound.confirmInbound(inbound.createInbound({inboundType:'return',items:[{materialId:mid,quantity}]},actor).id,actor));
 const f=stock.saveFactory({name:'CW0011人工对应隔离厂'},actor,null,db),baseline={factoryId:f.id,matrix:[['编码','型号','规格','单位','数量'],['0001070140','接插件','GH1.25-4P卧式（普通）','PCS',0]],headerRow:0,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},filename:'CW0011隔离库存.xlsx',fileBase64:Buffer.from(randomUUID()).toString('base64'),sheetName:'库存',asOf:'2030-01-01T00:00',requestKey:randomUUID()};fullBaseline(baseline);stock.confirm({...baseline,token:stock.preview(baseline,db).token},actor,db);
 const target=db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=?').get(f.id).id;
 const body={factoryId:f.id,type:'inbound',orderId:returns[0].id,occurredAt:'2029-01-01T12:00',lines:{[returns[0].items[0].id]:{selected:true,targetId:target,quantity:'1',snapshotTreatment:'pending',manualConfirmed:true}},requestKey:randomUUID()},before=captureSqliteSnapshot(db),events=db.prepare('SELECT count(*) n FROM subcontract_reference_events').get().n;
 const p=service.documentLinkPreview(body,db),r=p.rows[0];assert.equal(r.correspondence.confirmed,false,'a client boolean is not a persisted acknowledgement');assert.equal(r.current,'0');assert.deepEqual(p.errors,[],'text differences are reminders, not semantic blockers');
 const request={...body,sourceItemId:r.sourceItemId,correspondenceProof:r.correspondence.proof};assert.throws(()=>service.confirmDocumentCorrespondence({...request,correspondenceProof:'wrong'},actor,db),/已变化/);service.confirmDocumentCorrespondence(request,actor,db);service.confirmDocumentCorrespondence(request,actor,db);
 assert.equal(db.prepare('SELECT count(*) n FROM subcontract_reference_events').get().n,events,'confirming correspondence alone never writes inventory events');assert.equal(reference.balance(db,f.id,target),0);
 const confirmed=service.documentLinkPreview(body,db);assert.equal(confirmed.rows[0].correspondence.confirmed,true);assert.deepEqual(confirmed.errors,[]);assert.equal(db.prepare("SELECT count(*) n FROM subcontract_audit_logs WHERE factory_id=? AND action='comparison_mapping_confirm'").get(f.id).n,1,'repeated row confirmation does not duplicate mapping audit');
 assert.throws(()=>service.confirmDocumentLink({...body,token:p.token},actor,db),/已变化/,'the old preview cannot bypass final validation');const applied=service.confirmDocumentLink({...body,token:confirmed.token},actor,db),line=db.prepare('SELECT source_json FROM subcontract_reference_event_lines WHERE event_id=?').get(applied.id),proof=JSON.parse(line.source_json).correspondence;assert.equal(proof.operatorId,actor);assert.equal(proof.proof,r.correspondence.proof);assert.equal(proof.method,'confirmed_mapping');
 const next={...body,orderId:returns[1].id,lines:{[returns[1].items[0].id]:{selected:true,quantity:'1',snapshotTreatment:'pending'}}},reused=service.documentLinkPreview(next,db);assert.equal(reused.rows[0].external.targetId,target);assert.equal(reused.rows[0].correspondence.confirmed,true,'next official document reuses the same confirmed archives');
 const excessive={...body,lines:{[r.sourceItemId]:{...body.lines[r.sourceItemId],quantity:'328'}},requestKey:randomUUID()},over=service.documentLinkPreview(excessive,db);assert.equal(over.rows[0].correspondence.confirmed,true);assert.ok(over.errors.some(e=>/超过/.test(e.message)));assert.throws(()=>service.confirmDocumentLink({...excessive,token:over.token},actor,db),/超过/);
 db.prepare('UPDATE subcontract_materials SET specification=? WHERE id=?').run('GH1.25-6P卧式',target);const changed=service.documentLinkPreview(body,db);assert.equal(changed.rows[0].correspondence.confirmed,false);assert.throws(()=>service.confirmDocumentCorrespondence(request,actor,db),/已变化/);db.prepare('UPDATE subcontract_materials SET specification=? WHERE id=?').run('GH1.25-4P卧式（普通）',target);
 const other=db.prepare("SELECT factory_id,id FROM subcontract_materials WHERE factory_id!=? LIMIT 1").get(f.id);assert.throws(()=>service.confirmDocumentCorrespondence({...request,lines:{[r.sourceItemId]:{...body.lines[r.sourceItemId],targetId:other.id}}},actor,db),/当前外协厂/);
 const after=captureSqliteSnapshot(db);for(const [name,record]of Object.entries(before.typedTables))if(!name.startsWith('subcontract_')&&name!=='sqlite_sequence')assertStructuredEqual(after.typedTables[name],record,name+'人工对应不可修改正式档案或公司数据');assertSqliteIntegrity(db);
 }finally{closeDatabase();}
});
