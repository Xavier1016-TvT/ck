import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useRef, useEffect, useState } from 'react';
import { Button, DatePicker, Input, Select, Space, Tag, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { SearchOutlined } from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { fetchStockTransactions } from '../../api/stock';

const { Title, Paragraph } = Typography;
const { RangePicker } = DatePicker;

const TYPE_MAP = {
  inbound: { color: 'green', text: '入库' },
  outbound: { color: 'red', text: '出库' },
  adjust: { color: 'orange', text: '调整' },
};

export default function StockTxnPage() {
  const navigate = useNavigate();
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

  useDataRefresh(['stock-transactions'], () => loadData(), { protectDraft: false });

  const loadSequence = useRef(0);

  async function loadData(next = {}) {
    const sequence = ++loadSequence.current;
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
      if (sequence !== loadSequence.current) return false;
      setList(data.list);
      setTotal(data.total);
      setPage(data.page);
      setPageSize(data.pageSize);
    } catch (err) {
      message.error(err.message || '加载失败');
      return false;
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const columns = [
    { title: '时间', dataIndex: 'createdAt', width: 150 },
    { title: '流水号', dataIndex: 'txnNo', width: 140 },
    { title: '编码', dataIndex: 'materialCode', width: 100 },
    {
      title: '型号',
      dataIndex: 'spec',
      width: 140,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '规格',
      dataIndex: 'package',
      width: 110,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '类型',
      dataIndex: 'txnType',
      width: 72,
      render: (v) => {
        const m = TYPE_MAP[v] || { text: v };
        return <Tag color={m.color}>{m.text}</Tag>;
      },
    },
    {
      title: '数量',
      dataIndex: 'quantity',
      width: 88,
      render: (v, row) => (
        <span style={{ color: row.direction === 1 ? '#389e0d' : '#cf1322' }}>
          {row.direction === 1 ? '+' : '-'}
          {v}
        </span>
      ),
    },
    { title: '变动前', dataIndex: 'beforeQty', width: 80 },
    { title: '变动后', dataIndex: 'afterQty', width: 80 },
    { title: '操作人', dataIndex: 'operatorName', width: 88 },
  ];

  const expandedRowRender = (record) => {
    const lines = record.batchLines || [];
    if (!lines.length) {
      return <Typography.Text type="secondary">无批次明细（历史流水可能未拆批）</Typography.Text>;
    }
    return (
      <Table
        size="small"
        pagination={false}
        sticky={false}
        rowKey="id"
        dataSource={lines}
        columns={[
          { title: '批次号', dataIndex: 'lotNo', width: 140 },
          { title: '入库日期', dataIndex: 'inboundDate', width: 120 },
          { title: '变动数量', dataIndex: 'quantity', width: 100 },
          { title: '批次变动前', dataIndex: 'beforeQty', width: 110 },
          { title: '批次变动后', dataIndex: 'afterQty', width: 110 },
        ]}
      />
    );
  };

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 8,
        }}
      >
        <Title level={3} style={{ margin: 0 }}>
          库存流水
        </Title>
        <Button onClick={() => navigate('/inventory')}>返回库存总览</Button>
      </div>
      <Paragraph type="secondary" style={{ marginBottom: 12 }}>
        记录所有入出库与盘点调整。可展开行查看批次扣减/增加明细。
      </Paragraph>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="编码 / 型号 / 规格 / 流水号"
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
          onChange={(v) => {
            const next = { ...filters, txnType: v };
            setFilters(next);
            loadData({ page: 1, filters: next });
          }}
          options={[
            { value: 'inbound', label: '入库' },
            { value: 'outbound', label: '出库' },
            { value: 'adjust', label: '调整' },
          ]}
        />
        <RangePicker
          value={filters.range}
          onChange={(v) => {
            const next = { ...filters, range: v };
            setFilters(next);
            loadData({ page: 1, filters: next });
          }}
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
        scroll={{ x: 1320 }}
        size="middle"
        tableLayout="fixed"
        expandable={{
          expandedRowRender,
          rowExpandable: (record) => (record.batchLines || []).length > 0,
        }}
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
