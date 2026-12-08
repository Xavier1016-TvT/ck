import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {installComparison} from '../src/db/subcontractComparisonSchema.js';
import {installDocumentLinks,documentLinksAvailable} from '../src/db/subcontractDocumentLinksSchema.js';
import {assertStructuredEqual,assertSqliteIntegrity,captureSqliteSnapshot,structuredValue} from './lib/sqliteSnapshotCheck.mjs';
const file=process.env.DB_PATH,production=path.resolve('C:/韩/仓库/server/data/inventory.db');
if(!file||!path.isAbsolute(file)||!fs.statSync(file).isFile())throw Error('必须显式指定已有隔离库DB_PATH');
if(fs.realpathSync(file).toLowerCase()===fs.realpathSync(production).toLowerCase())throw Error('本迁移脚本当前禁止生产执行，需另行审批启用');
const saved=file+'.before-document-links-'+randomUUID()+'.db';if(fs.existsSync(saved))throw Error('专用备份已存在，禁止覆盖');
const reader=new DatabaseSync(file,{readOnly:true});try{reader.exec('PRAGMA query_only=ON');if(reader.prepare('SELECT 1 FROM subcontract_valid_allocations LIMIT 1').get())throw Error('存在旧有效占用，停止升级，不自动转换');if(reader.prepare("SELECT 1 FROM subcontract_reference_events WHERE status!='confirmed' LIMIT 1").get())throw Error('存在未完成参考事件，停止升级，不自动修复');await backup(reader,saved);}finally{reader.close();}
const original=new DatabaseSync(saved,{readOnly:true}),db=new DatabaseSync(file);assertSqliteIntegrity(original);const before=captureSqliteSnapshot(original);
const quote=n=>'"'+n.replaceAll('"','""')+'"';
function values(database,table,columns){const q=database.prepare('SELECT '+columns.flatMap((c,i)=>[quote(c)+' AS v'+i,'typeof('+quote(c)+') AS t'+i]).join(',')+' FROM '+quote(table));q.setReadBigInts(true);return q.all().map(row=>JSON.stringify(structuredValue(row))).sort();}
let active=false;try{
 db.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON; BEGIN IMMEDIATE');active=true;
 assertStructuredEqual(captureSqliteSnapshot(db),before,'备份后原库发生变化');installComparison(db);installDocumentLinks(db);
 for(const {name}of before.state.definitions.filter(o=>o.type==='table')){const cols=original.prepare('PRAGMA table_info('+quote(name)+')').all().map(c=>c.name);assertStructuredEqual(values(db,name,cols),values(original,name,cols),name+'原有字段、类型和值必须保留');}
 const changed=new Set(['subcontract_reference_events','subcontract_reference_event_lines','subcontract_reference_events_no_update']);
 for(const o of before.state.definitions.filter(o=>o.sql&&!changed.has(o.name)))assertStructuredEqual(db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master WHERE type=? AND name=?').get(o.type,o.name),o,o.name+'结构不应改变');
 for(const o of before.state.definitions.filter(o=>o.type==='index')){
  assertStructuredEqual(db.prepare('PRAGMA index_xinfo('+quote(o.name)+')').all(),original.prepare('PRAGMA index_xinfo('+quote(o.name)+')').all(),o.name+'索引字段和顺序必须保留');
  const old=original.prepare('PRAGMA index_list('+quote(o.tbl_name)+')').all().find(i=>i.name===o.name),current=db.prepare('PRAGMA index_list('+quote(o.tbl_name)+')').all().find(i=>i.name===o.name);
  for(const key of ['name','unique','origin','partial'])assertStructuredEqual(current?.[key],old[key],o.name+'索引属性必须保留');
 }
 if(!documentLinksAvailable(db)||!db.prepare("SELECT 1 FROM sqlite_master WHERE name='subcontract_reference_document_link_guard'").get())throw Error('新结构不完整');
 assertSqliteIntegrity(db);if(process.argv.includes('--test-fail-before-commit'))throw Error('隔离故障注入：提交前回滚');
 db.exec('COMMIT');active=false;db.exec('PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON');assertSqliteIntegrity(db);
 const after=captureSqliteSnapshot(db);console.log(JSON.stringify({success:true,backup:saved,allOriginalRowsUnchanged:true,integrity:'ok',foreignKeys:0,beforeObjects:before.state.definitions.length,afterObjects:after.state.definitions.length,changes:after.state.definitions.filter(o=>!before.state.definitions.some(b=>b.type===o.type&&b.name===o.name&&b.sql===o.sql)).map(o=>({type:o.type,name:o.name,sql:o.sql}))},null,2));
}catch(e){if(active)db.exec('ROLLBACK');throw e;}finally{db.close();original.close();}
