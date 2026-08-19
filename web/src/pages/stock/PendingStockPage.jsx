import { useEffect, useState } from 'react';
import { Button, Input, Space, Tag, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Navigate, useParams } from 'react-router-dom';
import { fetchPendingStock } from '../../api/pendingStock';

const { Title, Paragraph } = Typography;

const TYPE_META = {
  purchase: {
    title: '采购待入库',
    hint: '采购中、尚未正式入库的数量，方便仓库提前备货位。不改现有库存账。',
  },
  production: {
    title: '生产待入库',
    hint: '贴回未转入库的成品（按产品成品 PCBA 库存编码）。不改现有库存账，只作提前查看。',
  },
};

export default function PendingStockPage() {
  const { type: typeParam } = useParams();
  const type = typeParam === 'production' ? 'production' : typeParam === 'purchase' ? 'purchase' : null;
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [q, setQ] = useState('');
  const [count, setCount] = useState(0);

  async function load() {
    if (!type) return;
    setLoading(true);
    try {
      const data = await fetchPendingStock({ q, type });
      setList(data.list || []);
      setCount(
        type === 'purchase' ? data.purchaseCount || 0 : data.productionCount || 0
      );
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setQ('');
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  if (!type) {
    return <Navigate to="/pending-stock/purchase" replace />;
  }

  const meta = TYPE_META[type];

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        {meta.title}
      </Title>
      <Paragraph type="secondary">{meta.hint}</Paragraph>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="料号/型号"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={load}
          style={{ width: 200 }}
        />
        <Button icon={<SearchOutlined />} onClick={load}>
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={load}>
          刷新
        </Button>
        <Tag color={type === 'purchase' ? 'blue' : 'orange'}>共 {count} 行</Tag>
      </Space>
      <Table
        rowKey={(r) => `${r.type}-${r.materialId}`}
        loading={loading}
        dataSource={list}
        pagination={false}
        columns={[
          { title: '编码', dataIndex: 'materialCode', width: 140 },
          { title: '型号', dataIndex: 'spec' },
          { title: '规格封装', dataIndex: 'package', render: (v) => v || '-' },
          { title: '当前库存', dataIndex: 'stockQty', width: 100 },
          { title: '待入库数量', dataIndex: 'pendingQty', width: 110 },
          { title: '关联生产单', dataIndex: 'workOrderNos' },
        ]}
      />
    </div>
  );
}
