import { useDataRefresh } from '../workspace/useDataRefresh';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Empty, Input, Spin, Tooltip, Typography } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { fetchGlobalSearch } from '../api/search';

const { Text } = Typography;

const GROUPS = [
  { key: 'production', label: '生产' },
  { key: 'purchases', label: '采购' },
  { key: 'materials', label: '物料' },
  { key: 'products', label: '单板 / 半成品' },
  { key: 'projects', label: '项目' },
  { key: 'suppliers', label: '供应商' },
];

const ELLIPSIS = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

function flattenResults(data) {
  const list = [];
  for (const g of GROUPS) {
    for (const item of data?.[g.key] || []) {
      list.push({ ...item, group: g.key, groupLabel: g.label });
    }
  }
  return list.sort((a, b) => (a.score ?? 9) - (b.score ?? 9));
}

function SearchResultItem({ item, onSelect }) {
  const line = [item.title, item.subtitle].filter(Boolean).join(' · ');
  const tip = line;

  return (
    <Tooltip title={tip} mouseEnterDelay={0.35} placement="right">
      <div
        role="button"
        tabIndex={0}
        className="global-search-item"
        onClick={() => onSelect(item.href)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSelect(item.href);
        }}
      >
        <span className="global-search-item-line" style={ELLIPSIS}>
          {line}
        </span>
        {item.formalStock && <div>正式库存：{item.formalStock.quantity} {item.formalStock.unit} / 库位：{item.formalStock.location || '—'}</div>}
        {item.looseMaterials && <div>散料：{item.looseMaterials.hasAvailable ? '有 / '+item.looseMaterials.zones.map(z=>z.name).join('、') : '暂无有料登记'}</div>}
      </div>
    </Tooltip>
  );
}

export default function GlobalSearch() {
  const navigate = useNavigate();
  const wrapRef = useRef(null);
  const timerRef = useRef(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);

  const flat = useMemo(() => flattenResults(data), [data]);
  const hasQuery = q.trim().length > 0;
  const hasResults = flat.length > 0;

  const runSearch = useCallback(async (keyword) => {
    const text = String(keyword || '').trim();
    if (!text) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetchGlobalSearch(text);
      setData(res);
    } catch {
      setData({
        production: [],
        purchases: [],
        materials: [],
        products: [],
        projects: [],
        suppliers: [],
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useDataRefresh(['search', 'production', 'purchases'], () => runSearch(q), { enabled: open && hasQuery, protectDraft: false, scope: q });

  useEffect(() => {
    if (!hasQuery) {
      setData(null);
      return undefined;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => runSearch(q), 280);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [q, hasQuery, runSearch]);

  useEffect(() => {
    function onDocDown(e) {
      if (!wrapRef.current?.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  function go(href) {
    if (!href) return;
    setOpen(false);
    setQ('');
    setData(null);
    navigate(href);
  }

  function onEnter() {
    if (!flat.length) return;
    go(flat[0].href);
  }

  return (
    <div ref={wrapRef} className="global-search">
      <Input
        size="small"
        allowClear
        prefix={<SearchOutlined style={{ color: 'rgba(0,0,0,0.35)' }} />}
        placeholder="搜索单号、物料、产品…"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false);
            e.currentTarget.blur();
          }
          if (e.key === 'Enter') onEnter();
        }}
      />
      {open && hasQuery ? (
        <div className="global-search-panel">
          {loading ? (
            <div className="global-search-panel-status">
              <Spin size="small" />
            </div>
          ) : hasResults ? (
            GROUPS.map((g) => {
              const items = data?.[g.key] || [];
              if (!items.length) return null;
              return (
                <div key={g.key} className="global-search-group">
                  <div className="global-search-group-title">
                    {g.label}
                    <Text type="secondary"> {items.length}</Text>
                  </div>
                  {items.map((item) => (
                    <SearchResultItem
                      key={`${g.key}-${item.id}-${item.title}`}
                      item={item}
                      onSelect={go}
                    />
                  ))}
                </div>
              );
            })
          ) : (
            <div className="global-search-panel-empty">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="没有找到相关内容"
              />
              <Text type="secondary" className="global-search-panel-hint">
                可搜生产单号、物料编码、采购单号、产品或供应商
              </Text>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
