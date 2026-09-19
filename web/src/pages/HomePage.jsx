import { useDataRefresh } from '../workspace/useDataRefresh';
import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Empty,
  Segmented,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { fetchWorkbench } from '../api/workbench';

const { Title, Text, Paragraph, Link } = Typography;

const DOMAIN_ORDER = ['production', 'purchase', 'inventory'];
const DOMAIN_LABEL = { production: '生产', purchase: '采购', inventory: '库存' };

const WO_FILTERS = [
  { value: 'active', label: '推进中' },
  { value: 'draft', label: '未下单' },
  { value: 'in_production', label: '生产中' },
  { value: 'closed', label: '已结单' },
  { value: 'aborted', label: '已中止' },
  { value: 'all', label: '全部' },
];

const COCKPIT_COLOR = {
  draft: 'default',
  in_production: 'processing',
  closed: 'success',
  aborted: 'error',
};

function formatTime(at) {
  const s = String(at || '');
  if (!s) return '--:--';
  // "2026-08-24 12:14:03" → 12:14；带日期时显示月-日 时:分
  const m = s.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return s.slice(11, 16) || s;
  const today = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const hm = `${m[4]}:${m[5]}`;
  if (day === today) return hm;
  return `${m[2]}-${m[3]} ${hm}`;
}

function qtyText(direction, quantity) {
  const n = Number(quantity) || 0;
  if (direction < 0) return `-${n}`;
  return `+${n}`;
}

function AttentionRow({ item, onGo }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onGo(item.href)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onGo(item.href);
      }}
      style={{
        padding: '8px 0',
        borderBottom: '1px solid #f5f5f5',
        cursor: 'pointer',
      }}
    >
      <div style={{ fontSize: 13 }}>{item.title}</div>
      <Text type="secondary" style={{ fontSize: 12 }}>
        {item.reason}
      </Text>
    </div>
  );
}

function DomainBlock({ domain, block, onGo }) {
  const label = DOMAIN_LABEL[domain] || domain;
  const count = block?.count || 0;
  const preview = block?.preview || [];
  const items = block?.items || preview;

  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ marginBottom: 6 }}>
        <Text strong style={{ fontSize: 13 }}>
          {label}
        </Text>
        {count > 0 ? (
          <Badge count={count} style={{ marginLeft: 8 }} overflowCount={99} />
        ) : (
          <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
            暂无
          </Text>
        )}
      </div>
      {count === 0 ? (
        <Text type="secondary" style={{ fontSize: 12 }}>
          暂无需要关注的事项
        </Text>
      ) : (
        (preview.length ? preview : items.slice(0, 3)).map((item) => (
          <AttentionRow key={item.id} item={item} onGo={onGo} />
        ))
      )}
      {count > 3 ? (
        <Text type="secondary" style={{ fontSize: 12 }}>
          另有 {count - Math.min(3, preview.length || 3)} 项，点进对应业务页处理
        </Text>
      ) : null}
    </div>
  );
}

export default function HomePage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [woFilter, setWoFilter] = useState('active');

  const load = useCallback(
    async (filter = woFilter) => {
      setLoading(true);
      try {
        const res = await fetchWorkbench({ woStatus: filter });
        setData(res);
      } catch (e) {
        message.error(e.message || '加载失败');
      } finally {
        setLoading(false);
      }
    },
    [woFilter]
  );

  useDataRefresh(['home'], () => load(), { protectDraft: false });

  useEffect(() => {
    load(woFilter);
  }, [woFilter, load]);

  const attention = data?.attention || {};
  const total = data?.total || 0;
  const recent = data?.recentActivity || [];
  const orders = data?.activeOrders?.list || [];

  function go(href) {
    if (!href) return;
    navigate(href);
  }

  const orderColumns = [
    {
      title: '生产单号',
      dataIndex: 'orderNo',
      width: 130,
      render: (v, row) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => go(row.href)}>
          {v}
        </Button>
      ),
    },
    {
      title: '产品 / 项目',
      dataIndex: 'productName',
      ellipsis: true,
      render: (v, row) => row.customerProject || v || '-',
    },
    {
      title: '组成',
      dataIndex: 'composition',
      width: 140,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '需求',
      dataIndex: 'planQty',
      width: 72,
      align: 'right',
    },
    {
      title: '备料',
      dataIndex: 'prepSituationLabel',
      width: 80,
      render: (v) => v || '-',
    },
    {
      title: '已送厂',
      dataIndex: 'sentQty',
      width: 72,
      align: 'right',
    },
    {
      title: '已贴回',
      dataIndex: 'returnedQty',
      width: 72,
      align: 'right',
    },
    {
      title: '待贴回',
      dataIndex: 'pendingReturnQty',
      width: 72,
      align: 'right',
    },
    {
      title: '交期',
      dataIndex: 'dueDate',
      width: 110,
      render: (v) => (v ? String(v).slice(0, 10) : '-'),
    },
    {
      title: '状态',
      dataIndex: 'cockpitStatus',
      width: 88,
      render: (v, row) => (
        <Tag color={COCKPIT_COLOR[v] || 'default'}>{row.cockpitStatusLabel || v}</Tag>
      ),
    },
  ];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 12,
          marginBottom: 20,
        }}
      >
        <div>
          <Title level={3} style={{ marginTop: 0, marginBottom: 4 }}>
            工作台
          </Title>
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            最近发生了什么 · 哪些生产单在推进 · 有没有值得看一眼的事
          </Paragraph>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => load(woFilter)} loading={loading}>
          刷新
        </Button>
      </div>

      {/* A. 最近动态 */}
      <section style={{ marginBottom: 28 }}>
        <Title level={5} style={{ marginBottom: 8 }}>
          最近动态
        </Title>
        {loading && !data ? (
          <Text type="secondary">加载中…</Text>
        ) : recent.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="暂无出入库、贴回或采购到货记录"
            style={{ margin: '12px 0' }}
          />
        ) : (
          <div>
            {recent.map((ev) => (
              <div
                key={ev.id}
                role="button"
                tabIndex={0}
                onClick={() => go(ev.href)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') go(ev.href);
                }}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '56px 72px minmax(0, 1fr) 88px minmax(100px, 180px)',
                  gap: 10,
                  alignItems: 'baseline',
                  padding: '8px 0',
                  borderBottom: '1px solid #f5f5f5',
                  cursor: 'pointer',
                  fontSize: 13,
                }}
              >
                <Text type="secondary">{formatTime(ev.at)}</Text>
                <Text>{ev.typeLabel}</Text>
                <Text ellipsis style={{ minWidth: 0 }}>
                  {ev.subject}
                </Text>
                <Text
                  strong
                  style={{
                    textAlign: 'right',
                    color: ev.direction < 0 ? '#cf1322' : '#389e0d',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {qtyText(ev.direction, ev.quantity)}
                </Text>
                <Text type="secondary" ellipsis>
                  {ev.refLabel}
                </Text>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* B. 生产订单跟踪 */}
      <section style={{ marginBottom: 28 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            marginBottom: 10,
          }}
        >
          <Title level={5} style={{ margin: 0 }}>
            生产订单跟踪
          </Title>
          <Space wrap size={8}>
            <Segmented
              size="small"
              value={woFilter}
              options={WO_FILTERS}
              onChange={(v) => setWoFilter(v)}
            />
            <Link onClick={() => navigate('/dashboard')}>完整生产看板</Link>
          </Space>
        </div>
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          pagination={false}
          columns={orderColumns}
          dataSource={orders}
          locale={{ emptyText: '当前筛选下没有生产单' }}
          scroll={{ x: 960 }}
          onRow={(row) => ({
            onClick: () => go(row.href),
            style: { cursor: 'pointer' },
          })}
        />
      </section>

      {/* C. 需要关注 */}
      <section>
        <Title level={5} style={{ marginBottom: 4 }}>
          需要关注
          {total > 0 ? (
            <Text type="secondary" style={{ fontWeight: 400, marginLeft: 8, fontSize: 13 }}>
              {total} 项 · 点进去到原页面处理，不是任务清单
            </Text>
          ) : null}
        </Title>
        {loading && !data ? (
          <Text type="secondary">加载中…</Text>
        ) : total === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="目前没有需要关注的事项"
            style={{ margin: '12px 0' }}
          />
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: 16,
              marginTop: 8,
            }}
          >
            {DOMAIN_ORDER.map((domain) => (
              <DomainBlock
                key={domain}
                domain={domain}
                block={attention[domain]}
                onGo={go}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
