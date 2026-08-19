import { AutoComplete } from 'antd';
import { WAREHOUSE_ZONE_OPTIONS } from '../constants/warehouseZones';

export default function LocationRemarkInput({
  value,
  onChange,
  disabled,
  style,
  placeholder = '可选 A区，也可自填',
}) {
  return (
    <AutoComplete
      allowClear
      value={value ?? ''}
      onChange={(v) => onChange?.(v ?? '')}
      disabled={disabled}
      options={WAREHOUSE_ZONE_OPTIONS}
      placeholder={placeholder}
      filterOption={(input, option) =>
        String(option?.value || '')
          .toLowerCase()
          .includes(String(input || '').toLowerCase())
      }
      style={{ width: '100%', ...style }}
    />
  );
}
