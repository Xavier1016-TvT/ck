// Uses an already upgraded isolated snapshot. No production writes or migrations.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import * as XLSX from '../../web/node_modules/xlsx/xlsx.mjs';
import {isDnpBomLine} from '../../web/src/utils/bomDnp.js';
import {countDesignators,resolveBomQuantity} from '../../web/src/utils/bomDesignator.js';
import {readSubcontractWorkbook,detectBomHeader,suggestBomMapping,bomMatrix} from '../../web/src/utils/subcontractBomImport.js';
import {captureSqliteSnapshot,assertStructuredEqual,assertSqliteIntegrity} from './lib/sqliteSnapshotCheck.mjs';
const root=process.cwd(),out=fs.mkdtempSync(path.join(root,'outputs/shared-modal-')),copy=path.join(out,'isolated.db'),retained=process.argv.find(a=>a.startsWith('--ui-copy='))?.slice(10),ui=retained?path.resolve(retained):path.join(out,'ui.db');
if(retained)assert.ok(ui.startsWith(path.join(root,'outputs')+path.sep)&&fs.statSync(ui).isFile());
const supplied=process.argv.find(a=>a.startsWith('--source='))?.slice(9);
if(supplied)assert.ok(path.resolve(supplied).startsWith(path.join(root,'outputs')+path.sep),'只允许隔离库');
const source=new DatabaseSync(supplied?path.resolve(supplied):path.join(root,'outputs/comparison-workbench-Gulxbb/isolated.db.before-comparison-ca1f387a-cb72-497f-8127-12d3dc59278a.db'),{readOnly:true});
await backup(source,copy);if(!retained)await backup(source,ui);source.close();
process.env.DB_PATH=copy;process.env.DB_OPEN_EXISTING_ONLY='1';process.env.SUBCONTRACT_MODE='comparison';process.env.JWT_SECRET=randomUUID();
const {initDatabase,closeDatabase}=await import('../src/db/index.js'),service=await import('../src/services/subcontractComparisonService.js'),legacy=await import('../src/services/bomMatchService.js');
const db=initDatabase(),before=captureSqliteSnapshot(db),actor=db.prepare("SELECT * FROM users WHERE role='admin' LIMIT 1").get(),factory=db.prepare("SELECT id FROM subcontract_factories WHERE name='睿思凯'").get();
const page=fs.readFileSync(path.join(root,'web/src/pages/boms/BomListPage.jsx'),'utf8');
const helpers=page.slice(page.indexOf('function pick(row,'),page.indexOf('function fileToBase64')).replaceAll('export function','function');
const parser=new Function('XLSX','isDnpBomLine','countDesignators','resolveBomQuantity',helpers+';return {readBomSheetRows,parseBomItems,parseBomMatrix};')(XLSX,isDnpBomLine,countDesignators,resolveBomQuantity);
const files=['C:/韩/艾博/资料/KissESC/ultraesc_bom_1.5.3整理后.xlsx','C:/韩/艾博/资料/FC-30-BT_V1.8F_100V_V1.0/BOM_FC-30-BT_V1.8F_100V_V1.0.xlsx'];
const oldSource=fs.readFileSync(path.join(root,'outputs/shared-matching-iNGQKY/bomMatchService.js.before'),'utf8').replace(/from ['"](\.[^'"]+)['"]/g,(_m,r)=>'from '+JSON.stringify(pathToFileURL(path.resolve(root,'server/src/services',r)).href));
const oldLegacy=await import('data:text/javascript;base64,'+Buffer.from(oldSource).toString('base64'));
const legacyChecks=[];
const reports=[],bodies=[];
for(const file of files){const bytes=fs.readFileSync(file),sheets=readSubcontractWorkbook(bytes),sheet=sheets[0],headerRow=detectBomHeader(sheet.matrix),mapping=suggestBomMapping(sheet.matrix[headerRow]);
 const {headerRowIndex,items}=parser.parseBomMatrix(sheet.matrix),overrides=Object.fromEntries(items.map(r=>[r.lineNo+headerRowIndex+1,{bom_code:r.materialCode||'',model:r.spec||'',specification:'',package:r.package||'',brand:r.brand||'',designator:r.designator||'',remark:r.remark||'',per:String(r.quantity),dnp:!!r.dnp}]));
 const body={factoryId:factory.id,orderNo:'ISOLATED-'+randomUUID(),orderQuantity:30,matrix:bomMatrix(sheet,mapping,headerRow),headerRow,mapping,overrides,filename:path.basename(file),fileBase64:bytes.toString('base64'),sheetName:sheet.name,requestKey:randomUUID()};bodies.push(body);
 const p=service.preview(body,db);assert.deepEqual(p.errors,[]);
 const original=legacy.previewBomMatch({items},db);assert.deepEqual(original,oldLegacy.previewBomMatch({items}));assert.deepEqual(legacy.previewStockMatch({items}),oldLegacy.previewStockMatch({items}));legacyChecks.push({file,bom:true,inboundAndOutbound:true,candidateOrderAndReasonsIdentical:true});for(let i=0;i<items.length;i++){const row=p.rows.find(r=>r.source_row===items[i].lineNo+headerRowIndex+1);assert.ok(row);if(!row.dnp){assert.equal(row.erp.targetId,original.lines[i].selectedMaterialId,JSON.stringify({item:items[i],source:row.model,spec:row.specification,package:row.package,erp:row.erp,legacy:original.lines[i]}));assert.deepEqual(row.erp.candidates.map(c=>c.id),original.lines[i].candidates.map(c=>c.id));}assert.equal(row.per_units,items[i].dnp?0:items[i].quantity*1e6);}
 const stats=d=>({rows:p.rows.length,auto:p.rows.filter(r=>r[d].status==='auto').length,multiple:p.rows.filter(r=>r[d].status==='multiple').length,notFound:p.rows.filter(r=>r[d].status==='unmatched').length,dnp:p.rows.filter(r=>r.dnp).length});reports.push({file,external:stats('external'),erp:stats('erp'),rows:p.rows});
}
// Preserve a real full BOM, including its unmatched sides. Confirm only resolved external lines.
const b=bodies[1],p=service.preview(b,db),oid=service.save({...b,token:p.token},actor.id,null,db).id,plan=service.previewOrder(oid,{},db);assert.deepEqual(plan.errors,[]);assert.equal(service.detail(oid,db).lines.length,p.rows.length);
const expected=new Map();for(const r of plan.rows)if(!r.dnp&&r.external.targetId)expected.set(r.external.targetId,(expected.get(r.external.targetId)||0)+r.demand_units);
const request={token:plan.token,requestKey:randomUUID()},event=service.confirmOrder(oid,request,actor.id,db);assert.equal(service.confirmOrder(oid,request,actor.id,db).replayed,true);
const deductions=db.prepare('SELECT material_id,delta_units FROM subcontract_reference_event_lines WHERE event_id=?').all(event.id);assert.equal(deductions.length,expected.size);for(const line of deductions)assert.equal(line.delta_units,-expected.get(line.material_id));
assert.equal(db.prepare('SELECT count(*) n FROM subcontract_reference_events WHERE order_id=?').get(oid).n,1);
const after=captureSqliteSnapshot(db);for(const [name,data]of Object.entries(before.typedTables))if(!name.startsWith('subcontract_')&&name!=='sqlite_sequence'||['subcontract_materials','subcontract_documents','subcontract_document_lines','subcontract_mappings'].includes(name))assertStructuredEqual(after.typedTables[name],data,name);
assertStructuredEqual(db.prepare('SELECT * FROM subcontract_reference_orders WHERE id=1').get(),new DatabaseSync(ui,{readOnly:true}).prepare('SELECT * FROM subcontract_reference_orders WHERE id=1').get());assertSqliteIntegrity(db);
const result={out,copy,ui,legacyChecks,reports,orderId:oid,deductions,unmatchedRetained:true,onceOnly:true,formalAndBaselineUnchanged:true,integrity:'ok'};fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({...result,reports:reports.map(({file,external,erp})=>({file,external,erp}))},null,2));closeDatabase();
if(process.argv.includes('--serve')){const {config}=await import('../src/config/index.js');config.dbPath=ui;initDatabase();const {createApp}=await import('../src/app.js'),{signToken}=await import('../src/middleware/auth.js'),{createServer}=await import('../../web/node_modules/vite/dist/node/index.js'),{default:react}=await import('../../web/node_modules/@vitejs/plugin-react/dist/index.js');
 const api=await new Promise(resolve=>{const s=createApp().listen(0,'127.0.0.1',()=>resolve(s));}),web=await createServer({configFile:false,root:path.join(root,'web'),plugins:[react(),{name:'isolated-session',configureServer(v){v.middlewares.use('/__comparison_session',(_req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<script>localStorage.setItem("smt_inventory_token",'+JSON.stringify(signToken(actor))+');location.replace("/subcontract/compare")</script>');});}}],server:{host:'127.0.0.1',port:5198,strictPort:true,proxy:{'/api':'http://127.0.0.1:'+api.address().port}}});await web.listen();console.log('ISOLATED UI http://127.0.0.1:5198/__comparison_session');await new Promise(resolve=>process.once('SIGINT',resolve));await web.close();api.close();closeDatabase();}
