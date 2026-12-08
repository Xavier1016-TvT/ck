/** 功能类型：子分类不变，仅供搜索/筛选，不进编码 */
export const FUNC_OPTIONS_BY_SUB = {
  IC: [
    { value: 'LDO', label: 'LDO' },
    { value: 'DC-DC', label: 'DC-DC' },
    { value: '电流计', label: '电流计' },
    { value: 'MCU', label: 'MCU' },
    { value: '运放', label: '运放' },
    { value: 'EEPROM', label: 'EEPROM' },
    { value: 'NOR FLASH', label: 'NOR FLASH' },
    { value: 'NAND FLASH', label: 'NAND FLASH' },
    { value: 'SRAM', label: 'SRAM' },
    { value: 'DRAM', label: 'DRAM' },
    { value: '其他 IC', label: '其他 IC' },
  ],
  二极管: [
    { value: 'LED', label: 'LED' },
    { value: '稳压', label: '稳压' },
    { value: '肖特基', label: '肖特基' },
    { value: '开关', label: '开关' },
    { value: 'TVS', label: 'TVS' },
  ],
};

export function funcOptionsFor(subcategory) {
  return FUNC_OPTIONS_BY_SUB[subcategory] || [];
}

export function funcPlaceholder(subcategory) {
  if (subcategory === 'IC') return '选择 IC 功能类型';
  if (subcategory === '二极管') return '如 LED';
  return '可选，库存可搜';
}
