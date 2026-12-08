// Explicit, backup-first upgrade. No application bootstrap or production migrations.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { DatabaseSync,backup } from 'node:sqlite';
import { installSubcontract,subcontractTables } from '../src/db/subcontractSchema.js';
const filename=process.env.DB_PATH;
if(!filename||!path.isAbsolute(filename)||!fs.existsSync(filename)||!fs.statSync(filename).isFile())throw Error('DB_PATH 必须指向已有数据库，禁止创建空库');
const backupPath=`${filename}.before-subcontract-${new Date().toISOString().replace(/[:.]/g,'-')}.db`;
const reader=new DatabaseSync(filename,{readOnly:true});
try {await backup(reader,backupPath);}finally{reader.close();}
console.log('升级前完整备份：'+backupPath);
const q=s=>'"'+s.replaceAll('"','""')+'"';
const saved=new DatabaseSync(backupPath,{readOnly:true});
const tables=saved.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name})=>({name,columns:saved.prepare(`PRAGMA table_info(${q(name)})`).all().map(c=>c.name)}));
const schema=db=>db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
const oldSchema=schema(saved);
function digest(db){const h=createHash('sha256');for(const {name,columns} of tables)h.update(name).update(JSON.stringify(db.prepare(`SELECT ${columns.map(q).join(',')} FROM ${q(name)}`).all().map(r=>JSON.stringify(r)).sort()));return h.digest('hex');}
function integrity(db){const result=db.prepare('PRAGMA integrity_check').all();if(result.length!==1||result[0].integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('数据库完整性或外键检查失败');}
let before;
try{integrity(saved);before=digest(saved);}finally{saved.close();}
const uri=pathToFileURL(filename);uri.searchParams.set('mode','rw');const db=new DatabaseSync(uri.href);let active=false;
try{
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');active=true;
  if(digest(db)!==before||JSON.stringify(schema(db))!==JSON.stringify(oldSchema))throw Error('备份后数据库已变化，请停服后重试');
  const required=JSON.parse(fs.readFileSync(new URL('../src/db/required-schema.json',import.meta.url),'utf8'));
  for(const [table,columns] of Object.entries(required)){const actual=db.prepare(`PRAGMA table_info(${q(table)})`).all();if(!actual.length||columns.some(c=>!actual.some(a=>a.name===c)))throw Error(`现有结构不兼容：${table}，不会补跑历史迁移`);}
  installSubcontract(db);
  // Refuse incompatible partial installations rather than silently keeping old definitions.
  const expected=new DatabaseSync(':memory:');
  try{installSubcontract(expected);for(const row of schema(expected)){if(row.sql&&subcontractTables.includes(row.tbl_name)){const found=schema(db).find(r=>r.name===row.name&&r.type===row.type);if(!found||found.sql!==row.sql)throw Error('外协结构不兼容：'+row.name);}}}finally{expected.close();}
  if(digest(db)!==before)throw Error('原有数据发生变化，回滚');
  for(const row of oldSchema){const after=schema(db).find(r=>r.name===row.name&&r.type===row.type);if(JSON.stringify(row)!==JSON.stringify(after))throw Error('原有结构发生变化，回滚');}
  integrity(db);db.exec('COMMIT');active=false;
  console.log('外协仓库第一阶段升级成功；6张独立表，原有业务数据和结构不变；未创建初始工厂。');
}catch(e){if(active)db.exec('ROLLBACK');console.error('升级停止：'+e.message);process.exitCode=1;}finally{db.close();}
