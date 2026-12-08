export const warehouseLabels = { customer: '客供仓', aibot: 'AIBOT 仓', unknown: '历史未分仓' };
export const isDualWarehouseFactory = name => String(name || '').includes('睿思凯');
export function normalizeWarehouse(value) {
  const key = String(value ?? '').normalize('NFKC').replace(/\s/g, '').toLowerCase();
  if (['客供', '客供仓', '客供-airbot', 'customer'].includes(key)) return 'customer';
  if (['aibot', 'aibot仓', 'airbot仓库'].includes(key)) return 'aibot';
  return null;
}
export const warehouseOf = row => /^warehouse:(customer|aibot):(?:code|erp):/.exec(row.identity_key)?.[1] || 'unknown';
