export const PRODUCT_KIND = {
  assembly: 'assembly',
  project: 'project',
};

export const PRODUCT_KIND_OPTIONS = [
  { value: 'assembly', label: '单板（一块要贴片的板，挂 BOM / PCB）' },
  { value: 'project', label: '项目（整机 / 多项产品，只引用单板）' },
];

export const PRODUCT_KIND_LABEL = {
  assembly: '单板',
  project: '项目',
};

export function productBindOptions(products, { forBom = false } = {}) {
  return (products || []).map((p) => {
    const isProject = p.kind === 'project';
    return {
      value: p.id,
      disabled: forBom && isProject,
      label: `${isProject ? '[项目] ' : ''}${p.productCode} ${p.productName || ''}${
        forBom && isProject ? '（项目不能挂 BOM，请先改成单板）' : ''
      }`,
    };
  });
}
