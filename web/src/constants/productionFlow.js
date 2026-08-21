export const PRODUCTION_FLOW = [
  { key: 'draft', label: '未下单', color: '#8c8c8c' },
  { key: 'in_production', label: '生产中', color: '#1677ff' },
  { key: 'closed', label: '已结单', color: '#389e0d' },
  { key: 'aborted', label: '已中止', color: '#d46b08' },
];

export const PRODUCTION_FLOW_COLOR = {
  draft: 'default',
  in_production: 'blue',
  closed: 'success',
  aborted: 'warning',
};
