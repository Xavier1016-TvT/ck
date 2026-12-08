import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {installBatchArchive} from '../src/db/batchArchiveSchema.js';
const input=process.argv.find(a=>a.startsWith('--db='))?.slice(5);
if(!input)throw Error('请明确指定 --db=数据库路径');
const file=fs.realpathSync(input),root=fs.realpathSync(path.resolve('outputs'))+path.sep;
const production=process.argv.includes('--approved-production');
if(production){
  if(file.toLowerCase()!==fs.realpathSync('C:/韩/仓库/server/data/inventory.db').toLowerCase())throw Error('正式入口仅允许指定生产库');
}else if(!file.toLowerCase().startsWith(root.toLowerCase()))throw Error('隔离入口仅允许 outputs 内数据库');
const digest=db=>Object.fromEntries(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(({name})=>{
  const quoted='"'+name.replaceAll('"','""')+'"';
  const rows=db.prepare('SELECT * FROM '+quoted).all().map(r=>JSON.stringify(r)).sort();
  return [name,createHash('sha256').update(JSON.stringify(rows)).digest('hex')];
}));
const reader=new DatabaseSync(file,{readOnly:true});
const definitions=db=>db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name").all();
const oldSchema=definitions(reader);
const before=digest(reader),saved=file+'.before-batch-archive-'+Date.now()+'.db';
await backup(reader,saved);reader.close();
const b=new DatabaseSync(saved,{readOnly:true});
if(b.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||b.prepare('PRAGMA foreign_key_check').all().length)throw Error('备份校验失败');
if(JSON.stringify(digest(b))!==JSON.stringify(before))throw Error('备份数据不一致');
if(JSON.stringify(definitions(b))!==JSON.stringify(oldSchema))throw Error('备份结构不一致');
b.close();
const db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON;BEGIN IMMEDIATE');
try{
  const current=digest(db);
  if(JSON.stringify(definitions(db))!==JSON.stringify(oldSchema))throw Error('备份后结构变化');
  for(const [name,hash]of Object.entries(before))if(current[name]!==hash)throw Error('备份后数据变化');
  installBatchArchive(db);
  const after=digest(db);
  for(const [name,hash]of Object.entries(before))if(after[name]!==hash)throw Error('原表数据变化：'+name);
  const newSchema=definitions(db);
  for(const item of oldSchema)if(JSON.stringify(item)!==JSON.stringify(newSchema.find(r=>r.type===item.type&&r.name===item.name)))throw Error('原有结构变化：'+item.name);
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('迁移后校验失败');
  db.exec('COMMIT');console.log(JSON.stringify({database:file,backup:saved,originalDataUnchanged:true}));
}catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}
