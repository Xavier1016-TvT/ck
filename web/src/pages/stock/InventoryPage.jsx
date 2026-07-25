import { useEffect, useState } from 'react';
import { Button, Input, Select, Space, Table, Typography, message } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { fetchInventory } from '../../api/stock';
import { fetchCategories } from '../../api/meta';

const { Title } = Typography;

export default function InventoryPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [filters, setFilters] = useState({
    q: searchParams.get('q') || '',
    category: undefined,
  });

  useEffect(() => {
    fetchCategories().then(setCategories).catch(() => {});
  }, []);

  async function loadData(next = {}) {
    const p = next.page ?? page;
    const ps = next.pageSize ?? pageSize;
    const f = next.filters ?? filters;
    setLoading(true);
    try {
      const data = await fetchInventory({ page: p, pageSize: ps, q: f.q, category: f.category });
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
    { title: '编码', dataIndex: 'materialCode', width: 110 },
    { title: '名称', dataIndex: 'materialName', width: 120 },
    { title: '规格型号', dataIndex: 'spec', ellipsis: true },
    { title: '封装', dataIndex: 'package', width: 110, ellipsis: true },
    { title: '分类', dataIndex: 'categoryLabel', width: 110 },
    {
      title: '当前库存',
      dataIndex: 'quantity',
      width: 100,
      render: (v) => <strong>{v}</strong>,
    },
    {
      title: '操作',
      key: 'action',
      width: 220,
      render: (_, row) => (
        <Space>
          <Button
            type="link"
            size="small"
            onClick={() => navigate(`/inbounds/new?materialId=${row.materialId}`)}
          >
            入库
          </Button>
          <Button
            type="link"
            size="small"
            onClick={() => navigate(`/outbounds/new?materialId=${row.materialId}`)}
          >
            出库
          </Button>
          <Button
            type="link"
            size="small"
            onClick={() => navigate(`/stock-transactions?materialId=${row.materialId}&q=${row.materialCode}`)}
          >
            流水
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        库存总览
      </Title>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="搜索编码 / 名称 / 规格 / 封装"
          style={{ width: 300 }}
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
          onPressEnter={() => loadData({ page: 1, filters })}
        />
        <Select
          allowClear
          placeholder="分类"
          style={{ width: 180 }}
          options={categories.map((c) => ({ value: c.code, label: c.label }))}
          value={filters.category}
          onChange={(v) => setFilters((f) => ({ ...f, category: v }))}
        />
        <Button type="primary" icon={<SearchOutlined />} onClick={() => loadData({ page: 1, filters })}>
          查询
        </Button>
      </Space>
      <Table
        rowKey="materialId"
        loading={loading}
        columns={columns}
        dataSource={list}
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
