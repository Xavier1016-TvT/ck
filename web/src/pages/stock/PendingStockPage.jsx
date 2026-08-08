import { useEffect, useState } from 'react';
import { Button, Input, Select, Space, Table, Tag, Typography, message } from 'antd';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { fetchPendingStock } from '../../api/pendingStock';

const { Title, Paragraph } = Typography;

export default function PendingStockPage() {
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [q, setQ] = useState('');
  const [type, setType] = useState('all');
  const [meta, setMeta] = useState({ purchaseCount: 0, productionCount: 0 });

  async function load() {
    setLoading(true);
    try {
      const data = await fetchPendingStock({ q, type });
      setList(data.list || []);
      setMeta({
        purchaseCount: data.purchaseCount || 0,
        productionCount: data.productionCount || 0,
      });
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [type]);

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        待入库
      </Title>
      <Paragraph type="secondary">
        采购待入库 = 采购中数量；生产待入库 = 贴回未转入库的成品（需产品关联 PCBA 物料）。不改现有库存账，只作提前查看。
      </Paragraph>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="料号/名称"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={load}
          style={{ width: 200 }}
        />
        <Select
          value={type}
          style={{ width: 160 }}
          onChange={setType}
          options={[
            { value: 'all', label: '全部' },
            { value: 'purchase', label: '采购待入库' },
            { value: 'production', label: '生产待入库' },
          ]}
        />
        <Button icon={<SearchOutlined />} onClick={load}>
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={load}>
          刷新
        </Button>
        <Tag color="blue">采购行 {meta.purchaseCount}</Tag>
        <Tag color="orange">生产行 {meta.productionCount}</Tag>
      </Space>
      <Table
        rowKey={(r) => `${r.type}-${r.materialId}`}
        loading={loading}
        dataSource={list}
        pagination={false}
        columns={[
          {
            title: '类型',
            dataIndex: 'typeLabel',
            width: 120,
            render: (t, r) => (
              <Tag color={r.type === 'purchase' ? 'blue' : 'orange'}>{t}</Tag>
            ),
          },
          { title: '料号', dataIndex: 'materialCode', width: 140 },
          { title: '名称', dataIndex: 'materialName' },
          { title: '规格', dataIndex: 'spec' },
          { title: '当前库存', dataIndex: 'stockQty', width: 100 },
          { title: '待入库数量', dataIndex: 'pendingQty', width: 110 },
          { title: '关联生产单', dataIndex: 'workOrderNos' },
        ]}
      />
    </div>
  );
}
