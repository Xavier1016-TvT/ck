// Explicit upgrade only; never imports application bootstrap or historical migrations.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
import { ensureOutboundOrderName, hasOutboundOrderName } from '../src/db/outboundOrderName.js';

const filename = process.env.DB_PATH;
if (!filename || !path.isAbsolute(filename) || !fs.existsSync(filename)) throw new Error('DB_PATH 必须是已存在数据库的绝对路径');
const backupPath = `${filename}.before-outbound-order-name-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
const reader = new DatabaseSync(filename, { readOnly: true });
try { await backup(reader, backupPath); } finally { reader.close(); }
console.log('升级前备份：' + backupPath);
const saved = new DatabaseSync(backupPath, { readOnly: true });
const quote = (s) => '"' + s.replaceAll('"', '""') + '"';
const tables = saved.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({ name }) => ({
  name, columns: saved.prepare(`PRAGMA table_info(${quote(name)})`).all().map((c) => c.name),
}));
const oldSchema = saved.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
function digest(db) {
  const hash = createHash('sha256');
  for (const { name, columns } of tables) {
    hash.update(name).update(JSON.stringify(db.prepare(`SELECT ${columns.map(quote).join(',')} FROM ${quote(name)}`).all().map((r) => JSON.stringify(r)).sort()));
  }
  return hash.digest('hex');
}
const before = digest(saved);
const existed = hasOutboundOrderName(saved);
saved.close();
const uri = pathToFileURL(filename); uri.searchParams.set('mode', 'rw');
const db = new DatabaseSync(uri.href);
let active = false;
try {
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE'); active = true;
  const schema = () => db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
  if (digest(db) !== before || JSON.stringify(schema()) !== JSON.stringify(oldSchema)) throw new Error('备份后数据库已变化，请关闭 ERP 后重试');
  ensureOutboundOrderName(db);
  if (digest(db) !== before) throw new Error('现有数据发生变化');
  const unaffected = (rows) => rows.filter((r) => !(r.type === 'table' && r.name === 'outbound_orders'));
  if (JSON.stringify(unaffected(schema())) !== JSON.stringify(unaffected(oldSchema))) throw new Error('其他数据库结构发生变化');
  if (!existed && db.prepare('SELECT count(*) AS n FROM outbound_orders WHERE order_name IS NOT NULL').get().n) throw new Error('历史订单名称未保持空值');
  const integrity = db.prepare('PRAGMA integrity_check').all();
  if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('一致性检查失败');
  db.exec('COMMIT'); active = false;
  console.log('完成：仅补充 outbound_orders.order_name；历史备注及其他业务数据未改变。');
} catch (error) {
  if (active) db.exec('ROLLBACK');
  console.error('升级失败，已停止：' + error.message); process.exitCode = 1;
} finally { db.close(); }
