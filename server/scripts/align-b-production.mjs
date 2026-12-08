// Deliberately restricted to this installation and these two independently audited stages.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import {installComparison} from '../src/db/subcontractComparisonSchema.js';
import {installDocumentLinks,documentLinksAvailable} from '../src/db/subcontractDocumentLinksSchema.js';
import {captureSqliteSnapshot,assertStructuredEqual as equal,assertSqliteIntegrity} from './lib/sqliteSnapshotCheck.mjs';
const root=process.cwd(),production=path.resolve('C:/韩/仓库/server/data/inventory.db');
const productionRun=process.argv.includes('--production');
const out=fs.mkdtempSync(path.join(root,'outputs/b-alignment-'+(productionRun?'production-':'isolated-')));
const file=productionRun?production:path.join(out,'isolated.db');
const log=(name,value)=>fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(value,null,2));
const hashes=()=>Object.fromEntries(['server/src/services/materialMergeService.js','server/src/db/subcontractComparisonSchema.js','server/src/db/subcontractDocumentLinksSchema.js', 'server/scripts/align-b-production.mjs'].map(f=>[f,createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex')]));
if(productionRun){
 const evidence=process.argv.find(a=>a.startsWith('--evidence='))?.slice(11);
 assert.ok(evidence,'Production requires successful isolated evidence');
 const e=JSON.parse(fs.readFileSync(evidence));assert.equal(e.success,true);equal(e.hashes,hashes(),'验证后的源码发生变化');
 // No service may occupy either production port. PID identity is checked separately before shutdown.
 const net=await import('node:net');
 for(const port of [3001,5173])await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(port,'127.0.0.1',()=>s.close(resolve));});
 assert.equal(fs.realpathSync(file).toLowerCase(),fs.realpathSync(production).toLowerCase());
}
const source=new DatabaseSync(production,{readOnly:true});
source.exec('PRAGMA query_only=ON');assertSqliteIntegrity(source);
const original=captureSqliteSnapshot(source);
const saved=path.join(out,'before-merge-'+randomUUID()+'.db');await backup(source,saved);
const backupDb=new DatabaseSync(saved,{readOnly:true});assertSqliteIntegrity(backupDb);equal(captureSqliteSnapshot(backupDb),original,'备份不一致');backupDb.close();
if(!productionRun)await backup(source,file);
source.close();
process.env.DB_PATH=file;process.env.DB_OPEN_EXISTING_ONLY='1';
const {previewMaterialMerge,applyMaterialMerge,mergedTargetForCode}=await import('../src/services/materialMergeService.js');
const db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000');
const q=n=>'"'+n.replaceAll('"','""')+'"';
function preserveTables(before,except){const after=captureSqliteSnapshot(db);for(const [t,s]of Object.entries(before.typedTables))if(!except.has(t))equal(after.typedTables[t],s,t+'不应改变');return after;}
const historic=()=>Object.fromEntries(['work_order_bom_snapshot','work_order_prep_items','work_order_factory_send_items','material_knowledge','outbound_batch_allocs','inventory_batch_freeze_events','wo_stock_locks'].map(t=>[t,db.prepare('SELECT * FROM '+q(t)+' ORDER BY rowid').all()]));
let stage='precheck';
try{
 equal(captureSqliteSnapshot(db),original,'备份后生产库发生变化');
 assert.equal(db.prepare('SELECT count(*) n FROM subcontract_valid_allocations').get().n,0,'有效旧占用');
 assert.equal(db.prepare("SELECT count(*) n FROM subcontract_reference_events WHERE status!='confirmed'").get().n,0);
 const p=previewMaterialMerge('SI-D0044','SM-D0082',db);log('merge-preview',p);
 assert.equal(p.source.id,1008);assert.equal(p.target.id,1427);equal(p.blockers,[]);
 assert.equal(db.prepare('SELECT material_id FROM bom_items WHERE id=205').get().material_id,1008);
 assert.equal(db.prepare('SELECT material_id FROM work_order_bom_snapshot WHERE id=258').get().material_id,1008);
 assert.equal(db.prepare('SELECT material_id FROM work_order_prep_items WHERE id=215').get().material_id,1008);
 assert.equal(db.prepare('SELECT material_id FROM work_order_factory_send_items WHERE id=191').get().material_id,1008);
 equal(p.knowledge.map(k=>k.id),[83,253]);
 const history=historic(),actor=db.prepare("SELECT id FROM users WHERE role='admin' AND status=1 LIMIT 1").get()?.id;
 assert.ok(actor);const body={targetId:1427,token:p.token,reason:'经用户批准：SI-D0044归并SM-D0082；保留终止生产历史及双方知识档案'};
 if(!productionRun){
  assert.throws(()=>applyMaterialMerge(1008,body,-1,db),/FOREIGN KEY/);equal(captureSqliteSnapshot(db),original,'失败合并未完整回滚');
  db.exec('BEGIN');db.prepare("UPDATE work_orders SET flow_status='active' WHERE id=8").run();
  assert.ok(previewMaterialMerge(1008,1427,db).blockers.some(b=>b.includes('work_order_bom_snapshot')));db.exec('ROLLBACK');
 }
 stage='merge';const merged=applyMaterialMerge(1008,body,actor,db);
 equal(historic(),history,'历史、知识、冻结或软占用改变');
 assert.equal(db.prepare('SELECT material_id FROM bom_items WHERE id=205').get().material_id,1427);
 assert.equal(db.prepare('SELECT status FROM materials WHERE id=1008').get().status,0);
 assert.equal(mergedTargetForCode(db,'SI-D0044').id,1427);
 assert.equal(db.prepare('SELECT SUM(remaining_qty) n FROM inventory_batches WHERE material_id=1427').get().n,merged.after.book);
 assert.throws(()=>db.prepare('INSERT INTO inventory(material_id,quantity) VALUES(1008,0)').run(),/已合并/);
 assertSqliteIntegrity(db);
 const afterMerge=preserveTables(original,new Set(['materials','inventory','inventory_batches','stock_transactions','material_aliases','bom_items','material_code_snapshots','material_merges','sqlite_sequence']));
 equal(afterMerge.state.definitions,original.state.definitions,'合并不得迁移结构');
 log('merge-result',{success:true,backup:saved,merged,historicalAndKnowledgePreserved:true});
 // Each stage has its own complete backup, validation and transaction boundary.
 const beforeLinks=path.join(out,'before-subcontract-'+randomUUID()+'.db');await backup(db,beforeLinks);
 const pinned=new DatabaseSync(beforeLinks,{readOnly:true});assertSqliteIntegrity(pinned);equal(captureSqliteSnapshot(pinned),afterMerge);
 function migration(fail=false){
  db.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON; BEGIN IMMEDIATE');
  try{
   equal(captureSqliteSnapshot(db),afterMerge,'外协备份后数据库发生变化');installComparison(db);installDocumentLinks(db);
   for(const {name}of afterMerge.state.definitions.filter(d=>d.type==='table')){
    const columns=pinned.prepare('PRAGMA table_info('+q(name)+')').all().map(c=>c.name);
    const values=d=>{const s=d.prepare('SELECT '+columns.flatMap((c,i)=>[q(c)+' AS v'+i,'typeof('+q(c)+') AS t'+i]).join(',')+' FROM '+q(name));s.setReadBigInts(true);return s.all().map(r=>JSON.stringify(r,(_,v)=>typeof v==='bigint'?['bigint',v.toString()]:v)).sort();};
    equal(values(db),values(pinned),name+'原字段、类型或数据改变');
   }
   const permitted=new Set(['subcontract_reference_events','subcontract_reference_event_lines','subcontract_reference_events_no_update']);
   for(const o of afterMerge.state.definitions)if(!permitted.has(o.name))equal(db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master WHERE type=? AND name=?').get(o.type,o.name),o,o.name+'结构改变');
   assert.ok(documentLinksAvailable(db));assertSqliteIntegrity(db);if(fail)throw Error('test rollback');
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}finally{db.exec('PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON');}
 }
 stage='subcontract';
 if(!productionRun){assert.throws(()=>migration(true),/test rollback/);equal(captureSqliteSnapshot(db),afterMerge);}
 migration();pinned.close();assertSqliteIntegrity(db);
 const after=captureSqliteSnapshot(db);
 if(!productionRun){db.exec('PRAGMA foreign_keys=OFF; BEGIN');installComparison(db);installDocumentLinks(db);db.exec('COMMIT; PRAGMA foreign_keys=ON');equal(captureSqliteSnapshot(db),after,'重复迁移必须无变化');}
 const result={success:true,productionRun,file,out,backup:saved,subcontractBackup:beforeLinks,backupBytes:fs.statSync(saved).size,hashes:hashes(),integrity:'ok',foreignKeyErrors:0,
  merge:{source:1008,target:1427,bookBefore:[p.from.book,p.to.book],bookAfter:merged.after.book,bom205:1427,preservedSnapshots:[258],preservedPrep:[215],preservedSend:[191],preservedKnowledge:[83,253]},
  changedObjects:after.state.definitions.filter(o=>!afterMerge.state.definitions.some(b=>JSON.stringify(b)===JSON.stringify(o))),
  originalRowsPreservedBySubcontract:true,rollbackAndIdempotencyTested:!productionRun};
 log('result',result);console.log(JSON.stringify(result,null,2));
}catch(e){log('failure',{stage,message:e.message,stack:e.stack,file,backup:saved});throw e;}finally{db.close();}
