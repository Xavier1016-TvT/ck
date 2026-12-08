// Explicit phase-two migration. Never called by ERP startup or the phase-one migration.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {DatabaseSync,backup} from 'node:sqlite';
import {installPlanning,planningTables} from '../src/db/subcontractPlanningSchema.js';
import {installSubcontract} from '../src/db/subcontractSchema.js';
const file=process.env.DB_PATH;
if(!file||!path.isAbsolute(file)||!fs.existsSync(file)||!fs.statSync(file).isFile())throw Error('DB_PATH必须指向已有数据库');
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const schema=db=>db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
function snapshot(db){
 const definitions=schema(db),tables={};
 for(const {name} of definitions.filter(r=>r.type==='table')){
  const rows=db.prepare(`SELECT * FROM ${quote(name)}`).all().map(r=>JSON.stringify(r)).sort();
  tables[name]={count:rows.length,hash:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
 }
 return {definitions,tables};
}
function integrity(db){const rows=db.prepare('PRAGMA integrity_check').all();if(rows.length!==1||rows[0].integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('数据库完整性或外键检查失败');}
function unchanged(before,after){
 for(const [name,row] of Object.entries(before.tables))if(JSON.stringify(row)!==JSON.stringify(after.tables[name]))throw Error('原有数据变化：'+name);
 for(const row of before.definitions)if(JSON.stringify(row)!==JSON.stringify(after.definitions.find(r=>r.type===row.type&&r.name===row.name)))throw Error('原有结构变化：'+row.name);
}
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
const savedPath=`${file}.before-subcontract-planning-${stamp}.db`;
const reader=new DatabaseSync(file,{readOnly:true});try{await backup(reader,savedPath);}finally{reader.close();}
console.log('SQLite一致性备份：'+savedPath);
const saved=new DatabaseSync(savedPath,{readOnly:true});let before;
try{integrity(saved);before=snapshot(saved);}finally{saved.close();}
const expectedPhaseOne=new DatabaseSync(':memory:');let phaseOne;
try{installSubcontract(expectedPhaseOne);phaseOne=schema(expectedPhaseOne).filter(r=>r.sql);}finally{expectedPhaseOne.close();}
const uri=pathToFileURL(file);uri.searchParams.set('mode','rw');const db=new DatabaseSync(uri.href);let active=false;
try{
 db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');active=true;
 const current=snapshot(db);if(JSON.stringify(current)!==JSON.stringify(before))throw Error('备份后数据或结构变化，请停服后重新检查');
 for(const row of phaseOne)if(JSON.stringify(row)!==JSON.stringify(current.definitions.find(r=>r.type===row.type&&r.name===row.name)))throw Error('第一阶段外协结构不兼容：'+row.name);
 installPlanning(db);
 const expected=new DatabaseSync(':memory:');let definitions;
 try{installPlanning(expected);definitions=schema(expected);}finally{expected.close();}
 const actual=schema(db);
 for(const row of definitions)if(JSON.stringify(row)!==JSON.stringify(actual.find(r=>r.type===row.type&&r.name===row.name)))throw Error('参考订单结构不兼容：'+row.name);
 // Reject extra objects on the planning tables as well as incompatible definitions.
 for(const row of actual)if(planningTables.includes(row.tbl_name)&&!definitions.some(r=>r.type===row.type&&r.name===row.name))throw Error('参考订单存在额外对象：'+row.name);
 unchanged(before,snapshot(db));integrity(db);db.exec('COMMIT');active=false;
 console.log(JSON.stringify({success:true,backup:savedPath,tables:planningTables,existingTableCount:Object.keys(before.tables).length,originalDataAndSchemaUnchanged:true,integrity:'ok'}));
}catch(e){if(active)db.exec('ROLLBACK');console.error('升级停止并回滚：'+e.message);process.exitCode=1;}finally{db.close();}
