/**
 * 产品档案编码（原物料 PCBA 规则迁入）
 * 大类 A + 子类 1 + 4 位流水 → A10001
 */
export const PRODUCT_CATEGORY_PCBA = 'PCBA';

/** 默认产品编码前缀（PCBA） */
export const PRODUCT_CODE_PREFIX_PCBA = 'A1';

export const PRODUCT_KIND = {
  assembly: 'assembly',
  project: 'project',
};

export const PRODUCT_KIND_LABEL = {
  assembly: '单板',
  project: '项目',
};

export function normalizeProductKind(value, fallback = PRODUCT_KIND.assembly) {
  const v = String(value || '').trim().toLowerCase();
  if (v === PRODUCT_KIND.project || v === '项目') return PRODUCT_KIND.project;
  if (v === PRODUCT_KIND.assembly || v === '组成' || v === '单板') return PRODUCT_KIND.assembly;
  return fallback;
}

export function resolveProductCodePrefix(category) {
  const text = String(category || '').trim().toUpperCase();
  if (!text || text === 'PCBA') return PRODUCT_CODE_PREFIX_PCBA;
  const hit = PRODUCT_CATEGORIES.find(
    (c) => c.code.toUpperCase() === text || c.label.toUpperCase() === text
  );
  return hit?.prefix || PRODUCT_CODE_PREFIX_PCBA;
}
