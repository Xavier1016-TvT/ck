import { useEffect, useState } from 'react';
import { Button, Select, Space, Tag, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { ReloadOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { fetchKits } from '../../api/kits';

const { Title } = Typography;

export default function KitListPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [status, setStatus] = useState();

  async function load() {
    setLoading(true);
    try {
      const data = await fetchKits({ page, pageSize, status });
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
        配料单
      </Title>
      <Space style={{ marginBottom: 16 }}>
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 140 }}
          value={status}
          onChange={setStatus}
          options={[
            { value: 'draft', label: '草稿' },
            { value: 'issued', label: '已发料' },
            { value: 'cancelled', label: '已取消' },
          ]}
        />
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
          { title: '配料单号', dataIndex: 'orderNo', width: 140 },
          { title: '生产单', dataIndex: 'workOrderNo', width: 140 },
          {
            title: '状态',
            dataIndex: 'status',
            width: 100,
            render: (v) =>
              v === 'issued' ? (
                <Tag color="green">已发料</Tag>
              ) : v === 'cancelled' ? (
                <Tag>已取消</Tag>
              ) : (
                <Tag color="processing">草稿</Tag>
              ),
          },
          { title: '发料时间', dataIndex: 'issuedAt' },
          {
            title: '操作',
            width: 100,
            render: (_, row) => (
              <Button type="link" onClick={() => navigate(`/kits/${row.id}`)}>
                详情
              </Button>
            ),
          },
        ]}
      />
    </div>
  );
}
