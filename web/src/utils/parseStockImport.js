import * as XLSX from 'xlsx';

function pick(row, keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return String(row[key]).trim();
    }
  }
  return '';
}

/** 解析出入库导入表：编码 / 规格 / 封装 / 数量 / 领用 */
export function parseStockImportFile(file) {
  return file.arrayBuffer().then((buffer) => {
    const workbook = XLSX.read(buffer, { type: 'array' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    const items = rows
      .map((row) => ({
        materialCode: pick(row, ['编码', '料号', '新料号', 'materialCode', 'code']),
        spec: pick(row, ['规格', '规格型号', 'spec']) || undefined,
        package: pick(row, ['封装', 'package']) || undefined,
        quantity: Number(pick(row, ['数量', 'qty', 'quantity'])),
        recipient: pick(row, ['领用', '领用人', '部门', '产线', 'department']) || undefined,
        remark: pick(row, ['备注', 'remark']) || undefined,
        locationRemark:
          pick(row, ['库位备注', '库位', '货位', '建议货位', 'location', 'locationRemark']) ||
          undefined,
      }))
      .filter((it) => it.materialCode);
    return items;
  });
}
