/**
 * 料号/产品号流水：取该前缀下最小空号（0001 起），已占用的跳过。
 */

export function escapeCodePrefix(prefix) {
  return String(prefix || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 从编码列表中抽出某前缀后的正整数流水 */
export function usedSerialsForPrefix(codes, prefix) {
  const used = new Set();
  const re = new RegExp(`^${escapeCodePrefix(prefix)}(\\d+)$`, 'i');
  for (const code of codes) {
    const m = String(code || '').match(re);
    if (!m) continue;
    const n = Number(m[1]);
    if (Number.isInteger(n) && n > 0) used.add(n);
  }
  return used;
}

/** 1,2,3… 中第一个未占用的号 */
export function firstFreeSerial(used) {
  let n = 1;
  while (used.has(n)) n += 1;
  return n;
}

export function nextSerialFromCodes(codes, prefix) {
  return firstFreeSerial(usedSerialsForPrefix(codes, prefix));
}
