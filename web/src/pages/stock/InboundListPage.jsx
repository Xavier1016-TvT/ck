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
  confirmInbound,
  deleteInbound,
  fetchInbounds,
  importInbound,
} from '../../api/stock';
import { parseStockImportFile } from '../../utils/parseStockImport';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;
const STATUS = {
  draft: { color: 'default', text: '草稿' },
  confirmed: { color: 'green', text: '已确认' },
};

function multiHint(row) {
  return row.itemCount > 1 ? `共 ${row.itemCount} 条明细` : null;
}

export default function InboundListPage() {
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
      const data = await fetchInbounds({ page: p, pageSize: ps, q: f.q, status: f.status });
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
      const result = await importInbound({ items });
      const failHint = result.failed?.length ? `，跳过无效 ${result.failed.length} 条` : '';
      message.success(`入库成功：${result.imported} 行${failHint}`);
      loadData({ page: 1 });
    } catch (err) {
      message.error(err.message || '导入失败');
    } finally {
      setImporting(false);
    }
    return false;
  }

  const columns = [
    {
      title: '编码',
      dataIndex: 'materialCode',
      width: 120,
      render: (v, row) => multiHint(row) || v || '-',
    },
    {
      title: '型号',
      dataIndex: 'spec',
      width: 140,
      ellipsis: true,
      render: (v, row) => (row.itemCount > 1 ? '-' : v || '-'),
    },
    {
      title: '规格',
      dataIndex: 'package',
      width: 110,
      ellipsis: true,
      render: (v, row) => (row.itemCount > 1 ? '-' : v || '-'),
    },
    {
      title: '供应商',
      dataIndex: 'supplierName',
      width: 140,
      ellipsis: true,
      render: (v, row) => (row.itemCount > 1 ? '-' : v || '-'),
    },
    {
      title: '品牌',
      dataIndex: 'brand',
      width: 110,
      ellipsis: true,
      render: (v, row) => (row.itemCount > 1 ? '-' : v || '-'),
    },
    {
      title: '快递单号',
      dataIndex: 'expressNo',
      width: 150,
      ellipsis: true,
      render: (v, row) => (row.itemCount > 1 ? '-' : v || '-'),
    },
    {
      title: '日期',
      dataIndex: 'createdAt',
      width: 110,
      render: (v) => (v ? String(v).slice(0, 10) : '-'),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v) => <Tag color={STATUS[v]?.color}>{STATUS[v]?.text || v}</Tag>,
    },
    {
      title: '操作',
      width: 200,
      render: (_, row) => (
        <Space>
          <Button type="link" size="small" onClick={() => navigate(`/inbounds/${row.id}`)}>
            {row.itemCount > 1
              ? '看明细'
              : row.status === 'draft' && canEdit
                ? '编辑'
                : '查看'}
          </Button>
          {row.status === 'draft' && canEdit ? (
            <>
              <Popconfirm
                title="确认入库后将增加库存，确定？"
                onConfirm={async () => {
                  try {
                    await confirmInbound(row.id);
                    message.success('已确认入库');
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
                    await deleteInbound(row.id);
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
          入库单
        </Title>
        {canEdit ? (
          <Space>
            <Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={handleImport}>
              <Button icon={<UploadOutlined />} loading={importing}>
                导入入库表
              </Button>
            </Upload>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/inbounds/new')}>
              新建入库
            </Button>
          </Space>
        ) : null}
      </div>
      <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
        一条明细直接展示；多条合并为一行，点「看明细」进入。
      </Text>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="编码 / 型号 / 规格 / 供应商 / 品牌 / 快递单号"
          style={{ width: 320 }}
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
          onPressEnter={() => loadData({ page: 1, filters })}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 120 }}
          value={filters.status}
          onChange={(v) => {
            const next = { ...filters, status: v };
            setFilters(next);
            loadData({ page: 1, filters: next });
          }}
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
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 1100 }}
        tableLayout="fixed"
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
