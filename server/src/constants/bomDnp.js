/** BOM 不贴：NC / DNP / 不贴。不算生产需求，不锁定、不备料、不采购。 */

const EXACT = new Set([
  'nc',
  'n.c',
  'n.c.',
  'dnp',
  'd.n.p',
  'd.n.p.',
  'nf',
  'noplace',
  'notfitted',
  'notpopulated',
  'donotpopulate',
  'donotfit',
  '不贴',
  '不装',
  '不贴装',
  '不装配',
]);

export function normalizeDnpToken(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[（）()[\]【】]/g, '');
}

export function isDnpToken(value) {
  const token = normalizeDnpToken(value);
  if (!token) return false;
  if (EXACT.has(token)) return true;
  if (token === 'nc/不贴' || token.startsWith('nc/') || token.endsWith('/nc')) return true;
  if (token.includes('不贴')) return true;
  return false;
}

export function isDnpBomLine(raw = {}) {
  if (raw.dnp === true || raw.dnp === 1 || raw.nc === true || Number(raw.dnp) === 1) return true;
  const qtyRaw = raw.quantityRaw ?? raw.qtyRaw;
  if (qtyRaw != null && qtyRaw !== '' && isDnpToken(qtyRaw)) return true;
  const fitted = raw.fitted ?? raw.populate ?? raw.assembly;
  if (fitted != null && fitted !== '' && isDnpToken(fitted)) return true;
  const fields = [
    raw.materialCode,
    raw.materialCodeIn,
    raw.spec,
    raw.bomSpec,
    raw.materialName,
    raw.bomName,
    raw.comment,
    raw.remark,
  ];
  return fields.some((value) => isDnpToken(value));
}

export function isDnpSnapshotRow(row = {}) {
  if (Number(row.dnp) === 1) return true;
  return isDnpBomLine({
    materialCode: row.material_code || row.materialCode,
    spec: row.spec,
    materialName: row.material_name || row.materialName,
    remark: row.remark,
  });
}
