import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Col,
  Drawer,
  Empty,
  Row,
  Statistic,
  Typography,
  message,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { fetchWorkbench } from '../api/workbench';

const { Title, Text, Paragraph } = Typography;

const DOMAIN_ORDER = ['production', 'purchase', 'inventory'];
const DOMAIN_LABEL = { production: '生产', purchase: '采购', inventory: '库存' };

const SEVERITY_DOT = {
  critical: '🔴',
  warning: '🟠',
  info: '🟡',
};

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
        display: 'flex',
        gap: 8,
        alignItems: 'flex-start',
        padding: '8px 0',
        borderBottom: '1px solid #f5f5f5',
        cursor: 'pointer',
      }}
    >
      <span style={{ flexShrink: 0 }}>{SEVERITY_DOT[item.severity] || '·'}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div>{item.title}</div>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {item.reason}
        </Text>
      </div>
    </div>
  );
}

function DomainBlock({ domain, block, onGo, onShowAll }) {
  const label = DOMAIN_LABEL[domain] || domain;
  const count = block?.count || 0;
  const preview = block?.preview || [];

  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <Text strong>
          {label}
          {count > 0 ? (
            <Badge count={count} style={{ marginLeft: 8 }} overflowCount={99} />
          ) : (
            <Text type="secondary" style={{ marginLeft: 8, fontWeight: 400 }}>
              0 项
            </Text>
          )}
        </Text>
      </div>
      {count === 0 ? (
        <Text type="secondary" style={{ fontSize: 13 }}>
          暂无需要关注的事项
        </Text>
      ) : (
        preview.map((item) => <AttentionRow key={item.id} item={item} onGo={onGo} />)
      )}
      {count > preview.length ? (
        <Button type="link" size="small" style={{ padding: 0, marginTop: 4 }} onClick={() => onShowAll(domain)}>
          查看全部 {count} 项
        </Button>
      ) : null}
    </div>
  );
}

export default function HomePage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerDomain, setDrawerDomain] = useState(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetchWorkbench();
      setData(res);
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const attention = data?.attention || {};
  const summary = data?.summary || {};
  const total = data?.total || 0;

  function openDomain(domain) {
    setDrawerDomain(domain);
    setDrawerOpen(true);
  }

  function go(href) {
    if (!href) return;
    navigate(href);
  }

  const drawerItems = drawerDomain ? attention[drawerDomain]?.items || [] : [];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div>
          <Title level={3} style={{ marginTop: 0, marginBottom: 4 }}>
            工作台
          </Title>
          <Paragraph type="secondary" style={{ marginBottom: 16 }}>
            需要留意的业务信号，不是任务清单。点进去到原有页面处理。
          </Paragraph>
        </div>
        <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
          刷新
        </Button>
      </div>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}>
          <Card size="small" title="需要关注" loading={loading && !data}>
            {total === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="目前没有需要关注的事项" />
            ) : (
              DOMAIN_ORDER.map((domain) => (
                <DomainBlock
                  key={domain}
                  domain={domain}
                  block={attention[domain]}
                  onGo={go}
                  onShowAll={openDomain}
                />
              ))
            )}
          </Card>
        </Col>

        <Col xs={24} lg={10}>
          <Card size="small" title="业务概况" loading={loading && !data}>
            <Row gutter={[16, 16]}>
              <Col xs={12} sm={8}>
                <Statistic title="未下单" value={summary.woDraft || 0} suffix="单" />
              </Col>
              <Col xs={12} sm={8}>
                <Statistic title="生产中" value={summary.woInProduction || 0} suffix="单" />
              </Col>
              <Col xs={12} sm={8}>
                <Statistic title="采购中" value={summary.poOrdering || 0} suffix="单" />
              </Col>
              <Col xs={12} sm={8}>
                <Statistic title="采购待入库" value={summary.pendingPurchase || 0} suffix="条" />
              </Col>
              <Col xs={12} sm={8}>
                <Statistic title="生产待入库" value={summary.pendingProduction || 0} suffix="条" />
              </Col>
              <Col xs={12} sm={8}>
                <Statistic title="有库存物料" value={summary.materialsWithStock || 0} suffix="种" />
              </Col>
              <Col xs={12} sm={8}>
                <Statistic title="今日入库" value={summary.todayInQty || 0} />
              </Col>
              <Col xs={12} sm={8}>
                <Statistic title="今日出库" value={summary.todayOutQty || 0} />
              </Col>
            </Row>
          </Card>
        </Col>
      </Row>

      <Drawer
        title={`${DOMAIN_LABEL[drawerDomain] || ''} · 需要关注`}
        width={480}
        open={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
          setDrawerDomain(null);
        }}
        destroyOnClose
      >
        {drawerItems.length === 0 ? (
          <Empty description="暂无事项" />
        ) : (
          drawerItems.map((item) => <AttentionRow key={item.id} item={item} onGo={go} />)
        )}
      </Drawer>
    </div>
  );
}
