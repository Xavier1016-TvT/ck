import { backupDatabaseFile, getBackupHour, formatBackupStamp } from '../services/dbBackupService.js';

const TZ = process.env.BACKUP_TZ || 'Asia/Shanghai';

function shanghaiParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    weekday: 'short',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    second: Number(get('second')),
  };
}

/** 距离下一个 BACKUP_HOUR:00:00（上海时区）的毫秒数 */
export function msUntilNextBackup(now = new Date()) {
  const hour = getBackupHour();
  const cur = shanghaiParts(now);
  // 构造「今天 hour:00」相对当前的差值：用 UTC 推算不直观，改为轮询对齐
  // 简化：每分钟检查是否该跑；此处仍提供粗略 delay 用于首次对齐日志
  let delayMin =
    (hour - cur.hour) * 60 - cur.minute - (cur.second > 0 ? 1 : 0);
  if (delayMin <= 0) delayMin += 24 * 60;
  return delayMin * 60 * 1000;
}

function todayKey(now = new Date()) {
  const p = shanghaiParts(now);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * 进程内每日备份调度（适合 CloudBase 云托管持续运行）
 * 不依赖 crontab / 重启；每分钟检查是否到达设定整点。
 */
export function startDailyDbBackupScheduler() {
  if (process.env.BACKUP_SCHEDULE_ENABLED === '0') {
    console.log('[backup-scheduler] disabled (BACKUP_SCHEDULE_ENABLED=0)');
    return { stop() {} };
  }

  const targetHour = getBackupHour();
  let lastRunDay = null;
  let running = false;

  console.log(
    `[backup-scheduler] enabled tz=${TZ} hour=${targetHour}:00 keepDays=${process.env.BACKUP_KEEP_DAYS || 14}`
  );
  console.log(
    `[backup-scheduler] next window ~${Math.round(msUntilNextBackup() / 60000)} min (approx)`
  );

  const timer = setInterval(() => {
    const now = new Date();
    const p = shanghaiParts(now);
    const day = todayKey(now);
    if (p.hour !== targetHour || p.minute > 10) return;
    if (lastRunDay === day) return;
    if (running) return;

    running = true;
    lastRunDay = day;
    console.log(`[backup-scheduler] start daily backup ${formatBackupStamp(now)}`);
    try {
      const result = backupDatabaseFile({ useOpenConnection: true });
      console.log(
        `[backup-scheduler] ok file=${result.fileName} size=${result.sizeBytes} pruned=${result.prune.deleted.length}`
      );
    } catch (err) {
      console.error('[backup-scheduler] failed:', err.message || err);
      // 允许同一天在下一分钟重试
      lastRunDay = null;
    } finally {
      running = false;
    }
  }, 30 * 1000);

  if (typeof timer.unref === 'function') timer.unref();

  return {
    stop() {
      clearInterval(timer);
    },
  };
}
