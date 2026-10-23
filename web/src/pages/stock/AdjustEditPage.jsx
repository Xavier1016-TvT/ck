import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useDraftGuard } from '../../workspace/WorkspaceContext';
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
import { useNavigate, useParams } from 'react-router-dom';
import MaterialSelect from '../../components/MaterialSelect';
import LocationRemarkInput from '../../components/LocationRemarkInput';
import Table from '../../components/StickyTable';
import {
  confirmAdjust,
  createAdjust,
  fetchAdjust,
  fetchInventory,
  updateAdjust,
} from '../../api/stock';
import { useAuth } from '../../auth/AuthContext';
import { openStockSimilarAlert } from '../../components/SimilarMaterialAlert';

const { Title } = Typography;

export default function AdjustEditPage() {
  const { id } = useParams();
  const isNew = id === 'new' || !id;
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [form] = Form.useForm();
  const [items, setItems] = useState([
    {
      key: 1,
      materialId: undefined,
      materialCode: '',
      spec: '',
      package: '',
      bookQuantity: 0,
      actualQuantity: 0,
      locationRemark: '',
      remark: '',
    },
  ]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [readonly, setReadonly] = useState(false);
  const [orderNo, setOrderNo] = useState('');
  const [draftReady, setDraftReady] = useState(false);
  const [dataRevision, setDataRevision] = useState(0);
  const markSaved = useDraftGuard({ form, ready: draftReady, enabled: canEdit && !readonly, resetKey: `${id}:${dataRevision}`,
    values: items.map((row) => [row.materialId, row.bookQuantity, row.actualQuantity, row.locationRemark, row.remark]),
  });

  useEffect(() => {
    setDraftReady(false);
    if (isNew) {
      form.setFieldsValue({ adjustType: 'inventory_check' });
      setDraftReady(true);
      return;
    }
    loadOrder();
  }, [id]);
  useDataRefresh([`adjusts:${id}`], (canApply) => loadOrder(canApply, true), { enabled: !isNew && draftReady && !saving });

  function loadOrder(canApply = () => true, background = false) {
    if (!background) setLoading(true);
    return fetchAdjust(id)
      .then((data) => {
        if (!canApply()) return false;
        form.setFieldsValue({
          adjustType: data.adjustType,
          reason: data.reason,
          warehouseRemark: data.warehouseRemark,
        });
        setOrderNo(data.orderNo);
        setReadonly(data.status !== 'draft' || !canEdit);
        setItems(
          (data.items || []).map((it, idx) => ({
            key: idx + 1,
            materialId: it.materialId,
            materialCode: it.materialCode || '',
              currentMaterialCode: it.currentMaterialCode,
            materialName: it.materialName || '',
            spec: it.spec || '',
            package: it.package || '',
            brand: it.brand || '',
            bookQuantity: it.bookQuantity,
            actualQuantity: it.actualQuantity,
            locationRemark: it.locationRemark || '',
            remark: it.remark || '',
          }))
        );
        setDataRevision((value) => value + 1);
      })
      .catch((err) => { message.error(err.message || '加载失败'); return false; })
      .finally(() => { if (!background) { setLoading(false); setDraftReady(true); } });
  }


  async function handleMaterialChange(index, materialId, material) {
    let book = 0;
    if (materialId && material?.materialCode) {
      try {
        const inv = await fetchInventory({ q: material.materialCode, page: 1, pageSize: 5 });
        const hit = (inv.list || []).find((x) => x.materialId === materialId);
        book = hit ? Number(hit.quantity) : 0;
      } catch {
        book = 0;
      }
    }
    const next = [...items];
    next[index] = {
      ...next[index],
      materialId,
      materialCode: material?.materialCode || '',
      spec: material?.spec || '',
      package: material?.package || '',
      brand: material?.brand || '',
      materialName: material?.materialName || material?.subcategory || '',
      bookQuantity: book,
      actualQuantity: book,
    };
    setItems(next);
  }

  async function save(andConfirm = false) {
    const values = await form.validateFields();
    if (!items.length || items.some((it) => !it.materialId)) {
      message.warning('请完善明细');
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
        })),
      });
      if (!ok) return;
    }
    const payload = {
      ...values,
      items: items.map((it) => ({
        materialId: it.materialId,
        bookQuantity: it.bookQuantity,
        actualQuantity: it.actualQuantity,
        locationRemark: it.locationRemark || values.warehouseRemark,
        remark: it.remark,
      })),
    };
    setSaving(true);
    try {
      let order;
      if (isNew) order = await createAdjust(payload);
      else order = await updateAdjust(id, payload);
      if (andConfirm) {
        order = await confirmAdjust(order.id);
        message.success('已确认调整');
      } else {
        message.success('已保存草稿');
      }
      markSaved();
      navigate(`/adjusts/${order.id}`, { replace: true });
      setOrderNo(order.orderNo);
      setReadonly(order.status !== 'draft');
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
                onChange={(mid, material) => handleMaterialChange(index, mid, material)}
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
      title: '账面数量',
      dataIndex: 'bookQuantity',
      width: 120,
      render: (v) => v,
    },
    {
      title: '实盘数量',
      dataIndex: 'actualQuantity',
      width: 140,
      render: (v, row, index) =>
        readonly ? (
          v
        ) : (
          <InputNumber
            min={0}
            value={v}
            style={{ width: '100%' }}
            onChange={(val) => {
              const next = [...items];
              next[index] = { ...next[index], actualQuantity: val };
              setItems(next);
            }}
          />
        ),
    },
    {
      title: '差额',
      width: 100,
      render: (_, row) => {
        const diff = Number(row.actualQuantity || 0) - Number(row.bookQuantity || 0);
        return (
          <span style={{ color: diff === 0 ? undefined : diff > 0 ? 'green' : 'red' }}>
            {diff > 0 ? `+${diff}` : diff}
          </span>
        );
      },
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
            onChange={(val) => {
              const next = [...items];
              next[index] = { ...next[index], locationRemark: val };
              setItems(next);
            }}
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
          <Input
            value={v}
            onChange={(e) => {
              const next = [...items];
              next[index] = { ...next[index], remark: e.target.value };
              setItems(next);
            }}
          />
        ),
    },
    ...(readonly
      ? []
      : [
          {
            title: '',
            width: 70,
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
        <div>
          <Title level={3} style={{ margin: 0 }}>
            {isNew ? '新建盘点调整' : readonly ? '盘点详情' : '编辑盘点'}
          </Title>
        </div>
        <Space>
          <Button onClick={() => navigate('/adjusts')}>返回</Button>
          {!readonly ? (
            <>
              <Button loading={saving} onClick={() => save(false)}>
                保存草稿
              </Button>
              <Button type="primary" loading={saving} onClick={() => save(true)}>
                确认调整
              </Button>
            </>
          ) : null}
        </Space>
      </Space>

       <Form name={`adjust-${id}`} form={form} layout="inline" style={{ marginBottom: 16 }} disabled={readonly || loading}>
        <Form.Item name="adjustType" label="类型" rules={[{ required: true }]}>
          <Select
            style={{ width: 140 }}
            options={[
              { value: 'inventory_check', label: '盘点' },
              { value: 'manual', label: '手工调整' },
            ]}
          />
        </Form.Item>
        <Form.Item name="reason" label="原因">
          <Input style={{ width: 180 }} />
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
        scroll={{ x: 1480 }}
        footer={
          readonly
            ? undefined
            : () => (
                <Button
                  type="dashed"
                  block
                  icon={<PlusOutlined />}
                  onClick={() =>
                    setItems((prev) => [
                      ...prev,
                      {
                        key: Date.now(),
                        materialId: undefined,
                        materialCode: '',
                        spec: '',
                        package: '',
                        bookQuantity: 0,
                        actualQuantity: 0,
                        locationRemark: '',
                        remark: '',
                      },
                    ])
                  }
                >
                  添加明细
                </Button>
              )
        }
      />
    </div>
  );
}
