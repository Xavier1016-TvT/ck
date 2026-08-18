import { useEffect, useState } from 'react';
import {
  Button,
  Drawer,
  Input,
  Select,
  Space,
  Switch,
  Table,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  SearchOutlined,
  PlusOutlined,
  ExportOutlined,
  UploadOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  fetchInventory,
  fetchMaterialBatches,
  importInbound,
  importOutbound,
  importAdjust,
} from '../../api/stock';
import { fetchCategories } from '../../api/meta';
import { parseStockImportFile } from '../../utils/parseStockImport';
import { useAuth } from '../../auth/AuthContext';

const { Title, Paragraph, Text } = Typography;

const SOURCE_LABEL = {
  inbound: '入库',
  opening: '期初',
  adjust: '盘点',
};

export default function InventoryPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [searchParams] = useSearchParams();
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [importingIn, setImportingIn] = useState(false);
  const [importingOut, setImportingOut] = useState(false);
  const [importingAdjust, setImportingAdjust] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [filters, setFilters] = useState({
    q: searchParams.get('q') || '',
    category: undefined,
  });
  const [batchDrawer, setBatchDrawer] = useState({
    open: false,
    material: null,
    loading: false,
    list: [],
    includeClosed: false,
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

  async function openBatches(row, includeClosed = false) {
    setBatchDrawer({
      open: true,
      material: row,
      loading: true,
      list: [],
      includeClosed,
    });
    try {
      const data = await fetchMaterialBatches(row.materialId, {
        includeClosed: includeClosed ? '1' : undefined,
      });
      setBatchDrawer((prev) => ({
        ...prev,
        loading: false,
        list: data.list || [],
        includeClosed,
      }));
    } catch (err) {
      message.error(err.message || '加载批次失败');
      setBatchDrawer((prev) => ({ ...prev, loading: false }));
    }
  }

  async function handleImportInbound(file) {
    setImportingIn(true);
    try {
      const items = await parseStockImportFile(file);
      if (!items.length) {
        message.error('未识别到有效行，表头：编码、规格、封装、数量、领用');
        return false;
      }
      const result = await importInbound({ items });
      const failHint = result.failed?.length ? `，跳过 ${result.failed.length} 条` : '';
      message.success(`入库成功 ${result.imported} 行，单号 ${result.order?.orderNo || ''}${failHint}`);
      loadData({ page: 1 });
    } catch (err) {
      message.error(err.message || '入库导入失败');
    } finally {
      setImportingIn(false);
    }
    return false;
  }

  async function handleImportOutbound(file) {
    setImportingOut(true);
    try {
      const items = await parseStockImportFile(file);
      if (!items.length) {
        message.error('未识别到有效行，表头：编码、规格、封装、数量、领用');
        return false;
      }
      const result = await importOutbound({ items });
      message.success(`出库成功 ${result.imported} 行，单号 ${result.order?.orderNo || ''}`);
      loadData({ page: 1 });
    } catch (err) {
      message.error(err.message || '出库导入失败');
    } finally {
      setImportingOut(false);
    }
    return false;
  }

  async function handleImportAdjust(file) {
    setImportingAdjust(true);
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
      message.error(err.message || '盘点导入失败');
    } finally {
      setImportingAdjust(false);
    }
    return false;
  }

  const columns = [
    { title: '编码', dataIndex: 'materialCode', width: 100 },
    {
      title: '子分类',
      dataIndex: 'subcategory',
      width: 110,
      ellipsis: true,
      render: (v, r) => v || r.materialName || '-',
    },
    { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true },
    { title: '规格封装', dataIndex: 'package', width: 110, ellipsis: true },
    { title: '分类', dataIndex: 'categoryLabel', width: 110 },
    {
      title: '当前库存',
      dataIndex: 'quantity',
      width: 90,
      render: (v) => <strong>{v}</strong>,
    },
    {
      title: '批次数',
      dataIndex: 'openBatchCount',
      width: 70,
      render: (v) => v ?? '-',
    },
    {
      title: '操作',
      key: 'action',
      width: canEdit ? 200 : 110,
      render: (_, row) => (
        <Space size={0} wrap>
          <Button type="link" size="small" onClick={() => openBatches(row)}>
            批次
          </Button>
          {canEdit ? (
            <>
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
            </>
          ) : null}
          <Button
            type="link"
            size="small"
            onClick={() =>
              navigate(`/stock-transactions?materialId=${row.materialId}&q=${row.materialCode}`)
            }
          >
            流水
          </Button>
        </Space>
      ),
    },
  ];

  const batchColumns = [
    { title: '批次号', dataIndex: 'lotNo', width: 140 },
    { title: '入库日期', dataIndex: 'inboundDate', width: 110 },
    { title: '入库数量', dataIndex: 'inboundQty', width: 90 },
    { title: '剩余数量', dataIndex: 'remainingQty', width: 90, render: (v) => <strong>{v}</strong> },
    {
      title: '备注',
      dataIndex: 'inboundRemark',
      width: 160,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '供应商',
      dataIndex: 'inboundSupplier',
      width: 120,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '品牌',
      dataIndex: 'inboundBrand',
      width: 100,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '来源',
      dataIndex: 'sourceType',
      width: 70,
      render: (v) => SOURCE_LABEL[v] || v,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 70,
      render: (v) => (v === 'closed' ? '已清空' : '在库'),
    },
  ];

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 16,
          marginBottom: 8,
        }}
      >
        <div>
          <Title level={3} style={{ marginTop: 0, marginBottom: 8 }}>
            库存总览
          </Title>
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            只显示当前数量大于 0 的物料。出库按 FIFO（先进先出）自动扣批次；可点「批次」查看明细。
          </Paragraph>
        </div>
        <Button icon={<UnorderedListOutlined />} onClick={() => navigate('/stock-transactions')}>
          库存流水
        </Button>
      </div>

      <Space wrap style={{ marginBottom: 8 }} align="center">
        <Input
          allowClear
          placeholder="搜索编码 / 型号 / 规格封装 / 子分类"
          style={{ width: 280 }}
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
          onPressEnter={() => loadData({ page: 1, filters })}
        />
        <Select
          allowClear
          placeholder="分类"
          style={{ width: 160 }}
          options={categories.map((c) => ({ value: c.code, label: c.label }))}
          value={filters.category}
          onChange={(v) => {
            const next = { ...filters, category: v };
            setFilters(next);
            loadData({ page: 1, filters: next });
          }}
        />
        <Button type="primary" icon={<SearchOutlined />} onClick={() => loadData({ page: 1, filters })}>
          查询
        </Button>
      </Space>

      {canEdit ? (
        <div style={{ marginBottom: 16 }}>
          <Space wrap>
            <Button icon={<PlusOutlined />} onClick={() => navigate('/inbounds/new')}>
              手动入库
            </Button>
            <Button icon={<ExportOutlined />} onClick={() => navigate('/outbounds/new')}>
              手动出库
            </Button>
            <Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={handleImportInbound}>
              <Button icon={<UploadOutlined />} loading={importingIn}>
                导入入库
              </Button>
            </Upload>
            <Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={handleImportOutbound}>
              <Button icon={<UploadOutlined />} loading={importingOut}>
                导入出库
              </Button>
            </Upload>
            <Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={handleImportAdjust}>
              <Button icon={<UploadOutlined />} loading={importingAdjust}>
                导入盘点
              </Button>
            </Upload>
          </Space>
          <Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
            出入库/盘点表头均为：编码、规格、封装、数量、领用。盘点时「数量」= 实盘数量（期初账面一般为 0）。模板见 docs/
          </Text>
        </div>
      ) : (
        <div style={{ marginBottom: 16 }} />
      )}

      <Table
        rowKey="materialId"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 900 }}
        tableLayout="fixed"
        locale={{
          emptyText: filters.category
            ? '该分类暂无库存'
            : '暂无库存，请先「导入盘点」做期初，或「导入入库」',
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

      <Drawer
        title={
          batchDrawer.material
            ? `批次明细：${batchDrawer.material.materialCode} ${batchDrawer.material.materialName}`
            : '批次明细'
        }
        width={900}
        open={batchDrawer.open}
        onClose={() => setBatchDrawer((prev) => ({ ...prev, open: false }))}
        extra={
          <Space>
            <Text type="secondary">含已清空</Text>
            <Switch
              checked={batchDrawer.includeClosed}
              onChange={(checked) => {
                if (batchDrawer.material) openBatches(batchDrawer.material, checked);
              }}
            />
          </Space>
        }
      >
        <Table
          rowKey="id"
          size="small"
          loading={batchDrawer.loading}
          columns={batchColumns}
          dataSource={batchDrawer.list}
          pagination={false}
          locale={{ emptyText: '暂无批次' }}
        />
      </Drawer>
    </div>
  );
}
