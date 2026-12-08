import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useDraftGuard } from '../../workspace/WorkspaceContext';
import {useFormLocalDraft} from '../../workspace/useFormLocalDraft';
import {documentRevision} from '../../workspace/localState';
import { useEffect, useState } from 'react';
import {
  Button,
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
import LocationRemarkInput from '../../components/LocationRemarkInput';
import Table from '../../components/StickyTable';
import {
  confirmInbound,
  createInbound,
  fetchInbound,
  updateInbound,
} from '../../api/stock';
import { useAuth } from '../../auth/AuthContext';
import { openStockSimilarAlert } from '../../components/SimilarMaterialAlert';

const { Title, Text } = Typography;

function emptyRow(key = Date.now()) {
  return {
    key,
    materialId: undefined,
    materialCode: '',
    spec: '',
    package: '',
    quantity: 1,
    supplierName: '',
    brand: '',
    expressNo: '',
    locationRemark: '',
    remark: '',
  };
}

export default function InboundEditPage() {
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
  const [serverRevision,setServerRevision]=useState(isNew?'new':null);
  const clearLocalDraft=useFormLocalDraft({name:'inbound',form,fields:['inboundType','warehouseRemark'],
    rows:items,setRows:setItems,rowFields:['key','materialId','materialCode','materialName','spec','package','quantity','supplierName','brand','expressNo','locationRemark','remark'],
    ready:draftReady&&serverRevision!==null,enabled:canEdit&&!readonly,serverRevision});
  const markSaved = useDraftGuard({ form, ready: draftReady, enabled: canEdit && !readonly, resetKey: `${id}:${dataRevision}`,
    values: items.map((row) => [row.materialId, row.quantity, row.supplierName, row.brand, row.expressNo, row.locationRemark, row.remark]),
  });

  useEffect(() => {
    let alive=true;
    setDraftReady(false);
    if (isNew) {
      const materialId = searchParams.get('materialId');
      form.setFieldsValue({ inboundType: 'purchase' });
      setItems([
        {
          ...emptyRow(1),
          materialId: materialId ? Number(materialId) : undefined,
        },
      ]);
      setDraftReady(true);
      return;
    }
    loadOrder(()=>alive);
    return ()=>{alive=false;};
  }, [id]);
  useDataRefresh([`inbounds:${id}`], (canApply) => loadOrder(canApply, true), { enabled: !isNew && draftReady && !saving });

  function loadOrder(canApply = () => true, background = false) {
    if (!background) setLoading(true);
    return fetchInbound(id)
      .then((data) => {
        if (!canApply()) return false;
        setServerRevision(documentRevision(data));
        form.setFieldsValue({
          inboundType: data.inboundType,
          warehouseRemark: data.warehouseRemark,
        });
        setOrderNo(data.orderNo);
        setOrderTimes({ createdAt: data.createdAt, confirmedAt: data.confirmedAt });
        setReadonly(data.status !== 'draft' || !canEdit);
        setItems(
          (data.items || []).map((it, idx) => ({
            key: idx + 1,
            materialId: it.materialId,
            materialCode: it.materialCode || '',
              currentMaterialCode: it.currentMaterialCode,
            spec: it.spec || '',
            package: it.package || '',
            quantity: it.quantity,
            supplierName: it.supplierName || '',
            brand: it.brand || '',
            expressNo: it.expressNo || '',
            locationRemark: it.locationRemark || '',
            remark: it.remark || '',
          }))
        );
        setDataRevision((value) => value + 1);
      })
      .catch((err) => { message.error(err.message || '加载失败'); return false; })
      .finally(() => { if (!background) { setLoading(false); setDraftReady(true); } });
  }


  function addRow() {
    setItems((prev) => [...prev, emptyRow()]);
  }

  function patchRow(index, patch) {
    setItems((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], ...patch };
      return next;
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
        items: items.map((it) => ({
          materialId: it.materialId,
          materialCode: it.materialCode,
          materialName: it.materialName,
          spec: it.spec,
          package: it.package,
          brand: it.brand,
          quantity: it.quantity,
        })),
      });
      if (!ok) return;
    }
    const payload = {
      ...values,
      items: items.map((it) => ({
        materialId: it.materialId,
        quantity: it.quantity,
        supplierName: it.supplierName,
        brand: it.brand,
        expressNo: it.expressNo,
        locationRemark: it.locationRemark || values.warehouseRemark,
        remark: it.remark,
      })),
    };
    setSaving(true);
    try {
      let order;
      if (isNew) order = await createInbound(payload);
      else order = await updateInbound(id, payload);
      if (andConfirm) {
        order = await confirmInbound(order.id);
        message.success('已确认入库');
      } else {
        message.success('已保存草稿');
      }
      markSaved();
      clearLocalDraft();
      navigate(`/inbounds/${order.id}`, { replace: true });
      if (!andConfirm) {
        setOrderNo(order.orderNo);
        setReadonly(order.status !== 'draft');
      } else {
        setReadonly(true);
        setOrderNo(order.orderNo);
      }
    } catch (err) {
      message.error(err.message || '保存失败');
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
                onChange={(mid, mat) => {
                  patchRow(index, {
                    materialId: mid,
                    materialCode: mat?.materialCode || '',
                    materialName: mat?.materialName || mat?.subcategory || '',
                    spec: mat?.spec || '',
                    package: mat?.package || '',
                    brand: mat?.brand || row.brand || '',
                  });
                }}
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
      title: '数量',
      dataIndex: 'quantity',
      width: 100,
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
      title: '供应商',
      dataIndex: 'supplierName',
      width: 180,
      render: (v, row, index) =>
        readonly ? (
          v || '-'
        ) : (
          <Input value={v} onChange={(e) => patchRow(index, { supplierName: e.target.value })} />
        ),
    },
    {
      title: '品牌',
      dataIndex: 'brand',
      width: 110,
      render: (v, row, index) =>
        readonly ? (
          v || '-'
        ) : (
          <Input value={v} onChange={(e) => patchRow(index, { brand: e.target.value })} />
        ),
    },
    {
      title: '快递单号',
      dataIndex: 'expressNo',
      width: 180,
      render: (v, row, index) =>
        readonly ? (
          v || '-'
        ) : (
          <Input value={v} onChange={(e) => patchRow(index, { expressNo: e.target.value })} />
        ),
    },
    {
      title: '库位备注',
      dataIndex: 'locationRemark',
      width: 150,
      render: (v, row, index) =>
        readonly ? (
          v || '-'
        ) : (
          <LocationRemarkInput
            value={v}
            onChange={(val) => patchRow(index, { locationRemark: val })}
          />
        ),
    },
    {
      title: '备注',
      dataIndex: 'remark',
      width: 160,
      render: (v, row, index) =>
        readonly ? (
          v || '-'
        ) : (
          <Input value={v} onChange={(e) => patchRow(index, { remark: e.target.value })} />
        ),
    },
    ...(readonly
      ? []
      : [
          {
            title: '',
            width: 60,
            render: (_, row, index) => (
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
        <div>
          <Title level={3} style={{ margin: 0 }}>
            {isNew ? '新建入库单' : readonly ? '入库单详情' : '编辑入库单'}
          </Title>
          {orderNo ? <Text type="secondary">单号 {orderNo}</Text> : null}
        </div>
        <Space>
          <Button onClick={() => navigate('/inbounds')}>返回</Button>
          <BatchArchives/>
          {!readonly ? (
            <>
              <Button loading={saving} onClick={() => save(false)}>
                保存草稿
              </Button>
              <Button type="primary" loading={saving} onClick={() => save(true)}>
                  确认入库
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

       <Form name={`inbound-${id}`} form={form} layout="inline" style={{ marginBottom: 16 }} disabled={readonly || loading}>
        <Form.Item name="inboundType" label="类型" rules={[{ required: true }]}>
          <Select
            style={{ width: 140 }}
            options={[
              { value: 'purchase', label: '采购入' },
              { value: 'return', label: '退料入' },
              { value: 'other', label: '其他入' },
            ]}
          />
        </Form.Item>
        <Form.Item name="warehouseRemark" label="库位备注">
          <LocationRemarkInput style={{ width: 200 }} />
        </Form.Item>
      </Form>

      <Table
        rowKey="key"
        loading={loading}
        pagination={false}
        columns={columns}
        dataSource={items}
        scroll={{ x: 1680 }}
        footer={
          readonly
            ? undefined
            : () => (
                <Button type="dashed" block icon={<PlusOutlined />} onClick={addRow}>
                  添加明细
                </Button>
              )
        }
      />
    </div>
  );
}
import BatchArchives from '../../components/BatchArchives';
