import { useEffect, useState } from 'react';
import { Button, Card, Col, Row, Steps, Tag, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { useNavigate } from 'react-router-dom';
import { fetchDashboard } from '../../api/dashboard';

const { Title, Paragraph, Text } = Typography;

const STATUS_LABEL = {
  draft: '未下单',
  preparing: '备料中',
  in_production: '生产中',
  partial_shipped: '已贴回',
  closed: '已结单',
};

export default function DashboardPage() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);

  useEffect(() => {
    fetchDashboard()
      .then(setData)
      .catch((e) => message.error(e.message || '加载失败'));
  }, []);

  if (!data) return null;
  const c = data.counts || {};

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        生产数据看板
      </Title>
      <Paragraph type="secondary">
        从生产资料导入 → 库存匹配 → 采购联动 → 仓库配料 → 贴回结单。本地雏形，后续再细调。
      </Paragraph>

      <Steps
        direction="horizontal"
        responsive
        style={{ marginBottom: 24 }}
        items={(data.steps || []).map((s) => ({
          title: s.title,
          description: (
            <Button type="link" size="small" onClick={() => navigate(s.path)} style={{ padding: 0 }}>
              {s.desc}
            </Button>
          ),
        }))}
      />

      <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
        <Col xs={12} md={6}>
          <Card size="small" title="产品 / BOM">
            <Text>
              产品 {c.products || 0}　BOM {c.boms || 0}
            </Text>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" title="生产单">
            <Text>
              未下单 {(c.workOrders || {}).draft || 0}　生产中{' '}
              {(c.workOrders || {}).in_production || 0}
            </Text>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" title="采购">
            <Text>
              待采 {(c.purchases || {}).pending || 0}　采购中{' '}
              {(c.purchases || {}).ordering || 0}
            </Text>
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" title="待入库">
            <Text>
              采购 {c.purchasePendingLines || 0}　生产 {c.productionPendingLines || 0}
            </Text>
            <div>
              <Button type="link" size="small" onClick={() => navigate('/pending-stock/purchase')}>
                查看待入库
              </Button>
            </div>
          </Card>
        </Col>
      </Row>

      <Card
        title="最近生产单"
        extra={
          <Button type="link" onClick={() => navigate('/production')}>
            全部
          </Button>
        }
      >
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={data.recentWorkOrders || []}
          columns={[
            { title: '工单号', dataIndex: 'orderNo', width: 140 },
            {
              title: '产品',
              render: (_, r) => `${r.productCode || ''} ${r.productName || ''}`,
            },
            { title: '计划', dataIndex: 'planQty', width: 80 },
            {
              title: '状态',
              dataIndex: 'status',
              width: 100,
              render: (v) => <Tag>{STATUS_LABEL[v] || v}</Tag>,
            },
            {
              title: '物料',
              dataIndex: 'materialReady',
              width: 90,
              render: (v) =>
                v === '料齐' ? <Tag color="green">料齐</Tag> : <Tag color="gold">{v || '-'}</Tag>,
            },
            {
              title: '操作',
              width: 90,
              render: (_, r) => (
                <Button type="link" onClick={() => navigate(`/production/${r.id}`)}>
                  打开
                </Button>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
