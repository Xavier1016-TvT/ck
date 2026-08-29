export const PRODUCT_KIND = {
  assembly: 'assembly',
  semi: 'semi',
  project: 'project',
};

export const PRODUCT_KIND_OPTIONS = [
  { value: 'assembly', label: '单板（底板等，一块要贴片的板，挂 BOM）' },
  { value: 'semi', label: '半成品（核心板等，同样挂 BOM）' },
  { value: 'project', label: '项目（整机，引用单板和半成品）' },
];

export const PRODUCT_KIND_LABEL = {
  assembly: '单板',
  semi: '半成品',
  project: '项目',
};

export function isBoardKind(kind) {
  return kind === PRODUCT_KIND.assembly || kind === PRODUCT_KIND.semi;
}

export function productKindTag(kind) {
  return PRODUCT_KIND_LABEL[kind] || PRODUCT_KIND_LABEL.assembly;
}

export function productBindOptions(products, { forBom = false } = {}) {
  return (products || []).map((p) => {
    const isProject = p.kind === 'project';
    const tag = productKindTag(p.kind);
    return {
      value: p.id,
      disabled: forBom && isProject,
      label: `[${tag}] ${p.productCode} ${p.productName || ''}${
        forBom && isProject ? '（项目不能挂 BOM）' : ''
      }`,
    };
  });
}
