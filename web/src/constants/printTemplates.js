/** 备料打印模板：同一份备料数据，配料表给仓库，送厂单给外协厂。 */

export const PREP_PRINT_FIELDS = [
  { key: 'seq', label: '序号', type: 'index' },
  { key: 'materialCode', label: '物料编码' },
  { key: 'materialName', label: '物料名称' },
  { key: 'spec', label: '型号' },
  { key: 'package', label: '规格' },
  { key: 'brand', label: '品牌' },
  { key: 'bomQty', label: '需求量', type: 'number' },
  { key: 'bookQty', label: '可用库存', type: 'stock' },
  { key: 'actualQty', label: '实际寄送', type: 'blank' },
  { key: 'remark', label: '备注' },
  { key: 'lockedQty', label: '锁定', type: 'number' },
  { key: 'issuedQty', label: '已出库', type: 'number' },
];

export const FACTORY_PRINT_FIELDS = [
  { key: 'seq', label: '序号', type: 'index' },
  { key: 'materialCode', label: '物料编码' },
  { key: 'materialName', label: '物料名称' },
  { key: 'spec', label: '型号' },
  { key: 'package', label: '规格' },
  { key: 'brand', label: '品牌' },
  { key: 'bomQty', label: '需求量', type: 'number' },
  { key: 'actualQty', label: '实际寄送', type: 'number' },
  { key: 'remark', label: '备注' },
];

const PREP_VISIBLE = [
  'seq',
  'materialCode',
  'materialName',
  'spec',
  'package',
  'brand',
  'bomQty',
  'bookQty',
  'actualQty',
  'remark',
];

const FACTORY_VISIBLE = [
  'seq',
  'materialCode',
  'materialName',
  'brand',
  'bomQty',
  'actualQty',
  'remark',
];

function withVisibility(catalog, visibleKeys) {
  const on = new Set(visibleKeys);
  return catalog.map((f) => ({ ...f, visible: on.has(f.key) }));
}

export const PRINT_TEMPLATES = {
  prep: {
    id: 'prep',
    title: '配料表',
    page: 'landscape',
    fields: withVisibility(PREP_PRINT_FIELDS, PREP_VISIBLE),
  },
  factory: {
    id: 'factory',
    title: '送厂单',
    page: 'portrait',
    fields: withVisibility(FACTORY_PRINT_FIELDS, FACTORY_VISIBLE),
  },
};

export function isPrintKind(v) {
  return v === 'prep' || v === 'factory';
}

export function cellValue(field, row, index) {
  if (field.type === 'index') return index + 1;
  if (field.type === 'blank') return '';
  if (field.key === 'bookQty' || field.type === 'stock') {
    if (row.unmatched) return '未匹配';
    const n = row.bookQty ?? row.stockQty;
    return n == null || n === '' ? '' : n;
  }
  const v = row[field.key];
  if (field.key === 'remark' || field.key === 'brand') {
    if (v == null) return '';
    const s = String(v).trim();
    return s === '' || s === '0' ? '' : s;
  }
  if (v == null || v === '') return '';
  return v;
}

export function isNumberField(field) {
  return field.type === 'number';
}
