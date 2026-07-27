import { getDb } from '../db/index.js';

function todayStamp() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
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
