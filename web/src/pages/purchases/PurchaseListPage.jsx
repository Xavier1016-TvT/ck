import { useEffect, useState } from 'react';
import { Button, Input, Select, Space, Tag, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { fetchPurchases } from '../../api/purchases';

const { Title } = Typography;

const COLOR = { pending: 'default', ordering: 'processing', done: 'success' };

export default function PurchaseListPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState();

  async function load() {
    setLoading(true);
    try {
      const data = await fetchPurchases({ page, pageSize, q, status });
      setList(data.list || []);
      setTotal(data.total || 0);
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [page, pageSize, status]);

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        采购管理
      </Title>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="单号/供应商"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={() => {
            setPage(1);
            load();
          }}
          style={{ width: 200 }}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 140 }}
          value={status}
          onChange={setStatus}
          options={[
            { value: 'pending', label: '待采购' },
            { value: 'ordering', label: '采购中' },
            { value: 'done', label: '采购完成' },
          ]}
        />
        <Button
          icon={<SearchOutlined />}
          onClick={() => {
            setPage(1);
            load();
          }}
        >
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={load}>
          刷新
        </Button>
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={list}
        pagination={{
          current: page,
          pageSize,
          total,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
        columns={[
          { title: '采购单号', dataIndex: 'orderNo', width: 140 },
          { title: '供应商', dataIndex: 'supplierName' },
          { title: '下单日', dataIndex: 'orderDate', width: 120 },
          { title: '预计交期', dataIndex: 'expectDate', width: 120 },
          { title: '来源生产单', dataIndex: 'workOrderNo', width: 140 },
          {
            title: '状态',
            dataIndex: 'statusLabel',
            width: 100,
            render: (t, r) => <Tag color={COLOR[r.status]}>{t}</Tag>,
          },
          {
            title: '操作',
            width: 100,
            render: (_, row) => (
              <Button type="link" onClick={() => navigate(`/purchases/${row.id}`)}>
                详情
              </Button>
            ),
          },
        ]}
      />
    </div>
  );
}
