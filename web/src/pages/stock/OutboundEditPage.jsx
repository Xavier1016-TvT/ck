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
  fetchOutbound,
  updateOutbound,
} from '../../api/stock';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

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

  useEffect(() => {
    if (isNew) {
      const materialId = searchParams.get('materialId');
      form.setFieldsValue({ outboundType: 'production' });
      setItems([
        {
          key: 1,
          materialId: materialId ? Number(materialId) : undefined,
          quantity: 1,
        },
      ]);
      return;
    }
    setLoading(true);
    fetchOutbound(id)
      .then((data) => {
        form.setFieldsValue({
          outboundType: data.outboundType,
          department: data.department,
          warehouseRemark: data.warehouseRemark,
        });
        setOrderNo(data.orderNo);
        setReadonly(data.status !== 'draft' || !canEdit);
        setItems(
          (data.items || []).map((it, idx) => ({
            key: idx + 1,
            materialId: it.materialId,
            quantity: it.quantity,
            remark: it.remark,
            currentQty: it.currentQty,
            label: `${it.materialCode} | ${it.materialName}`,
          }))
        );
      })
      .catch((err) => message.error(err.message || '加载失败'))
      .finally(() => setLoading(false));
  }, [id]);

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
            onChange={(mid) => {
              const next = [...items];
              next[index] = { ...next[index], materialId: mid };
              setItems(next);
            }}
          />
        ),
    },
    {
      title: '数量',
      dataIndex: 'quantity',
      width: 140,
      render: (v, row, index) =>
        readonly ? (
          v
        ) : (
          <InputNumber
            min={0.0001}
            value={v}
            style={{ width: '100%' }}
            onChange={(val) => {
              const next = [...items];
              next[index] = { ...next[index], quantity: val };
              setItems(next);
            }}
          />
        ),
    },
    {
      title: '当前库存',
      dataIndex: 'currentQty',
      width: 100,
      render: (v) => (v === undefined || v === null ? '-' : v),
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
            {isNew ? '新建出库单' : readonly ? '出库单详情' : '编辑出库单'}
          </Title>
          {orderNo ? <Text type="secondary">单号：{orderNo}</Text> : null}
        </div>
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
                    setItems((prev) => [...prev, { key: Date.now(), materialId: undefined, quantity: 1 }])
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
