// All writes below are confined to a new Backup API copy. Never migrates any DB.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {captureSqliteSnapshot,assertStructuredEqual,assertSqliteIntegrity} from './lib/sqliteSnapshotCheck.mjs';
import {readSubcontractWorkbook,detectBomHeader,suggestBomMapping,bomMatrix} from '../../web/src/utils/subcontractBomImport.js';

const root=fileURLToPath(new URL('../../',import.meta.url)),out=fs.mkdtempSync(path.join(root,'outputs/correspondence-acceptance-'));
const retainedUi=process.argv.find(a=>a.startsWith('--ui-copy='))?.slice(10);
const copy=path.join(out,'isolated.db'),uiCopy=retainedUi?path.resolve(retainedUi):path.join(out,'ui.db');
if(retainedUi)assert.ok(uiCopy.startsWith(path.join(root,'outputs')+path.sep)&&fs.statSync(uiCopy).isFile(),'仅允许保留的隔离页面数据库');
const reader=new DatabaseSync('C:/韩/仓库/server/data/inventory.db',{readOnly:true});
try{reader.exec('PRAGMA query_only=ON');await backup(reader,copy);if(!retainedUi)await backup(reader,uiCopy);}finally{reader.close();}
process.env.DB_PATH=copy;process.env.DB_OPEN_EXISTING_ONLY='1';process.env.JWT_SECRET='isolated-correspondence-'+randomUUID();
const {initDatabase,closeDatabase}=await import('../src/db/index.js'),db=initDatabase();
const plan=await import('../src/services/subcontractPlanningService.js');
const before=captureSqliteSnapshot(db);assertSqliteIntegrity(db);
const factoryId=db.prepare("SELECT id FROM subcontract_factories WHERE name='睿思凯'").get().id,actor=db.prepare("SELECT * FROM users WHERE role='admin' ORDER BY id LIMIT 1").get();
const files=['C:/韩/艾博/资料/KissESC/ultraesc_bom_1.5.3整理后.xlsx','C:/韩/艾博/资料/FC-30-BT_V1.8F_100V_V1.0/BOM_FC-30-BT_V1.8F_100V_V1.0.xlsx','C:/韩/艾博/资料/Furling32_4IN1_v1.0/v1.0/BOM_ESC-4IN1_V1.0_Furling32-ESC-4IN1_V1.0_2025-09-29.xlsx'];
const bodies=[],reports=[];
for(const file of files){
 const bytes=fs.readFileSync(file),sheet=readSubcontractWorkbook(bytes)[0],headerRow=detectBomHeader(sheet.matrix),mapping=suggestBomMapping(sheet.matrix[headerRow]);
 const body={factoryId,orderNo:'ISOLATED-'+randomUUID(),orderQuantity:30,filename:path.basename(file),fileBase64:bytes.toString('base64'),sheetName:sheet.name,headerRow,mapping,matrix:bomMatrix(sheet,mapping,headerRow),requestKey:randomUUID()};
 const preview=plan.previewDemand(body,db);assert.deepEqual(preview.errors,[]);bodies.push(body);
 const summary=domain=>{const rows=preview.rows.filter(r=>!r.dnp);return {total:rows.length,found:rows.filter(r=>r[domain].candidates.length||r[domain].selection||r[domain].targetId).length,automatic:rows.filter(r=>r[domain].targetId).length,pending:rows.filter(r=>!r[domain].targetId&&['review','multiple'].includes(r[domain].status)).length,notFound:rows.filter(r=>r[domain].status==='unmatched').length,conflict:rows.filter(r=>r[domain].status==='conflict').length};};
 for(const row of preview.rows)for(const domain of ['external','erp'])if(row[domain].targetId||row[domain].selection){if(domain==='erp')assert.notEqual(row.companyAvailable,null);else assert.ok(row.referenceCurrent!=null||row.selectedReferenceCurrent!=null);}
 reports.push({file,summary:{external:summary('external'),erp:summary('erp')},rows:preview.rows});
 fs.writeFileSync(path.join(out,`input-${bodies.length}.json`),JSON.stringify(body));
}
assertStructuredEqual(captureSqliteSnapshot(db),before,'整张BOM预览必须只读');
const cases=[];
for(const [fileIndex,pattern,extCode,erpCode] of [[0,/^1k$/i,'01029101','PR0200'],[0,/^2\.4k$/i,'01029209','PR0207'],[0,/LED Blue/i,'01050123','SD0005'],[0,/MAX15462/,'0001080149','SI-D0017'],[1,/^10nF-50V$/,'0001010123','PC0084'],[1,/^CH32V203F8U6$/,'0001080324','SI-D0025'],[2,/UMU1V470M0604UXU/,'0001019802','PS0001']]){
 const base=bodies[fileIndex],raw=reports[fileIndex].rows.find(r=>pattern.test(r.model));assert.ok(raw,String(pattern));
 const body={...base,headerRow:0,matrix:[base.matrix[base.headerRow],base.matrix[raw.source_row-1]],matches:undefined,orderNo:'ISOLATED-CASE-'+randomUUID(),requestKey:randomUUID()};
 const ext=db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=? AND factory_code=?').get(factoryId,extCode),erp=db.prepare('SELECT id FROM materials WHERE material_code=?').get(erpCode);assert.ok(ext);assert.ok(erp);
 const choices={targetId:ext.id,erpId:erp.id,remember:true,rememberErp:true};
 const selected=plan.previewDemand({...body,matches:{2:choices}},db).rows[0];
 assert.equal(selected.external.targetId||selected.external.selection?.targetId,ext.id);assert.equal(selected.erp.targetId||selected.erp.selection?.targetId,erp.id);assert.ok(selected.referenceCurrent!=null||selected.selectedReferenceCurrent!=null);assert.notEqual(selected.companyAvailable,null);
 const reason='依据隔离副本物料档案与BOM核对封装及关键参数一致；仅模拟操作流程，不是生产等价依据';
 const reviewed=plan.previewDemand({...body,matches:{2:{...choices,verified:true,reason,erpVerified:true,erpReason:reason}}},db),row=reviewed.rows[0];
 const caseResult={file:base.filename,originalRow:raw.source_row,model:raw.model,external:row.external,erp:row.erp,reference:row.referenceCurrent??row.selectedReferenceCurrent,company:row.companyAvailable,projected:row.referenceProjected};
 if(fileIndex===2){assert.equal(row.external.targetId,ext.id);assert.equal(row.erp.status,'conflict');assert.ok(row.erp.reason.includes('UMV1V470MD604UXU'));caseResult.blockedReason='真实型号 UMU1V470M0604UXU 与 UMV1V470MD604UXU 不同，需实际资料证明或选择正确ERP档案，不能仅靠核对绕过';}
 else {
  assert.deepEqual(reviewed.errors,[]);assert.equal(row.external.targetId,ext.id);assert.equal(row.erp.targetId,erp.id);
  const goodBody={...body,matches:{2:{...choices,verified:true,reason,erpVerified:true,erpReason:reason}}},id=plan.saveDemand({...goodBody,token:reviewed.token},actor.id,null,db).id;
  const pre=plan.previewAllocation(id,{},db);assert.deepEqual(pre.errors,[]);assert.ok(pre.rows[0].referenceProjected!=null);
  const remembered=plan.previewDemand({...body,orderNo:'ISOLATED-REIMPORT-'+randomUUID(),requestKey:randomUUID()},db).rows[0];assert.equal(remembered.external.targetId,ext.id);assert.equal(remembered.erp.targetId,erp.id);caseResult.reimportRemembered=true;caseResult.preConfirmationValid=true;
  db.exec('SAVEPOINT changed_profile');try{db.prepare("UPDATE materials SET package='QFN-99' WHERE id=?").run(erp.id);const changed=plan.previewDemand(body,db).rows[0];assert.equal(changed.erp.targetId,null);assert.equal(changed.erp.selection?.targetId,erp.id);}finally{db.exec('ROLLBACK TO changed_profile; RELEASE changed_profile');}
 }
 cases.push(caseResult);
}
const after=captureSqliteSnapshot(db);assertStructuredEqual(after.state.definitions,before.state.definitions);
for(const [name,value] of Object.entries(before.typedTables))if(!name.startsWith('subcontract_')&&name!=='sqlite_sequence'||['subcontract_materials','subcontract_documents','subcontract_document_lines','subcontract_reference_events','subcontract_reference_event_lines','subcontract_reference_snapshot_coverage'].includes(name))assertStructuredEqual(after.typedTables[name],value,name);
assertSqliteIntegrity(db);assert.equal(db.prepare('SELECT COUNT(*) n FROM subcontract_reference_events').get().n,0);
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({reports,cases,productionWrites:false,migrations:false,formalTablesUnchanged:true,inventoryEvents:0,integrity:'ok'},null,2));
console.log(JSON.stringify({out,summaries:reports.map(r=>({file:r.file,...r.summary})),cases:cases.map(c=>({model:c.model,external:c.external.status,erp:c.erp.status,reference:c.reference,company:c.company,preConfirmationValid:c.preConfirmationValid,blockedReason:c.blockedReason}))},null,2));
closeDatabase();
if(process.argv.includes('--serve')){
 const {config}=await import('../src/config/index.js');config.dbPath=uiCopy;config.existingDatabaseOnly=true;initDatabase();
 const {createApp}=await import('../src/app.js'),{signToken}=await import('../src/middleware/auth.js');
 const {createServer}=await import('../../web/node_modules/vite/dist/node/index.js'),{default:react}=await import('../../web/node_modules/@vitejs/plugin-react/dist/index.js');
 const app=createApp();const api=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const web=await createServer({configFile:false,root:path.join(root,'web'),plugins:[react(),{name:'isolated-session',configureServer(vite){vite.middlewares.use('/__planning_session',(_req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({token:signToken(actor)}));});}}],server:{host:'127.0.0.1',port:5196,strictPort:true,proxy:{'/api':`http://127.0.0.1:${api.address().port}`}}});
 try{await web.listen();console.log(JSON.stringify({url:'http://127.0.0.1:5196/tests/subcontractPlanning.html',uiCopy}));await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});}finally{await web.close();await new Promise(resolve=>api.close(resolve));closeDatabase();}
}
