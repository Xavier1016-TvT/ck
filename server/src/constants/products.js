/**
 * 产品档案编码（原物料 PCBA 规则迁入）
 * 大类 A + 子类 1 + 4 位流水 → A10001
 */
export const PRODUCT_CATEGORY_PCBA = 'PCBA';

/** 默认产品编码前缀（PCBA） */
export const PRODUCT_CODE_PREFIX_PCBA = 'A1';

export const PRODUCT_CATEGORIES = [
  { code: 'PCBA', label: 'PCBA', prefix: 'A1' },
];

export function resolveProductCodePrefix(category) {
  const text = String(category || '').trim().toUpperCase();
  if (!text || text === 'PCBA') return PRODUCT_CODE_PREFIX_PCBA;
  const hit = PRODUCT_CATEGORIES.find(
    (c) => c.code.toUpperCase() === text || c.label.toUpperCase() === text
  );
  return hit?.prefix || PRODUCT_CODE_PREFIX_PCBA;
}
