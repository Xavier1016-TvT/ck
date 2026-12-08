import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useRef, useEffect, useState } from 'react';
import {
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Popover,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import { DownloadOutlined, PlusOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import Table from '../../components/StickyTable';
import { useNavigate } from 'react-router-dom';
import {
  confirmInbound,
  confirmOutbound,
  createInbound,
  createOutbound,
  deleteOutbound,
  fetchOutbound,
  fetchOutbounds,
} from '../../api/stock';
import { useAuth } from '../../auth/AuthContext';
import StockImportMatchModal from '../../components/StockImportMatchModal';
import { openStockSimilarAlert } from '../../components/SimilarMaterialAlert';

const { Title, Text } = Typography;
const STATUS = {
  draft: { color: 'default', text: '草稿' },
  confirmed: { color: 'green', text: '已确认' },
};

function multiHint(row) {
  return row.itemCount > 1 ? `共 ${row.itemCount} 条明细` : null;
}

function CorrectionTraceCell({ row, onLocateOrder, onOpenOther }) {
  if (row.correctionType === 'add' && row.refOutboundOrderNo) {
    return (
      <Space size={4} wrap>
        <Tag color="blue" style={{ margin: 0 }}>
          补录
        </Tag>
        <Button
          type="link"
          size="small"
          style={{ padding: 0, height: 'auto' }}
          onClick={() => onLocateOrder(row.refOutboundOrderNo)}
        >
          原单 {row.refOutboundOrderNo}
        </Button>
      </Space>
    );
  }
  if (row.correctionType === 'cut' && row.refInboundOrderNo) {
    return (
      <Space size={4} wrap>
        <Tag color="orange" style={{ margin: 0 }}>
          冲减
        </Tag>
        <Button
          type="link"
          size="small"
          style={{ padding: 0, height: 'auto' }}
          onClick={() => onOpenOther(`/inbounds?q=${encodeURIComponent(row.refInboundOrderNo)}`)}
        >
          原单 {row.refInboundOrderNo}
        </Button>
      </Space>
    );
  }
  const addCount = Number(row.correctionAddCount || 0);
  const cutCount = Number(row.correctionCutCount || 0);
  if (addCount > 0 || cutCount > 0) {
    return (
      <Popover
        trigger="click"
        title="补录 / 冲减记录"
        content={<CorrectionTraceContent orderId={row.id} />}
      >
        <Button type="link" size="small" style={{ padding: 0, height: 'auto' }}>
          {addCount > 0 ? `补录×${addCount}` : ''}
          {addCount > 0 && cutCount > 0 ? ' ' : ''}
          {cutCount > 0 ? `冲减×${cutCount}` : ''}
        </Button>
      </Popover>
    );
  }
  return '-';
}

function CorrectionTraceContent({ orderId }) {
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState([]);

  useDataRefresh(['outbounds'], async (canApply) => {
    const fresh = await fetchOutbound(orderId);
    if (!canApply()) return false;
    setRows(fresh.corrections || []);
  }, { protectDraft: false });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchOutbound(orderId)
      .then((data) => {
        if (!cancelled) setRows(data.corrections || []);
      })
      .catch(() => {
        if (!cancelled) setRows([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  if (loading) return <Spin size="small" />;
  if (!rows.length) return <Text type="secondary">暂无补录/冲减</Text>;

  return (
    <div style={{ maxWidth: 360 }}>
      {rows.map((r) => (
        <div key={`${r.kind}-${r.orderId}`} style={{ marginBottom: 8 }}>
          <Tag color={r.kind === 'add' ? 'blue' : 'orange'} style={{ marginRight: 6 }}>
            {r.kind === 'add' ? '补录' : '冲减'}
          </Tag>
          <Text strong>{r.orderNo}</Text>
          <Text type="secondary" style={{ marginLeft: 8 }}>
            {r.materialCode} ×{r.quantity}
          </Text>
        </div>
      ))}
    </div>
  );
}

const detailColumns = [
  { title: '编码', dataIndex: 'materialCode', width: 110, render: (v) => v || '-' },
  { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true, render: (v) => v || '-' },
  { title: '规格', dataIndex: 'package', width: 110, ellipsis: true, render: (v) => v || '-' },
  { title: '数量', dataIndex: 'quantity', width: 80 },
  { title: '品牌', width: 100, render: (_, row) => row.batchAllocs?.length > 1 ? `${row.batchAllocs.length} 个批次` : row.batchAllocs?.length === 1 ? row.batchAllocs[0].brand || '—' : row.batchTraceStatus === 'pending' ? '—' : '批次未记录' },
  {
    title: '批次',
    width: 130,
    ellipsis: true,
    render: (_, row) => row.batchAllocs?.length > 1 ? `${row.batchAllocs.length} 个批次` : row.batchAllocs?.length === 1 ? row.batchAllocs[0].lotNo || '—' : row.batchTraceStatus === 'pending' ? '尚未扣减' : '批次未记录',
  },
  { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v || '-' },
];

export default function OutboundListPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [matchOpen, setMatchOpen] = useState(false);
  const [matchFile, setMatchFile] = useState(null);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [filters, setFilters] = useState({ q: '', status: undefined });
  const [expandedRowKeys, setExpandedRowKeys] = useState([]);
  const [detailMap, setDetailMap] = useState({});
  const [correctOpen, setCorrectOpen] = useState(false);
  const [correctMode, setCorrectMode] = useState('add');
  const [correctLoading, setCorrectLoading] = useState(false);
  const [correctSaving, setCorrectSaving] = useState(false);
  const [correctOrder, setCorrectOrder] = useState(null);
  const [correctForm] = Form.useForm();

  useDataRefresh(['outbounds'], () => loadData({ refresh: true }), { protectDraft: false });

  const loadSequence = useRef(0);

  async function loadData(next = {}) {
    const sequence = ++loadSequence.current;
    const p = next.page ?? page;
    const ps = next.pageSize ?? pageSize;
    const f = next.filters ?? filters;
    setLoading(true);
    try {
      const data = await fetchOutbounds({ page: p, pageSize: ps, q: f.q, status: f.status });
      if (sequence !== loadSequence.current) return false;
      setList(data.list);
      setTotal(data.total);
      setPage(data.page);
      setPageSize(data.pageSize);
      if (next.refresh) {
        // Preserve open rows but discard their old response cache.
        const entries = await Promise.all(expandedRowKeys.map(async (key) => {
          const detail = await fetchOutbound(key);
          return [key, { loading: false, loaded: true, items: detail.items || [] }];
        }));
        if (sequence !== loadSequence.current) return false;
        setDetailMap(Object.fromEntries(entries));
      } else {
        setExpandedRowKeys([]);
        setDetailMap({});
      }
    } catch (err) {
      message.error(err.message || '加载失败');
      return false;
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q') || '';
    const next = q ? { ...filters, q } : filters;
    if (q) setFilters(next);
    loadData({ page: 1, filters: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function ensureDetail(id) {
    if (detailMap[id]?.loaded || detailMap[id]?.loading) return;
    setDetailMap((m) => ({ ...m, [id]: { loading: true, items: [], loaded: false } }));
    try {
      const data = await fetchOutbound(id);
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

  function locateOrder(orderNo) {
    const next = { ...filters, q: orderNo || '' };
    setFilters(next);
    loadData({ page: 1, filters: next });
  }

  async function openCorrect(row, mode) {
    setCorrectMode(mode);
    setCorrectOpen(true);
    setCorrectLoading(true);
    setCorrectOrder(null);
    correctForm.resetFields();
    const label = mode === 'cut' ? '冲减' : '补录';
    try {
      const data = await fetchOutbound(row.id);
      const items = data.items || [];
      setCorrectOrder(data);
      correctForm.setFieldsValue({
        materialId: items.length === 1 ? items[0].materialId : undefined,
        quantity: undefined,
        remark: `${label}自 ${data.orderNo || ''}`,
      });
    } catch (err) {
      message.error(err.message || '加载原单失败');
      setCorrectOpen(false);
    } finally {
      setCorrectLoading(false);
    }
  }

  async function submitCorrect() {
    if (!correctOrder) return;
    const isCut = correctMode === 'cut';
    const label = isCut ? '冲减' : '补录';
    try {
      const values = await correctForm.validateFields();
      const src = (correctOrder.items || []).find((it) => it.materialId === values.materialId);
      if (!src) {
        message.error('请选择物料');
        return;
      }
      setCorrectSaving(true);
      if (isCut) {
        const created = await createInbound({
          inboundType: 'other',
          warehouseRemark: `冲减 ${correctOrder.orderNo || ''}`.trim(),
          refOutboundOrderId: correctOrder.id,
          correctionType: 'cut',
          items: [
            {
              materialId: src.materialId,
              quantity: values.quantity,
              brand: src.brand,
              refOutboundItemId: src.id,
              remark: values.remark || `冲减自出库 ${correctOrder.orderNo || ''}`,
            },
          ],
        });
        await confirmInbound(created.id);
        message.success(`已冲减 ${values.quantity}，入库单 ${created.orderNo || ''}`);
      } else {
        const created = await createOutbound({
          outboundType: correctOrder.outboundType || 'other',
          department: correctOrder.department,
          expressNo: correctOrder.expressNo,
          warehouseRemark: `补录 ${correctOrder.orderNo || ''}`.trim(),
          refOutboundOrderId: correctOrder.id,
          correctionType: 'add',
          items: [
            {
              materialId: src.materialId,
              quantity: values.quantity,
              brand: src.brand,
              refOutboundItemId: src.id,
              remark: values.remark || `补录自 ${correctOrder.orderNo || ''}`,
            },
          ],
        });
        await confirmOutbound(created.id);
        message.success(`已补录出库 ${values.quantity}，单号 ${created.orderNo || ''}`);
      }
      setCorrectOpen(false);
      loadData();
    } catch (err) {
      if (err?.errorFields) return;
      message.error(err.message || `${label}失败`);
    } finally {
      setCorrectSaving(false);
    }
  }

  async function handleConfirmDraft(row) {
    try {
      const detail = await fetchOutbound(row.id);
      const ok = await openStockSimilarAlert({
        items: (detail.items || []).map((it) => {
          const qty = Number(it.quantity) || 0;
          const cur = it.currentQty != null ? Number(it.currentQty) : null;
          return {
            materialId: it.materialId,
            materialCode: it.materialCode,
            materialName: it.materialName,
            spec: it.spec,
            package: it.package,
            brand: it.brand,
            quantity: qty,
            currentQty: cur,
            afterQty: cur != null ? Math.max(0, cur - qty) : null,
          };
        }),
      });
      if (!ok) return;
      await confirmOutbound(row.id);
      message.success('已确认出库');
      loadData();
    } catch (err) {
      message.error(err.message || '确认失败');
    }
  }

  async function handleImport(file) {
    setImporting(false);
    setMatchFile(file);
    setMatchOpen(true);
    return false;
  }

  const watchMaterialId = Form.useWatch('materialId', correctForm);
  const correctSelectedItem = (correctOrder?.items || []).find(
    (it) => it.materialId === watchMaterialId
  );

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
      title: '数量',
      dataIndex: 'quantity',
      width: 100,
      render: (v, row) => {
        if (row.itemCount > 1) {
          return <strong>合计 {row.totalQuantity ?? '-'}</strong>;
        }
        return <strong>{v ?? '-'}</strong>;
      },
    },
    {
      title: '部门/产线',
      dataIndex: 'department',
      width: 120,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '订单名称',
      dataIndex: 'orderName',
      width: 140,
      ellipsis: true,
      render: (name) => {
        if (!name?.trim()) return '—';
        return <span title={name} style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'pre', maxWidth: '100%' }}>{name}</span>;
      },
    },
    {
      title: '备料/补料',
      dataIndex: 'woIssueKindLabel',
      width: 100,
      render: (v) => v || '-',
    },
    {
      title: '品牌',
      dataIndex: 'brand',
      width: 100,
      ellipsis: true,
      render: (_, row) => row.itemCount > 1 ? '—' : row.batchAllocs?.length > 1 ? `${row.batchAllocs.length} 个批次` : row.batchAllocs?.length === 1 ? row.batchAllocs[0].brand || '—' : row.status === 'confirmed' ? '批次未记录' : '—',
    },
    {
      title: '快递单号',
      dataIndex: 'expressNo',
      width: 140,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '日期',
      dataIndex: 'createdAt',
      width: 110,
      render: (v) => (v ? String(v).slice(0, 10) : '-'),
    },
    {
      title: '关联',
      width: 150,
      render: (_, row) => (
        <CorrectionTraceCell
          row={row}
          onLocateOrder={locateOrder}
          onOpenOther={(path) => navigate(path)}
        />
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v) => <Tag color={STATUS[v]?.color}>{STATUS[v]?.text || v}</Tag>,
    },
    {
      title: '操作',
      width: 240,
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
            <Button type="link" size="small" onClick={() => navigate(`/outbounds/${row.id}`)}>
              {row.status === 'draft' && canEdit ? '编辑' : '详情'}
            </Button>
            {row.status === 'confirmed' && canEdit ? (
              <>
                <Button type="link" size="small" onClick={() => openCorrect(row, 'add')}>
                  补录
                </Button>
                <Button type="link" size="small" danger onClick={() => openCorrect(row, 'cut')}>
                  冲减
                </Button>
              </>
            ) : null}
            {row.status === 'draft' && canEdit ? (
              <>
                <Button type="link" size="small" onClick={() => handleConfirmDraft(row)}>
                  确认
                </Button>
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
        );
      },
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
            <Button
              icon={<DownloadOutlined />}
              href="/templates/出库导入模板.xlsx"
              download="出库导入模板.xlsx"
            >
              下载模板
            </Button>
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
        一条明细直接展示；多条点「看明细」展开。少出点「补录」、多出点「冲减」（立即改库存）。
        导入用 xlsx：型号、规格、数量、品牌、备注、部门（有编码也可）。
      </Text>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="单号 / 编码 / 型号 / 部门 / 快递"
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
        scroll={{ x: 1470 }}
        tableLayout="fixed"
        expandable={{
          expandedRowKeys,
          onExpand: (expanded, record) => setRowExpanded(record.id, expanded),
          rowExpandable: (record) => record.itemCount > 0,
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
                expandable={{
                  rowExpandable: (item) => item.batchAllocs?.length > 1,
                  expandedRowRender: (item) => <Table rowKey="id" size="small" sticky={false} pagination={false} dataSource={item.batchAllocs} columns={[
                    { title: '实际扣减顺序', dataIndex: 'sequence' },
                    { title: '品牌', dataIndex: 'brand', render: (v) => v || '—' },
                    { title: '批次号', dataIndex: 'lotNo', render: (v) => v || '—' },
                    { title: '实际出库数量', dataIndex: 'quantity' },
                  ]} />,
                }}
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

      <Modal
        title={`${correctMode === 'cut' ? '冲减多出' : '补录少出'}${
          correctOrder?.orderNo ? `（原单 ${correctOrder.orderNo}）` : ''
        }`}
        open={correctOpen}
        onCancel={() => setCorrectOpen(false)}
        onOk={submitCorrect}
        confirmLoading={correctSaving}
        destroyOnHidden
        okText={correctMode === 'cut' ? '确认冲减入库' : '确认补录出库'}
        okButtonProps={correctMode === 'cut' ? { danger: true } : undefined}
      >
        {correctLoading ? (
          <div style={{ textAlign: 'center', padding: 24 }}>
            <Spin />
          </div>
        ) : (
          <Form form={correctForm} layout="vertical" style={{ marginTop: 8 }}>
            <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
              {correctMode === 'cut'
                ? '按原单物料退回多出数量（生成其他入库并立即确认）。'
                : '按原单物料 / 部门补差额（立即出库）。库存不够会失败。'}
            </Text>
            {correctSelectedItem ? (
              <div
                style={{
                  marginBottom: 12,
                  padding: '8px 12px',
                  background: '#fafafa',
                  borderRadius: 6,
                  border: '1px solid #f0f0f0',
                }}
              >
                <div>
                  原单物料：
                  <Text strong>
                    {correctSelectedItem.materialCode} {correctSelectedItem.spec || ''}
                  </Text>
                </div>
                <div>
                  原单出库数量：
                  <Text strong style={{ fontSize: 16, color: '#1677ff' }}>
                    {correctSelectedItem.quantity}
                  </Text>
                  <Text type="secondary" style={{ marginLeft: 8 }}>
                    （{correctMode === 'cut' ? '冲减填多出的差额' : '补录填少出的差额'}）
                  </Text>
                </div>
              </div>
            ) : null}
            <Form.Item
              name="materialId"
              label="物料"
              rules={[{ required: true, message: '请选择物料' }]}
            >
              <Select
                placeholder="选择物料"
                options={(correctOrder?.items || []).map((it) => ({
                  value: it.materialId,
                  label: `${it.materialCode || ''} ${it.spec || ''}　原数量 ${it.quantity}`.trim(),
                }))}
              />
            </Form.Item>
            <Form.Item
              name="quantity"
              label={correctMode === 'cut' ? '冲减数量（差额）' : '补录数量（差额）'}
              rules={[
                { required: true, message: '请输入数量' },
                {
                  validator: (_, v) =>
                    Number(v) > 0
                      ? Promise.resolve()
                      : Promise.reject(new Error('数量必须大于 0')),
                },
              ]}
            >
              <InputNumber
                min={0.0001}
                style={{ width: '100%' }}
                placeholder={
                  correctMode === 'cut' ? '多出了多少就填多少' : '少出了多少就填多少'
                }
              />
            </Form.Item>
            <Form.Item name="remark" label="备注">
              <Input placeholder="可选" />
            </Form.Item>
          </Form>
        )}
      </Modal>

      <StockImportMatchModal
        open={matchOpen}
        mode="outbound"
        file={matchFile}
        onCancel={() => {
          setMatchOpen(false);
          setMatchFile(null);
        }}
        onCreated={(order) => {
          setMatchOpen(false);
          setMatchFile(null);
          if (order?.id) navigate(`/outbounds/${order.id}`);
          else loadData({ page: 1 });
        }}
      />
    </div>
  );
}
