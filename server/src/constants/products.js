/**
 * 产品档案编码
 * 单板 PCBA：A + 1 + 4 位流水 → A10001
 * 半成品 MOD：M + D + 4 位流水 → MD0001
 */
export const PRODUCT_CATEGORY_PCBA = 'PCBA';
export const PRODUCT_CATEGORY_SEMI = '半成品';

export const PRODUCT_CODE_PREFIX_PCBA = 'A1';
export const PRODUCT_CODE_PREFIX_SEMI = 'MD';

export const PRODUCT_CATEGORIES = [
  { code: 'PCBA', label: 'PCBA', prefix: PRODUCT_CODE_PREFIX_PCBA },
  { code: '半成品', label: '半成品', prefix: PRODUCT_CODE_PREFIX_SEMI },
];

export const PRODUCT_KIND = {
  assembly: 'assembly',
  semi: 'semi',
  project: 'project',
};

export const PRODUCT_KIND_LABEL = {
  assembly: '单板',
  semi: '半成品',
  project: '项目',
};

export function normalizeProductKind(value, fallback = PRODUCT_KIND.assembly) {
  const v = String(value || '').trim().toLowerCase();
  if (v === PRODUCT_KIND.project || v === '项目') return PRODUCT_KIND.project;
  if (v === PRODUCT_KIND.semi || v === '半成品' || v === 'module' || v === '核心板') {
    return PRODUCT_KIND.semi;
  }
  if (v === PRODUCT_KIND.assembly || v === '组成' || v === '单板' || v === '底板') {
    return PRODUCT_KIND.assembly;
  }
  return fallback;
}

/** 单板、半成品都可以挂 BOM、被项目引用；项目不行 */
export function isBoardKind(kind) {
  const k = normalizeProductKind(kind);
  return k === PRODUCT_KIND.assembly || k === PRODUCT_KIND.semi;
}

export function categoryForKind(kind) {
  return normalizeProductKind(kind) === PRODUCT_KIND.semi
    ? PRODUCT_CATEGORY_SEMI
    : PRODUCT_CATEGORY_PCBA;
}

export function resolveProductCodePrefix(category, kind) {
  if (normalizeProductKind(kind, null) === PRODUCT_KIND.semi) return PRODUCT_CODE_PREFIX_SEMI;
  const text = String(category || '').trim();
  if (!text || text.toUpperCase() === 'PCBA') return PRODUCT_CODE_PREFIX_PCBA;
  if (text === '半成品' || text.toUpperCase() === 'MOD' || text.toUpperCase() === 'MD') {
    return PRODUCT_CODE_PREFIX_SEMI;
  }
  const hit = PRODUCT_CATEGORIES.find(
    (c) => c.code.toUpperCase() === text.toUpperCase() || c.label.toUpperCase() === text.toUpperCase()
  );
  return hit?.prefix || PRODUCT_CODE_PREFIX_PCBA;
}
