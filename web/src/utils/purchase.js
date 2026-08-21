export function shipToLabel(v) {
  const s = String(v || '').trim();
  if (!s || s === '仓库' || s === '公司仓库' || s === '本公司') return '公司仓库';
  return s;
}

export function isWarehouseShipTo(v) {
  const s = String(v || '').trim();
  return !s || s === '仓库' || s === '公司仓库' || s === '本公司';
}

export function formatAmount(v) {
  if (v == null || v === '') return '-';
  const n = Number(v);
  if (!Number.isFinite(n)) return '-';
  return n.toFixed(2);
}

export function lineAmount(quantity, unitPrice) {
  if (unitPrice === undefined || unitPrice === null || unitPrice === '') return null;
  const p = Number(unitPrice);
  const q = Number(quantity);
  if (!Number.isFinite(p) || !Number.isFinite(q)) return null;
  return Math.round(q * p * 100) / 100;
}
