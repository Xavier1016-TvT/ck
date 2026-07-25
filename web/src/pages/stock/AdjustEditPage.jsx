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
import { useNavigate, useParams } from 'react-router-dom';
import MaterialSelect from '../../components/MaterialSelect';
import { fetchMaterials } from '../../api/materials';
import {
  confirmAdjust,
  createAdjust,
  fetchAdjust,
  fetchInventory,
  updateAdjust,
} from '../../api/stock';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

export default function AdjustEditPage() {
  const { id } = useParams();
  const isNew = id === 'new' || !id;
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [form] = Form.useForm();
  const [items, setItems] = useState([{ key: 1, materialId: undefined, bookQuantity: 0, actualQuantity: 0 }]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [readonly, setReadonly] = useState(false);
  const [orderNo, setOrderNo] = useState('');

  useEffect(() => {
    if (isNew) {
      form.setFieldsValue({ adjustType: 'inventory_check' });
      return;
    }
    setLoading(true);
    fetchAdjust(id)
      .then((data) => {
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
            bookQuantity: it.bookQuantity,
            actualQuantity: it.actualQuantity,
            remark: it.remark,
            label: `${it.materialCode} | ${it.materialName}`,
          }))
        );
      })
      .catch((err) => message.error(err.message || '加载失败'))
      .finally(() => setLoading(false));
  }, [id]);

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
      bookQuantity: book,
      actualQuantity: book,
      label: material ? `${material.materialCode} | ${material.materialName}` : next[index].label,
    };
    setItems(next);
  }

  async function save(andConfirm = false) {
    const values = await form.validateFields();
    if (!items.length || items.some((it) => !it.materialId)) {
      message.warning('请完善明细');
      return;
    }
    const payload = {
      ...values,
      items: items.map((it) => ({
        materialId: it.materialId,
        bookQuantity: it.bookQuantity,
        actualQuantity: it.actualQuantity,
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
    {
      title: '物料',
      dataIndex: 'materialId',
      render: (v, row, index) =>
        readonly ? (
          row.label || v
        ) : (
          <MaterialSelect
            value={v}
            onChange={(mid, material) => handleMaterialChange(index, mid, material)}
          />
        ),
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
            {isNew ? '新建盘点调整' : readonly ? '调整单详情' : '编辑调整单'}
          </Title>
          {orderNo ? <Text type="secondary">单号：{orderNo}</Text> : null}
        </div>
        <Space>
          <Button onClick={() => navigate('/adjusts')}>返回</Button>
          {!readonly ? (
            <>
              <Button loading={saving} onClick={() => save(false)}>
                保存草稿
              </Button>
              <Popconfirm title="确认后按实盘调整库存？" onConfirm={() => save(true)}>
                <Button type="primary" loading={saving}>
                  确认调整
                </Button>
              </Popconfirm>
            </>
          ) : null}
        </Space>
      </Space>

      <Form form={form} layout="inline" style={{ marginBottom: 16 }} disabled={readonly || loading}>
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
        <Form.Item name="warehouseRemark" label="备注">
          <Input style={{ width: 200 }} />
        </Form.Item>
      </Form>

      <Table
        rowKey="key"
        loading={loading}
        pagination={false}
        columns={columns}
        dataSource={items}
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
                      { key: Date.now(), materialId: undefined, bookQuantity: 0, actualQuantity: 0 },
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
