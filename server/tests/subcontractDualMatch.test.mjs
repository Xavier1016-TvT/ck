import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import * as XLSX from '../../web/node_modules/xlsx/xlsx.mjs';
import {installSubcontract} from '../src/db/subcontractSchema.js';
import {installPlanning} from '../src/db/subcontractPlanningSchema.js';
import {parseIdentity,compareIdentity,identityKey,countBomDesignators} from '../src/utils/subcontractBomIdentity.js';
import * as stock from '../src/services/subcontractService.js';
import * as plan from '../src/services/subcontractPlanningService.js';
import {readSubcontractWorkbook,suggestBomMapping,bomMatrix,detectBomHeader} from '../../web/src/utils/subcontractBomImport.js';
import {loadLockMaps} from '../src/services/lockService.js';
import {matchContext,dualMatch} from '../src/services/subcontractBomMatchService.js';
import {buildAliasKey} from '../src/services/bomMatchService.js';

function fixture(){
 const db=new DatabaseSync(':memory:');db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE users(id INTEGER PRIMARY KEY); INSERT INTO users VALUES(1);
 CREATE TABLE materials(id INTEGER PRIMARY KEY,material_code TEXT,material_name TEXT,spec TEXT,package TEXT,manufacturer TEXT,unit TEXT,status INTEGER,mpn TEXT,category TEXT,correction_revision INTEGER DEFAULT 0);
 INSERT INTO materials(id,material_code,material_name,spec,package,manufacturer,unit,status,category) VALUES(1,'ERP-C01','电容','100nF/50V','0603','YAGEO','PCS',1,'电容');
 CREATE TABLE inventory(id INTEGER PRIMARY KEY,material_id INTEGER,quantity REAL); INSERT INTO inventory VALUES(1,1,100);
 CREATE TABLE work_orders(id INTEGER PRIMARY KEY,status TEXT,flow_status TEXT); INSERT INTO work_orders VALUES(1,'confirmed','active'),(2,'closed','closed'),(3,'confirmed','aborted');
 CREATE TABLE wo_stock_locks(id INTEGER PRIMARY KEY,work_order_id INTEGER,material_id INTEGER,qty REAL); INSERT INTO wo_stock_locks VALUES(1,1,1,30),(2,2,1,50),(3,3,1,60);
 CREATE TABLE material_aliases(id INTEGER PRIMARY KEY,alias_key TEXT,hit_count INTEGER); INSERT INTO material_aliases VALUES(1,'sentinel',10);
 CREATE TABLE stock_transactions(id INTEGER PRIMARY KEY,quantity REAL); INSERT INTO stock_transactions VALUES(1,100);`);
 installSubcontract(db);installPlanning(db);
 const f=stock.saveFactory({name:'外协A'},1,null,db),g=stock.saveFactory({name:'外协B'},1,null,db);
 const baseline=(fid,qty=15,date='2026-10-01T10:00')=>{
  const matrix=[['编码','型号','规格','单位','数量'],['000001','电容0603','0.1uF/50V','PCS',qty]];
  const b={factoryId:fid,matrix,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},headerRow:0,filename:'stock.xlsx',sheetName:'库存',asOf:date,fileBase64:Buffer.from(JSON.stringify(matrix)).toString('base64'),requestKey:randomUUID()};
  stock.confirm({...b,token:stock.preview(b,db).token},1,db);
 };
 baseline(f.id);baseline(g.id);
 const target=db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=?').get(f.id).id;
 const body=(no='A',options={})=>{
  const rows=[['BOM标题'],['备注','Total Qty','RefDes','Specification','Model','Unit Qty'],[options.remark||'',options.total??20,options.refs??'C1,C2',options.spec??'0603 100nF/50V',options.model??'电容',options.per??2]];
  if(options.bomCode){rows[1].push('物料编码');rows[2].push(options.bomCode);}
  const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'BOM');const bytes=XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
  const sheet=readSubcontractWorkbook(bytes)[0],headerRow=detectBomHeader(sheet.matrix),mapping=suggestBomMapping(sheet.matrix[headerRow]);
  return {factoryId:f.id,orderNo:no,orderQuantity:10,filename:no+'.xlsx',fileBase64:bytes.toString('base64'),sheetName:'BOM',headerRow,mapping,matrix:bomMatrix(sheet,mapping,headerRow),requestKey:randomUUID()};
 };
 const save=b=>plan.saveDemand({...b,token:plan.previewDemand(b,db).token},1,null,db).id;
 const preview=(id,matches={})=>plan.previewAllocation(id,{matches},db);
 const confirm=(id,matches={})=>{const p=preview(id,matches);return plan.confirmAllocation(id,{matches,token:p.token,requestKey:randomUUID()},1,db);};
 const memories=(id,matches)=>{const p=preview(id,matches);const b={matches,token:p.token,requestKey:randomUUID()};return {result:plan.confirmMatches(id,b,1,db),request:b};};
 const hashFormal=()=>createHash('sha256').update(JSON.stringify(['materials','inventory','work_orders','wo_stock_locks','material_aliases','stock_transactions'].map(t=>db.prepare(`SELECT * FROM ${t}`).all()))).digest('hex');
 return {db,f,g,target,baseline,body,save,preview,confirm,memories,hashFormal};
}

test('safe footprint aliases keep metric/imperial dimensions, suffixes and component kinds distinct',()=>{
 for(const packageName of ['C0201','C_0201','0201','C_0201_0603Metric','0603Metric']){
  const a={model:'10nF-50V',package:packageName,unit:'PCS'};
  assert.equal(compareIdentity(a,{model:'10nF/50V',package:'0201',unit:'PCS'}).safe,true,packageName);
 }
 assert.equal(compareIdentity({model:'1K',package:'R0201',unit:'PCS'},{model:'1K',package:'0201',unit:'PCS'}).safe,true);
 assert.equal(parseIdentity({package:'1005Metric'}).properties.package,'0402');
 assert.notEqual(parseIdentity({package:'0201Metric'}).properties.package,'0201');
 for(const pkg of ['C_0201_1005Metric','C0201_custom','0201Metric','0402'])assert.equal(compareIdentity({model:'10nF-50V',package:pkg,unit:'PCS'},{model:'10nF/50V',package:'0201',unit:'PCS'}).safe,false,pkg);
 assert.ok(parseIdentity({model:'10nF',package:'R0201'}).issues.length);
 assert.equal(parseIdentity({model:'ABC0201X'}).properties.package,undefined);
 assert.ok(compareIdentity({model:'10nF',package:'C0201',unit:'PCS'},{model:'10nF/50V',package:'0201',unit:'PCS'}).missing.includes('耐压(voltage)缺失'));
});

test('separator equivalents preserve passive ratings, tolerance, dielectric and package conflicts',()=>{
 const cap={model:'10nF/50V',package:'C0402',unit:'PCS'};
 for(const model of ['10nF-50V','10nF/50V','10nF\\50V','10NF / 50v','0.01uF / 0.05kV'])assert.equal(compareIdentity({...cap,model},cap).safe,true,model);
 for(const model of ['10nF/25V','100nF/50V','10nF/50V 10%','10nF/50V X7R'])assert.equal(compareIdentity({...cap,model},cap).safe,false,model);
 for(const model of ['4K7/1%/0.125W','4.7kΩ\\1%\\1/8W','4700ohm-1%-1/8W'])assert.equal(compareIdentity({model,package:'R0402',unit:'PCS'},{model:'4.7K 1% 1/8W',package:'0402',unit:'PCS'}).safe,true,model);
 assert.equal(compareIdentity(cap,{...cap,package:'0603'}).safe,false);
});

test('IC category is not an MPN; QFN dimensions remain facts and incomplete suffixes require explicit review',()=>{
 const source={model:'CH32V203F8U6',package:'QFN-20_L3.0-W3.0-P0.40-BL-EP1.7',unit:'PCS'};
 const target={model:'IC   需烧录 （65A专用）',specification:'CH32V203F8U6',unit:'PCS'};
 const compared=compareIdentity(source,target);assert.equal(compared.target.model,'CH32V203F8U6');assert.equal(compared.target.modelField,'specification');assert.deepEqual(compared.conflicts,[]);assert.ok(compared.missing.some(s=>s.includes('烧录')));
 assert.equal(parseIdentity(source).properties.pitch,'400000');assert.equal(parseIdentity(source).properties.exposedPad,'1700000');
 assert.ok(compareIdentity(source,{...source,package:'QFN-20_L4.0-W3.0-P0.40-BL-EP1.7'}).conflicts.some(s=>s.includes('封装长度')));
 assert.ok(compareIdentity(source,{model:'CH32V203F6U6',package:'QFN-20',unit:'PCS'}).conflicts.some(s=>s.includes('CH32V203F6U6')));
 assert.ok(compareIdentity(source,{...target,package:'QFN-32'}).conflicts.some(s=>s.includes('封装')));
 assert.notEqual(identityKey(source),identityKey({...source,package:source.package.replace('BL','OTHER')}));
 const x=fixture();try{
  x.db.exec("INSERT INTO materials(id,material_code,material_name,spec,package,unit,status) VALUES(2,'IC-CH','芯片','CH32V203F8U6','QFN-20','PCS',1)");
  const external=[{...target,id:88,factory_id:x.f.id,factory_code:'MCU',stock_basis:'库存单位'}];
  const context=matchContext(x.db,x.f.id,external);
  const automatic=dualMatch(source,context);assert.equal(automatic.external.status,'review');assert.equal(automatic.erp.status,'review');
  const select={targetId:88,erpId:2};assert.equal(dualMatch(source,context,select).external.targetId,null);assert.equal(dualMatch(source,context,select).erp.targetId,null);
  const choice={...select,verified:true,reason:'核对具体烧录程序与QFN尺寸一致',targetPackage:source.package,erpVerified:true,erpReason:'已核对原厂封装图及物料档案'};
  const manual=dualMatch(source,context,choice);assert.equal(manual.external.targetId,88);assert.equal(manual.erp.targetId,2);assert.ok(manual.external.evidence.reviewedMissing.length);assert.equal(manual.external.evidence.sourceFacts.model,'CH32V203F8U6');
  assert.equal(dualMatch(source,context,{...choice,verified:'true'}).external.targetId,null);
  assert.equal(dualMatch({...source,model:'CH32V203F6U6'},context,choice).external.status,'conflict');
  const externalRow=external[0];
  x.db.prepare('INSERT INTO subcontract_materials(id,factory_id,identity_key,factory_code,model,specification,unit) VALUES(?,?,?,?,?,?,?)').run(88,x.f.id,'code:MCU','MCU',target.model,target.specification,'PCS');
  const fp=createHash('sha256').update(JSON.stringify([externalRow.id,externalRow.factory_id,externalRow.factory_code,externalRow.model,externalRow.specification,externalRow.unit,externalRow.stock_basis])).digest('hex');
  x.db.prepare('INSERT INTO subcontract_bom_mappings(factory_id,source_key,source_json,target_id,target_fingerprint,evidence_json,confirmed_by) VALUES(?,?,?,?,?,?,1)').run(x.f.id,identityKey(source),JSON.stringify(source),88,fp,JSON.stringify({targetPackage:source.package,verified:true,reason:'已核对原厂封装图'}));
  const enriched=matchContext(x.db,x.f.id,external);assert.equal(enriched.externalProfiles.get(88).properties.bodyLength,'3000000','memory enrichment must retain detailed dimensions');
  const changed=dualMatch({...source,package:source.package.replace('L3.0','L4.0')},enriched,{...choice,targetPackage:source.package.replace('L3.0','L4.0')});assert.equal(changed.external.status,'conflict','manual review cannot overwrite known dimensions');
 }finally{x.db.close();}
});

test('synthetic 10nF-50V Footprint case: dual auto match, quantities, candidate-specific conflicts and true ambiguities',()=>{
 const x=fixture();try{
  x.db.prepare("UPDATE materials SET material_code='PC0032',spec='10nF/50V',package='0201',manufacturer=NULL WHERE id=1").run();
  x.db.prepare('UPDATE inventory SET quantity=0').run();
  const matrix=[['编码','型号','规格','单位','数量'],['00001010046','电容0201','10nF/50V','PCS','85877.98'],['RELATED','电容0201 10nF','GRM033R71E103KE14D','PCS',100]];
  const b={factoryId:x.f.id,matrix,headerRow:0,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},asOf:'2026-10-27T10:00',filename:'synthetic-stock.xlsx',sheetName:'库存',fileBase64:Buffer.from(JSON.stringify(matrix)).toString('base64'),requestKey:randomUUID()};
  stock.confirm({...b,token:stock.preview(b,x.db).token},1,x.db);
  const source=x.body('synthetic-not-original',{model:'10nF-50V',spec:'',per:6,total:60,refs:'C1-C6'});source.matrix[1].push('Footprint');source.matrix[2].push('C0201');source.mapping.package=6;
  const p=plan.previewDemand(source,x.db),r=p.rows[0];assert.equal(r.package,'C0201');assert.equal(r.source.raw[6],'C0201');assert.equal(r.demand,'60');assert.equal(r.external.code,'00001010046');assert.equal(r.erp.code,'PC0032');assert.equal(r.referenceAvailable,'85877.98');assert.equal(r.companyAvailable,0);assert.equal(r.shortage,'0');
  const external=x.db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=?').all(x.f.id).map(s=>({...s,stock_basis:'库存单位'}));
  const raw={model:'10nF-50V',package:'C0201',unit:'PCS'};
  x.db.exec("INSERT INTO materials(id,material_code,material_name,spec,package,unit,status) VALUES(2,'LOW','电容','10nF/16V','0201','PCS',1)");
  let match=dualMatch(raw,matchContext(x.db,x.f.id,external));assert.equal(match.erp.code,'PC0032');assert.match(match.erp.candidates.find(c=>c.code==='LOW').reason,/耐压/);assert.equal(match.erp.candidates.find(c=>c.code==='PC0032').reason,'关键属性一致');
  x.db.exec("INSERT INTO materials(id,material_code,material_name,spec,package,unit,status) VALUES(3,'INCOMPLETE','电容','10nF','0201','PCS',1)");
  match=dualMatch(raw,matchContext(x.db,x.f.id,external));assert.equal(match.erp.status,'multiple','same generic identity missing voltage remains genuine ambiguity');
  x.db.exec("UPDATE materials SET spec='10nF/50V' WHERE id=3");assert.equal(dualMatch(raw,matchContext(x.db,x.f.id,external)).erp.status,'multiple','two complete candidates never auto confirm');
  const bad=dualMatch({...raw,package:'0402'},matchContext(x.db,x.f.id,external));assert.equal(bad.erp.status,'conflict');assert.ok(bad.erp.selection);assert.ok(!bad.erp.reason.includes('耐压(voltage)不同'),'summary refers to displayed selection only');
 }finally{x.db.close();}
});

test('unsaved quantity preview subtracts effective occupancy, shares duplicate capacity and never writes; duplicate names cannot overwrite',()=>{
 const x=fixture();try{
  const a=x.save(x.body('A',{per:1}));x.confirm(a);
  const b=x.body('B',{per:1});b.matrix.push([...b.matrix[2]]);
  const snapshot=()=>JSON.stringify(x.db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name})=>[name,x.db.prepare(`SELECT * FROM "${name}"`).all()]));
  const before=snapshot(),p=plan.previewDemand(b,x.db);
  assert.equal(p.rows[0].referenceAvailable,'5');assert.equal(p.rows[0].allocated,'5');assert.equal(p.rows[0].shortage,'5');
  assert.equal(p.rows[1].referenceAvailable,'0');assert.equal(p.rows[1].allocated,'0');assert.equal(p.rows[1].shortage,'10');assert.equal(p.rows[0].companyAvailable,70);
  assert.equal(snapshot(),before);
  const conflict=plan.previewDemand(x.body('C',{spec:'0805 100nF/50V'}),x.db);assert.equal(conflict.rows[0].external.targetId,null);assert.equal(conflict.rows[0].shortage,'20');assert.equal(snapshot(),before);
  const duplicate=x.body('A');assert.throws(()=>x.save(duplicate),/编号已存在/);assert.equal(snapshot(),before);
  const own=plan.previewDemand({...x.body('A',{per:1}),id:a},x.db);assert.equal(own.rows[0].referenceAvailable,'15');
 }finally{x.db.close();}
});

test('draft matching is read-only until saving, then memories save atomically without reserving; conflicts roll back',()=>{
 const x=fixture();try{
  const b=x.body('draft'),choice={targetId:x.target,erpId:1,remember:true,rememberErp:true};b.matches={3:choice};
  const p=plan.previewDemand(b,x.db);assert.equal(p.errors.length,0);assert.equal(p.rows[0].external.status,'manual');
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_bom_mappings').get().n,0);
  const saved=plan.saveDemand({...b,token:p.token},1,null,x.db);assert.equal(plan.saveDemand({...b,token:p.token},1,null,x.db).replayed,true);
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_allocation_runs').get().n,0);
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_bom_mappings').get().n,1);
  assert.equal(plan.previewDemand(x.body('next'),x.db).rows[0].external.status,'remembered');
  assert.equal(plan.orderDetail(saved.id,x.db).history.length,0);
  const bad=x.body('bad',{spec:'0805 100nF/50V'});bad.matches={3:choice};const preview=plan.previewDemand(bad,x.db);assert.ok(preview.errors.length);
  assert.throws(()=>plan.saveDemand({...bad,token:preview.token},1,null,x.db),/不允许替代/);
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_reference_orders').get().n,1);
 }finally{x.db.close();}
});

test('canonical resistance/capacitance, micro symbols, units and package notation; electrical conflicts never become substitutions',()=>{
 const a={model:'电容',specification:'0603 0.1uF/50V',unit:'PCS'},b={model:'电容0603',specification:'100nF/50v',unit:'pieces'};
 assert.equal(compareIdentity(a,b).safe,true);assert.equal(identityKey(a),identityKey(b));
 assert.equal(compareIdentity(a,{...b,specification:'100nF/25V'}).safe,false);
 assert.ok(compareIdentity(a,{...b,package:'0805'}).conflicts.length);
 assert.ok(compareIdentity(a,{...b,specification:'100nF'}).missing.some(v=>v.includes('voltage')));
 assert.equal(compareIdentity({model:'电阻',specification:'0603 4K7 1% 1/10W',unit:'PCS'},{model:'电阻0603',specification:'4.7kΩ 1% 0.1W',unit:'pcs'}).safe,true);
 assert.equal(compareIdentity({model:'电阻',specification:'0603 1000ohm ±1%',unit:'PCS'},{model:'电阻0603',specification:'1K 1%',unit:'PCS'}).safe,true);
 assert.notEqual(parseIdentity({model:'电阻',specification:'1MΩ'}).properties.resistance,parseIdentity({model:'电阻',specification:'1mΩ'}).properties.resistance);
 assert.equal(parseIdentity({model:'电容',specification:'4.7µF 25V'}).properties.capacitance,parseIdentity({model:'电容',specification:'4700nF 25V'}).properties.capacitance);
 assert.equal(parseIdentity({model:'NC7SZ04',package:'SOT23',unit:'PCS'}).model,'NC7SZ04');
 assert.equal(parseIdentity({model:'ABC0603X',package:'0603',unit:'PCS'}).model,'ABC0603X','never strip digits out of an MPN');
 assert.ok(compareIdentity({model:'STM32F103C8T6',package:'LQFP48',unit:'PCS'},{model:'STM32F103CBT6',package:'LQFP48',unit:'PCS'}).conflicts.length);
 assert.deepEqual(countBomDesignators('R1-R3,R3;R5'),{count:4,valid:true});
});

test('real BOM headers without codes, single usage priority, total only crosscheck and DNP anywhere retain source rows',()=>{
 const x=fixture();try{
  const b=x.body('NoCode',{total:999,refs:'C1-C9'}),p=plan.previewDemand(b,x.db);
  assert.equal(b.headerRow,1);assert.equal(b.mapping.factory_code,null);assert.equal(b.mapping.bom_code,null);
  assert.equal(p.errors.length,0);assert.equal(p.rows[0].demand,'20');assert.equal(p.rows[0].per,'2');assert.ok(p.rows[0].source.warnings.length>=2);
  for(const [field,value] of [['remark','DNP'],['remark','不贴'],['model','NC'],['spec','不装']]){const q=plan.previewDemand(x.body('DNP',{[field]:value}),x.db);assert.equal(q.rows.length,1);assert.equal(q.rows[0].demand,'0');assert.equal(q.rows[0].dnp,1);}
  const fallback=x.body('Refs',{per:'',refs:'C1-C3'}),q=plan.previewDemand(fallback,x.db);assert.equal(q.rows[0].per,'3');assert.equal(q.rows[0].demand,'30');
  const fitted=x.body('Fitted');fitted.matrix[1].push('Fitted');fitted.matrix[2].push('No');fitted.mapping.dnp=6;assert.equal(plan.previewDemand(fitted,x.db).rows[0].dnp,1);
  const flag=x.body('Flag');flag.matrix[1].push('DNP');flag.matrix[2].push('1');flag.mapping.dnp=6;assert.equal(plan.previewDemand(flag,x.db).rows[0].dnp,1);
  const nc7=plan.previewDemand(x.body('Normal',{model:'NC7SZ04',spec:'SOT23'}),x.db);assert.equal(nc7.rows[0].dnp,0);
 }finally{x.db.close();}
});

test('independent dual auto match and company soft-lock quantities are read-only; shortage ignores company stock',()=>{
 const x=fixture();try{
  const before=x.hashFormal(),b=x.body(),p=plan.previewDemand(b,x.db);assert.equal(p.rows[0].external.status,'auto');assert.equal(p.rows[0].erp.status,'auto');
  assert.equal(p.rows[0].external.code,'000001');assert.equal(p.rows[0].erp.code,'ERP-C01');assert.equal(p.rows[0].companyAvailable,70);
  const a=x.save(b),r=x.preview(a).rows[0];assert.equal(r.companyBook,100);assert.equal(r.companyLocked,30);assert.equal(r.companyAvailable,70);assert.equal(r.allocated,'15');assert.equal(r.shortage,'5');
  const otherBasis={...x.body('OtherBasis'),defaults:{stock_basis:'可用量',unit:'PCS'}};const separate=plan.previewDemand(otherBasis,x.db).rows[0];assert.equal(separate.erp.status,'auto','ERP identity independent of external stock basis');assert.notEqual(separate.external.status,'auto');
  x.confirm(a);assert.equal(x.hashFormal(),before);assert.equal(x.db.prepare('SELECT quantity_units FROM subcontract_materials WHERE id=?').get(x.target).quantity_units,15000000);
  assert.equal(plan.previewDemand({...b,id:a},x.db).rows[0].referenceAvailable,'15','editing does not count own allocation twice');
  const history=plan.orderDetail(a,x.db).history[0].lines[0].match;assert.equal(history.erp.code,'ERP-C01');assert.equal(history.company.available,70);
  assert.deepEqual(loadLockMaps([],x.db),{book:{},locked:{},available:{}});
 }finally{x.db.close();}
});

test('both memories span orders and different BOMs, survive cancellation, and only matching confirmation creates no occupancy',()=>{
 const x=fixture();try{
  x.db.exec("INSERT INTO materials SELECT 2,'ERP-C02',material_name,spec,package,manufacturer,unit,status,mpn,category,correction_revision FROM materials WHERE id=1");
  const duplicate=stock.inventory({factoryId:x.f.id},x.db)[0];
  x.db.prepare('INSERT INTO subcontract_materials(factory_id,identity_key,factory_code,model,specification,unit,quantity_units) VALUES(?,?,?,?,?,?,?)').run(x.f.id,'code:SECOND','SECOND',duplicate.model,duplicate.specification,duplicate.unit,15000000);
  const a=x.save(x.body('A')),row=x.preview(a).rows[0];assert.equal(row.external.status,'multiple');assert.equal(row.erp.status,'multiple');
  x.db.prepare('UPDATE subcontract_reference_orders SET external_refs_json=? WHERE id=?').run(JSON.stringify({futureProductionRef:{id:123}}),a);
  const m={[row.id]:{targetId:x.target,erpId:1,remember:true,rememberErp:true}};const confirmation=x.memories(a,m);
  assert.equal(plan.confirmMatches(a,confirmation.request,1,x.db).replayed,true);
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_allocation_runs').get().n,0);
  plan.cancel(a,{kind:'order',revision:plan.orderDetail(a,x.db).revision},1,x.db);
  const b=x.body('B',{per:3,spec:'0603 0.1µF/50V',bomCode:'DIFFERENT-BOM-CODE'});const bid=x.save(b),bmatch=x.preview(bid).rows[0];assert.equal(bmatch.external.status,'remembered');assert.equal(bmatch.erp.status,'remembered');assert.equal(bmatch.erp.targetId,1);assert.equal(bmatch.targetId,x.target);
  assert.ok(JSON.parse(x.db.prepare('SELECT external_refs_json FROM subcontract_reference_orders WHERE id=?').get(a).external_refs_json).bomMatchMemoryV2);
  assert.deepEqual(JSON.parse(x.db.prepare('SELECT external_refs_json FROM subcontract_reference_orders WHERE id=?').get(a).external_refs_json).futureProductionRef,{id:123});
  const other={...x.body('Other'),factoryId:x.g.id},otherId=x.save(other);assert.equal(x.preview(otherId).rows[0].erp.status,'multiple','memory scoped to factory');
  x.db.exec("UPDATE materials SET spec='100nF/25V',correction_revision=1 WHERE id=1");assert.equal(x.preview(bid).rows[0].erp.status,'review','changed ERP identity invalidates memory');
 }finally{x.db.close();}
});

test('ERP-only memory works without any external match; selected package/voltage conflicts cannot be overridden',()=>{
 const x=fixture();try{
  x.db.exec("INSERT INTO materials(id,material_code,material_name,spec,package,manufacturer,unit,status) VALUES(2,'IC001','MCU','STM32F103C8T6','LQFP48','ST','PCS',1),(3,'BAD','电容','100nF/25V','0805','YAGEO','PCS',1)");
  const b=x.body('IC',{model:'STM32F103C8T6',spec:'LQFP48'}),id=x.save(b),r=x.preview(id).rows[0];assert.equal(r.external.status,'unmatched');assert.equal(r.erp.targetId,2);
  x.memories(id,{[r.id]:{erpId:2,rememberErp:true}});assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_bom_mappings').get().n,0);
  const id2=x.save(x.body('IC2',{model:'STM32F103C8T6',spec:'LQFP48'}));assert.equal(x.preview(id2).rows[0].erp.status,'remembered');assert.equal(x.preview(id2).rows[0].allocated,'0');
  const cap=x.save(x.body('Cap')),line=x.preview(cap).rows[0];const bad={[line.id]:{erpId:3,erpVerified:true,erpReason:'人工选择'}};assert.ok(x.preview(cap,bad).errors.length);assert.throws(()=>x.memories(cap,bad),/替代/);
 }finally{x.db.close();}
});

test('provisional selection shows stock, zero and the selected identity but cannot reserve or save an unsafe mapping',()=>{
 const x=fixture();try{
  const body=x.body('pending',{spec:'0603 100nF/50V 1%'}),p=plan.previewDemand(body,x.db),r=p.rows[0];
  assert.equal(r.external.status,'review');assert.equal(r.external.targetId,null);assert.equal(r.external.selection.targetId,x.target);assert.equal(r.selectedReferenceCurrent,'15');assert.equal(r.companyAvailable,70);
  body.matches={3:{targetId:x.target,erpId:1}};const selected=plan.previewDemand(body,x.db);assert.match(selected.rows[0].external.reason,/已选择，待核对/);assert.equal(selected.rows[0].referenceCurrent,undefined);assert.equal(selected.rows[0].selectedReferenceCurrent,'15');
  const choices={targetId:x.target,erpId:1,verified:true,reason:'隔离核对缺失精度',erpVerified:true,erpReason:'隔离核对精度一致',remember:true,rememberErp:true};body.matches={3:choices};const checked=plan.previewDemand(body,x.db);assert.deepEqual(checked.errors,[]);assert.equal(checked.rows[0].external.targetId,x.target);assert.equal(checked.rows[0].companyAvailable,70);
  const id=x.save(body),again=x.preview(id);assert.equal(again.rows[0].external.status,'remembered');assert.equal(again.rows[0].erp.status,'remembered');
  x.db.exec('UPDATE inventory SET quantity=30');assert.equal(plan.previewDemand({...body,matches:{3:{targetId:x.target,erpId:1}}},x.db).rows[0].companyAvailable,0,'selected zero stock stays numeric zero');
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM subcontract_allocation_runs').get().n,0);
 }finally{x.db.close();}
});

test('ERP alias memory is read only and candidate discovery never bypasses electrical safety',()=>{
 const x=fixture();try{
  x.db.exec('ALTER TABLE material_aliases ADD COLUMN material_id INTEGER; ALTER TABLE material_aliases ADD COLUMN bom_name TEXT; ALTER TABLE material_aliases ADD COLUMN bom_spec TEXT;');
  const raw={model:'0.1uF/50V',package:'0603',brand:'YAGEO',unit:'PCS'};
  x.db.prepare('UPDATE material_aliases SET alias_key=?,material_id=1,bom_name=?,bom_spec=? WHERE id=1').run(buildAliasKey({bomName:raw.model,bomSpec:raw.model,bomBrand:raw.brand,bomPackage:raw.package}),raw.model,raw.model);
  const before=JSON.stringify(x.db.prepare('SELECT * FROM material_aliases').all());
  const stock=x.db.prepare('SELECT *,\'库存单位\' stock_basis FROM subcontract_materials WHERE factory_id=?').all(x.f.id);
  const result=dualMatch(raw,matchContext(x.db,x.f.id,stock));assert.equal(result.erp.targetId,1);assert.equal(result.erp.candidates.find(c=>c.id===1).searchReason,'别名匹配');
  x.db.exec("UPDATE materials SET spec='100nF/25V' WHERE id=1");const conflict=dualMatch(raw,matchContext(x.db,x.f.id,stock));assert.equal(conflict.erp.targetId,null);assert.ok(conflict.erp.candidates.find(c=>c.id===1).comparison.conflicts.some(s=>s.includes('耐压')));
  assert.equal(JSON.stringify(x.db.prepare('SELECT * FROM material_aliases').all()),before,'preview cannot increment aliases or save new ones');
 }finally{x.db.close();}
});

test('explicit ERP code keeps core priority only after complete safety validation',()=>{
 const x=fixture();try{
  x.db.exec("INSERT INTO materials SELECT 2,'ERP-C02',material_name,spec,package,manufacturer,unit,status,mpn,category,correction_revision FROM materials WHERE id=1");
  const source={model:'100nF/50V',package:'0603',unit:'PCS',bom_code:'ERP-C01'},external=x.db.prepare("SELECT *,'库存单位' stock_basis FROM subcontract_materials WHERE factory_id=?").all(x.f.id);
  const context=matchContext(x.db,x.f.id,external);assert.equal(dualMatch({...source,bom_code:''},context).erp.status,'multiple');assert.equal(dualMatch(source,context).erp.targetId,1);assert.equal(dualMatch({...source,model:'100nF/25V'},context).erp.targetId,null);
 }finally{x.db.close();}
});

test('company stock changes do not invalidate external allocation tokens or reduce shortages; old baseline protections still apply',()=>{
 const x=fixture();try{
  const a=x.save(x.body()),p=x.preview(a);x.db.exec('UPDATE inventory SET quantity=200 WHERE material_id=1');
  assert.doesNotThrow(()=>plan.confirmAllocation(a,{token:p.token,matches:{},requestKey:randomUUID()},1,x.db));assert.equal(plan.orderDetail(a,x.db).history[0].lines[0].shortage,'5');
  const original=plan.orderDetail(a,x.db);x.baseline(x.f.id,3,'2026-10-02T10:00');const d=plan.orderDetail(a,x.db);assert.equal(d.history[0].effective,false);assert.deepEqual(d.revisions,original.revisions);assert.equal(x.preview(a).rows[0].allocated,'3');
 }finally{x.db.close();}
});

test('remarks can supply explicit rating/brand facts; contradictions cannot be ignored and ambiguous notes require review',()=>{
 const a={model:'电容',specification:'0603 0.1uF',remark:'耐压50V 介质X7R 品牌:YAGEO',unit:'PCS'};
 const b={model:'电容0603',specification:'100nF/50V X7R',brand:'YAGEO',unit:'PCS'};
 assert.equal(compareIdentity(a,b).safe,true);
 assert.ok(compareIdentity({...a,remark:'耐压25V 介质X7R 品牌:YAGEO'},b).conflicts.length);
 assert.ok(parseIdentity({...a,brand:'OTHER'}).issues.length);
 assert.ok(compareIdentity({...a,remark:'用于5V系统'},b).missing.length);
 assert.ok(parseIdentity({...a,remark:'可替代其他封装'}).issues.length);
});

test('legacy external memory is normalized read-only and survives a differently written BOM',()=>{
 const x=fixture();try{
  const source={factory_code:'',bom_code:'OLD',model:'电容',specification:'0603 0.1uF/50V',package:'',brand:'',unit:'PCS',stock_basis:'库存单位'};
  const target=x.db.prepare('SELECT * FROM subcontract_materials WHERE id=?').get(x.target);
  const oldKey=createHash('sha256').update(JSON.stringify([source.factory_code,source.bom_code,source.model,source.specification,source.package,source.brand,source.unit,source.stock_basis].map(v=>v.normalize('NFKC').toUpperCase().replace(/\s+/g,' ')))).digest('hex');
  const fp=createHash('sha256').update(JSON.stringify([target.id,target.factory_id,target.factory_code,target.model,target.specification,target.unit,'库存单位'])).digest('hex');
  x.db.prepare('INSERT INTO subcontract_bom_mappings(factory_id,source_key,source_json,target_id,target_fingerprint,evidence_json,confirmed_by) VALUES(?,?,?,?,?,?,1)').run(x.f.id,oldKey,JSON.stringify(source),x.target,fp,JSON.stringify({targetPackage:'0603',targetBrand:'',verified:true,reason:'原有已确认映射'}));
  const before=JSON.stringify(x.db.prepare('SELECT * FROM subcontract_bom_mappings').all());
  const id=x.save(x.body('NEW-FILE',{spec:'0603 100nF/50V'}));assert.equal(x.preview(id).rows[0].external.status,'remembered');x.confirm(id,{});
  assert.equal(JSON.stringify(x.db.prepare('SELECT * FROM subcontract_bom_mappings').all()),before);
 }finally{x.db.close();}
});
