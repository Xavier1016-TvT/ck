/** 与后端 categories.js PACK_OPTIONS_BY_SUB 保持一致 */
export const MATERIAL_PACK_OPTIONS = {
  电感: [
    { value: 'X', label: '小盘' },
    { value: 'D', label: '大盘' },
  ],
  二极管: [
    { value: 'X', label: '小盘' },
    { value: 'D', label: '大盘' },
  ],
  MOS: [
    { value: 'X', label: '小盘' },
    { value: 'D', label: '大盘' },
  ],
  IC: [
    { value: 'T', label: '托盘' },
    { value: 'X', label: '小盘' },
    { value: 'D', label: '大盘' },
  ],
};

export function packOptionsForSubcategory(subcategory) {
  if (!subcategory) return null;
  return MATERIAL_PACK_OPTIONS[subcategory] || null;
}
