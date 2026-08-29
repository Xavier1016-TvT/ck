/**
 * 统计 BOM 位号个数。
 * 支持分隔：逗号、分号、顿号、空白；忽略空段。
 */
export function countDesignators(raw) {
  const s = String(raw || '').trim();
  if (!s) return 0;
  const parts = s
    .split(/[,，;；、\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length;
}

/**
 * BOM 单板用量：有位号时以位号个数为准；否则用表格用量列。
 */
export function resolveBomQuantity({ designator, quantity, dnp = false } = {}) {
  const fromRefs = countDesignators(designator);
  if (fromRefs > 0) return fromRefs;
  const n = Number(quantity);
  if (Number.isFinite(n) && n > 0) return n;
  return dnp ? 0 : null;
}
