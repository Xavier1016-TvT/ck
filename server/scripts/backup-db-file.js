/**
 * 完整备份 inventory.db（VACUUM INTO）
 *
 * 本地：
 *   npm run backup
 *   node scripts/backup-db-file.js
 *
 * 云端（调用维护接口，在 CFS 上生成文件）：
 *   npm run backup:remote
 *   node scripts/backup-db-file.js --remote
 */
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import dotenv from 'dotenv';
import { bootstrapDatabase } from '../src/db/init.js';
import { closeDatabase } from '../src/db/index.js';
import { backupDatabaseFile } from '../src/services/dbBackupService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const BASE = process.env.CLOUD_BASE || 'https://inventory-287617-8-1440053635.sh.run.tcloudbase.com';
const USER = process.env.ADMIN_USERNAME || 'admin';
const PASS = process.env.ADMIN_PASSWORD || 'admin123';

async function backupRemote() {
  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USER, password: PASS }),
  });
  const login = await loginRes.json();
  if (login.code !== 0) throw new Error(login.message || '登录失败');

  const res = await fetch(`${BASE}/api/maintenance/backup-db`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${login.data.token}`,
    },
  });
  const json = await res.json();
  if (json.code !== 0) throw new Error(json.message || '备份失败');
  return { mode: 'remote', ...json.data };
}

function backupLocal() {
  bootstrapDatabase();
  try {
    return { mode: 'local', ...backupDatabaseFile({ useOpenConnection: true }) };
  } finally {
    closeDatabase();
  }
}

async function main() {
  const remote = process.argv.includes('--remote');
  const result = remote ? await backupRemote() : backupLocal();
  console.log('[backup]');
  console.log(`time: ${new Date().toISOString()}`);
  console.log(`source: ${result.sourceDbPath}`);
  console.log(`target: ${result.backupPath}`);
  console.log(`size: ${result.sizeBytes}`);
  console.log('status: success');
  if (result.prune) {
    console.log(`pruned: ${(result.prune.deleted || []).join(', ') || '(none)'}`);
  }
}

const runningDirectly =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (runningDirectly) {
  main().catch((err) => {
    console.error('[backup]');
    console.error(`time: ${new Date().toISOString()}`);
    console.error('status: failed');
    console.error(`error: ${err.message}`);
    process.exit(1);
  });
}
