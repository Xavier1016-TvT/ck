// Explicit independent migration. No import from ERP startup; no business-data conversion.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync,backup} from 'node:sqlite';
import {installReference,referenceTables} from '../src/db/subcontractReferenceSchema.js';
import {planningAvailable} from '../src/db/subcontractPlanningSchema.js';
const file=process.env.DB_PATH;
if(!file||!path.isAbsolute(file)||!fs.existsSync(file)||!fs.statSync(file).isFile())throw Error('DB_PATH必须明确指向已有数据库');
const production=path.resolve('C:/韩/仓库/server/data/inventory.db').toLowerCase();
if(path.resolve(file).toLowerCase()===production&&!process.argv.includes('--allow-production'))throw Error('生产库迁移需要另行授权和显式 --allow-production；本轮禁止执行');
if(path.resolve(file).toLowerCase()===production&&process.argv.includes('--test-fail-before-commit'))throw Error('生产库禁止测试故障注入');
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const definitions=db=>db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
const snapshot=db=>({definitions:definitions(db),tables:Object.fromEntries(definitions(db).filter(r=>r.type==='table').map(({name})=>{const rows=db.prepare(`SELECT * FROM ${quote(name)}`).all().map(r=>JSON.stringify(r)).sort();return [name,{count:rows.length,hash:createHash('sha256').update(JSON.stringify(rows)).digest('hex')}];}))});
function integrity(db){const rows=db.prepare('PRAGMA integrity_check').all();if(rows.length!==1||rows[0].integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('数据库完整性或外键检查失败');}
function unchanged(a,b){for(const row of a.definitions)if(JSON.stringify(row)!==JSON.stringify(b.definitions.find(r=>r.type===row.type&&r.name===row.name)))throw Error('原有结构变化：'+row.name);for(const [name,value] of Object.entries(a.tables))if(JSON.stringify(value)!==JSON.stringify(b.tables[name]))throw Error('原有数据变化：'+name);}
const reader=new DatabaseSync(file,{readOnly:true});let before;const savedPath=`${file}.before-subcontract-reference-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID()}.db`;
try{if(!planningAvailable(reader))throw Error('原外协参考订单结构不完整');if(reader.prepare('SELECT 1 FROM subcontract_valid_allocations LIMIT 1').get()){console.error(JSON.stringify(reader.prepare('SELECT order_id,factory_id,target_id,SUM(allocated_units) allocated_units FROM subcontract_valid_allocations GROUP BY order_id,factory_id,target_id').all()));throw Error('发现旧有效占用；必须先列清单单独审批转换，迁移停止');}await backup(reader,savedPath);}finally{reader.close();}
const saved=new DatabaseSync(savedPath,{readOnly:true});try{integrity(saved);before=snapshot(saved);}finally{saved.close();}
console.log('SQLite一致性备份已验证：'+savedPath);
const uri=pathToFileURL(file);uri.searchParams.set('mode','rw');const db=new DatabaseSync(uri.href);let active=false;
try{
 db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');active=true;
 if(JSON.stringify(before)!==JSON.stringify(snapshot(db)))throw Error('备份后数据库已变化，请先停止写入');
 installReference(db);const expected=new DatabaseSync(':memory:');let required;try{installReference(expected);required=definitions(expected);}finally{expected.close();}
 const actual=definitions(db);for(const row of required)if(JSON.stringify(row)!==JSON.stringify(actual.find(r=>r.type===row.type&&r.name===row.name)))throw Error('新模式对象不兼容：'+row.name);
 for(const row of actual)if(referenceTables.includes(row.tbl_name)&&!required.some(r=>r.type===row.type&&r.name===row.name))throw Error('新模式存在额外对象：'+row.name);
 unchanged(before,snapshot(db));integrity(db);
 if(process.argv.includes('--test-fail-before-commit'))throw Error('隔离测试：提交前故障注入');
 db.exec('COMMIT');active=false;console.log(JSON.stringify({success:true,backup:savedPath,tables:referenceTables,originalTableCount:Object.keys(before.tables).length,originalDataAndSchemaUnchanged:true,integrity:'ok'}));
}catch(e){if(active)db.exec('ROLLBACK');console.error('迁移停止并回滚：'+e.message);process.exitCode=1;}finally{db.close();}
