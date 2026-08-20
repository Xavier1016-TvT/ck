import { useEffect, useState } from 'react';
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
import {
  PRODUCTION_FLOW,
  PRODUCTION_FLOW_COLOR,
  PRODUCTION_SUB_STAGE,
  PRODUCTION_SUB_STAGE_COLOR,
} from '../../constants/productionFlow';
import { SMT_FACTORY_OPTIONS } from '../../constants/smtFactories';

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
  });
  const [planQty, setPlanQty] = useState({
    draft: 0,
    in_production: 0,
    closed: 0,
  });
  const [subStageCounts, setSubStageCounts] = useState({});
  const [today, setToday] = useState(null);
  const [inProduction, setInProduction] = useState([]);
  const [dueAlerts, setDueAlerts] = useState([]);
  const [prepAlerts, setPrepAlerts] = useState([]);

  async function load(next = {}) {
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
          order: st === 'closed' ? 'desc' : 'asc',
          smtFactory: factory,
        }),
        fetchWorkOrderStats(),
      ]);
      setList(data.list || []);
      setTotal(data.total || 0);
      setPage(data.page || p);
      setPageSize(data.pageSize || ps);
      setCounts(stats.counts || counts);
      setPlanQty(stats.planQty || planQty);
      setSubStageCounts(stats.subStageCounts || {});
      setToday(stats.today || null);
      setInProduction(stats.inProduction || []);
      setDueAlerts(stats.dueAlerts || []);
      setPrepAlerts(stats.prepAlerts || []);
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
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
        未下单 → 生产中 → 已结单。生产中看阶段：备料、送厂、贴回、出货。点行进入详情。
      </Text>

      <ProductionFlowBar counts={counts} planQty={planQty} value={status} onChange={clickFlow} />

      <Card size="small" title="生产中当前阶段" style={{ marginBottom: 16 }}>
        <Space wrap>
          {PRODUCTION_SUB_STAGE.map((s) => (
            <Tag key={s.key} color={s.color}>
              {s.label} {subStageCounts[s.key] || 0}
            </Tag>
          ))}
        </Space>
      </Card>

      <Card size="small" title="备料异常" style={{ marginBottom: 16 }}>
        {!prepAlerts.length ? (
          <Text type="secondary">当前没有缺料订单</Text>
        ) : (
          prepAlerts.map((row) => (
            <div
              key={row.workOrderId}
              onClick={() => navigate(`/production/${row.workOrderId}/prep`)}
              style={{
                padding: '8px 0',
                cursor: 'pointer',
                borderBottom: '1px solid #f0f0f0',
              }}
            >
              <Text strong>{row.productName}</Text>
              <div style={{ marginTop: 4 }}>
                {row.shortages.map((s) => (
                  <div key={`${row.workOrderId}-${s.materialCode}`}>
                    <Text type="danger">
                      缺料：{s.materialName} {s.shortageQty} PCS
                    </Text>
                  </div>
                ))}
                {row.shortageCount > row.shortages.length ? (
                  <Text type="secondary">等 {row.shortageCount} 种</Text>
                ) : null}
              </div>
            </div>
          ))
        )}
      </Card>

      <Card size="small" title="今日数量" style={{ marginBottom: 16 }}>
        <Row gutter={[16, 12]}>
          <Col xs={12} sm={8} md={6}>
            <Statistic title="今日贴回" value={today?.returnedQty || 0} suffix="PCS" valueStyle={{ fontSize: 22 }} />
          </Col>
          <Col xs={12} sm={8} md={6}>
            <Statistic title="今日出货" value={today?.shippedQty || 0} suffix="PCS" valueStyle={{ fontSize: 22 }} />
          </Col>
          <Col xs={12} sm={8} md={6}>
            <Statistic title="待贴回" value={today?.pendingReturnQty || 0} suffix="PCS" valueStyle={{ fontSize: 22 }} />
          </Col>
          <Col xs={12} sm={8} md={6}>
            <Statistic
              title="待出货"
              value={today?.pendingShipQty || 0}
              suffix="PCS"
              valueStyle={{ fontSize: 22, color: (today?.pendingShipQty || 0) > 0 ? '#d46b08' : undefined }}
            />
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
                    {wo.subStageLabel ? (
                      <Tag color={PRODUCTION_SUB_STAGE_COLOR[wo.subStage]}>{wo.subStageLabel}</Tag>
                    ) : null}
                    <Text type="secondary">交期 {wo.dueDate || '-'}</Text>
                  </Space>
                </div>
                <div style={{ color: 'rgba(0,0,0,0.55)', margin: '4px 0' }}>
                  已贴回 {wo.returnedQty} / {wo.planQty}
                  {'　'}已出货 {wo.shippedQty}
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
                  ⚠️ {wo.dueAlert.label}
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
          placeholder="搜索订单号 / 产品 / 项目"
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
          placeholder="外包工厂"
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
      </Space>

      <Table
        rowKey="id"
        loading={loading}
        dataSource={list}
        scroll={{ x: 1200 }}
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
        columns={[
          { title: '订单号', dataIndex: 'orderNo', width: 140 },
          {
            title: '产品/项目',
            render: (_, r) => (
              <span>
                {r.productName || r.productCode || '-'}
                {r.customerProject ? <Text type="secondary">　{r.customerProject}</Text> : null}
              </span>
            ),
          },
          { title: '外包工厂', dataIndex: 'smtFactory', width: 110, render: (v) => v || '-' },
          { title: '需求', dataIndex: 'planQty', width: 80 },
          { title: '已贴回', dataIndex: 'returnedQty', width: 80 },
          { title: '已出货', dataIndex: 'shippedQty', width: 80 },
          { title: '待出货', dataIndex: 'pendingShipQty', width: 80 },
          {
            title: '状态',
            width: 160,
            render: (_, r) => (
              <Space size={4} wrap>
                <Tag color={PRODUCTION_FLOW_COLOR[r.cockpitStatus]}>{r.cockpitStatusLabel}</Tag>
                {r.subStageLabel ? (
                  <Tag color={PRODUCTION_SUB_STAGE_COLOR[r.subStage]}>{r.subStageLabel}</Tag>
                ) : null}
              </Space>
            ),
          },
          { title: '交期', dataIndex: 'dueDate', width: 120, render: (v) => v || '-' },
        ]}
      />
    </div>
  );
}
