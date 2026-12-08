// Production is read only for Backup API. All mutations and HTTP tests use the new isolated copy.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import * as XLSX from '../../web/node_modules/xlsx/xlsx.mjs';
import {readSubcontractWorkbook,detectBomHeader,suggestBomMapping,bomMatrix} from '../../web/src/utils/subcontractBomImport.js';
import {parseStockImportFile} from '../../web/src/utils/parseStockImport.js';
import {captureSqliteSnapshot,assertStructuredEqual,assertSqliteIntegrity} from './lib/sqliteSnapshotCheck.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url)),baseline=path.resolve(process.argv.find(a=>a.startsWith('--baseline='))?.slice(11)||path.join(root,'outputs/shared-matching-iNGQKY'));
const out=fs.mkdtempSync(path.join(root,'outputs','shared-matching-verification-'));
const copy=path.join(out,'isolated.db'),reader=new DatabaseSync('C:/韩/仓库/server/data/inventory.db',{readOnly:true});
try{reader.exec('PRAGMA query_only=ON');await backup(reader,copy);}finally{reader.close();}
process.env.DB_PATH=copy;process.env.DB_OPEN_EXISTING_ONLY='1';process.env.JWT_SECRET='isolated-shared-matching-'+randomUUID();
const {initDatabase,closeDatabase}=await import('../src/db/index.js'),db=initDatabase();assertSqliteIntegrity(db);
const before=captureSqliteSnapshot(db);
const preserved=Object.fromEntries(['subcontract_reference_orders','subcontract_order_lines','subcontract_documents','subcontract_document_lines'].map(name=>[name,db.prepare(`SELECT * FROM ${name} ORDER BY id`).all()]));
const loadSource=async(source,original)=>import('data:text/javascript;base64,'+Buffer.from(source.replace(/from (['"])(\.[^'"]+)\1/g,(_m,_q,relative)=>`from '${new URL(relative,pathToFileURL(original)).href}'`)).toString('base64'));
const original=await loadSource(fs.readFileSync(path.join(baseline,'bomMatchService.js.before'),'utf8'),path.join(root,'server/src/services/bomMatchService.js'));
const current=await import('../src/services/bomMatchService.js');
for(const relative of ['server/src/services/stockMatchService.js','web/src/pages/boms/BomListPage.jsx','web/src/components/StockImportMatchModal.jsx','web/src/utils/parseStockImport.js'])assert.equal(fs.readFileSync(path.join(root,relative),'utf8'),fs.readFileSync(path.join(baseline,path.basename(relative)+'.before'),'utf8'),relative+' 必须保持原样');
const legacySource=fs.readFileSync(path.join(baseline,'bomMatchService.js.before'),'utf8').replace(/\r\n/g,'\n'),newSource=fs.readFileSync(path.join(root,'server/src/services/bomMatchService.js'),'utf8').replace(/\r\n/g,'\n');
assert.equal(newSource.slice(newSource.indexOf('export function upsertMaterialAlias')),legacySource.slice(legacySource.indexOf('export function upsertMaterialAlias')),'别名保存及BOM确认处理保持逐字一致');
const pageSource=fs.readFileSync(path.join(baseline,'BomListPage.jsx.before'),'utf8');
const helpers=pageSource.slice(pageSource.indexOf('function pick('),pageSource.indexOf('function fileToBase64'));
const parser=await loadSource("import * as XLSX from '../../../node_modules/xlsx/xlsx.mjs';\nimport {isDnpBomLine} from '../../utils/bomDnp.js';\nimport {countDesignators,resolveBomQuantity} from '../../utils/bomDesignator.js';\n"+helpers+'\nexport {parseBomItems,readBomSheetRows};',path.join(root,'web/src/pages/boms/BomListPage.jsx'));
const cases=[];
const files=[['bom','C:/韩/艾博/资料/KissESC/ultraesc_bom_1.5.3整理后.xlsx'],['bom','C:/韩/艾博/资料/FC-30-BT_V1.8F_100V_V1.0/BOM_FC-30-BT_V1.8F_100V_V1.0.xlsx'],['bom','C:/韩/艾博/导入/资料/ultraesc_bom_1.5.3_已匹配编码.xlsx'],['stock','C:/韩/艾博/导入/入库/收货7.14.xlsx'],['stock','C:/韩/艾博/库存/现入库数据.xlsx'],['stock','C:/韩/艾博/导入/入库/PCB库存_2026-07-16_含编码.xlsx']];
for(const [type,file] of files){
 const bytes=fs.readFileSync(file);let items;
 if(type==='bom'){const workbook=XLSX.read(bytes,{type:'buffer'}),rows=parser.readBomSheetRows(workbook.Sheets[workbook.SheetNames[0]]).rows;items=parser.parseBomItems(rows);}
 else items=await parseStockImportFile({arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
 if(!items.length){cases.push({file,type,items:0,skipped:'文件未解析出明细'});continue;}
 const old=type==='bom'?original.previewBomMatch({items}):original.previewStockMatch({items});
 const next=type==='bom'?current.previewBomMatch({items}):current.previewStockMatch({items});
 assertStructuredEqual(next,old,file+' 候选顺序、匹配状态或原因改变');
 cases.push({file,type,items:items.length,identical:true,summary:next.summary});
 fs.writeFileSync(path.join(out,`legacy-${cases.length}.json`),JSON.stringify({file,items,before:old,after:next},null,2));
}
// Nothing in original BOM/stock preview may write aliases or business tables.
assertStructuredEqual(captureSqliteSnapshot(db),before,'原匹配预览必须完全只读');
const plan=await import('../src/services/subcontractPlanningService.js');
const fid=db.prepare("SELECT id FROM subcontract_factories WHERE name='睿思凯'").get().id,user=db.prepare("SELECT * FROM users WHERE role='admin' ORDER BY id LIMIT 1").get();
const bodies=[],external=[];
for(const [,file] of files.slice(0,2)){
 const bytes=fs.readFileSync(file),sheet=readSubcontractWorkbook(bytes)[0],headerRow=detectBomHeader(sheet.matrix),mapping=suggestBomMapping(sheet.matrix[headerRow]);
 const body={factoryId:fid,orderNo:'ISOLATED-'+path.basename(file)+randomUUID(),orderQuantity:30,filename:path.basename(file),fileBase64:bytes.toString('base64'),sheetName:sheet.name,headerRow,mapping,matrix:bomMatrix(sheet,mapping,headerRow),requestKey:randomUUID()};
 const p=plan.previewDemand(body,db);assert.deepEqual(p.errors,[]);bodies.push(body);
 const summary=domain=>Object.fromEntries([...new Set(p.rows.map(r=>r[domain].status))].map(status=>[status,p.rows.filter(r=>r[domain].status===status).length]));
 external.push({file,sha256:createHash('sha256').update(bytes).digest('hex'),summary:{external:summary('external'),erp:summary('erp')},rows:p.rows});
}
const full=external[1].rows,ch=full.find(r=>r.model==='CH32V203F8U6');assert.ok(ch);
const body=bodies[1],one={...body,headerRow:0,matrix:[body.matrix[body.headerRow],body.matrix[ch.source_row-1]],orderNo:'ISOLATED-UI-CH-'+randomUUID(),requestKey:randomUUID()};
const ep=ch.external.candidates.find(c=>c.code==='0001080324'),erp=ch.erp.candidates.find(c=>c.code==='SI-D0025');assert.ok(ep);assert.ok(erp);
one.matches={2:{targetId:ep.id,erpId:erp.id}};
const selected=plan.previewDemand(one,db);assert.equal(selected.rows[0].external.targetId,null);assert.equal(selected.rows[0].external.selection.code,'0001080324');assert.equal(selected.rows[0].selectedReferenceCurrent,'6958');assert.equal(selected.rows[0].companyAvailable,4874);assert.match(selected.rows[0].external.reason,/已选择，待核对/);
const reviewed={targetId:ep.id,erpId:erp.id,verified:true,reason:'隔离测试模拟核对具体烧录程序、尺寸一致；不是生产审批',erpVerified:true,erpReason:'隔离测试模拟核对原厂封装图；不是生产审批',remember:true,rememberErp:true};
const checked=plan.previewDemand({...one,matches:{2:reviewed}},db);assert.deepEqual(checked.errors,[]);assert.equal(checked.rows[0].external.targetId,ep.id);assert.equal(checked.rows[0].referenceCurrent,'6958');
const id=plan.saveDemand({...one,matches:{2:reviewed},token:checked.token},user.id,null,db).id;
const again=plan.previewAllocation(id,{},db);assert.deepEqual(again.errors,[]);assert.equal(again.rows[0].external.status,'remembered');assert.equal(again.rows[0].erp.status,'remembered');
assert.equal(plan.previewDemand({...one,orderNo:'ISOLATED-OTHER-'+randomUUID(),matches:undefined,requestKey:randomUUID()},db).rows[0].external.status,'remembered');
const pendingOrder={...one,matches:undefined,orderNo:'ISOLATED-UI-PENDING-'+randomUUID(),requestKey:randomUUID()};
// Fresh source Footprint prevents reuse of the reviewed source mapping for the UI pending-state case.
pendingOrder.matrix=pendingOrder.matrix.map(row=>[...row]);pendingOrder.matrix[1][pendingOrder.mapping.package]+='_UI_UNRECOGNIZED';
const pend=plan.previewDemand(pendingOrder,db),pendingId=plan.saveDemand({...pendingOrder,token:pend.token},user.id,null,db).id;
const preview=plan.previewAllocation(pendingId,{},db);assert.throws(()=>plan.confirmAllocation(pendingId,{token:preview.token,requestKey:randomUUID()},user.id,db));
const after=captureSqliteSnapshot(db);assertStructuredEqual(after.state.definitions,before.state.definitions);
for(const [name,value] of Object.entries(before.typedTables))if(!name.startsWith('subcontract_')&&name!=='sqlite_sequence')assertStructuredEqual(after.typedTables[name],value,name);
for(const [name,rows] of Object.entries(preserved))assertStructuredEqual(db.prepare(`SELECT * FROM ${name} WHERE id<=? ORDER BY id`).all(rows.at(-1)?.id||0),rows,name+' 历史记录');
for(const name of ['subcontract_reference_events','subcontract_reference_event_lines','subcontract_reference_snapshot_coverage'])assertStructuredEqual(after.state.tables[name],before.state.tables[name],name);
assertSqliteIntegrity(db);
const result={copy,productionWrites:false,migrations:false,legacyCases:cases,external,selected: selected.rows[0],reviewed:checked.rows[0],crossOrderMemory:true,unverifiedCannotConfirm:true,formalTablesUnchanged:true,originalHistoryUnchanged:true,inventoryEventsUnchanged:true,integrity:'ok',uiOrders:{reviewed:id,pending:pendingId}};
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({output:out,copy,legacyCases:cases,external:external.map(r=>({file:r.file,summary:r.summary})),uiOrders:result.uiOrders},null,2));
if(process.argv.includes('--serve')){
 const {createApp}=await import('../src/app.js'),{signToken}=await import('../src/middleware/auth.js');
 const {createServer}=await import('../../web/node_modules/vite/dist/node/index.js'),{default:react}=await import('../../web/node_modules/@vitejs/plugin-react/dist/index.js');
 const api=await new Promise(resolve=>{const s=createApp().listen(0,'127.0.0.1',()=>resolve(s));});
 const web=await createServer({configFile:false,root:path.join(root,'web'),plugins:[react(),{name:'isolated-shared-matching',configureServer(vite){vite.middlewares.use('/__planning_session',(_req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({token:signToken(user)}));});}}],server:{host:'127.0.0.1',port:5194,strictPort:true,proxy:{'/api':`http://127.0.0.1:${api.address().port}`}}});
 try{await web.listen();console.log(JSON.stringify({url:'http://127.0.0.1:5194/tests/subcontractPlanning.html',api:`http://127.0.0.1:${api.address().port}`,copy}));await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});}finally{await web.close();await new Promise(resolve=>api.close(resolve));}
}
const finalSnapshot=captureSqliteSnapshot(db);
for(const [name,value] of Object.entries(before.typedTables))if(!name.startsWith('subcontract_')&&name!=='sqlite_sequence')assertStructuredEqual(finalSnapshot.typedTables[name],value,name+' 页面验收后');
for(const [name,rows] of Object.entries(preserved))assertStructuredEqual(db.prepare(`SELECT * FROM ${name} WHERE id<=? ORDER BY id`).all(rows.at(-1)?.id||0),rows,name+' 页面验收后历史');
for(const name of ['subcontract_reference_events','subcontract_reference_event_lines','subcontract_reference_snapshot_coverage'])assertStructuredEqual(finalSnapshot.state.tables[name],before.state.tables[name],name+' 页面验收后');
assertSqliteIntegrity(db);
fs.writeFileSync(path.join(out,'final-protection-check.json'),JSON.stringify({copy,formalTablesUnchanged:true,originalHistoryUnchanged:true,referenceEventsUnchanged:true,integrity:'ok',foreignKeyViolations:0,productionWrites:false},null,2));
closeDatabase();
