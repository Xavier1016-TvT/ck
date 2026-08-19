import { FilterFilled } from '@ant-design/icons';

/**
 * Ant Design 表头选项筛选（可搜索勾选）
 * options: string[] | { text, value }[]
 */
export function optionColumnFilterProps({ options = [], multiple = true } = {}) {
  const filters = (options || [])
    .map((o) => {
      if (o == null || o === '') return null;
      if (typeof o === 'string' || typeof o === 'number') {
        const v = String(o);
        return { text: v, value: v };
      }
      const value = o.value != null ? String(o.value) : '';
      if (!value) return null;
      return { text: o.text || o.label || value, value };
    })
    .filter(Boolean);

  return {
    filters,
    filterSearch: true,
    filterMultiple: multiple,
    filterIcon: (filtered) => (
      <FilterFilled style={{ color: filtered ? '#1677ff' : undefined }} />
    ),
  };
}

/** 把 Table onChange 的 column filter 值规范成数组 */
export function normalizeFilterValues(raw) {
  if (raw == null) return undefined;
  const arr = (Array.isArray(raw) ? raw : [raw])
    .map((v) => String(v).trim())
    .filter(Boolean);
  return arr.length ? arr : undefined;
}
