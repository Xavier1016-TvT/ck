export const PRODUCT_KIND = {
  assembly: 'assembly',
  project: 'project',
};

export const PRODUCT_KIND_OPTIONS = [
  { value: 'assembly', label: '组成（实际生产板，挂 BOM / PCB）' },
  { value: 'project', label: '项目（最终产品，只引用组成）' },
];

export const PRODUCT_KIND_LABEL = {
  assembly: '组成',
  project: '项目',
};

export function productBindOptions(products, { forBom = false } = {}) {
  return (products || []).map((p) => {
    const isProject = p.kind === 'project';
    return {
      value: p.id,
      disabled: forBom && isProject,
      label: `${isProject ? '[项目] ' : ''}${p.productCode} ${p.productName || ''}${
        forBom && isProject ? '（项目不能挂 BOM，请先改成组成）' : ''
      }`,
    };
  });
}
