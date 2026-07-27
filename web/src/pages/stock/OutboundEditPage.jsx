import { useEffect, useState } from 'react';
import {
  Button,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Table,
  Typography,
  message,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import MaterialSelect from '../../components/MaterialSelect';
import {
  confirmOutbound,
  createOutbound,
  fetchMaterialBatches,
  fetchOutbound,
  updateOutbound,
} from '../../api/stock';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

function batchSelectLabel(b) {
  const parts = [];
  if (b.inboundRemark) parts.push(b.inboundRemark);
  if (b.inboundSupplier) parts.push(b.inboundSupplier);
  if (b.inboundBrand) parts.push(b.inboundBrand);
  if (b.inboundExpressNo) parts.push(`快递:${b.inboundExpressNo}`);
  if (!parts.length) {
    if (b.sourceType === 'opening') parts.push('期初库存');
    else if (b.sourceType === 'adjust') parts.push('盘点入库');
    else parts.push('无入库备注');
  }
  return parts.join(' / ');
}

function emptyRow(key = Date.now()) {
  return {
    key,
    materialId: undefined,
    quantity: 1,
    batchId: undefined,
    remark: '',
    batchOptions: [],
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
  const [batchAllocRows, setBatchAllocRows] = useState([]);

  async function loadBatchOptions(materialId) {
    if (!materialId) return { options: [], currentQty: 0 };
    try {
      const data = await fetchMaterialBatches(materialId);
      const list = data.list || [];
      const options = list.map((b) => ({
        value: b.id,
        label: batchSelectLabel(b),
        inboundRemark: b.inboundRemark || '',
      }));
      const currentQty = list.reduce((sum, b) => sum + Number(b.remainingQty || 0), 0);
      return { options, currentQty };
    } catch {
      return { options: [], currentQty: 0 };
    }
  }

  useEffect(() => {
    if (isNew) {
      const materialId = searchParams.get('materialId');
      form.setFieldsValue({ outboundType: 'production' });
      setBatchAllocRows([]);
      const mid = materialId ? Number(materialId) : undefined;
      if (mid) {
        loadBatchOptions(mid).then(({ options, currentQty }) => {
          setItems([
            {
              ...emptyRow(1),
              materialId: mid,
              batchOptions: options,
              currentQty,
            },
          ]);
        });
      } else {
        setItems([emptyRow(1)]);
      }
      return;
    }
    setLoading(true);
    fetchOutbound(id)
      .then(async (data) => {
        form.setFieldsValue({
          outboundType: data.outboundType,
          department: data.department,
          expressNo: data.expressNo,
          warehouseRemark: data.warehouseRemark,
        });
        setOrderNo(data.orderNo);
        setReadonly(data.status !== 'draft' || !canEdit);
        const mapped = await Promise.all(
          (data.items || []).map(async (it, idx) => {
            let opts = [];
            let stockQty = it.currentQty;
            if (data.status === 'draft') {
              const loaded = await loadBatchOptions(it.materialId);
              opts = loaded.options;
              stockQty = loaded.currentQty;
            } else if (it.batchId) {
              opts = [
                {
                  value: it.batchId,
                  label: it.remark || it.batchLotNo || String(it.batchId),
                  inboundRemark: it.remark || '',
                },
              ];
            }
            return {
              key: idx + 1,
              materialId: it.materialId,
              quantity: it.quantity,
              batchId: it.batchId || undefined,
              remark: it.remark || '',
              currentQty: stockQty,
              label: [it.materialCode, it.spec, it.package].filter(Boolean).join(' / '),
              batchOptions: opts,
              batchAllocs: it.batchAllocs || [],
            };
          })
        );
        setItems(mapped);
        const flat = [];
        (data.items || []).forEach((it) => {
          (it.batchAllocs || []).forEach((a) => {
            flat.push({
              key: `${it.id}-${a.id}`,
              materialLabel: [it.materialCode, it.spec, it.package].filter(Boolean).join(' / '),
              lotNo: a.lotNo,
              inboundDate: a.inboundDate,
              quantity: a.quantity,
              beforeQty: a.beforeQty,
              afterQty: a.afterQty,
            });
          });
        });
        setBatchAllocRows(flat);
      })
      .catch((err) => message.error(err.message || '加载失败'))
      .finally(() => setLoading(false));
  }, [id]);

  function patchRow(index, patch) {
    setItems((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], ...patch };
      return next;
    });
  }

  async function onMaterialChange(index, mid) {
    const { options, currentQty } = await loadBatchOptions(mid);
    patchRow(index, {
      materialId: mid,
      batchId: undefined,
      batchOptions: options,
      currentQty,
    });
  }

  async function save(andConfirm = false) {
    const values = await form.validateFields();
    if (!items.length || items.some((it) => !it.materialId || !it.quantity)) {
      message.warning('请完善明细物料和数量');
      return;
    }
    const payload = {
      ...values,
      items: items.map((it) => ({
        materialId: it.materialId,
        quantity: it.quantity,
        batchId: it.batchId || null,
        remark: it.remark,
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
      navigate(`/outbounds/${order.id}`, { replace: true });
      setOrderNo(order.orderNo);
      setReadonly(order.status !== 'draft');
      if (andConfirm || order.status !== 'draft') {
        const flat = [];
        (order.items || []).forEach((it) => {
          (it.batchAllocs || []).forEach((a) => {
            flat.push({
              key: `${it.id}-${a.id}`,
              materialLabel: [it.materialCode, it.spec, it.package].filter(Boolean).join(' / '),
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
    {
      title: '物料',
      dataIndex: 'materialId',
      width: 280,
      render: (v, row, index) =>
        readonly ? (
          row.label || v
        ) : (
          <MaterialSelect value={v} onChange={(mid) => onMaterialChange(index, mid)} />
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
      title: '备注',
      dataIndex: 'batchId',
      width: 280,
      render: (v, row, index) =>
        readonly ? (
          row.batchOptions?.find((o) => o.value === v)?.label || row.remark || 'FIFO'
        ) : (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="可选：按入库备注选择"
            style={{ width: '100%' }}
            value={v}
            options={row.batchOptions || []}
            onChange={(val, option) =>
              patchRow(index, {
                batchId: val,
                remark: option?.inboundRemark || option?.label || '',
              })
            }
            notFoundContent={row.materialId ? '该物料暂无入库备注/批次' : '请先选物料'}
          />
        ),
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
        </Title>
        <Space>
          <Button onClick={() => navigate('/outbounds')}>返回</Button>
          {!readonly ? (
            <>
              <Button loading={saving} onClick={() => save(false)}>
                保存草稿
              </Button>
              <Popconfirm title="确认出库并扣减库存？库存不足将失败" onConfirm={() => save(true)}>
                <Button type="primary" loading={saving}>
                  确认出库
                </Button>
              </Popconfirm>
            </>
          ) : null}
        </Space>
      </Space>

      <Form form={form} layout="inline" style={{ marginBottom: 16 }} disabled={readonly || loading}>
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
          <Input style={{ width: 260 }} />
        </Form.Item>
        <Form.Item name="warehouseRemark" label="整单备注">
          <Input style={{ width: 220 }} />
        </Form.Item>
      </Form>

      <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
        「备注」可选：按该物料入库时的备注/供应商/快递选择对应库存；不选则 FIFO 自动扣。
      </Text>

      <Table
        rowKey="key"
        loading={loading}
        pagination={false}
        columns={columns}
        dataSource={items}
        scroll={{ x: 1000 }}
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
              { title: '物料', dataIndex: 'materialLabel', ellipsis: true },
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
