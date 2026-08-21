import { useEffect, useState } from 'react';
import {
  Button,
  Form,
  Input,
  InputNumber,
  Popconfirm,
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

const { Title, Text } = Typography;

function hasUsefulRemark(v) {
  if (v == null) return false;
  const s = String(v).trim();
  return s !== '' && s !== '0';
}

function emptyRow(key = Date.now()) {
  return {
    key,
    materialId: undefined,
    materialCode: '',
    spec: '',
    package: '',
    brand: '',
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
  const [workOrderLink, setWorkOrderLink] = useState(null);
  const [batchAllocRows, setBatchAllocRows] = useState([]);

  async function loadBatchOptions(materialId) {
    if (!materialId) return { options: [], currentQty: 0 };
    try {
      const data = await fetchMaterialBatches(materialId);
      const list = data.list || [];
      const options = list
        .filter((b) => hasUsefulRemark(b.inboundRemark))
        .map((b) => ({
          value: b.id,
          label: String(b.inboundRemark).trim(),
          inboundRemark: String(b.inboundRemark).trim(),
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
              materialCode: it.materialCode || '',
              spec: it.spec || '',
              package: it.package || '',
              brand: it.brand || '',
              quantity: it.quantity,
              batchId: it.batchId || undefined,
              remark: it.remark || '',
              currentQty: stockQty,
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

  async function onMaterialChange(index, mid, mat) {
    const { options, currentQty } = await loadBatchOptions(mid);
    patchRow(index, {
      materialId: mid,
      materialCode: mat?.materialCode || '',
      spec: mat?.spec || '',
      package: mat?.package || '',
      brand: mat?.brand || '',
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
        brand: it.brand,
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
      width: 120,
      render: (v, row, index) =>
        readonly ? (
          v || '-'
        ) : (
          <Input
            value={v}
            placeholder="可选"
            onChange={(e) => patchRow(index, { brand: e.target.value })}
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
      title: '备注',
      dataIndex: 'batchId',
      width: 320,
      render: (v, row, index) => {
        const selected = hasUsefulRemark(row.remark)
          ? String(row.remark).trim()
          : row.batchOptions?.find((o) => o.value === v)?.inboundRemark || '';
        if (readonly) {
          return selected ? (
            <Text copyable style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
              {selected}
            </Text>
          ) : (
            '-'
          );
        }
        return (
          <div>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="可选：该物料入库备注，无备注批次不列出"
              style={{ width: '100%' }}
              popupMatchSelectWidth={false}
              listHeight={360}
              value={v}
              options={row.batchOptions || []}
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
              onChange={(val, option) =>
                patchRow(index, {
                  batchId: val,
                  remark: hasUsefulRemark(option?.inboundRemark) ? option.inboundRemark : '',
                })
              }
              notFoundContent={row.materialId ? '该物料没有带备注的批次，请手填或不选' : '请先选物料'}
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
          「备注」可选：只列出该物料入库时填过的备注；没填备注或备注为 0 的批次不出现。不选则先进先出。生产寄送请走备料表确认，会自动出库。
        </Text>
      )}

      <Table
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
