import fs from 'fs';
import { getDb } from '../db/index.js';
import { config } from '../config/index.js';

function fileMeta(filePath) {
  if (!fs.existsSync(filePath)) {
    return { exists: false, sizeBytes: null, updatedAt: null };
  }
  const st = fs.statSync(filePath);
  return {
    exists: true,
    sizeBytes: st.size,
    updatedAt: st.mtime.toISOString(),
  };
}

function countTable(db, table) {
  try {
    return Number(db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c);
  } catch {
    return null;
  }
}

/**
 * 只读：数据库路径、文件信息、核心表计数、integrity_check
 */
export function getDatabaseHealth() {
  const dbPath = config.dbPath;
  const db = getDb();
  const meta = fileMeta(dbPath);
  const walMeta = fileMeta(`${dbPath}-wal`);
  const shmMeta = fileMeta(`${dbPath}-shm`);

  const integrityRow = db.prepare('PRAGMA integrity_check').get();
  const integrity =
    integrityRow?.integrity_check ??
    Object.values(integrityRow || {})[0] ??
    'unknown';

  const counts = {
    materials: countTable(db, 'materials'),
    users: countTable(db, 'users'),
    inventoryRows: countTable(db, 'inventory'),
    inventoryPositive: (() => {
      try {
        return Number(
          db.prepare('SELECT COUNT(*) AS c FROM inventory WHERE quantity > 0').get().c
        );
      } catch {
        return null;
      }
    })(),
    inventoryBatches: countTable(db, 'inventory_batches'),
    inboundOrders: countTable(db, 'inbound_orders'),
    outboundOrders: countTable(db, 'outbound_orders'),
    adjustOrders: countTable(db, 'adjust_orders'),
    stockTransactions: countTable(db, 'stock_transactions'),
  };

  const underMntData = dbPath.replace(/\\/g, '/').startsWith('/mnt/data/');
  let mountHint = 'unknown';
  try {
    if (fs.existsSync('/proc/mounts')) {
      const mounts = fs.readFileSync('/proc/mounts', 'utf8');
      const hit = mounts
        .split('\n')
        .some((line) => {
          const parts = line.split(/\s+/);
          const mountPoint = parts[1];
          return mountPoint === '/mnt/data' || mountPoint === '/mnt';
        });
      mountHint = hit ? 'mounted' : underMntData ? 'path_ok_mount_unverified' : 'not_mnt_data';
    } else if (underMntData) {
      mountHint = 'path_ok_mount_unverified';
    } else {
      mountHint = 'not_mnt_data';
    }
  } catch {
    mountHint = underMntData ? 'path_ok_mount_unverified' : 'check_failed';
  }

  return {
    status: integrity === 'ok' && meta.exists ? 'ok' : 'degraded',
    time: new Date().toISOString(),
    dbPath,
    expectedProdPath: '/mnt/data/inventory.db',
    pathMatchesProd: dbPath.replace(/\\/g, '/') === '/mnt/data/inventory.db',
    cfs: {
      underMntData,
      mountHint,
    },
    file: meta,
    walFile: walMeta,
    shmFile: shmMeta,
    integrityCheck: integrity,
    counts,
  };
}

export { backupDatabaseFile } from './dbBackupService.js';
