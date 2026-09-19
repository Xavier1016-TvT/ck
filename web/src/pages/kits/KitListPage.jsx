import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useRef, useEffect, useState } from 'react';
import { Button, Input, Select, Space, Tag, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { fetchPrepLists } from '../../api/workOrders';

const { Title, Text } = Typography;

const STATUS_COLOR = {
  pending: 'default',
  preparing: 'processing',
  done: 'success',
};

export default function KitListPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [status, setStatus] = useState();
  const [q, setQ] = useState('');

  useDataRefresh(['kits'], () => load(), { protectDraft: false });

  const loadSequence = useRef(0);

  async function load() {
    const sequence = ++loadSequence.current;
    setLoading(true);
    try {
      const data = await fetchPrepLists({ page, pageSize, status, q });
      if (sequence !== loadSequence.current) return false;
      setList(data.list || []);
      setTotal(data.total || 0);
    } catch (e) {
      message.error(e.message || '加载失败');
      return false;
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [page, pageSize, status]);

  function openPrep(row) {
    navigate(`/kits/${row.workOrderId}`, { state: { from: 'kits' } });
  }

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        配料单
      </Title>
      <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
        按板子备料、寄送。点进去就是备料表。
      </Text>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="产品 / 单板 / 订单号"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={() => {
            setPage(1);
            load();
          }}
          style={{ width: 240 }}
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
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 140 }}
          value={status}
          onChange={(v) => {
            setPage(1);
            setStatus(v);
          }}
          options={[
            { value: 'pending', label: '待备料' },
            { value: 'preparing', label: '备料中' },
            { value: 'done', label: '已完成' },
          ]}
        />
        <Button icon={<ReloadOutlined />} onClick={load}>
          刷新
        </Button>
      </Space>
      <Table
        rowKey="workOrderId"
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
          {
            title: '产品 / 单板',
            dataIndex: 'title',
            render: (v, row) => (
              <div>
                <div>{v || row.productName}</div>
                {row.productCode ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {row.productCode}
                  </Text>
                ) : null}
              </div>
            ),
          },
          { title: '数量', dataIndex: 'planQty', width: 80 },
          { title: '外协厂', dataIndex: 'smtFactory', width: 120, render: (v) => v || '-' },
          { title: '交期', dataIndex: 'dueDate', width: 120, render: (v) => v || '-' },
          {
            title: '状态',
            dataIndex: 'status',
            width: 100,
            render: (v, row) => <Tag color={STATUS_COLOR[v] || 'default'}>{row.statusLabel}</Tag>,
          },
          {
            title: '操作',
            width: 100,
            render: (_, row) => (
              <Button type="link" onClick={() => openPrep(row)}>
                打开
              </Button>
            ),
          },
        ]}
      />
    </div>
  );
}
