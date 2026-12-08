// Only SQLite Backup API reads production. Every test write targets a new isolated copy.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import {readSubcontractWorkbook,detectBomHeader,suggestBomMapping,bomMatrix} from '../../web/src/utils/subcontractBomImport.js';
import * as plan from '../src/services/subcontractPlanningService.js';
import {captureSqliteSnapshot,assertStructuredEqual,assertSqliteIntegrity} from './lib/sqliteSnapshotCheck.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const out=fs.mkdtempSync(path.join(root,'outputs','subcontract-matching-'));
const production='C:/韩/仓库/server/data/inventory.db',copy=path.join(out,'isolated.db');
const reader=new DatabaseSync(production,{readOnly:true});
try{reader.exec('PRAGMA query_only=ON');await backup(reader,copy);}finally{reader.close();}
const db=new DatabaseSync(copy);db.exec('PRAGMA foreign_keys=ON');
try{
 const before=captureSqliteSnapshot(db);assertSqliteIntegrity(db);
 const preserved=Object.fromEntries(['subcontract_reference_orders','subcontract_order_lines','subcontract_order_revisions','subcontract_document_lines','subcontract_documents','subcontract_materials','subcontract_audit_logs'].map(name=>[name,db.prepare(`SELECT * FROM ${name} ORDER BY id`).all()]));
 const file='C:/韩/艾博/资料/FC-30-BT_V1.8F_100V_V1.0/BOM_FC-30-BT_V1.8F_100V_V1.0.xlsx';
 const bytes=fs.readFileSync(file),sheet=readSubcontractWorkbook(bytes)[0],headerRow=detectBomHeader(sheet.matrix),mapping=suggestBomMapping(sheet.matrix[headerRow]),matrix=bomMatrix(sheet,mapping,headerRow);
 const fid=db.prepare("SELECT id FROM subcontract_factories WHERE name='睿思凯'").get().id;
 const user=db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1").get().id;
 const base={factoryId:fid,orderNo:'ISOLATED-MATCH-'+randomUUID(),orderQuantity:30,filename:path.basename(file),fileBase64:bytes.toString('base64'),sheetName:sheet.name,headerRow,mapping,matrix,requestKey:randomUUID()};
 const full=plan.previewDemand(base,db);assert.deepEqual(full.errors,[]);
 const ch=full.rows.find(r=>r.model==='CH32V203F8U6');assert.ok(ch);assert.equal(ch.package,'QFN-20_L3.0-W3.0-P0.40-BL-EP1.7');
 assert.equal(ch.external.status,'multiple');assert.equal(ch.external.candidates.length,3);assert.ok(ch.external.candidates.every(c=>c.classification==='incomplete'&&!c.comparison.conflicts.length));assert.equal(ch.erp.status,'review');
 const target=db.prepare("SELECT * FROM subcontract_materials WHERE factory_id=? AND factory_code='0001080324'").get(fid);
 const erp=db.prepare("SELECT * FROM materials WHERE material_code='SI-D0025'").get();assert.ok(target);assert.ok(erp);
 // This attestation exercises the workflow only. It is NOT evidence that the real programming variant is approved.
 const choice={targetId:target.id,verified:true,targetPackage:ch.package,reason:'仅隔离测试：模拟已核对该厂料号烧录程序、用途、封装尺寸；不是生产审批',remember:true,erpId:erp.id,erpVerified:true,erpReason:'仅隔离测试：模拟已核对原厂封装图；不是生产审批',rememberErp:true};
 const one={...base,orderNo:'ISOLATED-CH-'+randomUUID(),headerRow:0,matrix:[matrix[headerRow],matrix[ch.source_row-1]],matches:{2:choice},requestKey:randomUUID()};
 const selectedOnly=plan.previewDemand({...one,matches:{2:{targetId:target.id,erpId:erp.id}}},db);assert.equal(selectedOnly.rows[0].external.targetId,null);assert.equal(selectedOnly.rows[0].erp.targetId,null);
 const checked=plan.previewDemand(one,db);assert.deepEqual(checked.errors,[]);assert.equal(checked.rows[0].external.status,'manual');assert.equal(checked.rows[0].erp.status,'manual');assert.equal(checked.rows[0].referenceCurrent,String(target.quantity_units/1e6));assert.equal(typeof checked.rows[0].companyAvailable,'number');
 const oid=plan.saveDemand({...one,token:checked.token},user,null,db).id;
 let saved=plan.previewAllocation(oid,{},db);assert.deepEqual(saved.errors,[]);assert.equal(saved.rows[0].external.status,'remembered');assert.equal(saved.rows[0].erp.status,'remembered');assert.equal(saved.rows[0].external.targetId,target.id);assert.equal(saved.rows[0].erp.targetId,erp.id);assert.equal(saved.rows[0].referenceCurrent,checked.rows[0].referenceCurrent);assert.equal(saved.rows[0].companyAvailable,checked.rows[0].companyAvailable);
 const line=saved.rows[0];const selectedMatches={[line.id]:choice};const again=plan.previewAllocation(oid,{matches:selectedMatches},db);
 plan.confirmMatches(oid,{matches:selectedMatches,token:again.token,requestKey:randomUUID()},user,db);
 saved=plan.previewAllocation(oid,{},db);assert.deepEqual(saved.errors,[]);
 const another=plan.previewDemand({...one,orderNo:'ISOLATED-OTHER-'+randomUUID(),matches:undefined,requestKey:randomUUID()},db);assert.equal(another.rows[0].external.status,'remembered');assert.equal(another.rows[0].erp.status,'remembered');
 const mapped=db.prepare('SELECT evidence_json FROM subcontract_bom_mappings WHERE factory_id=? AND target_id=? ORDER BY id DESC LIMIT 1').get(fid,target.id);const evidence=JSON.parse(mapped.evidence_json);assert.ok(evidence.reviewedMissing.length);assert.equal(evidence.sourceFacts.model,'CH32V203F8U6');
 // A changed real target cannot pass confirmation with the earlier preview token.
 db.prepare("UPDATE subcontract_materials SET specification='CH32V203F6U6' WHERE id=?").run(target.id);
 assert.throws(()=>plan.confirmAllocation(oid,{matches:{},token:saved.token,requestKey:randomUUID()},user,db));
 const conflict=plan.previewAllocation(oid,{matches:selectedMatches},db);assert.ok(conflict.errors.some(e=>e.message.includes('型号不同')));
 db.prepare('UPDATE subcontract_materials SET specification=? WHERE id=?').run(target.specification,target.id);
 const equivalent=[];
 for(const model of ['10nF-50V','10nF/50V','10nF\\50V','10NF / 50v']){
  const cap=full.rows.find(r=>r.model==='10nF-50V'&&r.package==='C0402');assert.ok(cap);
  const input={...base,headerRow:0,matrix:[matrix[headerRow],[...matrix[cap.source_row-1]]],requestKey:randomUUID()};input.matrix[1][mapping.model]=model;
  const row=plan.previewDemand(input,db).rows[0];assert.deepEqual(row.parsed.properties,cap.parsed.properties);assert.equal(row.external.status,cap.external.status);assert.equal(row.erp.status,cap.erp.status);assert.equal(row.external.targetId,null);assert.equal(row.erp.targetId,null);
  equivalent.push({model,external:row.external.status,erp:row.erp.status,externalCandidates:row.external.candidates,erpCandidates:row.erp.candidates});
 }
 const after=captureSqliteSnapshot(db);
 for(const [name,value] of Object.entries(before.typedTables))if(!name.startsWith('subcontract_')&&name!=='sqlite_sequence')assertStructuredEqual(after.typedTables[name],value,name);
 assertStructuredEqual(after.state.definitions,before.state.definitions,'不得改变副本结构');
 for(const [name,value] of Object.entries(before.state.tables).filter(([name])=>name.startsWith('subcontract_reference_event')||name==='subcontract_reference_snapshot_coverage'))assertStructuredEqual(after.state.tables[name],value,name+' 不产生流水');
 for(const [name,rows] of Object.entries(preserved))assertStructuredEqual(db.prepare(`SELECT * FROM ${name} WHERE id<=? ORDER BY id`).all(rows.at(-1)?.id||0),rows,name+' 原有记录');
 assertSqliteIntegrity(db);
 const result={isolatedDatabase:copy,productionWrites:false,migrationsExecuted:false,sourceSha256:createHash('sha256').update(bytes).digest('hex'),realSourceRow:ch.source_row,bom:ch.source.raw,initial:{external:ch.external,erp:ch.erp},afterReview:{external:saved.rows[0].external,erp:saved.rows[0].erp,referenceCurrent:saved.rows[0].referenceCurrent,companyAvailable:saved.rows[0].companyAvailable},crossOrderMemory:true,confirmedOrderEventsCreated:0,changedModelConfirmationRejected:true,formalTablesUnchanged:true,structureUnchanged:true,integrity:'ok',separatorCases:equivalent};
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify({output:out,isolatedDatabase:copy,realSourceRow:ch.source_row,externalCandidates:ch.external.candidates.map(c=>c.code),reviewedExternal:saved.rows[0].external.code,reviewedErp:saved.rows[0].erp.code,referenceCurrent:saved.rows[0].referenceCurrent,companyAvailable:saved.rows[0].companyAvailable,crossOrderMemory:true,conflictConfirmationRejected:true,separatorCases:equivalent.length,integrity:'ok'},null,2));
}finally{db.close();}
