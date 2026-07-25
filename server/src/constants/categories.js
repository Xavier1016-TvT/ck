/**
 * 物料固定分类（一期写死）
 * code 存库；label / children 给前端展示
 */
export const MATERIAL_CATEGORIES = [
  {
    code: 'passive',
    label: '无源元器件',
    children: ['电阻', '电容', '电感', '晶振', '滤波器'],
  },
  {
    code: 'semiconductor',
    label: '半导体器件',
    children: ['二极管', '三极管 BJT', 'MOS', 'IC', '传感器'],
  },
  {
    code: 'connector',
    label: '连接器',
    children: ['线对板针座', 'USB连接器', '排针', '排母', '卡座'],
  },
  {
    code: 'switch_fuse',
    label: '开关、保险丝',
    children: ['按键开关', '拨动开关', '轻触开关', '自恢复保险丝 PTC'],
  },
  {
    code: 'pcb',
    label: 'PCB',
    children: ['裸板'],
  },
  {
    code: 'pcba',
    label: 'PCBA',
    children: ['已贴片'],
  },
];

export const CATEGORY_CODE_SET = new Set(MATERIAL_CATEGORIES.map((c) => c.code));

export function isValidCategory(code) {
  return CATEGORY_CODE_SET.has(code);
}

export function getCategoryLabel(code) {
  return MATERIAL_CATEGORIES.find((c) => c.code === code)?.label ?? code;
}

export function isValidSubcategory(categoryCode, subcategory) {
  if (!subcategory) return true;
  const cat = MATERIAL_CATEGORIES.find((c) => c.code === categoryCode);
  if (!cat) return false;
  return cat.children.includes(subcategory);
}
