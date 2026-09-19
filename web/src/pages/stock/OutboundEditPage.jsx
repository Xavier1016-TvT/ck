import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useDraftGuard } from '../../workspace/WorkspaceContext';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Alert,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Typography,
  message,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import MaterialSelect from '../../components/MaterialSelect';
import Table from '../../components/StickyTable';
import {
  confirmOutbound,
  createOutbound,
  fetchMaterialBatches,
  fetchOutbound,
  updateOutbound,
} from '../../api/stock';
import { useAuth } from '../../auth/AuthContext';
import { openStockSimilarAlert } from '../../components/SimilarMaterialAlert';

const { Title, Text } = Typography;

const DEFAULT_BATCH_LABEL = '默认';

function hasUsefulRemark(v) {
  if (v == null) return false;
  const s = String(v).trim();
  return s !== '' && s !== '0';
}

function isDefaultInboundRemark(v) {
  if (v == null) return true;
  const s = String(v).trim();
  return s === '' || s === '0';
}

function remarkSelectValue(remark) {
  const s = String(remark || '').trim();
  if (!s || s === '0' || s === DEFAULT_BATCH_LABEL) return DEFAULT_BATCH_LABEL;
  return s;
}

function batchMetaFromList(list) {
  const brands = new Map();
  const remarks = new Map();
  let defaultQty = 0;
  for (const b of list || []) {
    const qty = Number(b.remainingQty) || 0;
    if (qty <= 0) continue;
    const brandDefault = isDefaultInboundRemark(b.inboundBrand);
    const remarkDefault = isDefaultInboundRemark(b.inboundRemark);
    if (brandDefault && remarkDefault) defaultQty += qty;
    if (!brandDefault) {
      const key = String(b.inboundBrand).trim();
      const prev = brands.get(key);
      if (prev) prev.remainingQty += qty;
      else brands.set(key, { value: key, label: key, remainingQty: qty });
    }
    if (!remarkDefault) {
      const key = String(b.inboundRemark).trim();
      const prev = remarks.get(key);
      if (prev) prev.remainingQty += qty;
      else remarks.set(key, { value: key, label: key, remainingQty: qty });
    }
  }
  const brandOptions = [...brands.values()].map((g) => ({
    ...g,
    label: `${g.label}（剩 ${g.remainingQty}）`,
  }));
  const remarkOptions = [];
  if (defaultQty > 0) {
    remarkOptions.push({
      value: DEFAULT_BATCH_LABEL,
      label: `${DEFAULT_BATCH_LABEL}（剩 ${defaultQty}）`,
      remainingQty: defaultQty,
    });
  }
  for (const g of remarks.values()) {
    remarkOptions.push({
      ...g,
      label: `${g.label}（剩 ${g.remainingQty}）`,
    });
  }
  return { brandOptions, remarkOptions };
}

function pickDefaultRemark(remarkOptions) {
  if ((remarkOptions || []).some((o) => o.value === DEFAULT_BATCH_LABEL)) return DEFAULT_BATCH_LABEL;
  return DEFAULT_BATCH_LABEL;
}

function emptyRow(key = Date.now()) {
  return {
    key,
    materialId: undefined,
    materialCode: '',
    spec: '',
    package: '',
    brand: undefined,
    quantity: 1,
    batchId: undefined,
    remark: DEFAULT_BATCH_LABEL,
    brandOptions: [],
    remarkOptions: [],
  };
}

export default function OutboundEditPage() {
  const { id } = useParams();
  const isNew = id === 'new' || !id;
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [form] = Form.useForm();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [readonly, setReadonly] = useState(false);
  const [orderNo, setOrderNo] = useState('');
  const [orderTimes, setOrderTimes] = useState(null);
  const [draftReady, setDraftReady] = useState(false);
  const [dataRevision, setDataRevision] = useState(0);
  const markSaved = useDraftGuard({ form, ready: draftReady, enabled: canEdit && !readonly, resetKey: `${id}:${dataRevision}`,
    values: items.map((row) => [row.materialId, row.quantity, row.brand, row.remark]),
  });
  const [workOrderLink, setWorkOrderLink] = useState(null);
  const [batchAllocRows, setBatchAllocRows] = useState([]);
  const rowsRef = useRef(items);
  rowsRef.current = items;
  const [stockRefreshError, setStockRefreshError] = useState(false);

  useDataRefresh(['inventory'], async (canApply) => {
    const ids = [...new Set(rowsRef.current.map((row) => row.materialId).filter(Boolean))];
    try {
      const entries = await Promise.all(ids.map(async (mid) => {
        const data = await fetchMaterialBatches(mid);
        const list = data.list || [];
        return [mid, { ...batchMetaFromList(list), currentQty: list.reduce((n, batch) => n + Number(batch.remainingQty || 0), 0) }];
      }));
      if (!canApply()) return false;
      const stocks = new Map(entries);
      setItems((current) => current.map((row) => stocks.has(row.materialId) ? { ...row, ...stocks.get(row.materialId) } : row));
      setStockRefreshError(false);
    } catch {
      setStockRefreshError(true);
      return false;
    }
  }, { enabled: draftReady && !readonly && !saving, protectDraft: false });

  function availableForRow(row) {
    if (row.currentQty == null) return null;
    if (hasUsefulRemark(row.brand)) {
      return row.brandOptions?.find((o) => o.value === row.brand)?.remainingQty ?? 0;
    }
    return row.remarkOptions?.find((o) => o.value === remarkSelectValue(row.remark))?.remainingQty ?? 0;
  }
  function shortageForRow(row) {
    const available = availableForRow(row);
    return !readonly && row.materialId && available != null ? Math.max(0, Number(row.quantity || 0) - available) : 0;
  }

  async function loadBatchOptions(materialId) {
    if (!materialId) return { brandOptions: [], remarkOptions: [], currentQty: 0 };
    try {
      const data = await fetchMaterialBatches(materialId);
      const list = data.list || [];
      const { brandOptions, remarkOptions } = batchMetaFromList(list);
      const currentQty = list.reduce((sum, b) => sum + Number(b.remainingQty || 0), 0);
      return { brandOptions, remarkOptions, currentQty };
    } catch {
      return { brandOptions: [], remarkOptions: [], currentQty: 0 };
    }
  }

  useEffect(() => {
    setDraftReady(false);
    if (isNew) {
      const materialId = searchParams.get('materialId');
      form.setFieldsValue({ outboundType: 'production' });
      setBatchAllocRows([]);
      const mid = materialId ? Number(materialId) : undefined;
      if (mid) {
        loadBatchOptions(mid).then(({ brandOptions, remarkOptions, currentQty }) => {
          setItems([
            {
              ...emptyRow(1),
              materialId: mid,
              brandOptions,
              remarkOptions,
              currentQty,
              brand: undefined,
              remark: pickDefaultRemark(remarkOptions),
            },
          ]);
        });
      } else {
        setItems([emptyRow(1)]);
      }
      setDraftReady(true);
      return;
    }
    loadOrder();
  }, [id]);
  useDataRefresh([`outbounds:${id}`], (canApply) => loadOrder(canApply, true), { enabled: !isNew && draftReady && !saving });

  function loadOrder(canApply = () => true, background = false) {
    if (!background) setLoading(true);
    return fetchOutbound(id)
      .then(async (data) => {
        const mapped = await Promise.all(
          (data.items || []).map(async (it, idx) => {
            let brandOptions = [];
            let remarkOptions = [];
            let stockQty = it.currentQty;
            if (data.status === 'draft') {
              const loaded = await loadBatchOptions(it.materialId);
              brandOptions = loaded.brandOptions;
              remarkOptions = loaded.remarkOptions;
              stockQty = loaded.currentQty;
            } else {
              if (hasUsefulRemark(it.brand)) {
                brandOptions = [{ value: String(it.brand).trim(), label: String(it.brand).trim() }];
              }
              if (hasUsefulRemark(it.remark) && it.remark !== DEFAULT_BATCH_LABEL) {
                remarkOptions = [
                  { value: String(it.remark).trim(), label: String(it.remark).trim() },
                ];
              } else {
                remarkOptions = [{ value: DEFAULT_BATCH_LABEL, label: DEFAULT_BATCH_LABEL }];
              }
            }
            return {
              key: idx + 1,
              materialId: it.materialId,
              materialCode: it.materialCode || '',
              spec: it.spec || '',
              package: it.package || '',
              brand: hasUsefulRemark(it.brand) ? String(it.brand).trim() : undefined,
              quantity: it.quantity,
              batchId: undefined,
              remark: remarkSelectValue(it.remark),
              currentQty: stockQty,
              brandOptions,
              remarkOptions,
              batchAllocs: it.batchAllocs || [],
            };
          })
        );
        if (!canApply()) return false;
        form.setFieldsValue({
          outboundType: data.outboundType,
          department: data.department,
          expressNo: data.expressNo,
          warehouseRemark: data.warehouseRemark,
        });
        setOrderNo(data.orderNo);
        setOrderTimes({ createdAt: data.createdAt, confirmedAt: data.confirmedAt });
        setWorkOrderLink(
          data.workOrderId
            ? {
                id: data.workOrderId,
                orderNo: data.workOrderNo,
                kindLabel: data.woIssueKindLabel,
              }
            : null
        );
        setReadonly(data.status !== 'draft' || !canEdit);
        setItems(mapped);
        const flat = [];
        (data.items || []).forEach((it) => {
          (it.batchAllocs || []).forEach((a) => {
            flat.push({
              key: `${it.id}-${a.id}`,
              materialCode: it.materialCode || '',
              spec: it.spec || '',
              package: it.package || '',
              lotNo: a.lotNo,
              inboundDate: a.inboundDate,
              quantity: a.quantity,
              beforeQty: a.beforeQty,
              afterQty: a.afterQty,
            });
          });
        });
        setBatchAllocRows(flat);
        setDataRevision((value) => value + 1);
      })
      .catch((err) => { message.error(err.message || '加载失败'); return false; })
      .finally(() => { if (!background) { setLoading(false); setDraftReady(true); } });
  }


  function patchRow(index, patch) {
    setItems((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], ...patch };
      return next;
    });
  }

  async function onMaterialChange(index, mid, mat) {
    const { brandOptions, remarkOptions, currentQty } = await loadBatchOptions(mid);
    patchRow(index, {
      materialId: mid,
      materialCode: mat?.materialCode || '',
      materialName: mat?.materialName || mat?.subcategory || '',
      spec: mat?.spec || '',
      package: mat?.package || '',
      brand: undefined,
      batchId: undefined,
      remark: pickDefaultRemark(remarkOptions),
      brandOptions,
      remarkOptions,
      currentQty,
    });
  }

  async function save(andConfirm = false) {
    const values = await form.validateFields();
    if (!items.length || items.some((it) => !it.materialId || !it.quantity)) {
      message.warning('请完善明细物料和数量');
      return;
    }
    if (andConfirm) {
      const ok = await openStockSimilarAlert({
        items: items.map((it) => {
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
    }
    const payload = {
      ...values,
      items: items.map((it) => ({
        materialId: it.materialId,
        quantity: it.quantity,
        batchId: null,
        brand: hasUsefulRemark(it.brand) ? String(it.brand).trim() : null,
        remark: remarkSelectValue(it.remark),
      })),
    };
    setSaving(true);
    try {
      let order;
      if (isNew) order = await createOutbound(payload);
      else order = await updateOutbound(id, payload);
      if (andConfirm) {
        order = await confirmOutbound(order.id);
        message.success('已确认出库');
      } else {
        message.success('已保存草稿');
      }
      markSaved();
      navigate(`/outbounds/${order.id}`, { replace: true });
      setOrderNo(order.orderNo);
      setReadonly(order.status !== 'draft');
      if (andConfirm || order.status !== 'draft') {
        const flat = [];
        (order.items || []).forEach((it) => {
          (it.batchAllocs || []).forEach((a) => {
            flat.push({
              key: `${it.id}-${a.id}`,
              materialCode: it.materialCode || '',
              spec: it.spec || '',
              package: it.package || '',
              lotNo: a.lotNo,
              inboundDate: a.inboundDate,
              quantity: a.quantity,
              beforeQty: a.beforeQty,
              afterQty: a.afterQty,
            });
          });
        });
        setBatchAllocRows(flat);
      }
    } catch (err) {
      message.error(err.message || '操作失败');
    } finally {
      setSaving(false);
    }
  }

  const columns = [
    ...(readonly
      ? []
      : [
          {
            title: '选择物料',
            dataIndex: 'materialId',
            width: 150,
            render: (v, row, index) => (
              <MaterialSelect
                value={v}
                onChange={(mid, mat) => onMaterialChange(index, mid, mat)}
              />
            ),
          },
        ]),
    {
      title: '编码',
      dataIndex: 'materialCode',
      width: 120,
      render: (v) => v || '-',
    },
    {
      title: '型号',
      dataIndex: 'spec',
      width: 160,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '规格',
      dataIndex: 'package',
      width: 120,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '品牌',
      dataIndex: 'brand',
      width: 180,
      render: (v, row, index) =>
        readonly ? (
          v || '-'
        ) : (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="有品牌先选"
            style={{ width: '100%' }}
            value={hasUsefulRemark(v) ? v : undefined}
            options={row.brandOptions || []}
            notFoundContent={row.materialId ? '该物料没有带品牌的批次' : '请先选物料'}
            onChange={(val) =>
              patchRow(index, {
                batchId: undefined,
                brand: hasUsefulRemark(val) ? val : undefined,
              })
            }
          />
        ),
    },
    {
      title: '数量',
      dataIndex: 'quantity',
      width: 110,
      render: (v, row, index) =>
        readonly ? (
          v
        ) : (
          <InputNumber
            min={0.0001}
            value={v}
            style={{ width: '100%' }}
            onChange={(val) => patchRow(index, { quantity: val })}
          />
        ),
    },
    {
      title: '当前库存',
      dataIndex: 'currentQty',
      width: 100,
      render: (v) => (v === undefined || v === null ? '-' : <strong>{v}</strong>),
    },
    {
      title: '库存提示', width: 160,
      render: (_, row) => shortageForRow(row) > 0
        ? <Text type="danger" strong>库存不足 · 缺 {shortageForRow(row)}（所选范围）</Text>
        : null,
    },
    {
      title: '备注',
      dataIndex: 'remark',
      width: 320,
      render: (v, row, index) => {
        const selected = remarkSelectValue(v);
        if (readonly) {
          return (
            <Text copyable style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
              {selected}
            </Text>
          );
        }
        return (
          <div>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="不选品牌再选备注；都不选扣默认"
              style={{ width: '100%' }}
              popupMatchSelectWidth={false}
              listHeight={360}
              value={selected}
              options={row.remarkOptions || []}
              optionRender={(ori) => (
                <div
                  style={{
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-all',
                    lineHeight: 1.4,
                    userSelect: 'text',
                    padding: '2px 0',
                  }}
                >
                  {ori.data?.label}
                </div>
              )}
              styles={{ popup: { root: { minWidth: 520, maxWidth: 760 } } }}
              onChange={(val) =>
                patchRow(index, {
                  batchId: undefined,
                  remark: remarkSelectValue(val),
                })
              }
              notFoundContent={row.materialId ? '该物料没有在库批次' : '请先选物料'}
            />
            {selected ? (
              <Text
                copyable
                type="secondary"
                style={{ display: 'block', marginTop: 4, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}
              >
                {selected}
              </Text>
            ) : null}
          </div>
        );
      },
    },
    ...(readonly
      ? []
      : [
          {
            title: '',
            width: 60,
            render: (_, __, index) => (
              <Button
                type="link"
                danger
                disabled={items.length <= 1}
                onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
              >
                删
              </Button>
            ),
          },
        ]),
  ];

  return (
    <div>
      <Space style={{ marginBottom: 16, width: '100%', justifyContent: 'space-between' }}>
        <Title level={3} style={{ margin: 0 }}>
          {isNew ? '新建出库单' : readonly ? '出库单详情' : '编辑出库单'}
          {orderNo ? `　${orderNo}` : ''}
        </Title>
        <Space>
          <Button onClick={() => navigate('/outbounds')}>返回</Button>
          {!readonly ? (
            <>
              <Button loading={saving} onClick={() => save(false)}>
                保存草稿
              </Button>
              <Button type="primary" loading={saving} onClick={() => save(true)}>
                  确认出库
                </Button>
            </>
          ) : null}
        </Space>
      </Space>

      {!isNew && orderTimes ? (
        <Space wrap style={{ marginBottom: 16 }}>
          <Typography.Text type="secondary">创建时间：{orderTimes.createdAt || '-'}</Typography.Text>
          <Typography.Text type="secondary">确认时间：{orderTimes.confirmedAt || '未确认'}</Typography.Text>
        </Space>
      ) : null}

       <Form name={`outbound-${id}`} form={form} layout="inline" style={{ marginBottom: 16 }} disabled={readonly || loading}>
        <Form.Item name="outboundType" label="类型" rules={[{ required: true }]}>
          <Select
            style={{ width: 140 }}
            options={[
              { value: 'production', label: '生产领料' },
              { value: 'scrap', label: '报废' },
              { value: 'other', label: '其他出' },
            ]}
          />
        </Form.Item>
        <Form.Item name="department" label="部门/产线">
          <Input style={{ width: 160 }} />
        </Form.Item>
        <Form.Item name="expressNo" label="快递单号">
          <Input style={{ width: 220 }} />
        </Form.Item>
        <Form.Item name="warehouseRemark" label="整单备注">
          <Input style={{ width: 220 }} />
        </Form.Item>
      </Form>
      {workOrderLink ? (
        <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
          关联生产单{' '}
          <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate(`/production/${workOrderLink.id}`)}>
            {workOrderLink.orderNo || workOrderLink.id}
          </Button>
          {workOrderLink.kindLabel ? `　${workOrderLink.kindLabel}` : ''}
          。生产领料请从备料表确认寄送/补料，不要在这里重复录入。
        </Text>
      ) : (
        <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
          出库扣批：有品牌先选品牌；不选品牌再选备注；品牌和备注都不选，就扣没有特殊品牌/备注的默认库存。生产寄送请走备料表确认，会自动出库。
        </Text>
      )}

      {stockRefreshError ? <Alert type="warning" showIcon message="库存参考更新失败，暂保留上次数据；已填写内容未改变。" style={{ marginBottom: 12 }} /> : null}
      <Table
        rowClassName={(row) => shortageForRow(row) > 0 ? 'workspace-stock-shortage' : ''}
        rowKey="key"
        loading={loading}
        pagination={false}
        columns={columns}
        dataSource={items}
        scroll={{ x: 1500 }}
        footer={
          readonly
            ? undefined
            : () => (
                <Button
                  type="dashed"
                  block
                  icon={<PlusOutlined />}
                  onClick={() => setItems((prev) => [...prev, emptyRow()])}
                >
                  添加明细
                </Button>
              )
        }
      />

      {batchAllocRows.length ? (
        <div style={{ marginTop: 24 }}>
          <Title level={5}>批次扣减明细</Title>
          <Table
            rowKey="key"
            size="small"
            pagination={false}
            dataSource={batchAllocRows}
            columns={[
              { title: '编码', dataIndex: 'materialCode', width: 120, render: (v) => v || '-' },
              { title: '型号', dataIndex: 'spec', ellipsis: true, render: (v) => v || '-' },
              { title: '规格', dataIndex: 'package', width: 120, ellipsis: true, render: (v) => v || '-' },
              { title: '批次号', dataIndex: 'lotNo', width: 140 },
              { title: '扣减数量', dataIndex: 'quantity', width: 100 },
              { title: '扣减前剩余', dataIndex: 'beforeQty', width: 110 },
              { title: '扣减后剩余', dataIndex: 'afterQty', width: 110 },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}
