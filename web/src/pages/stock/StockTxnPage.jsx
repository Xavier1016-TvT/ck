import { useEffect, useState } from 'react';
import { Button, DatePicker, Input, Select, Space, Table, Tag, Typography, message } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import { fetchStockTransactions } from '../../api/stock';

const { Title } = Typography;
const { RangePicker } = DatePicker;

const TYPE_MAP = {
  inbound: { color: 'green', text: '入库' },
  outbound: { color: 'red', text: '出库' },
  adjust: { color: 'orange', text: '调整' },
};

export default function StockTxnPage() {
  const [searchParams] = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [filters, setFilters] = useState({
    q: searchParams.get('q') || '',
    materialId: searchParams.get('materialId') || undefined,
    txnType: undefined,
    range: null,
  });

  async function loadData(next = {}) {
    const p = next.page ?? page;
    const ps = next.pageSize ?? pageSize;
    const f = next.filters ?? filters;
    setLoading(true);
    try {
      const data = await fetchStockTransactions({
        page: p,
        pageSize: ps,
        q: f.q,
        materialId: f.materialId,
        txnType: f.txnType,
        dateFrom: f.range?.[0] ? f.range[0].format('YYYY-MM-DD') : undefined,
        dateTo: f.range?.[1] ? f.range[1].format('YYYY-MM-DD') : undefined,
      });
      setList(data.list);
      setTotal(data.total);
      setPage(data.page);
      setPageSize(data.pageSize);
    } catch (err) {
      message.error(err.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const columns = [
    { title: '时间', dataIndex: 'createdAt', width: 160 },
    { title: '流水号', dataIndex: 'txnNo', width: 150 },
    { title: '编码', dataIndex: 'materialCode', width: 100 },
    { title: '名称', dataIndex: 'materialName', width: 120, ellipsis: true },
    {
      title: '类型',
      dataIndex: 'txnType',
      width: 80,
      render: (v) => {
        const m = TYPE_MAP[v] || { text: v };
        return <Tag color={m.color}>{m.text}</Tag>;
      },
    },
    {
      title: '方向',
      dataIndex: 'direction',
      width: 70,
      render: (v) => (v === 1 ? '+' : '-'),
    },
    { title: '数量', dataIndex: 'quantity', width: 80 },
    { title: '变动前', dataIndex: 'beforeQty', width: 80 },
    { title: '变动后', dataIndex: 'afterQty', width: 80 },
    { title: '关联单号', dataIndex: 'refNo', width: 130 },
    { title: '操作人', dataIndex: 'operatorName', width: 90 },
  ];

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        库存流水
      </Title>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="编码 / 名称 / 单号 / 流水号"
          style={{ width: 260 }}
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
          onPressEnter={() => loadData({ page: 1, filters })}
        />
        <Select
          allowClear
          placeholder="类型"
          style={{ width: 120 }}
          value={filters.txnType}
          onChange={(v) => setFilters((f) => ({ ...f, txnType: v }))}
          options={[
            { value: 'inbound', label: '入库' },
            { value: 'outbound', label: '出库' },
            { value: 'adjust', label: '调整' },
          ]}
        />
        <RangePicker
          value={filters.range}
          onChange={(v) => setFilters((f) => ({ ...f, range: v }))}
        />
        <Button type="primary" icon={<SearchOutlined />} onClick={() => loadData({ page: 1, filters })}>
          查询
        </Button>
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 1200 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 条`,
          onChange: (p, ps) => loadData({ page: p, pageSize: ps }),
        }}
      />
    </div>
  );
}
