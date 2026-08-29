/**
 * 物料固定分类（一期写死）
 * code 存库；label / children 给前端展示
 *
 * 新建编码与属性无关，跟已有档案同一套：大类1位 + 子类1位 + 4位流水。
 * 例：电阻 PR0001、电容 PC0001、电感 PL-X0001（小盘）/ PL-D0001（大盘）、磁珠 PZ0001、
 * IC 为 SI-T/SI-X/SI-D、PCB 裸板 B10001、半成品 MD0001 / MS0001、配件 FC0001。
 * P无源 S半导体 C连接器 K机电器件 B PCB A 成品PCBA M 半成品 F 配件
 */
export const MATERIAL_CATEGORIES = [
  {
    code: 'passive',
    label: '无源元器件',
    children: ['电阻', '合金电阻', '排阻', '热敏电阻', '电容', '钽电容', '固态电容', '电感', '磁珠', '晶振', '滤波器'],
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
    label: '机电器件',
    children: ['按键开关', '继电器', '蜂鸣器', '保险丝', '天线', '其他'],
  },
  {
    code: 'pcb',
    label: 'PCB',
    children: ['裸板'],
  },
  {
    code: 'pcba',
    label: '成品 PCBA',
    children: ['已贴片'],
  },
  {
    code: 'mod',
    label: '半成品',
    children: ['MOD', '半成品'],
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
  mod: 'M',
  accessory: 'F',
};

/** 子类字母（料号第2位），按「大类code + 子类名」 */
export const SUBCATEGORY_LETTER = {
  'passive:电阻': 'R',
  'passive:合金电阻': 'A',
  'passive:排阻': 'B',
  'passive:热敏电阻': 'N',
  'passive:电容': 'C',
  'passive:钽电容': 'T',
  'passive:固态电容': 'S',
  'passive:电感': 'L',
  'passive:磁珠': 'Z',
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
  'switch_fuse:继电器': 'Y',
  'switch_fuse:蜂鸣器': 'B',
  'switch_fuse:保险丝': 'R',
  'switch_fuse:天线': 'A',
  'switch_fuse:其他': 'O',
  // 旧子类名：编码查找仍能对上
  'switch_fuse:拨动开关': 'T',
  'switch_fuse:轻触开关': 'L',
  'switch_fuse:自恢复保险丝 PTC': 'R',
  'pcb:裸板': '1',
  'pcba:已贴片': '1',
  'mod:MOD': 'D',
  'mod:半成品': 'S',
  'accessory:电容器': 'C',
};

/** 电感 / 二极管 / MOS / IC 编码中间段：小盘-X 大盘-D 托盘-T */
export const PACK_OPTIONS_BY_SUB = {
  'passive:电感': [
    { value: 'X', label: '小盘' },
    { value: 'D', label: '大盘' },
  ],
  'semiconductor:二极管': [
    { value: 'X', label: '小盘' },
    { value: 'D', label: '大盘' },
  ],
  'semiconductor:MOS': [
    { value: 'X', label: '小盘' },
    { value: 'D', label: '大盘' },
  ],
  'semiconductor:IC': [
    { value: 'T', label: '托盘' },
    { value: 'X', label: '小盘' },
    { value: 'D', label: '大盘' },
  ],
};

const PACK_LETTER_MAP = {
  X: 'X',
  D: 'D',
  T: 'T',
  小盘: 'X',
  大盘: 'D',
  托盘: 'T',
};

export function resolvePackLetter(raw) {
  if (raw == null || raw === '') return '';
  const text = String(raw).trim();
  return PACK_LETTER_MAP[text] || PACK_LETTER_MAP[text.toUpperCase()] || '';
}

export function packOptionsFor(categoryCode, subcategory) {
  const cat = resolveCategoryCode(categoryCode) || categoryCode;
  const sub = normalizeSubcategory(cat, subcategory);
  if (!cat || !sub) return null;
  return PACK_OPTIONS_BY_SUB[`${cat}:${sub}`] || null;
}

/** 档案编码前缀：PR / PL-X / SI-T / B1 … */
export function resolveMaterialCodePrefix(categoryCode, subcategory, packRaw) {
  const cat = resolveCategoryCode(categoryCode) || categoryCode;
  const sub = normalizeSubcategory(cat, subcategory);
  const letter1 = CATEGORY_LETTER[cat];
  const letter2 = sub ? SUBCATEGORY_LETTER[`${cat}:${sub}`] : '';
  if (!letter1 || !letter2) return null;
  const base = `${letter1}${letter2}`;
  const packLetter = resolvePackLetter(packRaw);
  return packLetter ? `${base}-${packLetter}` : base;
}

/**
 * 新建编码用类别缩写（TYPE）：IC / CAP / RES …
 * 键：大类code:子类名；无子类时用大类兜底 CATEGORY_TYPE_FALLBACK
 */
export const TYPE_CODE_ABBR = {
  'passive:电阻': 'RES',
  'passive:合金电阻': 'ARES',
  'passive:排阻': 'NR',
  'passive:热敏电阻': 'NTC',
  'passive:电容': 'CAP',
  'passive:钽电容': 'TCAP',
  'passive:固态电容': 'SCAP',
  'passive:电感': 'IND',
  'passive:磁珠': 'BEAD',
  'passive:晶振': 'XTAL',
  'passive:滤波器': 'FIL',
  'semiconductor:二极管': 'DIO',
  'semiconductor:三极管 BJT': 'BJT',
  'semiconductor:MOS': 'MOS',
  'semiconductor:IC': 'IC',
  'semiconductor:传感器': 'SNS',
  'connector:线对板针座': 'HDR',
  'connector:USB连接器': 'USB',
  'connector:排针': 'PIN',
  'connector:排母': 'SOCK',
  'connector:卡座': 'SLOT',
  'switch_fuse:按键开关': 'SW',
  'switch_fuse:继电器': 'RLY',
  'switch_fuse:蜂鸣器': 'BZ',
  'switch_fuse:保险丝': 'FUSE',
  'switch_fuse:天线': 'ANT',
  'switch_fuse:其他': 'OTH',
  'switch_fuse:拨动开关': 'TGL',
  'switch_fuse:轻触开关': 'TACT',
  'switch_fuse:自恢复保险丝 PTC': 'PTC',
  'pcb:裸板': 'PCB',
  'pcba:已贴片': 'PCBA',
  'mod:MOD': 'MD',
  'mod:半成品': 'HF',
  'accessory:电容器': 'ACC',
};

/** 未选子类时的大类兜底缩写 */
export const CATEGORY_TYPE_FALLBACK = {
  passive: 'PASS',
  semiconductor: 'SEMI',
  connector: 'CONN',
  switch_fuse: 'SWF',
  pcb: 'PCB',
  pcba: 'PCBA',
  mod: 'MD',
  accessory: 'ACC',
};

/** 解析类别缩写（优先子类） */
export function resolveTypeCode(categoryCode, subcategory) {
  const cat = resolveCategoryCode(categoryCode) || categoryCode;
  const sub = subcategory != null && subcategory !== '' ? String(subcategory).trim() : '';
  if (cat && sub) {
    const hit = TYPE_CODE_ABBR[`${cat}:${sub}`];
    if (hit) return hit;
  }
  return CATEGORY_TYPE_FALLBACK[cat] || null;
}

/** 品牌写入编码段：大写字母数字，最长 16 */
export function normalizeBrandSlug(brand) {
  const raw = String(brand || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');
  if (!raw) return '';
  return raw.slice(0, 16);
}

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
  if (cat.children.includes(subcategory)) return true;
  const normalized = normalizeSubcategory(categoryCode, subcategory);
  return !!(normalized && cat.children.includes(normalized));
}

/** 子类规范化（旧名归并） */
export function normalizeSubcategory(categoryCode, subcategory) {
  if (subcategory == null || subcategory === '') return null;
  const sub = String(subcategory).trim();
  if (categoryCode === 'mod') {
    if (['模块', 'mod', 'MOD'].includes(sub)) return 'MOD';
    if (sub === '半成品') return '半成品';
  }
  if (categoryCode === 'switch_fuse') {
    if (['拨动开关', '轻触开关', '按键开关'].includes(sub)) return '按键开关';
    if (['自恢复保险丝 PTC', 'PTC', '保险丝'].includes(sub)) return '保险丝';
    if (['天线', '天线座', '天线/天线座'].includes(sub)) return '天线';
    if (['其他', '其它'].includes(sub)) return '其他';
  }
  return sub;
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
    机电器件: 'switch_fuse',
    '机电器件（按键、开关、继电器、蜂鸣器）': 'switch_fuse',
    '开关、保险丝': 'switch_fuse',
    开关保险丝: 'switch_fuse',
    PCB: 'pcb',
    PCBA: 'pcba',
    '成品 PCBA': 'pcba',
    成品: 'pcba',
    MOD: 'mod',
    'MOD 模块': 'mod',
    模块: 'mod',
    半成品: 'mod',
    配件: 'accessory',
  };
  if (aliases[text]) return aliases[text];

  // 兼容曾带括号的长名称
  const hit = MATERIAL_CATEGORIES.find((c) => text.startsWith(c.label));
  return hit?.code || text;
}
