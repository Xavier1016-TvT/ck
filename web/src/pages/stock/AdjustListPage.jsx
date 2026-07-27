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
import { confirmAdjust, deleteAdjust, fetchAdjusts, importAdjust } from '../../api/stock';
import { parseStockImportFile } from '../../utils/parseStockImport';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;
const STATUS = {
  draft: { color: 'default', text: '草稿' },
  confirmed: { color: 'green', text: '已确认' },
};

export default function AdjustListPage() {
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
      const data = await fetchAdjusts({ page: p, pageSize: ps, q: f.q, status: f.status });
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
        message.error('未识别到有效行，表头：编码、规格、封装、数量、领用（数量=实盘）');
        return false;
      }
      const result = await importAdjust({ items });
      const failHint = result.failed?.length ? `，跳过 ${result.failed.length} 条` : '';
      message.success(`盘点成功 ${result.imported} 行，单号 ${result.order?.orderNo || ''}${failHint}`);
      loadData({ page: 1 });
    } catch (err) {
      message.error(err.message || '导入失败');
    } finally {
      setImporting(false);
    }
    return false;
  }

  const columns = [
    { title: '单号', dataIndex: 'orderNo', width: 140 },
    { title: '类型', dataIndex: 'adjustTypeLabel', width: 90 },
    { title: '原因', dataIndex: 'reason', ellipsis: true },
    { title: '明细行', dataIndex: 'itemCount', width: 80 },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v) => <Tag color={STATUS[v]?.color}>{STATUS[v]?.text || v}</Tag>,
    },
    { title: '创建时间', dataIndex: 'createdAt', width: 160 },
    {
      title: '操作',
      width: 200,
      render: (_, row) => (
        <Space>
          <Button type="link" size="small" onClick={() => navigate(`/adjusts/${row.id}`)}>
            {row.status === 'draft' && canEdit ? '编辑' : '查看'}
          </Button>
          {row.status === 'draft' && canEdit ? (
            <>
              <Popconfirm
                title="确认后将按实盘调整库存，确定？"
                onConfirm={async () => {
                  try {
                    await confirmAdjust(row.id);
                    message.success('已确认调整');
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
                    await deleteAdjust(row.id);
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
          盘点调整
        </Title>
        {canEdit ? (
          <Space>
            <Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={handleImport}>
              <Button icon={<UploadOutlined />} loading={importing}>
                导入盘点
              </Button>
            </Upload>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/adjusts/new')}>
              新建调整
            </Button>
          </Space>
        ) : null}
      </div>
      <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
        导入表头：编码、规格、封装、数量、领用。「数量」= 实盘；账面自动取当前库存（期初多为 0）。模板：docs/盘点导入模板.csv
      </Text>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="单号 / 原因"
          style={{ width: 220 }}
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
        rowKey="id"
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
