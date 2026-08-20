export const PRODUCTION_FLOW = [
  { key: 'draft', label: '未下单', color: '#8c8c8c' },
  { key: 'in_production', label: '生产中', color: '#1677ff' },
  { key: 'closed', label: '已结单', color: '#389e0d' },
];

export const PRODUCTION_FLOW_COLOR = {
  draft: 'default',
  in_production: 'blue',
  closed: 'success',
};

export const PRODUCTION_SUB_STAGE = [
  { key: 'wait_prep', label: '待备料', color: 'default' },
  { key: 'prepping', label: '备料中', color: 'processing' },
  { key: 'prepped', label: '已备料/待送厂', color: 'cyan' },
  { key: 'sent', label: '已送厂', color: 'geekblue' },
  { key: 'at_factory', label: '生产中', color: 'blue' },
  { key: 'partial_return', label: '部分贴回', color: 'orange' },
  { key: 'all_returned', label: '已全部贴回', color: 'gold' },
];

export const PRODUCTION_SUB_STAGE_COLOR = Object.fromEntries(
  PRODUCTION_SUB_STAGE.map((s) => [s.key, s.color])
);
