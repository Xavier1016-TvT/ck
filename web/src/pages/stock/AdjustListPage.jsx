import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useRef, useEffect, useState } from 'react';
import {
  Button,
  Input,
  Popconfirm,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import { PlusOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import Table from '../../components/StickyTable';
import { useNavigate } from 'react-router-dom';
import {
  confirmAdjust,
  deleteAdjust,
  fetchAdjust,
  fetchAdjusts,
  importAdjust,
} from '../../api/stock';
import { parseStockImportFile } from '../../utils/parseStockImport';
import { useAuth } from '../../auth/AuthContext';
import { openStockSimilarAlert } from '../../components/SimilarMaterialAlert';

const { Title, Text } = Typography;
const STATUS = {
  draft: { color: 'default', text: '草稿' },
  confirmed: { color: 'green', text: '已确认' },
};

function multiHint(row) {
  return row.itemCount > 1 ? `共 ${row.itemCount} 条明细` : null;
}

const detailColumns = [
  { title: '编码', dataIndex: 'materialCode', width: 110, render: (v) => v || '-' },
  { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true, render: (v) => v || '-' },
  { title: '规格', dataIndex: 'package', width: 110, ellipsis: true, render: (v) => v || '-' },
  { title: '账面数量', dataIndex: 'bookQuantity', width: 90 },
  { title: '实盘数量', dataIndex: 'actualQuantity', width: 90, render: (v) => <strong>{v}</strong> },
  {
    title: '差额',
    dataIndex: 'diffQuantity',
    width: 80,
    render: (v) => {
      const diff = Number(v || 0);
      return (
        <span style={{ color: diff === 0 ? undefined : diff > 0 ? 'green' : 'red' }}>
          {diff > 0 ? `+${diff}` : diff}
        </span>
      );
    },
  },
  { title: '库位备注', dataIndex: 'locationRemark', width: 100, ellipsis: true, render: (v) => v || '-' },
  { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v || '-' },
];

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
  const [expandedRowKeys, setExpandedRowKeys] = useState([]);
  const [detailMap, setDetailMap] = useState({});

  useDataRefresh(['adjusts'], () => loadData(), { protectDraft: false });

  const loadSequence = useRef(0);

  async function loadData(next = {}) {
    const sequence = ++loadSequence.current;
    const p = next.page ?? page;
    const ps = next.pageSize ?? pageSize;
    const f = next.filters ?? filters;
    setLoading(true);
    try {
      const data = await fetchAdjusts({ page: p, pageSize: ps, q: f.q, status: f.status });
      if (sequence !== loadSequence.current) return false;
      setList(data.list);
      setTotal(data.total);
      setPage(data.page);
      setPageSize(data.pageSize);
      setExpandedRowKeys([]);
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

  async function ensureDetail(id) {
    if (detailMap[id]?.loaded || detailMap[id]?.loading) return;
    setDetailMap((m) => ({ ...m, [id]: { loading: true, items: [], loaded: false } }));
    try {
      const data = await fetchAdjust(id);
      setDetailMap((m) => ({
        ...m,
        [id]: { loading: false, items: data.items || [], loaded: true },
      }));
    } catch (err) {
      message.error(err.message || '加载明细失败');
      setDetailMap((m) => ({ ...m, [id]: { loading: false, items: [], loaded: true } }));
    }
  }

  function setRowExpanded(id, expanded) {
    setExpandedRowKeys((keys) =>
      expanded ? [...new Set([...keys, id])] : keys.filter((k) => k !== id)
    );
    if (expanded) ensureDetail(id);
  }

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
      message.success(`盘点成功 ${result.imported} 行${failHint}`);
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
      title: '盘点数量',
      dataIndex: 'actualQuantity',
      width: 100,
      render: (v, row) => (row.itemCount > 1 ? '-' : <strong>{v}</strong>),
    },
    {
      title: '库位备注',
      dataIndex: 'locationRemark',
      width: 110,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '备注',
      dataIndex: 'remark',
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
      width: 220,
      render: (_, row) => {
        const expanded = expandedRowKeys.includes(row.id);
        return (
          <Space wrap size={0}>
            {row.itemCount > 1 ? (
              <Button
                type="link"
                size="small"
                onClick={() => setRowExpanded(row.id, !expanded)}
              >
                {expanded ? '收起' : '看明细'}
              </Button>
            ) : null}
            {row.status === 'draft' && canEdit ? (
              <Button type="link" size="small" onClick={() => navigate(`/adjusts/${row.id}`)}>
                编辑
              </Button>
            ) : null}
            {row.status === 'draft' && canEdit ? (
              <>
                <Button
                  type="link"
                  size="small"
                  onClick={async () => {
                    try {
                      const detail = await fetchAdjust(row.id);
                      const ok = await openStockSimilarAlert({
                        items: (detail.items || []).map((it) => ({
                          materialId: it.materialId,
                          materialCode: it.materialCode,
                          materialName: it.materialName,
                          spec: it.spec,
                          package: it.package,
                          brand: it.brand,
                        })),
                      });
                      if (!ok) return;
                      await confirmAdjust(row.id);
                      message.success('已确认调整');
                      loadData();
                    } catch (err) {
                      message.error(err.message || '确认失败');
                    }
                  }}
                >
                  确认
                </Button>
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
        );
      },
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
            <Button onClick={() => navigate('/material-convert')}>物料转换</Button>
          </Space>
        ) : null}
      </div>
      <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
        一条明细直接展示；多条合并为一行，点「看明细」在列表内展开。导入表头：编码、规格、封装、数量、库位、领用。
      </Text>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="编码 / 型号 / 规格 / 库位 / 备注"
          style={{ width: 260 }}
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
        tableLayout="fixed"
        expandable={{
          expandedRowKeys,
          onExpand: (expanded, record) => setRowExpanded(record.id, expanded),
          rowExpandable: (record) => record.itemCount > 1,
          expandedRowRender: (record) => {
            const detail = detailMap[record.id];
            if (!detail || detail.loading) {
              return (
                <div style={{ padding: 12, textAlign: 'center' }}>
                  <Spin size="small" />
                </div>
              );
            }
            return (
              <Table
                rowKey="id"
                size="small"
                sticky={false}
                pagination={false}
                columns={detailColumns}
                dataSource={detail.items}
                locale={{ emptyText: '暂无明细' }}
              />
            );
          },
        }}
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
