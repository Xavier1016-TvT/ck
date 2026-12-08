import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { installBatchFreeze } from '../src/db/batchFreezeSchema.js';

const file = fs.realpathSync(process.argv[2] ?? '');
const root = fs.realpathSync('outputs');
const relative = path.relative(root, file);
if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !fs.statSync(file).isFile()) {
  throw new Error('本版脚本只允许迁移 B 项目 outputs 下的隔离数据库');
}
const db = new DatabaseSync(file);
try {
  db.exec('PRAGMA foreign_keys=ON');
  const snapshot = file + '.before-freeze-' + Date.now() + '.db';
  await backup(db, snapshot);
  db.exec('BEGIN IMMEDIATE');
  try {
    installBatchFreeze(db);
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('数据库校验失败');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  console.log(snapshot);
} finally { db.close(); }
