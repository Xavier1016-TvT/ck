import { useEffect, useRef, useState } from 'react';
import { Select, Spin } from 'antd';
import { fetchMaterial, fetchMaterials } from '../api/materials';
import { formatMaterialTitle } from '../utils/materialIdentity';

function toOption(m) {
  return {
    value: m.id,
    code: m.materialCode,
    spec: m.spec || '',
    package: m.package || '',
    brand: m.brand || '',
    quantity: m.quantity,
    label: formatMaterialTitle(m),
    material: m,
  };
}

/**
 * 物料下拉（搜索编码/型号/规格）
 * 下拉展示身份证：编码·型号 / 品牌·封装·库存；选中后表格里默认显示编码。
 */
export default function MaterialSelect({
  value,
  onChange,
  disabled,
  allowClear = true,
  category,
  placeholder = '搜索编码 / 型号 / 规格',
  compact = true,
  knownCode,
}) {
  const [options, setOptions] = useState([]);
  const [fetching, setFetching] = useState(false);
  const timer = useRef(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  function mergeOptions(list) {
    setOptions((prev) => {
      const next = list.map(toOption);
      const keep = prev.find((o) => o.value === valueRef.current);
      if (keep && !next.some((o) => o.value === keep.value)) next.unshift(keep);
      return next;
    });
  }

  async function search(keyword) {
    setFetching(true);
    try {
      const data = await fetchMaterials({
        q: keyword || '',
        page: 1,
        pageSize: 80,
        category,
      });
      mergeOptions(data.list || []);
    } finally {
      setFetching(false);
    }
  }

  function handleSearch(text) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => search(text), 250);
  }

  useEffect(() => {
    if (!value || (compact && knownCode)) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const m = await fetchMaterial(value);
        if (cancelled || !m) return;
        setOptions((prev) => {
          if (prev.some((o) => o.value === m.id)) return prev;
          return [toOption(m), ...prev];
        });
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [value, compact, knownCode]);

  return (
    <Select
      showSearch
      allowClear={allowClear}
      disabled={disabled}
      value={value}
      placeholder={placeholder}
      filterOption={false}
      optionLabelProp={compact ? 'code' : 'label'}
      labelRender={compact && knownCode ? () => knownCode : undefined}
      popupMatchSelectWidth={false}
      listHeight={360}
      optionRender={(ori) => {
        const m = ori.data?.material || {};
        const brand = m.brand || m.manufacturer || '';
        const pkg = m.package || '';
        const qty = m.quantity ?? m.currentQty ?? m.stockQty;
        return (
          <div style={{ lineHeight: 1.35, whiteSpace: 'normal', padding: '2px 0', userSelect: 'text' }}>
            <div style={{ fontWeight: 600 }}>{formatMaterialTitle(m)}</div>
            <div style={{ color: 'rgba(0,0,0,0.55)', fontSize: 12, wordBreak: 'break-all' }}>
              规格 {pkg || '-'}
              {' · '}
              品牌 {brand || '-'}
              {qty !== undefined && qty !== null && qty !== '' ? ` · 库存 ${qty}` : ''}
            </div>
          </div>
        );
      }}
      onSearch={handleSearch}
      onOpenChange={(open) => {
        if (open && options.length === 0) search('');
      }}
      onChange={(id, option) => onChange?.(id, option?.material)}
      notFoundContent={fetching ? <Spin size="small" /> : '无数据'}
      options={options}
      style={{ width: '100%', minWidth: compact ? 128 : 240 }}
      styles={{ popup: { root: { minWidth: 520, maxWidth: 720 } } }}
      defaultActiveFirstOption={false}
    />
  );
}
