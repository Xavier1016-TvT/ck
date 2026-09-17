/** 库位备注可选货区；可自填货架位如 A-01-03，不强制 */
export const WAREHOUSE_ZONE_CODES = ['A', 'B', 'C', 'D', 'E', 'G', 'H', 'N'];

export const WAREHOUSE_ZONE_OPTIONS = [
  ...WAREHOUSE_ZONE_CODES.map((code) => ({
    value: `${code}区`,
    label: `${code}区`,
  })),
  { value: '临时区', label: '临时区' },
];
