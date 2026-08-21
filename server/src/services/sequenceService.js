import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';

function todayStamp() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10).replace(/-/g, '');
}

/**
 * 生成业务单号：PREFIX + yyyyMMdd + 序号
 * IN/OUT/ADJ/TXN 用 3 位；流水号格式：ls + yyyyMMdd + 序号
 */
export function nextBizNo(bizType, prefix, pad = 3) {
  const db = getDb();
  const bizDate = todayStamp();
  const row = db
    .prepare(
      `SELECT current_value FROM sequence_counters WHERE biz_type = ? AND biz_date = ?`
    )
    .get(bizType, bizDate);

  let next = 1;
  if (row) {
    next = row.current_value + 1;
    db.prepare(
      `UPDATE sequence_counters SET current_value = ? WHERE biz_type = ? AND biz_date = ?`
    ).run(next, bizType, bizDate);
  } else {
    db.prepare(
      `INSERT INTO sequence_counters (biz_type, biz_date, current_value) VALUES (?, ?, ?)`
    ).run(bizType, bizDate, next);
  }

  return `${prefix}${bizDate}${String(next).padStart(pad, '0')}`;
}

/** 生产单号：AB + YYYYMMDD + 两位流水，按天从 01 起。不改历史单号。 */
export function nextWorkOrderNo() {
  const db = getDb();
  const date = todayStamp();
  const prefix = `AB${date}`;
  const existing = db
    .prepare(`SELECT order_no FROM work_orders WHERE order_no LIKE ?`)
    .all(`${prefix}%`);
  let max = 0;
  const re = new RegExp(`^${prefix}(\\d{2})$`);
  for (const r of existing) {
    const m = String(r.order_no || '').match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  const seq = db
    .prepare(`SELECT current_value FROM sequence_counters WHERE biz_type = ? AND biz_date = ?`)
    .get('WO_AB', date);
  max = Math.max(max, Number(seq?.current_value) || 0);
  const next = max + 1;
  if (next > 99) throw new AppError('当天生产单号已用完', 400);
  if (seq) {
    db.prepare(
      `UPDATE sequence_counters SET current_value = ? WHERE biz_type = ? AND biz_date = ?`
    ).run(next, 'WO_AB', date);
  } else {
    db.prepare(
      `INSERT INTO sequence_counters (biz_type, biz_date, current_value) VALUES (?, ?, ?)`
    ).run('WO_AB', date, next);
  }
  return `${prefix}${String(next).padStart(2, '0')}`;
}
