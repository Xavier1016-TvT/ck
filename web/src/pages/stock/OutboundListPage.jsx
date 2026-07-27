import { useEffect, useState } from 'react';
import {
  Button,
  Input,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import { PlusOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import {
  confirmOutbound,
  deleteOutbound,
  fetchOutbounds,
  importOutbound,
} from '../../api/stock';
import { parseStockImportFile } from '../../utils/parseStockImport';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;
const STATUS = {
  draft: { color: 'default', text: '草稿' },
  confirmed: { color: 'green', text: '已确认' },
};

export default function OutboundListPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [filters, setFilters] = useState({ q: '', status: undefined });

  async function loadData(next = {}) {
    const p = next.page ?? page;
    const ps = next.pageSize ?? pageSize;
    const f = next.filters ?? filters;
    setLoading(true);
    try {
      const data = await fetchOutbounds({ page: p, pageSize: ps, q: f.q, status: f.status });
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

  async function handleImport(file) {
    setImporting(true);
    try {
      const items = await parseStockImportFile(file);
      if (!items.length) {
        message.error('未识别到有效行，表头需含：编码、数量');
        return false;
      }
      const result = await importOutbound({ items });
      message.success(`出库成功：${result.imported} 行`);
      loadData({ page: 1 });
    } catch (err) {
      message.error(err.message || '导入失败');
    } finally {
      setImporting(false);
    }
    return false;
  }

  const columns = [
    { title: '编码', dataIndex: 'materialCode', width: 110 },
    { title: '型号', dataIndex: 'spec', ellipsis: true, render: (v) => v || '-' },
    { title: '规格', dataIndex: 'package', width: 120, ellipsis: true, render: (v) => v || '-' },
    { title: '部门/产线', dataIndex: 'department', width: 140, ellipsis: true, render: (v) => v || '-' },
    { title: '快递单号', dataIndex: 'expressNo', width: 160, ellipsis: true, render: (v) => v || '-' },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v) => <Tag color={STATUS[v]?.color}>{STATUS[v]?.text || v}</Tag>,
    },
    {
      title: '操作',
      width: 180,
      render: (_, row) => (
        <Space>
          <Button type="link" size="small" onClick={() => navigate(`/outbounds/${row.id}`)}>
            {row.status === 'draft' && canEdit ? '编辑' : '查看'}
          </Button>
          {row.status === 'draft' && canEdit ? (
            <>
              <Popconfirm
                title="确认出库将扣减库存（不足会失败），确定？"
                onConfirm={async () => {
                  try {
                    await confirmOutbound(row.id);
                    message.success('已确认出库');
                    loadData();
                  } catch (err) {
                    message.error(err.message || '确认失败');
                  }
                }}
              >
                <Button type="link" size="small">
                  确认
                </Button>
              </Popconfirm>
              <Popconfirm
                title="删除该草稿？"
                onConfirm={async () => {
                  try {
                    await deleteOutbound(row.id);
                    message.success('已删除');
                    loadData();
                  } catch (err) {
                    message.error(err.message || '删除失败');
                  }
                }}
              >
                <Button type="link" size="small" danger>
                  删除
                </Button>
              </Popconfirm>
            </>
          ) : null}
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
        <Title level={3} style={{ margin: 0 }}>
          出库单
        </Title>
        {canEdit ? (
          <Space>
            <Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={handleImport}>
              <Button icon={<UploadOutlined />} loading={importing}>
                导入出库表
              </Button>
            </Upload>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/outbounds/new')}>
              新建出库
            </Button>
          </Space>
        ) : null}
      </div>
      <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
        按明细显示：编码、型号、规格、部门、快递单号。
      </Text>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="编码 / 型号 / 部门 / 快递单号"
          style={{ width: 280 }}
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
          onPressEnter={() => loadData({ page: 1, filters })}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 120 }}
          value={filters.status}
          onChange={(v) => setFilters((f) => ({ ...f, status: v }))}
          options={[
            { value: 'draft', label: '草稿' },
            { value: 'confirmed', label: '已确认' },
          ]}
        />
        <Button type="primary" icon={<SearchOutlined />} onClick={() => loadData({ page: 1, filters })}>
          查询
        </Button>
      </Space>
      <Table
        rowKey="itemId"
        loading={loading}
        columns={columns}
        dataSource={list}
        pagination={{
          current: page,
          pageSize,
          total,
          showTotal: (t) => `共 ${t} 条`,
          onChange: (p, ps) => loadData({ page: p, pageSize: ps }),
        }}
      />
    </div>
  );
}
