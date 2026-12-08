// Reproduce from an already isolated Backup API copy. This script never opens production.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import * as plan from '../src/services/subcontractPlanningService.js';
import {captureSqliteSnapshot,assertStructuredEqual,assertSqliteIntegrity} from './lib/sqliteSnapshotCheck.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const caseDir=path.resolve(process.argv.find(a=>a.startsWith('--case-dir='))?.slice(11)||path.join(root,'outputs/led-suffix-fix-kkBOHl'));
assert.ok(caseDir.startsWith(path.join(root,'outputs')+path.sep),'仅允许已有隔离案例目录');
const out=fs.mkdtempSync(path.join(root,'outputs/led-suffix-verification-')),copy=path.join(out,'isolated.db'),uiCopy=path.join(out,'ui.db');
const reader=new DatabaseSync(path.join(caseDir,'isolated.db'),{readOnly:true});
try{reader.exec('PRAGMA query_only=ON');await backup(reader,copy);await backup(reader,uiCopy);}finally{reader.close();}
const db=new DatabaseSync(copy);db.exec('PRAGMA foreign_keys=ON');
const before=captureSqliteSnapshot(db),old=JSON.parse(fs.readFileSync(path.join(caseDir,'before-preview.json'),'utf8')),input=JSON.parse(fs.readFileSync(path.join(caseDir,'input.json'),'utf8'));
const after=plan.previewDemand(input,db);assert.deepEqual(after.errors,[]);
const view=r=>({sourceRow:r.source_row,model:r.model,package:r.package,demand:r.demand,external:{status:r.external.status,id:r.external.targetId,code:r.external.code},erp:{status:r.erp.status,id:r.erp.targetId,code:r.erp.code},reference:r.referenceCurrent,available:r.companyAvailable});
for(const row of old.rows.filter(r=>![15,16].includes(r.source_row)))assertStructuredEqual(view(after.rows.find(r=>r.source_row===row.source_row)),view(row),'其他物料匹配或数量变化：'+row.source_row);
assertStructuredEqual(captureSqliteSnapshot(db),before,'全表预览必须只读');
const selectedRows=after.rows.filter(r=>[15,16].includes(r.source_row));
const body={...input,headerRow:0,matrix:[input.matrix[input.headerRow],...selectedRows.map(r=>input.matrix[r.source_row-1])],orderNo:'ISOLATED-LED-SUFFIX-'+randomUUID(),requestKey:randomUUID()};
const choices={2:{targetId:1372,erpId:924},3:{targetId:1034,erpId:981}};
const selected=plan.previewDemand({...body,matches:choices},db);
for(const row of selected.rows){assert.equal(row.external.targetId,null);assert.equal(row.erp.targetId,null);assert.equal(row.external.status,'review');assert.equal(row.erp.status,'review');assert.ok(row.selectedReferenceCurrent!==null);assert.equal(typeof row.companyAvailable,'number');}
const generic=Object.fromEntries(Object.entries(choices).map(([k,c])=>[k,{...c,verified:true,reason:'已核对同一物料',erpVerified:true,erpReason:'已核对同一物料'}]));
const genericPreview=plan.previewDemand({...body,matches:generic},db);assert.ok(genericPreview.errors.length);assert.ok(genericPreview.rows.every(r=>!r.external.targetId&&!r.erp.targetId));
const reviewed={
 2:{...choices[2],verified:true,reason:'LED Blue / LEDB，依据：隔离模拟料盘标签和BOM图纸，蓝色、实际型号和光电参数及封装一致；仅验证流程，非生产审批',erpVerified:true,erpReason:'LED Blue / Blue 蓝色，依据：隔离模拟物料档案与图纸，实际型号和光电参数、蓝色及封装一致；仅验证流程，非生产审批',remember:true,rememberErp:true},
 3:{...choices[3],verified:true,reason:'MAX15462AATA+T / MAX15462AATA+，依据：隔离模拟原厂订货说明和图纸，核对后缀为包装差异，电气及封装一致；仅验证流程，非生产审批',erpVerified:true,erpReason:'MAX15462AATA+T / MAX15462AATA，依据：隔离模拟原厂订货说明和图纸，核对后缀为订货包装差异，电气及封装一致；仅验证流程，非生产审批',remember:true,rememberErp:true}
};
const checked=plan.previewDemand({...body,matches:reviewed},db);assert.deepEqual(checked.errors,[]);
for(const row of checked.rows){assert.equal(row.external.status,'manual');assert.equal(row.erp.status,'manual');assert.ok(row.external.evidence.reviewedDifferences.length);assert.ok(row.erp.evidence.reviewedDifferences.length);assert.equal(row.external.targetId,choices[row.source_row].targetId);assert.equal(row.erp.targetId,choices[row.source_row].erpId);assert.equal(typeof row.companyAvailable,'number');}
const user=db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1").get().id;
const pending=plan.previewDemand(body,db),pendingId=plan.saveDemand({...body,token:pending.token},user,null,db).id;
const invalid=plan.previewAllocation(pendingId,{matches:Object.fromEntries(db.prepare('SELECT id,source_row FROM subcontract_order_lines WHERE order_id=?').all(pendingId).map(r=>[r.id,generic[r.source_row]]))},db);assert.ok(invalid.errors.length);
assert.throws(()=>plan.confirmAllocation(pendingId,{matches:{},token:invalid.token,requestKey:randomUUID()},user,db));
const savedBody={...body,orderNo:'ISOLATED-REVIEWED-'+randomUUID(),requestKey:randomUUID(),matches:reviewed};
const good=plan.previewDemand(savedBody,db),oid=plan.saveDemand({...savedBody,token:good.token},user,null,db).id;
const reopened=plan.previewAllocation(oid,{},db);assert.deepEqual(reopened.errors,[]);assert.ok(reopened.rows.every(r=>r.external.status==='remembered'&&r.erp.status==='remembered'));
assert.ok(plan.previewDemand({...body,orderNo:'ISOLATED-OTHER',matches:undefined,requestKey:randomUUID()},db).rows.every(r=>r.external.status==='remembered'&&r.erp.status==='remembered'));
const red=plan.previewDemand({...body,matches:{...reviewed,2:{...reviewed[2],targetId:1374}}},db);assert.equal(red.rows[0].external.status,'conflict');assert.ok(red.rows[0].external.reason.includes('颜色'));
const wrongPins=plan.previewDemand({...body,overrides:{3:{package:'QFN-24'}},matches:reviewed},db);assert.equal(wrongPins.rows[1].erp.status,'conflict');
const wrongVersion=plan.previewDemand({...body,overrides:{3:{remark:'后缀T表示不同器件版本'}},matches:reviewed},db);assert.equal(wrongVersion.rows[1].erp.status,'conflict');
const contradictory=plan.previewDemand({...body,matches:{...reviewed,3:{...reviewed[3],reason:reviewed[3].reason+'；资料说明封装不同',erpReason:reviewed[3].erpReason+'；资料说明电气参数不同'}}},db);assert.equal(contradictory.rows[1].external.status,'conflict');assert.equal(contradictory.rows[1].erp.status,'conflict');
db.exec('SAVEPOINT isolated_remark_conflict');
try{
 db.prepare("UPDATE materials SET remark='原厂资料说明后缀代表不同器件版本' WHERE id=981").run();
 assert.equal(plan.previewDemand({...body,matches:reviewed},db).rows[1].erp.status,'conflict','档案中的明确版本冲突不能被核对勾选绕过');
}finally{db.exec('ROLLBACK TO isolated_remark_conflict; RELEASE isolated_remark_conflict');}
function protect(database){const snapshot=captureSqliteSnapshot(database);assertStructuredEqual(snapshot.state.definitions,before.state.definitions);for(const [name,value] of Object.entries(before.typedTables))if(!name.startsWith('subcontract_')&&name!=='sqlite_sequence'||['subcontract_materials','subcontract_documents','subcontract_document_lines','subcontract_reference_events','subcontract_reference_event_lines','subcontract_reference_snapshot_coverage'].includes(name))assertStructuredEqual(snapshot.typedTables[name],value,name);assertSqliteIntegrity(database);}
protect(db);
const result={output:out,isolatedDatabase:copy,productionWrites:false,migrations:false,otherRowsUnchanged:true,genericAttestationRejected:true,colorConflictRejected:true,pinConflictRejected:true,versionConflictRejected:true,contradictoryEvidenceRejected:true,preConfirmationPreviewValid:true,crossOrderMemory:true,inventoryEventsCreated:0,integrity:'ok',cases:checked.rows.map((r,i)=>({originalRow:[15,16][i],raw:selectedRows[i].source.raw,external:r.external,erp:r.erp,referenceCurrent:r.referenceCurrent,companyAvailable:r.companyAvailable,demand:r.demand,projected:r.referenceProjected}))};
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({output:out,cases:result.cases.map(r=>({row:r.originalRow,external:r.external.code,erp:r.erp.code,reference:r.referenceCurrent,company:r.companyAvailable,demand:r.demand,projected:r.projected})),otherRowsUnchanged:true,integrity:'ok'},null,2));db.close();
if(process.argv.includes('--serve')){
 process.env.DB_PATH=uiCopy;process.env.DB_OPEN_EXISTING_ONLY='1';process.env.JWT_SECRET='isolated-led-suffix-'+randomUUID();
 const {config}=await import('../src/config/index.js');config.dbPath=uiCopy;config.existingDatabaseOnly=true;config.jwtSecret=process.env.JWT_SECRET;
 const {initDatabase,closeDatabase}=await import('../src/db/index.js'),uiDb=initDatabase();const preview=plan.previewDemand(body,uiDb);const uiOrder=plan.saveDemand({...body,token:preview.token},user,null,uiDb);
 const {createApp}=await import('../src/app.js'),{signToken}=await import('../src/middleware/auth.js');const actor=uiDb.prepare('SELECT * FROM users WHERE id=?').get(user);
 const {createServer}=await import('../../web/node_modules/vite/dist/node/index.js'),{default:react}=await import('../../web/node_modules/@vitejs/plugin-react/dist/index.js');
 const api=await new Promise(resolve=>{const s=createApp().listen(0,'127.0.0.1',()=>resolve(s));});
 const web=await createServer({configFile:false,root:path.join(root,'web'),plugins:[react(),{name:'isolated-led-suffix',configureServer(vite){vite.middlewares.use('/__planning_session',(_req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({token:signToken(actor)}));});}}],server:{host:'127.0.0.1',port:5195,strictPort:true,proxy:{'/api':`http://127.0.0.1:${api.address().port}`}}});
 try{await web.listen();console.log(JSON.stringify({url:'http://127.0.0.1:5195/tests/subcontractPlanning.html',uiCopy,uiOrder:uiOrder.id}));await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});}finally{await web.close();await new Promise(resolve=>api.close(resolve));protect(uiDb);closeDatabase();}
}
