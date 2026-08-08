/**
 * 物料固定分类（一期写死）
 * code 存库；label / children 给前端展示
 *
 * 6 位编码：大类1位 + 子类1位 + 流水4位
 * 1P无源 2S半导体 3C连接器 4K开关保险丝 5B PCB 6A PCBA 7F 配件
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
  {
    code: 'accessory',
    label: '配件',
    children: ['电容器'],
  },
];

export const CATEGORY_CODE_SET = new Set(MATERIAL_CATEGORIES.map((c) => c.code));

/** 大类字母（料号第1位） */
export const CATEGORY_LETTER = {
  passive: 'P',
  semiconductor: 'S',
  connector: 'C',
  switch_fuse: 'K',
  pcb: 'B',
  pcba: 'A',
  accessory: 'F',
};

/** 子类字母（料号第2位），按「大类code + 子类名」 */
export const SUBCATEGORY_LETTER = {
  'passive:电阻': 'R',
  'passive:电容': 'C',
  'passive:电感': 'L',
  'passive:晶振': 'X',
  'passive:滤波器': 'F',
  'semiconductor:二极管': 'D',
  'semiconductor:三极管 BJT': 'T',
  'semiconductor:MOS': 'M',
  'semiconductor:IC': 'I',
  'semiconductor:传感器': 'N',
  'connector:线对板针座': 'W',
  'connector:USB连接器': 'U',
  'connector:排针': 'H',
  'connector:排母': 'F',
  'connector:卡座': 'S',
  'switch_fuse:按键开关': 'P',
  'switch_fuse:拨动开关': 'T',
  'switch_fuse:轻触开关': 'L',
  'switch_fuse:自恢复保险丝 PTC': 'R',
  'pcb:裸板': '1',
  'pcba:已贴片': '1',
  'accessory:电容器': 'C',
};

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

/** 导入时把中文大类名映射成 code */
export function resolveCategoryCode(raw) {
  if (!raw) return '';
  const text = String(raw).trim();
  if (CATEGORY_CODE_SET.has(text)) return text;

  const exact = MATERIAL_CATEGORIES.find((c) => c.label === text);
  if (exact) return exact.code;

  const aliases = {
    无源元器件: 'passive',
    半导体器件: 'semiconductor',
    连接器: 'connector',
    '开关、保险丝': 'switch_fuse',
    开关保险丝: 'switch_fuse',
    PCB: 'pcb',
    PCBA: 'pcba',
    配件: 'accessory',
  };
  if (aliases[text]) return aliases[text];

  // 兼容曾带括号的长名称
  const hit = MATERIAL_CATEGORIES.find((c) => text.startsWith(c.label));
  return hit?.code || text;
}
