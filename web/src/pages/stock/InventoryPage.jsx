import { useDataRefresh } from '../../workspace/useDataRefresh';
import BatchArchives from '../../components/BatchArchives';
import {usePageState} from '../../workspace/usePageState';
import { useRef, useEffect, useState } from 'react';
import {
  Button,
  Drawer,
  Input,
  InputNumber,
  Modal,
  Checkbox,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import Table from '../../components/StickyTable';
import { request } from '../../api/client';
import {
  SearchOutlined,
  PlusOutlined,
  ExportOutlined,
  UploadOutlined,
  UnorderedListOutlined,
  EnvironmentOutlined,
} from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  fetchInventory,
  fetchInventoryFilterOptions,
  fetchMaterialBatches,
  fetchStockTransactions,
  importInbound,
  importOutbound,
  importAdjust,
} from '../../api/stock';
import { fetchCategories } from '../../api/meta';
import { parseStockImportFile } from '../../utils/parseStockImport';
import { useAuth } from '../../auth/AuthContext';
import {
  normalizeFilterValues,
  optionColumnFilterProps,
} from '../../components/optionColumnFilter';
import LocationUpdateModal from '../../components/LocationUpdateModal';

const { Title, Paragraph, Text } = Typography;

const EMPTY_BRAND = '__EMPTY__';
const EMPTY_SUPPLIER = '__EMPTY_SUPPLIER__';

const SOURCE_LABEL = {
  inbound: '入库',
  opening: '期初',
  adjust: '盘点',
};

const TXN_TYPE = {
  inbound: { color: 'green', text: '入库' },
  outbound: { color: 'red', text: '出库' },
  adjust: { color: 'orange', text: '调整' },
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
  const [page, setPage] = usePageState('page',1);
  const [pageSize, setPageSize] = usePageState('pageSize',20);
  const [filters, setFilters] = usePageState('filters',{
    q: searchParams.get('q') || '',
    category: undefined,
    spec: undefined,
    package: undefined,
    location: undefined,
    subcategory: undefined,
  });
  const [columnOptions, setColumnOptions] = useState({
    packages: [],
    specs: [],
    locations: [],
    subcategories: [],
  });
  const [batchDrawer, setBatchDrawer] = useState({
    open: false,
    material: null,
    loading: false,
    list: [],
    includeClosed: false,
    brandFilter: undefined,
    supplierFilter: undefined,
  });
  const [freezeDialog, setFreezeDialog] = useState(null);
  const [freezeBusy, setFreezeBusy] = useState(false);

  async function saveFreeze() {
    const { batch, action, whole, quantity, reason } = freezeDialog;
    setFreezeBusy(true);
    try {
      await request(`/api/inventory/batches/${batch.id}/freeze`, {
        method: 'POST',
        body: JSON.stringify({ action, whole, quantity, reason,
          expectedFrozenQty: batch.frozenQty, expectedRemainingQty: batch.remainingQty }),
      });
      setFreezeDialog(null);
    } catch (error) {
      message.error(error.message);
    } finally {
      setFreezeBusy(false);
    }
  }

  async function showFreezeHistory(batch) {
    try {
      const history = await request(`/api/inventory/batches/${batch.id}/freeze`);
      setFreezeDialog({ batch, history });
    } catch (error) { message.error(error.message); }
  }
  const [txnDrawer, setTxnDrawer] = useState({
    open: false,
    material: null,
    loading: false,
    list: [],
    total: 0,
    page: 1,
    pageSize: 20,
  });
  const [locationUpdateOpen, setLocationUpdateOpen] = useState(false);

  useEffect(() => {
    fetchCategories().then(setCategories).catch(() => {});
    fetchInventoryFilterOptions()
      .then((data) =>
        setColumnOptions({
          packages: data.packages || [],
          specs: data.specs || [],
          locations: data.locations || [],
          subcategories: data.subcategories || [],
        })
      )
      .catch(() => {});
  }, []);

  useDataRefresh(['inventory'], async () => {
    if (await loadData() === false) return false;
    const options = await fetchInventoryFilterOptions();
    setColumnOptions(options);
  }, { protectDraft: false });
  useDataRefresh(['inventory'], async (canApply) => {
    const fresh = await fetchMaterialBatches(batchDrawer.material.materialId, { includeClosed: batchDrawer.includeClosed ? '1' : undefined });
    if (!canApply()) return false;
    setBatchDrawer((current) => ({ ...current, list: fresh.list || [] }));
  }, { enabled: batchDrawer.open && !!batchDrawer.material, protectDraft: false, scope: `${batchDrawer.material?.materialId}:${batchDrawer.includeClosed}` });
  useDataRefresh(['stock-transactions'], async (canApply) => {
    const fresh = await fetchStockTransactions({ materialId: txnDrawer.material.materialId, page: txnDrawer.page, pageSize: txnDrawer.pageSize });
    if (!canApply()) return false;
    setTxnDrawer((current) => ({ ...current, list: fresh.list || [], total: fresh.total || 0 }));
  }, { enabled: txnDrawer.open && !!txnDrawer.material, protectDraft: false, scope: `${txnDrawer.material?.materialId}:${txnDrawer.page}:${txnDrawer.pageSize}` });

  const loadSequence = useRef(0);

  async function loadData(next = {}) {
    const sequence = ++loadSequence.current;
    const p = next.page ?? page;
    const ps = next.pageSize ?? pageSize;
    const f = next.filters ?? filters;
    setLoading(true);
    try {
      const data = await fetchInventory({
        page: p,
        pageSize: ps,
        q: f.q,
        category: f.category,
        spec: f.spec,
        package: f.package,
        location: f.location,
        subcategory: f.subcategory,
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

  async function openBatches(row, includeClosed = false, keepDrawerFilters = false) {
    setBatchDrawer((prev) => ({
      open: true,
      material: row,
      loading: true,
      list: [],
      includeClosed,
      brandFilter: keepDrawerFilters ? prev.brandFilter : undefined,
      supplierFilter: keepDrawerFilters ? prev.supplierFilter : undefined,
    }));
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

  async function openTxns(row, nextPage = 1, nextPageSize) {
    const ps = nextPageSize ?? txnDrawer.pageSize;
    setTxnDrawer((prev) => ({
      ...prev,
      open: true,
      material: row,
      loading: true,
      list: nextPage === 1 ? [] : prev.list,
      page: nextPage,
      pageSize: ps,
    }));
    try {
      const data = await fetchStockTransactions({
        materialId: row.materialId,
        page: nextPage,
        pageSize: ps,
      });
      setTxnDrawer((prev) => ({
        ...prev,
        loading: false,
        list: data.list || [],
        total: data.total || 0,
        page: data.page || nextPage,
        pageSize: data.pageSize || ps,
      }));
    } catch (err) {
      message.error(err.message || '加载流水失败');
      setTxnDrawer((prev) => ({ ...prev, loading: false }));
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
      ...optionColumnFilterProps({ options: columnOptions.subcategories }),
      filteredValue: filters.subcategory || null,
      render: (v, r) => v || r.materialName || '-',
    },
    {
      title: '型号',
      dataIndex: 'spec',
      width: 140,
      ellipsis: true,
      ...optionColumnFilterProps({ options: columnOptions.specs }),
      filteredValue: filters.spec || null,
      render: (value, row) => {
        const attributes = [...new Set(String(row.brand || '').split(/[,，、;；\r\n]+/).map((v) => v.trim()).filter(Boolean))];
        if (!attributes.length) return value;
        return (
          <div style={{ width: '100%', minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
            <span>{value}</span>
            {attributes.map((attribute) => (
              <Tag key={attribute} title={attribute} style={{
                marginInlineStart: 4, marginInlineEnd: 0, maxWidth: 'calc(100% - 4px)',
                boxSizing: 'border-box', overflow: 'hidden', textOverflow: 'ellipsis',
                whiteSpace: 'nowrap', verticalAlign: 'middle', fontSize: 11,
                lineHeight: '16px', paddingInline: 4, fontWeight: 400,
              }}>{attribute}</Tag>
            ))}
          </div>
        );
      },
    },
    {
      title: '规格封装',
      dataIndex: 'package',
      width: 120,
      ellipsis: true,
      ...optionColumnFilterProps({ options: columnOptions.packages }),
      filteredValue: filters.package || null,
    },
    {
      title: '分类',
      dataIndex: 'category',
      width: 110,
      ...optionColumnFilterProps({
        options: categories.map((c) => ({ text: c.label, value: c.code })),
      }),
      filteredValue: filters.category || null,
      render: (_, r) => r.categoryLabel || '-',
    },
    {
      title: '库位',
      dataIndex: 'locationRemark',
      width: 110,
      ellipsis: true,
      ...optionColumnFilterProps({ options: columnOptions.locations }),
      filteredValue: filters.location || null,
      render: (v) => v || '-',
    },
    {
      title: '账面库存',
      dataIndex: 'quantity',
      width: 90,
      render: (v) => <strong>{v}</strong>,
    },
    {
      title: '锁定数量',
      dataIndex: 'lockedQty',
      width: 90,
      render: (v) => Number(v) || 0,
    },
    { title: '冻结库存', dataIndex: 'frozenQty', width: 95 },
    { title: '未冻结', dataIndex: 'unfrozenQty', width: 95 },
    {
      title: '可用库存',
      dataIndex: 'availableQty',
      width: 90,
      render: (v, r) => {
        const n = v != null ? Number(v) : Math.max(0, (Number(r.quantity) || 0) - (Number(r.lockedQty) || 0));
        return n;
      },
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
          <Button type="link" size="small" onClick={() => openTxns(row, 1)}>
            流水
          </Button>
        </Space>
      ),
    },
  ];

  const batchBrandOptions = (() => {
    const brands = new Set();
    let hasEmpty = false;
    for (const b of batchDrawer.list || []) {
      const brand = b.inboundBrand ? String(b.inboundBrand).trim() : '';
      if (brand) brands.add(brand);
      else hasEmpty = true;
    }
    const opts = [...brands].sort((a, b) => a.localeCompare(b, 'zh')).map((v) => ({
      value: v,
      label: v,
    }));
    if (hasEmpty) opts.push({ value: EMPTY_BRAND, label: '（无品牌）' });
    return opts;
  })();

  const batchSupplierOptions = (() => {
    const suppliers = new Set();
    let hasEmpty = false;
    for (const b of batchDrawer.list || []) {
      const supplier = b.inboundSupplier ? String(b.inboundSupplier).trim() : '';
      if (supplier) suppliers.add(supplier);
      else hasEmpty = true;
    }
    const opts = [...suppliers].sort((a, b) => a.localeCompare(b, 'zh')).map((v) => ({
      value: v,
      label: v,
    }));
    if (hasEmpty) opts.push({ value: EMPTY_SUPPLIER, label: '（无供应商）' });
    return opts;
  })();

  const filteredBatches = (batchDrawer.list || []).filter((b) => {
    const brandFilter = batchDrawer.brandFilter;
    if (brandFilter != null && brandFilter !== '') {
      const brand = b.inboundBrand ? String(b.inboundBrand).trim() : '';
      if (brandFilter === EMPTY_BRAND) {
        if (brand) return false;
      } else if (brand !== brandFilter) {
        return false;
      }
    }
    const supplierFilter = batchDrawer.supplierFilter;
    if (supplierFilter != null && supplierFilter !== '') {
      const supplier = b.inboundSupplier ? String(b.inboundSupplier).trim() : '';
      if (supplierFilter === EMPTY_SUPPLIER) {
        if (supplier) return false;
      } else if (supplier !== supplierFilter) {
        return false;
      }
    }
    return true;
  });

  const filteredRemainQty = filteredBatches.reduce(
    (sum, b) => sum + Number(b.remainingQty || 0),
    0
  );

  const hasBatchDrawerFilter =
    (batchDrawer.brandFilter != null && batchDrawer.brandFilter !== '') ||
    (batchDrawer.supplierFilter != null && batchDrawer.supplierFilter !== '');

  const batchColumns = [
    { title: '批次号', dataIndex: 'lotNo', width: 140 },
    { title: '入库日期', dataIndex: 'inboundDate', width: 110 },
    { title: '入库数量', dataIndex: 'inboundQty', width: 90 },
    { title: '剩余数量', dataIndex: 'remainingQty', width: 90, render: (v) => <strong>{v}</strong> },
    { title: '冻结', dataIndex: 'frozenQty', width: 80 },
    { title: '未冻结', dataIndex: 'unfrozenQty', width: 85 },
    { title: '批次冻结', width: 175, render: (_, batch) => <Space wrap>
      {canEdit && batch.freezeAvailable && batch.unfrozenQty > 0 && <Button size="small" onClick={() => setFreezeDialog({ batch, action: 'freeze', whole: true, reason: '' })}>冻结</Button>}
      {canEdit && batch.frozenQty > 0 && <Button size="small" onClick={() => setFreezeDialog({ batch, action: 'unfreeze', whole: false, reason: '' })}>解冻</Button>}
      {batch.freezeAvailable && <Button size="small" onClick={() => showFreezeHistory(batch)}>记录</Button>}
    </Space> },
    {
      title: '库位',
      dataIndex: 'locationRemark',
      width: 100,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '备注',
      dataIndex: 'inboundRemark',
      width: 200,
      render: (v) =>
        v ? (
          <Text copyable style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
            {v}
          </Text>
        ) : (
          '-'
        ),
    },
    {
      title: '供应商',
      dataIndex: 'inboundSupplier',
      width: 140,
      render: (v) =>
        v ? (
          <Text copyable style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
            {v}
          </Text>
        ) : (
          '-'
        ),
    },
    {
      title: '品牌',
      dataIndex: 'inboundBrand',
      width: 110,
      render: (v) =>
        v ? (
          <Text copyable style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
            {v}
          </Text>
        ) : (
          '-'
        ),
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

  const txnColumns = [
    { title: '时间', dataIndex: 'createdAt', width: 150 },
    {
      title: '类型',
      dataIndex: 'txnType',
      width: 72,
      render: (v) => {
        const m = TXN_TYPE[v] || { text: v };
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
    { title: '单号', dataIndex: 'refNo', width: 120, ellipsis: true, render: (v) => v || '-' },
    { title: '操作人', dataIndex: 'operatorName', width: 88, render: (v) => v || '-' },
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
            只显示当前数量大于 0 的物料。账面库存是实物账，锁定是生产单占用参考（不扣账、不限制出库），可用 = 账面 − 冻结 − 未关闭单锁定。表头可勾选筛选。
          </Paragraph>
        </div>
        <Space>
          <BatchArchives/>
          {canEdit ? (
            <Button icon={<EnvironmentOutlined />} onClick={() => setLocationUpdateOpen(true)}>
              库位更新
            </Button>
          ) : null}
          <Button icon={<UnorderedListOutlined />} onClick={() => navigate('/stock-transactions')}>
            库存流水
          </Button>
        </Space>
      </div>

      <Space wrap style={{ marginBottom: 8 }} align="center">
        <Input
          allowClear
          placeholder="搜索编码 / 型号 / 规格 / 功能（如 LDO）"
          style={{ width: 280 }}
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
          onPressEnter={() => loadData({ page: 1, filters })}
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
        scroll={{ x: 1020 }}
        tableLayout="fixed"
        locale={{
          emptyText:
            filters.category ||
            filters.subcategory ||
            filters.spec ||
            filters.package ||
            filters.location ||
            filters.q
              ? '无匹配库存'
              : '暂无库存，请先「导入盘点」做期初，或「导入入库」',
        }}
        onChange={(pagination, tableFilters, _sorter, extra) => {
          if (extra?.action === 'filter') {
            const next = {
              ...filters,
              category: normalizeFilterValues(tableFilters.category),
              subcategory: normalizeFilterValues(tableFilters.subcategory),
              spec: normalizeFilterValues(tableFilters.spec),
              package: normalizeFilterValues(tableFilters.package),
              location: normalizeFilterValues(tableFilters.locationRemark),
            };
            setFilters(next);
            loadData({ page: 1, filters: next });
            return;
          }
          if (extra?.action === 'paginate') {
            loadData({ page: pagination.current, pageSize: pagination.pageSize });
          }
        }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 条`,
        }}
      />

      <Drawer
        title={
          batchDrawer.material
            ? `批次明细：${batchDrawer.material.materialCode} ${batchDrawer.material.materialName}`
            : '批次明细'
        }
        width={960}
        open={batchDrawer.open}
        onClose={() => setBatchDrawer((prev) => ({ ...prev, open: false }))}
        extra={
          <Space>
            <Text type="secondary">含已清空</Text>
            <Switch
              checked={batchDrawer.includeClosed}
              onChange={(checked) => {
                if (batchDrawer.material) openBatches(batchDrawer.material, checked, true);
              }}
            />
          </Space>
        }
      >
        <Space wrap style={{ marginBottom: 12 }} align="center">
          <Text type="secondary">品牌</Text>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="全部品牌"
            style={{ width: 180 }}
            value={batchDrawer.brandFilter}
            options={batchBrandOptions}
            onChange={(v) => setBatchDrawer((prev) => ({ ...prev, brandFilter: v }))}
            disabled={!batchBrandOptions.length}
          />
          <Text type="secondary">供应商</Text>
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="全部供应商"
            style={{ width: 200 }}
            value={batchDrawer.supplierFilter}
            options={batchSupplierOptions}
            onChange={(v) => setBatchDrawer((prev) => ({ ...prev, supplierFilter: v }))}
            disabled={!batchSupplierOptions.length}
          />
          <Text>
            {hasBatchDrawerFilter ? '筛选剩余：' : '当前列表剩余合计：'}
            <strong>{filteredRemainQty}</strong>
          </Text>
        </Space>
        <Table
          rowKey="id"
          size="small"
          sticky={false}
          loading={batchDrawer.loading}
          columns={batchColumns}
          dataSource={filteredBatches}
          pagination={false}
          locale={{ emptyText: hasBatchDrawerFilter ? '无匹配批次' : '暂无批次' }}
        />
      </Drawer>
      <Modal open={batchDrawer.open && !!freezeDialog}
        title={freezeDialog?.history ? '批次冻结记录' : freezeDialog?.action === 'freeze' ? '冻结批次' : '解冻批次'}
        footer={freezeDialog?.history ? null : undefined}
        confirmLoading={freezeBusy}
        okButtonProps={{ disabled: !freezeDialog?.reason?.trim() || (!freezeDialog?.whole && !(freezeDialog?.quantity > 0)) }}
        onCancel={() => { if (!freezeBusy) setFreezeDialog(null); }} onOk={saveFreeze}>
        {freezeDialog && <p>批次 {freezeDialog.batch.lotNo} · 账面 {freezeDialog.batch.remainingQty} · 冻结 {freezeDialog.batch.frozenQty}</p>}
        {freezeDialog?.history ? (
          freezeDialog.history.length ? freezeDialog.history.map(event => <p key={event.id}>
            {event.created_at} · {event.action === 'freeze' ? '冻结' : '解冻'} {event.quantity} · {event.before_qty} → {event.after_qty} · 操作人 #{event.operator_id} · {event.reason}
          </p>) : <p>暂无冻结记录</p>
        ) : freezeDialog && <Space direction="vertical" style={{width:'100%'}}>
          {freezeDialog.action === 'freeze' && <Checkbox checked={freezeDialog.whole}
            onChange={event => setFreezeDialog(current => ({ ...current, whole: event.target.checked }))}>整批冻结</Checkbox>}
          {!freezeDialog.whole && <InputNumber aria-label="冻结或解冻数量" min={0} value={freezeDialog.quantity}
            max={freezeDialog.action === 'freeze' ? freezeDialog.batch.unfrozenQty : freezeDialog.batch.frozenQty}
            onChange={quantity => setFreezeDialog(current => ({ ...current, quantity }))}/>}
          <Input.TextArea placeholder="填写操作原因" maxLength={500} value={freezeDialog.reason}
            onChange={event => setFreezeDialog(current => ({ ...current, reason: event.target.value }))}/>
        </Space>}
      </Modal>

      <Drawer
        title={
          txnDrawer.material
            ? `库存流水：${txnDrawer.material.materialCode} ${txnDrawer.material.spec || txnDrawer.material.materialName || ''}`
            : '库存流水'
        }
        width={860}
        open={txnDrawer.open}
        onClose={() => setTxnDrawer((prev) => ({ ...prev, open: false }))}
      >
        <Table
          rowKey="id"
          size="small"
          sticky={false}
          loading={txnDrawer.loading}
          columns={txnColumns}
          dataSource={txnDrawer.list}
          locale={{ emptyText: '暂无流水' }}
          expandable={{
            expandedRowRender: (record) => {
              const lines = record.batchLines || [];
              if (!lines.length) {
                return <Text type="secondary">无批次明细</Text>;
              }
              return (
                <Table
                  rowKey="id"
                  size="small"
                  sticky={false}
                  pagination={false}
                  dataSource={lines}
                  columns={[
                    { title: '批次号', dataIndex: 'lotNo', width: 140 },
                    { title: '入库日期', dataIndex: 'inboundDate', width: 110 },
                    { title: '变动数量', dataIndex: 'quantity', width: 90 },
                    { title: '批次前', dataIndex: 'beforeQty', width: 80 },
                    { title: '批次后', dataIndex: 'afterQty', width: 80 },
                  ]}
                />
              );
            },
            rowExpandable: (record) => (record.batchLines || []).length > 0,
          }}
          pagination={{
            current: txnDrawer.page,
            pageSize: txnDrawer.pageSize,
            total: txnDrawer.total,
            showSizeChanger: true,
            showTotal: (t) => `共 ${t} 条`,
            onChange: (p, ps) => {
              if (txnDrawer.material) openTxns(txnDrawer.material, p, ps);
            },
          }}
        />
      </Drawer>

      <LocationUpdateModal
        open={locationUpdateOpen}
        onClose={() => setLocationUpdateOpen(false)}
        onSuccess={() => {
          loadData({ page });
          fetchInventoryFilterOptions()
            .then((data) =>
              setColumnOptions((prev) => ({
                ...prev,
                locations: data.locations || [],
              }))
            )
            .catch(() => {});
        }}
      />
    </div>
  );
}
