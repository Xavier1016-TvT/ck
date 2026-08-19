import { useEffect, useState } from 'react';
import {
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import Table from '../../components/StickyTable';
import { useNavigate } from 'react-router-dom';
import { createWorkOrder, fetchWorkOrders } from '../../api/workOrders';
import { fetchProducts } from '../../api/products';
import { fetchBoms } from '../../api/boms';
import { useAuth } from '../../auth/AuthContext';

const { Title } = Typography;

const STATUS_COLOR = {
  draft: 'default',
  preparing: 'processing',
  in_production: 'blue',
  partial_shipped: 'orange',
  closed: 'success',
};

export default function WorkOrderListPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState();
  const [open, setOpen] = useState(false);
  const [products, setProducts] = useState([]);
  const [boms, setBoms] = useState([]);
  const [form] = Form.useForm();
  const productId = Form.useWatch('productId', form);

  async function load() {
    setLoading(true);
    try {
      const data = await fetchWorkOrders({ page, pageSize, q, status });
      setList(data.list || []);
      setTotal(data.total || 0);
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [page, pageSize, status]);

  useEffect(() => {
    fetchProducts({ page: 1, pageSize: 200 }).then((d) => setProducts(d.list || [])).catch(() => {});
  }, []);

  useEffect(() => {
    if (!productId) {
      setBoms([]);
      return;
    }
    fetchBoms({ productId, pageSize: 50, status: 'active' })
      .then((d) => setBoms(d.list || []))
      .catch(() => setBoms([]));
  }, [productId]);

  async function onCreate() {
    const values = await form.validateFields();
    try {
      const created = await createWorkOrder(values);
      message.success('生产单已创建');
      setOpen(false);
      navigate(`/production/${created.id}`);
    } catch (e) {
      message.error(e.message || '创建失败');
    }
  }

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        生产单
      </Title>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="单号/项目/产品"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={() => {
            setPage(1);
            load();
          }}
          style={{ width: 200 }}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 140 }}
          value={status}
          onChange={setStatus}
          options={[
            { value: 'draft', label: '未下单' },
            { value: 'preparing', label: '备料中' },
            { value: 'in_production', label: '生产中' },
            { value: 'partial_shipped', label: '已贴回' },
            { value: 'closed', label: '已结单' },
          ]}
        />
        <Button
          icon={<SearchOutlined />}
          onClick={() => {
            setPage(1);
            load();
          }}
        >
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={load}>
          刷新
        </Button>
        {canEdit ? (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              form.resetFields();
              setOpen(true);
            }}
          >
            建生产单
          </Button>
        ) : null}
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={list}
        pagination={{
          current: page,
          pageSize,
          total,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
        columns={[
          { title: '工单号', dataIndex: 'orderNo', width: 140 },
          {
            title: '产品',
            render: (_, r) => `${r.productCode || ''} ${r.productName || ''}`,
          },
          { title: '计划数', dataIndex: 'planQty', width: 90 },
          { title: '交期', dataIndex: 'dueDate', width: 120 },
          {
            title: '状态',
            dataIndex: 'statusLabel',
            width: 100,
            render: (t, r) => <Tag color={STATUS_COLOR[r.status]}>{t}</Tag>,
          },
          {
            title: '物料',
            dataIndex: 'materialReady',
            width: 90,
            render: (v) =>
              v === '料齐' ? <Tag color="green">料齐</Tag> : <Tag color="gold">{v || '-'}</Tag>,
          },
          {
            title: '操作',
            width: 100,
            render: (_, row) => (
              <Button type="link" onClick={() => navigate(`/production/${row.id}`)}>
                详情
              </Button>
            ),
          },
        ]}
      />
      <Modal title="新建生产单" open={open} onOk={onCreate} onCancel={() => setOpen(false)} destroyOnHidden>
        <Form form={form} layout="vertical">
          <Form.Item name="productId" label="产品" rules={[{ required: true }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={products.map((p) => ({
                value: p.id,
                label: `${p.productCode} ${p.productName}`,
              }))}
            />
          </Form.Item>
          <Form.Item name="bomId" label="BOM（不选则取产品最新有效版）">
            <Select
              allowClear
              options={boms.map((b) => ({
                value: b.id,
                label: `${b.bomName} / ${b.version}${
                  b.createdAt ? `（${String(b.createdAt).slice(0, 10)}）` : ''
                }`,
              }))}
            />
          </Form.Item>
          <Form.Item name="planQty" label="计划数量" rules={[{ required: true }]}>
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="customerProject" label="客户/项目">
            <Input />
          </Form.Item>
          <Form.Item name="dueDate" label="交期">
            <Input placeholder="YYYY-MM-DD" />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
