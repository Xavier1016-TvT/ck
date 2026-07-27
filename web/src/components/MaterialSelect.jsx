import { useRef, useState } from 'react';
import { Select, Spin } from 'antd';
import { fetchMaterials } from '../api/materials';

/**
 * 物料下拉（支持搜索编码/名称/规格/封装）
 * onChange(materialId, materialObject)
 */
export default function MaterialSelect({ value, onChange, disabled, allowClear = true }) {
  const [options, setOptions] = useState([]);
  const [fetching, setFetching] = useState(false);
  const timer = useRef(null);

  async function search(keyword) {
    setFetching(true);
    try {
      const data = await fetchMaterials({ q: keyword || '', page: 1, pageSize: 30 });
      setOptions(
        (data.list || []).map((m) => ({
          value: m.id,
          label: `${m.materialCode} | ${m.materialName}${m.spec ? ` | ${m.spec}` : ''}${m.package ? ` | ${m.package}` : ''}`,
          material: m,
        }))
      );
    } finally {
      setFetching(false);
    }
  }

  function handleSearch(text) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => search(text), 250);
  }

  return (
    <Select
      showSearch
      allowClear={allowClear}
      disabled={disabled}
      value={value}
      placeholder="搜索编码/名称/规格/封装"
      filterOption={false}
      onSearch={handleSearch}
      onDropdownVisibleChange={(open) => {
        if (open && options.length === 0) search('');
      }}
      onChange={(id, option) => onChange?.(id, option?.material)}
      notFoundContent={fetching ? <Spin size="small" /> : '无数据'}
      options={options}
      style={{ width: '100%', minWidth: 280 }}
      defaultActiveFirstOption={false}
    />
  );
}
