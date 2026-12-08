import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useDraftGuard } from '../../workspace/WorkspaceContext';
import {useFormLocalDraft} from '../../workspace/useFormLocalDraft';
import {documentRevision} from '../../workspace/localState';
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
import OutboundStrategySelect from '../../components/OutboundStrategySelect';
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

function batchMetaFromList(batches) {
  const list = batches.filter((b) => Number(b.unfrozenQty ?? b.remainingQty) > 0);
  const options = (field) => [...new Set(list.map((b) => String(b[field] || '').trim()).filter(Boolean))].map((value) => ({ value, label: value }));
  return { batches: list, brandOptions: options('inboundBrand'), supplierOptions: options('inboundSupplier'),
    remarkOptions: [{ value: '默认', label: '默认（无品牌/特殊备注）' }, ...options('inboundRemark').filter((o) => o.value !== '默认')] };
}

function emptyRow(key = Date.now()) {
  return { key, materialId: undefined, materialCode: '', spec: '', package: '', quantity: 1,
    selectionMode: 'fifo', selectionBrand: null, selectionSupplier: null, selectionRemark: null,
    batchId: undefined, brand: undefined, remark: '', batches: [], brandOptions: [], supplierOptions: [], remarkOptions: [] };
}

function matchingBatches(row) {
  if (row.selectionMode !== 'restricted') return row.batches || [];
  const clean = (v) => String(v ?? '').trim();
  const empty = (v) => !clean(v) || clean(v) === '0';
  return (row.batches || []).filter((b) => (!row.batchId || Number(b.id) === Number(row.batchId)) &&
    (!row.selectionBrand || clean(b.inboundBrand) === row.selectionBrand) &&
    (!row.selectionSupplier || clean(b.inboundSupplier) === row.selectionSupplier) &&
    (!row.selectionRemark || (row.selectionRemark === '默认' ? empty(b.inboundBrand) && empty(b.inboundRemark) : clean(b.inboundRemark) === row.selectionRemark)));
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
    values: items.map((row) => [row.materialId, row.quantity, row.brand, row.remark, row.selectionMode, row.selectionBrand, row.selectionSupplier, row.selectionRemark, row.batchId]),
  });
  const [workOrderLink, setWorkOrderLink] = useState(null);
  const [batchAllocRows, setBatchAllocRows] = useState([]);
  const rowsRef = useRef(items);
  rowsRef.current = items;
  const [stockRefreshError, setStockRefreshError] = useState(false);
  const [serverRevision,setServerRevision]=useState(isNew?'new':null);
  const clearLocalDraft=useFormLocalDraft({name:'outbound',form,fields:['outboundType','department','expressNo','warehouseRemark','orderName'],
    rows:items,setRows:setItems,rowFields:['key','materialId','materialCode','materialName','spec','package','quantity','selectionMode','selectionBrand','selectionSupplier','selectionRemark','batchId','brand','remark','refInboundItemId','refOutboundItemId'],
    ready:draftReady&&serverRevision!==null,enabled:canEdit&&!readonly,serverRevision,
    restoreRows:rows=>Promise.all(rows.map(async row=>{
      const data=row.materialId ? await fetchMaterialBatches(row.materialId) : {list:[]};
      const list=data.list||[];
      return {...emptyRow(row.key),...batchMetaFromList(list),currentQty:list.reduce((sum,batch)=>sum+Number(batch.unfrozenQty ?? batch.remainingQty ?? 0),0),...row};
    })) });

  useDataRefresh(['inventory'], async (canApply) => {
    const ids = [...new Set(rowsRef.current.map((row) => row.materialId).filter(Boolean))];
    try {
      const entries = await Promise.all(ids.map(async (mid) => {
        const data = await fetchMaterialBatches(mid);
        const list = data.list || [];
        return [mid, { ...batchMetaFromList(list), currentQty: list.reduce((n, batch) => n + Number(batch.unfrozenQty ?? batch.remainingQty ?? 0), 0) }];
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
    return row.selectionMode === 'restricted' ? matchingBatches(row).reduce((sum, b) => sum + Number(b.unfrozenQty ?? b.remainingQty), 0) : row.currentQty;
  }
  function shortageForRow(row) {
    const available = availableForRow(row);
    return !readonly && row.materialId && available != null ? Math.max(0, Number(row.quantity || 0) - available) : 0;
  }

  async function loadBatchOptions(materialId) {
    if (!materialId) return { ...batchMetaFromList([]), currentQty: 0 };
    try {
      const data = await fetchMaterialBatches(materialId);
      const list = data.list || [];
      const meta = batchMetaFromList(list);
      const currentQty = list.reduce((sum, b) => sum + Number(b.unfrozenQty ?? b.remainingQty ?? 0), 0);
      return { ...meta, currentQty };
    } catch {
      return { ...batchMetaFromList([]), currentQty: 0 };
    }
  }

  useEffect(() => {
    let alive=true;
    setDraftReady(false);
    if (isNew) {
      const materialId = searchParams.get('materialId');
      form.setFieldsValue({ outboundType: 'production' });
      setBatchAllocRows([]);
      const mid = materialId ? Number(materialId) : undefined;
      if (mid) {
        loadBatchOptions(mid).then((meta) => {
          if(!alive)return;
          setItems([
            {
              ...emptyRow(1),
              materialId: mid,
              ...meta,
            },
          ]);
        }).finally(()=>{if(alive)setDraftReady(true);});
      } else {
        setItems([emptyRow(1)]);
        setDraftReady(true);
      }
      return ()=>{alive=false;};
    }
    loadOrder(()=>alive);
    return ()=>{alive=false;};
  }, [id]);
  useDataRefresh([`outbounds:${id}`], (canApply) => loadOrder(canApply, true), { enabled: !isNew && draftReady && !saving });

  function loadOrder(canApply = () => true, background = false) {
    if (!background) setLoading(true);
    return fetchOutbound(id)
      .then(async (data) => {
        const mapped = await Promise.all(
          (data.items || []).map(async (it, idx) => {
            const meta = data.status === 'draft' ? await loadBatchOptions(it.materialId) : { ...batchMetaFromList([]), currentQty: it.currentQty };
            return {
              ...emptyRow(idx + 1),
              ...meta,
              materialId: it.materialId,
              materialCode: it.materialCode || '',
              currentMaterialCode: it.currentMaterialCode,
              spec: it.spec || '',
              package: it.package || '',
              brand: it.brand,
              selectionMode: it.selectionMode || (it.batchId ? 'restricted' : 'fifo'),
              selectionBrand: it.selectionBrand,
              selectionSupplier: it.selectionSupplier,
              selectionRemark: it.selectionRemark,
              refInboundItemId: it.refInboundItemId,
              refOutboundItemId: it.refOutboundItemId,
              quantity: it.quantity,
              batchId: it.batchId,
              remark: it.remark,
              batchAllocs: it.batchAllocs || [],
            };
          })
        );
        if (!canApply()) return false;
        setServerRevision(documentRevision(data));
        form.setFieldsValue({
          outboundType: data.outboundType,
          department: data.department,
          expressNo: data.expressNo,
          warehouseRemark: data.warehouseRemark,
          orderName: data.orderName,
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
          if (data.status === 'confirmed' && !it.batchAllocs?.length) flat.push({ key: `${it.id}-unrecorded`, materialCode: it.materialCode, spec: it.spec, package: it.package, lotNo: '批次未记录' });
          (it.batchAllocs || []).forEach((a) => {
            flat.push({
              key: `${it.id}-${a.id}`,
              materialCode: it.materialCode || '',
              currentMaterialCode: it.currentMaterialCode,
              spec: it.spec || '',
              package: it.package || '',
              lotNo: a.lotNo,
              brand: a.brand,
              sequence: a.sequence,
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
    const meta = await loadBatchOptions(mid);
    patchRow(index, {
      materialId: mid,
      materialCode: mat?.materialCode || '',
      materialName: mat?.materialName || mat?.subcategory || '',
      spec: mat?.spec || '',
      package: mat?.package || '',
      brand: undefined,
      batchId: undefined,
      remark: '',
      selectionMode: 'fifo', selectionBrand: null, selectionSupplier: null, selectionRemark: null,
      ...meta,
    });
  }

  async function save(andConfirm = false) {
    const values = await form.validateFields();
    if (!items.length || items.some((it) => !it.materialId || !it.quantity)) {
      message.warning('请完善明细物料和数量');
      return;
    }
    if (!workOrderLink && items.some((it) => !it.refInboundItemId && it.selectionMode === 'restricted'
      && ![it.selectionBrand, it.selectionSupplier, it.batchId, it.selectionRemark].some((v) => v != null && v !== ''))) {
      message.warning('请完成指定类型和具体条件的选择，或返回FIFO自动出库');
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
        batchId: it.selectionMode === 'restricted' || workOrderLink || it.refInboundItemId ? it.batchId : null,
        selectionMode: it.selectionMode,
        selectionBrand: it.selectionBrand, selectionSupplier: it.selectionSupplier, selectionRemark: it.selectionRemark,
        brand: it.brand || null, remark: it.remark || null,
        refInboundItemId: it.refInboundItemId, refOutboundItemId: it.refOutboundItemId,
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
      clearLocalDraft();
      navigate(`/outbounds/${order.id}`, { replace: true });
      setOrderNo(order.orderNo);
      setReadonly(order.status !== 'draft');
      if (andConfirm || order.status !== 'draft') {
        const flat = [];
        (order.items || []).forEach((it) => {
          if (order.status === 'confirmed' && !it.batchAllocs?.length) flat.push({ key: `${it.id}-unrecorded`, materialCode: it.materialCode, spec: it.spec, package: it.package, lotNo: '批次未记录' });
          (it.batchAllocs || []).forEach((a) => {
            flat.push({
              key: `${it.id}-${a.id}`,
              materialCode: it.materialCode || '',
              currentMaterialCode: it.currentMaterialCode,
              spec: it.spec || '',
              package: it.package || '',
              lotNo: a.lotNo,
              brand: a.brand,
              sequence: a.sequence,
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
      title: '出库策略',
      width: 280,
      render: (_, row, index) => workOrderLink || row.refInboundItemId
        ? <Text>沿用原单规则{row.brand ? ` · ${row.brand}` : ''}</Text>
        : <OutboundStrategySelect row={row} readonly={readonly} onChange={(patch) => patchRow(index, patch)} />,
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
      title: '库存提示', width: 180,
      render: (_, row) => <Space direction="vertical" size={0}>
        {!readonly && row.selectionMode === 'restricted' && <Text>符合指定条件：{availableForRow(row) ?? '-'}</Text>}
        {shortageForRow(row) > 0 && <Text type="danger" strong>不足：{shortageForRow(row)}</Text>}
      </Space>,
    },
    {
      title: '备注', dataIndex: 'remark', width: 220,
      render: (v, row, index) => readonly ? <Text>{v || '-'}</Text> :
        <Input.TextArea aria-label="出库备注" value={v} placeholder="记录用途，不参与批次筛选" autoSize={{ minRows: 1, maxRows: 4 }} onChange={(e) => patchRow(index, { remark: e.target.value })} />,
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
        <Form.Item name="orderName" label="订单名称">
          <Input style={{ width: 260 }} placeholder="选填" />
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
          默认FIFO自动出库：同物料按入库先后扣减，不受品牌或备注影响。需要限制时选择“指定条件出库”，再选择指定类型和具体值。生产寄送仍从备料表办理。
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
              { title: '实际扣减顺序', dataIndex: 'sequence', width: 110 },
              { title: '品牌', dataIndex: 'brand', width: 110, render: (v) => v || '—' },
              { title: '批次号', dataIndex: 'lotNo', width: 140, render: (v) => v || '—' },
              { title: '扣减数量', dataIndex: 'quantity', width: 100 },
              { title: '扣减前剩余', dataIndex: 'beforeQty', width: 110 },
              { title: '扣减后剩余', dataIndex: 'afterQty', width: 110 },
            ]}
          />
        </div>
      ) : readonly ? <Text>批次未记录</Text> : null}
    </div>
  );
}
