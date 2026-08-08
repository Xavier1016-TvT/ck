/**
 * 部署前检查（不改业务数据）
 *
 * 云端：
 *   node scripts/pre-deploy-check.js
 *   node scripts/pre-deploy-check.js --strict-prod-path
 *
 * 本地文件：
 *   node scripts/pre-deploy-check.js --local
 *
 * 退出码：0 通过；1 失败
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const BASE = process.env.CLOUD_BASE || 'https://inventory-287617-8-1440053635.sh.run.tcloudbase.com';
const EXPECTED_PROD = '/mnt/data/inventory.db';

function resolveDbPath() {
  const raw = process.env.DB_PATH || './data/inventory.db';
  return path.isAbsolute(raw) ? raw : path.resolve(rootDir, raw);
}

function count(db, sql) {
  return Number(db.prepare(sql).get().c);
}

function checkLocal({ strictProdPath }) {
  const checks = [];
  const dbPath = resolveDbPath();
  const norm = dbPath.replace(/\\/g, '/');

  checks.push({
    name: 'DB_PATH',
    ok: Boolean(dbPath),
    detail: dbPath,
  });

  const underMnt = norm.startsWith('/mnt/data/');
  let mountOk = !underMnt;
  let mountDetail = '本地非 /mnt/data，跳过 CFS 挂载探测';
  if (underMnt) {
    try {
      if (fs.existsSync('/proc/mounts')) {
        const mounts = fs.readFileSync('/proc/mounts', 'utf8');
        mountOk = mounts.split('\n').some((line) => {
          const mp = line.split(/\s+/)[1];
          return mp === '/mnt/data' || mp === '/mnt';
        });
        mountDetail = mountOk ? '检测到 /mnt/data 或 /mnt 挂载' : '未在 /proc/mounts 找到挂载';
      } else {
        mountOk = true;
        mountDetail = '无 /proc/mounts（可能是 Windows），仅校验路径前缀';
      }
    } catch (err) {
      mountOk = false;
      mountDetail = err.message;
    }
  }
  checks.push({ name: 'CFS挂载', ok: mountOk, detail: mountDetail });

  const exists = fs.existsSync(dbPath);
  checks.push({
    name: '数据库存在',
    ok: exists,
    detail: exists ? 'exists' : `缺失: ${dbPath}`,
  });

  if (strictProdPath) {
    checks.push({
      name: '生产路径',
      ok: norm === EXPECTED_PROD,
      detail: `期望 ${EXPECTED_PROD}，实际 ${dbPath}`,
    });
  }

  let integrity = 'skipped';
  let counts = {};
  let sizeBytes = null;
  let updatedAt = null;

  if (exists) {
    const st = fs.statSync(dbPath);
    sizeBytes = st.size;
    updatedAt = st.mtime.toISOString();
    checks.push({
      name: '文件大小',
      ok: st.size > 0,
      detail: `${st.size} bytes, mtime=${updatedAt}`,
    });

    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
      counts = {
        materials: count(db, 'SELECT COUNT(*) AS c FROM materials'),
        users: count(db, 'SELECT COUNT(*) AS c FROM users'),
        inventoryRows: count(db, 'SELECT COUNT(*) AS c FROM inventory'),
        inventoryPositive: count(db, 'SELECT COUNT(*) AS c FROM inventory WHERE quantity > 0'),
        inventoryBatches: count(db, 'SELECT COUNT(*) AS c FROM inventory_batches'),
        inboundOrders: count(db, 'SELECT COUNT(*) AS c FROM inbound_orders'),
        outboundOrders: count(db, 'SELECT COUNT(*) AS c FROM outbound_orders'),
        adjustOrders: count(db, 'SELECT COUNT(*) AS c FROM adjust_orders'),
        stockTransactions: count(db, 'SELECT COUNT(*) AS c FROM stock_transactions'),
      };
    } finally {
      db.close();
    }
    checks.push({
      name: '数据库完整性',
      ok: integrity === 'ok',
      detail: integrity,
    });
    checks.push({
      name: '核心数据数量',
      ok: counts.materials != null && counts.users != null,
      detail: JSON.stringify(counts),
    });
  }

  return { mode: 'local', dbPath, sizeBytes, updatedAt, integrityCheck: integrity, counts, checks };
}

async function checkRemote({ strictProdPath }) {
  const res = await fetch(`${BASE}/api/health/db`);
  const json = await res.json();
  if (!json || (json.code !== 0 && json.code !== 503)) {
    throw new Error(`健康检查接口异常: HTTP ${res.status} ${JSON.stringify(json)}`);
  }
  const data = json.data || {};
  const checks = [];

  checks.push({
    name: 'DB_PATH',
    ok: Boolean(data.dbPath),
    detail: data.dbPath || '(empty)',
  });

  const under = data.cfs?.underMntData === true;
  const mountHint = data.cfs?.mountHint || '';
  const mountOk =
    under &&
    (mountHint === 'mounted' ||
      mountHint === 'path_ok_mount_unverified' ||
      data.pathMatchesProd === true);
  checks.push({
    name: 'CFS挂载',
    ok: mountOk,
    detail: `underMntData=${under}, mountHint=${mountHint}, pathMatchesProd=${data.pathMatchesProd}`,
  });

  checks.push({
    name: '数据库存在',
    ok: data.file?.exists === true,
    detail: data.file?.exists ? `size=${data.file.sizeBytes}` : 'file missing',
  });

  if (strictProdPath) {
    checks.push({
      name: '生产路径',
      ok: data.pathMatchesProd === true,
      detail: `期望 ${EXPECTED_PROD}，实际 ${data.dbPath}`,
    });
  }

  checks.push({
    name: '数据库完整性',
    ok: data.integrityCheck === 'ok',
    detail: data.integrityCheck,
  });

  checks.push({
    name: '核心数据数量',
    ok: data.counts && data.counts.materials != null,
    detail: JSON.stringify(data.counts || {}),
  });

  checks.push({
    name: '文件更新时间',
    ok: Boolean(data.file?.updatedAt),
    detail: data.file?.updatedAt || '(none)',
  });

  return {
    mode: 'remote',
    base: BASE,
    dbPath: data.dbPath,
    sizeBytes: data.file?.sizeBytes ?? null,
    updatedAt: data.file?.updatedAt ?? null,
    integrityCheck: data.integrityCheck,
    counts: data.counts,
    cfs: data.cfs,
    checks,
  };
}

function printReport(report) {
  console.log('[pre-deploy-check] mode=', report.mode);
  if (report.base) console.log('[pre-deploy-check] base=', report.base);
  console.log('[pre-deploy-check] dbPath=', report.dbPath);
  console.log('[pre-deploy-check] sizeBytes=', report.sizeBytes);
  console.log('[pre-deploy-check] updatedAt=', report.updatedAt);
  console.log('[pre-deploy-check] integrity=', report.integrityCheck);
  console.log('[pre-deploy-check] counts=', JSON.stringify(report.counts));
  let failed = 0;
  for (const c of report.checks) {
    const mark = c.ok ? 'OK' : 'FAIL';
    if (!c.ok) failed += 1;
    console.log(`[pre-deploy-check] [${mark}] ${c.name}: ${c.detail}`);
  }
  return failed;
}

async function main() {
  const local = process.argv.includes('--local');
  const strictProdPath =
    process.argv.includes('--strict-prod-path') || process.env.STRICT_PROD_PATH === '1';

  const report = local
    ? checkLocal({ strictProdPath })
    : await checkRemote({ strictProdPath });

  const failed = printReport(report);
  if (failed > 0) {
    console.error(`[pre-deploy-check] FAILED (${failed} checks)`);
    process.exit(1);
  }
  console.log('[pre-deploy-check] PASSED');
}

const runningDirectly =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (runningDirectly) {
  main().catch((err) => {
    console.error('[pre-deploy-check] failed:', err.message);
    process.exit(1);
  });
}
