// Local complete backup. Never modifies the production database or prunes old backups.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const production='C:/韩/仓库/server/data/inventory.db';
const home='C:/韩/仓库/backups/erp-complete';
const stamp=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
const target=path.join(home,stamp);
fs.mkdirSync(target,{recursive:true});
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const manifest={createdAt:new Date().toISOString(),database:production,project,files:[],status:'running'};
const record=file=>manifest.files.push({path:path.relative(target,file).replaceAll('\\','/'),bytes:fs.statSync(file).size,sha256:hash(file)});
function copyFile(source,dest){
 if(fs.lstatSync(source).isSymbolicLink())throw Error('备份不跟随符号链接：'+source);
 fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL);
 if(hash(source)!==hash(dest))throw Error('文件校验失败：'+source);record(dest);
}
function copyTree(source,dest,excluded=new Set()){
 if(!fs.existsSync(source))return;
 for(const item of fs.readdirSync(source,{withFileTypes:true})){
  if(excluded.has(item.name))continue;
  const from=path.join(source,item.name),to=path.join(dest,item.name);
  if(item.isDirectory())copyTree(from,to,excluded);
  else if(item.isFile())copyFile(from,to);
  else throw Error('不支持的备份文件类型：'+from);
 }
}
try{
 const reader=new DatabaseSync(production,{readOnly:true});
 const dest=path.join(target,'inventory.db');
 try{await backup(reader,dest);}finally{reader.close();}
 const check=new DatabaseSync(dest,{readOnly:true});
 try{
  if(check.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||check.prepare('PRAGMA foreign_key_check').all().length)throw Error('数据库完整性检查失败');
  const table=check.prepare("SELECT 1 FROM sqlite_schema WHERE name='batch_archive_files'").get();
  if(table){
   for(const row of check.prepare('SELECT path,sha256 FROM batch_archive_files').all()){
    const source=path.resolve(project,'server/private-batch-archives',row.path);
    if(path.dirname(source)!==path.resolve(project,'server/private-batch-archives'))throw Error('附件路径异常');
    if(!fs.existsSync(source)||hash(source)!==row.sha256)throw Error('批次附件缺失或校验失败：'+row.path);
    const copied=path.join(target,'files/batch-archives',row.path);
    if(!fs.existsSync(copied))copyFile(source,copied);
   }
  }
 }finally{check.close();}
 record(dest);
 copyTree(path.join(project,'server/uploads'),path.join(target,'files/b-uploads'));
 copyTree('C:/韩/仓库/server/uploads',path.join(target,'files/legacy-uploads'));
 copyTree(project,path.join(target,'source'),new Set(['.git','node_modules','outputs','dist','dist-ssr','private-batch-archives','uploads','data','backups','.env']));
 for(const relative of ['.env','server/.env','web/.env']){
  const source=path.join(project,relative);
  if(fs.existsSync(source))copyFile(source,path.join(target,'private-config',relative.replaceAll('/','_')));
 }
 manifest.status='verified';fs.writeFileSync(path.join(target,'manifest.json'),JSON.stringify(manifest,null,2));
 fs.writeFileSync(path.join(home,'latest-success.json'),JSON.stringify({path:target,time:manifest.createdAt,files:manifest.files.length},null,2));
 console.log(JSON.stringify({backup:target,status:'verified',files:manifest.files.length,bytes:manifest.files.reduce((n,f)=>n+f.bytes,0)}));
}catch(error){
 manifest.status='failed';manifest.error=error.message;
 fs.writeFileSync(path.join(target,'manifest.json'),JSON.stringify(manifest,null,2));console.error(error.message);process.exitCode=1;
}
