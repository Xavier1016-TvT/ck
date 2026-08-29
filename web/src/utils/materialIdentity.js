/**
 * 物料身份证：统一展示用文案
 * 术语（核对场景）：型号=原厂料号(spec)，规格=封装(package)，属性/品牌=brand
 */

export function formatMaterialTitle(m = {}) {
  const code = m.materialCode || m.code || '';
  const spec = m.spec || m.bomSpec || '';
  if (code && spec) return `${code} · ${spec}`;
  return code || spec || '-';
}

/** 第二行：品牌 · 封装 · 当前库存 */
export function formatMaterialSubtitle(m = {}) {
  const brand = m.brand || m.manufacturer || m.bomBrand || '';
  const pkg = m.package || m.bomPackage || '';
  const parts = [];
  if (brand) parts.push(brand);
  if (pkg) parts.push(pkg);
  const qty = m.quantity ?? m.currentQty ?? m.stockQty;
  if (qty !== undefined && qty !== null && qty !== '') {
    parts.push(`当前库存 ${qty}`);
  }
  return parts.length ? parts.join(' · ') : '';
}

export function formatMaterialIdentityLines(m = {}) {
  return {
    title: formatMaterialTitle(m),
    subtitle: formatMaterialSubtitle(m),
    code: m.materialCode || m.code || '',
    spec: m.spec || m.bomSpec || '',
    brand: m.brand || m.manufacturer || m.bomBrand || '',
    package: m.package || m.bomPackage || '',
    quantity: m.quantity ?? m.currentQty ?? m.stockQty,
  };
}
