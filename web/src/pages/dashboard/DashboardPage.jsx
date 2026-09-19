import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useRef, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Col,
  Input,
  Progress,
  Row,
  Select,
  Space,
  Statistic,
  Tag,
  Typography,
  message,
} from 'antd';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import Table from '../../components/StickyTable';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { fetchWorkOrderStats, fetchWorkOrders } from '../../api/workOrders';
import ProductionFlowBar from '../../components/ProductionFlowBar';
import { workOrderTableColumns } from '../production/workOrderTableColumns';
import { PRODUCTION_FLOW } from '../../constants/productionFlow';
import { SMT_FACTORY_OPTIONS } from '../../constants/smtFactories';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

function fromUrlStatus(v) {
  if (v === 'shipped' || v === 'awaiting_ship') return 'in_production';
  if (PRODUCTION_FLOW.some((s) => s.key === v)) return v;
  return undefined;
}

function fmtPcs(n) {
  return `${Number(n || 0).toLocaleString()} PCS`;
}

function ratePct(rate) {
  return Math.round((Number(rate) || 0) * 1000) / 10;
}

function dueTone(level) {
  if (level === 'overdue') return '#cf1322';
  if (level === 'due_3') return '#d46b08';
  if (level === 'due_7') return '#d4b106';
  return undefined;
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(() => fromUrlStatus(searchParams.get('status')));
  const [smtFactory, setSmtFactory] = useState(undefined);
  const [counts, setCounts] = useState({
    draft: 0,
    in_production: 0,
    closed: 0,
    aborted: 0,
  });
  const [planQty, setPlanQty] = useState({
    draft: 0,
    in_production: 0,
    closed: 0,
    aborted: 0,
  });
  const [today, setToday] = useState(null);
  const [inProduction, setInProduction] = useState([]);
  const [dueAlerts, setDueAlerts] = useState([]);

  useDataRefresh(['dashboard'], () => load(), { protectDraft: false });

  const loadSequence = useRef(0);

  async function load(next = {}) {
    const sequence = ++loadSequence.current;
    const p = next.page ?? page;
    const ps = next.pageSize ?? pageSize;
    const st = next.status !== undefined ? next.status : status;
    const factory = next.smtFactory !== undefined ? next.smtFactory : smtFactory;
    const keyword = next.q !== undefined ? next.q : q;
    setLoading(true);
    try {
      const [data, stats] = await Promise.all([
        fetchWorkOrders({
          page: p,
          pageSize: ps,
          q: keyword,
          status: st,
          sort: 'due_date',
          order: st === 'closed' || st === 'aborted' ? 'desc' : 'asc',
          smtFactory: factory,
        }),
        fetchWorkOrderStats(),
      ]);
      if (sequence !== loadSequence.current) return false;
      setList(data.list || []);
      setTotal(data.total || 0);
      setPage(data.page || p);
      setPageSize(data.pageSize || ps);
      setCounts(stats.counts || counts);
      setPlanQty(stats.planQty || planQty);
      setToday(stats.today || null);
      setInProduction(stats.inProduction || []);
      setDueAlerts(stats.dueAlerts || []);
    } catch (e) {
      message.error(e.message || '加载失败');
      return false;
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, status, smtFactory]);

  function clickFlow(key) {
    setStatus(key);
    setPage(1);
    const next = new URLSearchParams(searchParams);
    if (key) next.set('status', key);
    else next.delete('status');
    setSearchParams(next, { replace: true });
  }

  return (
    <div>
      <Title level={3} style={{ marginTop: 0, marginBottom: 8 }}>
        生产看板
      </Title>
      <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
        状态只看这单还在不在做。数量看需求、贴回和还差多少。点卡片筛选，点行进详情。
      </Text>

      <ProductionFlowBar counts={counts} planQty={planQty} value={status} onChange={clickFlow} />

      <Card size="small" title="今日数量" style={{ marginBottom: 16 }}>
        <Row gutter={[16, 12]}>
          <Col xs={12} sm={8} md={6}>
            <Statistic title="今日贴回" value={today?.returnedQty || 0} suffix="PCS" valueStyle={{ fontSize: 22 }} />
          </Col>
          <Col xs={12} sm={8} md={6}>
            <Statistic
              title="待贴回"
              value={today?.pendingReturnQty || 0}
              suffix="PCS"
              valueStyle={{ fontSize: 22, color: (today?.pendingReturnQty || 0) > 0 ? '#d46b08' : undefined }}
            />
          </Col>
          <Col xs={12} sm={8} md={6}>
            <Statistic title="生产中" value={counts.in_production || 0} suffix="单" valueStyle={{ fontSize: 22 }} />
          </Col>
          <Col xs={12} sm={8} md={6}>
            <Statistic title="生产中需求" value={planQty.in_production || 0} suffix="PCS" valueStyle={{ fontSize: 22 }} />
          </Col>
        </Row>
      </Card>

      <Card size="small" title="生产中进度" style={{ marginBottom: 16 }}>
        {!inProduction.length ? (
          <Text type="secondary">当前没有生产中的订单</Text>
        ) : (
          inProduction.map((wo) => {
            const pct = Math.min(100, ratePct(wo.returnRate));
            return (
              <div
                key={wo.id}
                onClick={() => navigate(`/production/${wo.id}`)}
                style={{ marginBottom: 12, cursor: 'pointer' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <Text strong>{wo.productName || wo.productCode || wo.orderNo}</Text>
                  <Space size={8} wrap>
                    <Tag color={wo.prepSituation === 'ready' ? 'success' : 'processing'}>
                      {wo.prepSituationLabel || '备料中'}
                    </Tag>
                    <Text type="secondary">交期 {wo.dueDate || '-'}</Text>
                  </Space>
                </div>
                <div style={{ color: 'rgba(0,0,0,0.55)', margin: '4px 0' }}>
                  需求 {wo.planQty}　已贴回 {wo.returnedQty}　待贴回 {wo.pendingReturnQty}
                  {'　'}
                  {pct}%
                </div>
                <Progress
                  percent={pct}
                  showInfo={false}
                  status={pct >= 100 ? 'success' : 'active'}
                  strokeColor={pct >= 100 ? '#389e0d' : '#1677ff'}
                />
              </div>
            );
          })
        )}
      </Card>

      <Card size="small" title="交期提醒" style={{ marginBottom: 16 }}>
        {!inProduction.length ? (
          <Text type="secondary">没有生产中的订单</Text>
        ) : !dueAlerts.length ? (
          <Text type="secondary">生产中订单交期均正常</Text>
        ) : (
          dueAlerts.map((wo) => (
            <div
              key={wo.id}
              onClick={() => navigate(`/production/${wo.id}`)}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 12,
                padding: '6px 0',
                cursor: 'pointer',
                borderBottom: '1px solid #f0f0f0',
              }}
            >
              <span>
                <Text strong style={{ color: dueTone(wo.dueAlert.level) }}>
                  {wo.dueAlert.label}
                </Text>
                <Text style={{ marginLeft: 12 }}>{wo.productName || wo.productCode || wo.orderNo}</Text>
              </span>
              <Text type="secondary">{fmtPcs(wo.planQty)}</Text>
            </div>
          ))
        )}
      </Card>

      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="产品 / 单号 / 项目"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={() => {
            setPage(1);
            load({ page: 1, q });
          }}
          style={{ width: 240 }}
        />
        <Select
          allowClear
          placeholder="外协厂"
          style={{ width: 140 }}
          value={smtFactory}
          onChange={(v) => {
            setSmtFactory(v);
            setPage(1);
          }}
          options={SMT_FACTORY_OPTIONS}
        />
        <Button
          icon={<SearchOutlined />}
          onClick={() => {
            setPage(1);
            load({ page: 1, q });
          }}
        >
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={() => load()}>
          刷新
        </Button>
        {canEdit ? (
          <Button type="primary" onClick={() => navigate('/production/returns')}>
            批量贴回
          </Button>
        ) : null}
      </Space>

      <Table
        rowKey="id"
        loading={loading}
        dataSource={list}
        scroll={{ x: 1220 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showTotal: (t) => `共 ${t} 条`,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
        onRow={(row) => ({
          onClick: () => navigate(`/production/${row.id}`),
          style: { cursor: 'pointer' },
        })}
        columns={workOrderTableColumns()}
      />
    </div>
  );
}
