import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config/index.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';

const BACKUP_TZ = process.env.BACKUP_TZ || 'Asia/Shanghai';

export function getBackupKeepDays() {
  const n = Number(process.env.BACKUP_KEEP_DAYS || 14);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 14;
}

export function getBackupHour() {
  const n = Number(process.env.BACKUP_HOUR || 2);
  return Number.isFinite(n) && n >= 0 && n <= 23 ? Math.floor(n) : 2;
}

export function resolveBackupDir(dbPath = config.dbPath) {
  if (process.env.BACKUP_DIR) {
    return path.resolve(process.env.BACKUP_DIR);
  }
  return path.join(path.dirname(dbPath), 'backups');
}

export function resolveBackupLogPath(backupDir = resolveBackupDir()) {
  return path.join(backupDir, 'backup.log');
}

/** Asia/Shanghai → inventory_backup_YYYY-MM-DD_HH-mm-ss.db */
export function formatBackupStamp(date = new Date(), timeZone = BACKUP_TZ) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')}_${get('hour')}-${get('minute')}-${get('second')}`;
}

export function formatBackupFileName(date = new Date()) {
  return `inventory_backup_${formatBackupStamp(date)}.db`;
}

function escapeSqlPath(p) {
  return String(p).replace(/'/g, "''");
}

function appendBackupLog(backupDir, entry) {
  fs.mkdirSync(backupDir, { recursive: true });
  const logPath = resolveBackupLogPath(backupDir);
  const block = [
    '[backup]',
    `time: ${entry.time}`,
    `source: ${entry.source}`,
    `target: ${entry.target}`,
    `size: ${entry.size ?? ''}`,
    `status: ${entry.status}`,
    entry.error ? `error: ${entry.error}` : null,
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');
  fs.appendFileSync(logPath, `${block}\n`, 'utf8');
  return logPath;
}

/**
 * 删除超过保留天数的 inventory_backup_*.db
 */
export function pruneOldBackups(backupDir = resolveBackupDir(), keepDays = getBackupKeepDays()) {
  if (!fs.existsSync(backupDir)) return { deleted: [], kept: 0 };
  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000;
  const deleted = [];
  let kept = 0;
  for (const name of fs.readdirSync(backupDir)) {
    if (!/^inventory_backup_.*\.db$/i.test(name)) continue;
    const full = path.join(backupDir, name);
    let mtime;
    try {
      mtime = fs.statSync(full).mtimeMs;
    } catch {
      continue;
    }
    if (mtime < cutoff) {
      try {
        fs.unlinkSync(full);
        deleted.push(name);
      } catch {
        /* ignore single file failure */
      }
    } else {
      kept += 1;
    }
  }
  return { deleted, kept, keepDays };
}

function vacuumInto(db, backupPath) {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    /* ignore */
  }
  db.exec(`VACUUM INTO '${escapeSqlPath(backupPath)}'`);
}

/**
 * 完整 SQLite 文件备份（VACUUM INTO）+ 写日志 + 滚动删除
 * @param {{ useOpenConnection?: boolean }} options
 */
export function backupDatabaseFile(options = {}) {
  const { useOpenConnection = true } = options;
  const dbPath = config.dbPath;
  const backupDir = resolveBackupDir(dbPath);
  const time = new Date().toISOString();
  const fileName = formatBackupFileName(new Date());
  const backupPath = path.join(backupDir, fileName);

  fs.mkdirSync(backupDir, { recursive: true });

  if (!fs.existsSync(dbPath)) {
    appendBackupLog(backupDir, {
      time,
      source: dbPath,
      target: backupPath,
      size: '',
      status: 'failed',
      error: 'source database missing',
    });
    throw new AppError(`数据库文件不存在: ${dbPath}`, 500);
  }

  if (fs.existsSync(backupPath)) {
    appendBackupLog(backupDir, {
      time,
      source: dbPath,
      target: backupPath,
      size: '',
      status: 'failed',
      error: 'backup file already exists',
    });
    throw new AppError(`备份文件已存在: ${backupPath}`, 500);
  }

  let ownedDb = null;
  try {
    const db = useOpenConnection ? getDb() : (ownedDb = new DatabaseSync(dbPath));
    vacuumInto(db, backupPath);

    const st = fs.statSync(backupPath);
    if (!st.size) {
      throw new AppError('备份文件大小为 0', 500);
    }

    const prune = pruneOldBackups(backupDir, getBackupKeepDays());
    const logPath = appendBackupLog(backupDir, {
      time,
      source: dbPath,
      target: backupPath,
      size: st.size,
      status: 'success',
    });

    return {
      backupPath,
      fileName,
      sizeBytes: st.size,
      updatedAt: st.mtime.toISOString(),
      sourceDbPath: dbPath,
      backupDir,
      logPath,
      prune,
      keepDays: getBackupKeepDays(),
    };
  } catch (err) {
    appendBackupLog(backupDir, {
      time,
      source: dbPath,
      target: backupPath,
      size: '',
      status: 'failed',
      error: err.message || String(err),
    });
    try {
      if (fs.existsSync(backupPath) && fs.statSync(backupPath).size === 0) {
        fs.unlinkSync(backupPath);
      }
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    if (ownedDb) {
      try {
        ownedDb.close();
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * 将备份恢复到生产库路径。恢复前自动备份当前库。
 * 调用方应确保应用已停止写库（推荐停服务后执行脚本）。
 */
export function restoreDatabaseFile(backupFile, targetDbPath = config.dbPath) {
  const source = path.resolve(backupFile);
  if (!fs.existsSync(source)) {
    throw new AppError(`备份文件不存在: ${source}`, 400);
  }
  if (!source.toLowerCase().endsWith('.db')) {
    throw new AppError('备份文件必须是 .db', 400);
  }

  const target = path.resolve(targetDbPath);
  const backupDir = resolveBackupDir(target);
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });

  const safetyName = `inventory_backup_before_restore_${formatBackupStamp(new Date())}.db`;
  const safetyPath = path.join(backupDir, safetyName);
  const time = new Date().toISOString();

  if (fs.existsSync(target)) {
    fs.copyFileSync(target, safetyPath);
    appendBackupLog(backupDir, {
      time,
      source: target,
      target: safetyPath,
      size: fs.statSync(safetyPath).size,
      status: 'pre_restore_safety_ok',
    });
  }

  // 清理 WAL/SHM，避免旧日志覆盖恢复后的主库
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const side = `${target}${suffix}`;
    if (fs.existsSync(side)) {
      try {
        fs.unlinkSync(side);
      } catch {
        /* ignore */
      }
    }
  }

  fs.copyFileSync(source, target);
  const st = fs.statSync(target);

  appendBackupLog(backupDir, {
    time: new Date().toISOString(),
    source,
    target,
    size: st.size,
    status: 'restore_success',
  });

  return {
    restoredFrom: source,
    targetDbPath: target,
    safetyBackupPath: fs.existsSync(safetyPath) ? safetyPath : null,
    sizeBytes: st.size,
  };
}
