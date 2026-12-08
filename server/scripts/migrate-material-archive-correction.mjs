import { DatabaseSync, backup } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { installArchiveCorrection } from '../src/db/materialArchiveCorrectionSchema.js';
import { assertSqliteIntegrity, captureSqliteSnapshot, assertStructuredEqual } from './lib/sqliteSnapshotCheck.mjs';

const file = fs.realpathSync(path.resolve(process.argv[2] || '.'));
const outputs = fs.realpathSync('outputs') + path.sep;
const production = process.argv[3] === '--production';
let evidence, saved, verifiedBackup, reportDir;
if (production) {
  const expected = path.resolve('C:/韩/仓库/server/data/inventory.db');
  if (file.toLowerCase() !== expected.toLowerCase() ||
      process.cwd().toLowerCase() !== path.resolve('C:/韩/软件/chatgpt/2026-09-05/https-github-com-xavier1016-tvt-ck/ck').toLowerCase()) {
    throw Error('正式迁移只允许 B 项目和指定正式数据库');
  }
  const evidencePath = fs.realpathSync(process.argv[4]);
  if (!evidencePath.toLowerCase().startsWith(outputs.toLowerCase())) throw Error('缺少隔离验收报告');
  evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
  if (!evidence.legacyFirst || !evidence.legacyRepeat || !evidence.legacyConflictRollback) throw Error('旧版兼容性验证未完成');
  for (const port of [3001, 5173]) {
    await new Promise((resolve, reject) => {
      const listener = net.createServer();
      listener.once('error', reject);
      listener.listen(port, '127.0.0.1', () => listener.close(resolve));
    });
  }
  reportDir = fs.mkdtempSync(path.join(outputs, 'archive-correction-production-'));
  saved = path.join(reportDir, 'before-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.db');
  const reader = new DatabaseSync(file, { readOnly: true });
  try {
    assertSqliteIntegrity(reader);
    const current = captureSqliteSnapshot(reader);
    assertStructuredEqual(current.state.definitions, evidence.originalSchema, '正式库结构与隔离验收不一致');
    await backup(reader, saved);
    const copy = new DatabaseSync(saved, { readOnly: true });
    try {
      assertSqliteIntegrity(copy);
      verifiedBackup = captureSqliteSnapshot(copy);
      assertStructuredEqual(verifiedBackup, current, '正式备份与源库不一致');
    } finally { copy.close(); }
  } finally { reader.close(); }
  console.log('已验证正式备份', saved);
} else if (!file.toLowerCase().startsWith(outputs.toLowerCase()) || !fs.statSync(file).isFile()) {
  throw Error('未指定正式模式时，仅允许迁移 B 项目 outputs 中已有的隔离数据库');
}
const db = new DatabaseSync(file);
try {
  db.exec('BEGIN IMMEDIATE');
  const before = captureSqliteSnapshot(db);
  if (production) assertStructuredEqual(before, verifiedBackup, '备份后正式库发生变化');
  installArchiveCorrection(db);
  const after = captureSqliteSnapshot(db);
  for (const [name, value] of Object.entries(before.typedTables)) {
    assertStructuredEqual(after.typedTables[name], value, name+' 不应改变');
  }
  assertSqliteIntegrity(db);
  for (const original of before.state.definitions) {
    assertStructuredEqual(after.state.definitions.find(row => row.name === original.name && row.type === original.type), original);
  }
  const added = after.state.definitions.filter(row => !before.state.definitions.some(original => original.name === row.name && original.type === row.type));
  if (production) assertStructuredEqual(added, evidence.added, '新增结构与隔离验收不一致');
  db.exec('COMMIT');
  if (production) {
    fs.writeFileSync(path.join(reportDir, 'migration-result.json'), JSON.stringify({
      file, backup: saved, backupBytes: fs.statSync(saved).size,
      originalTablesVerified: Object.keys(before.typedTables).length, integrity: 'ok', foreignKeyErrors: 0,
      added: added.map(({ type, name }) => ({ type, name })),
    }, null, 2), { flag: 'wx' });
  }
  console.log(production ? '正式档案纠正结构安装通过' : '隔离档案纠正结构安装通过', file);
} catch (error) {
  if (db.isTransaction) db.exec('ROLLBACK');
  throw error;
} finally { db.close(); }
