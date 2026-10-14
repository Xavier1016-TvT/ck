// Manual only. Does not import bootstrapDatabase or execute historical migrations.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync, backup } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { createOutboundSelectionSchema } from '../src/db/outboundSelectionSchema.js';

const filename = process.env.DB_PATH;
if (!filename || !path.isAbsolute(filename) || !fs.existsSync(filename)) throw new Error('请将 DB_PATH 设置为已存在数据库的绝对路径；禁止创建空库');
const tables = ['outbound_item_selection'];
function digest(db) {
  const hash=createHash('sha256');
  for(const {name,sql} of db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all()) {
    if(tables.includes(name)) continue;
    hash.update(name).update(sql || '');
    hash.update(JSON.stringify(db.prepare(`SELECT * FROM "${name.replaceAll('"','""')}"`).all().map(r=>JSON.stringify(r)).sort()));
  }
  return hash.digest('hex');
}
const backupPath=filename+'.before-outbound-selection-'+new Date().toISOString().replace(/[:.]/g,'-')+'.db';
const reader=new DatabaseSync(filename,{readOnly:true});
try { await backup(reader,backupPath); } finally { reader.close(); }
console.log('升级前备份：'+backupPath);
const saved=new DatabaseSync(backupPath,{readOnly:true});
const before=digest(saved); saved.close();
const uri=pathToFileURL(filename);uri.searchParams.set('mode','rw');
const db=new DatabaseSync(uri.href);
let active=false;
try {
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');active=true;
  if(digest(db)!==before) throw new Error('备份后数据已变化，停止升级，请关闭 ERP 后重新核查');
  for(const name of ['outbound_items']) if(!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name)) throw new Error('缺少现有表 '+name);
  createOutboundSelectionSchema(db);
  const expected=new DatabaseSync(':memory:');
  try {
    expected.exec('CREATE TABLE outbound_items(id INTEGER PRIMARY KEY);');
    createOutboundSelectionSchema(expected);
    for(const table of tables) {
      const required=expected.prepare(`PRAGMA table_info(${table})`).all();
      const actual=db.prepare(`PRAGMA table_info(${table})`).all();
      for(const column of required) if(!actual.some(c=>c.name===column.name && c.type===column.type && c.notnull===column.notnull && c.pk===column.pk)) throw new Error(`已有出库条件结构不兼容：${table}.${column.name}，不自动修复`);
      const ddl = (conn) => conn.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table).sql.replace(/\s+/g, ' ').trim();
      if (ddl(db) !== ddl(expected)) throw new Error('已有出库条件表约束不兼容，不自动修复');
    }
  } finally {expected.close();}
  if(digest(db)!==before) throw new Error('模块之外的数据发生变化');
  const integrity=db.prepare('PRAGMA integrity_check').all();
  if(integrity.length!==1 || integrity[0].integrity_check!=='ok' || db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('数据库一致性检查失败');
  db.exec('COMMIT');active=false;
  console.log('出库条件结构升级完成；仅新增独立条件表，未修改现有库存和单据。');
} catch(e) { if(active) db.exec('ROLLBACK'); console.error('升级失败，已停止：'+e.message);process.exitCode=1; }
finally {db.close();}
