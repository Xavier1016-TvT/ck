import { useEffect, useState } from 'react';
import {
  Button,
  DatePicker,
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
import { fetchProduct, fetchProducts } from '../../api/products';
import { fetchBoms } from '../../api/boms';
import { useAuth } from '../../auth/AuthContext';
import { SMT_FACTORY_OPTIONS } from '../../constants/smtFactories';
import {
  PRODUCTION_FLOW,
  PRODUCTION_FLOW_COLOR,
  PRODUCTION_SUB_STAGE_COLOR,
} from '../../constants/productionFlow';

const { Title, Text } = Typography;

export default function WorkOrderListPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(undefined);
  const [smtFactory, setSmtFactory] = useState(undefined);
  const [sort, setSort] = useState('due_date');
  const [open, setOpen] = useState(false);
  const [products, setProducts] = useState([]);
  const [boms, setBoms] = useState([]);
  const [projectDetail, setProjectDetail] = useState(null);
  const [form] = Form.useForm();
  const productId = Form.useWatch('productId', form);
  const selectedProduct = products.find((p) => p.id === productId);
  const isProject = selectedProduct?.kind === 'project';

  async function load(next = {}) {
    const p = next.page ?? page;
    const ps = next.pageSize ?? pageSize;
    const st = next.status !== undefined ? next.status : status;
    const factory = next.smtFactory !== undefined ? next.smtFactory : smtFactory;
    const keyword = next.q !== undefined ? next.q : q;
    const s = next.sort ?? sort;
    setLoading(true);
    try {
      const data = await fetchWorkOrders({
        page: p,
        pageSize: ps,
        q: keyword,
        status: st,
        sort: s,
        order: s === 'due_date' ? 'asc' : 'desc',
        smtFactory: factory,
      });
      setList(data.list || []);
      setTotal(data.total || 0);
      setPage(data.page || p);
      setPageSize(data.pageSize || ps);
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, status, sort, smtFactory]);

  useEffect(() => {
    fetchProducts({ page: 1, pageSize: 200 })
      .then((d) => setProducts(d.list || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!productId) {
      setBoms([]);
      setProjectDetail(null);
      return;
    }
    const p = products.find((x) => x.id === productId);
    if (p?.kind === 'project') {
      setBoms([]);
      fetchProduct(productId)
        .then((d) => {
          setProjectDetail(d);
          form.setFieldsValue({
            items: (d.components || []).map((c) => ({
              assemblyId: c.assemblyId,
              planQty: undefined,
              bomId: c.latestBomId || undefined,
            })),
          });
        })
        .catch(() => setProjectDetail(null));
      return;
    }
    setProjectDetail(null);
    fetchBoms({ productId, pageSize: 50, status: 'active' })
      .then((d) => setBoms(d.list || []))
      .catch(() => setBoms([]));
  }, [productId]);

  async function onCreate() {
    const values = await form.validateFields();
    try {
      const created = await createWorkOrder({
        ...values,
        dueDate: values.dueDate ? values.dueDate.format('YYYY-MM-DD') : undefined,
        items: isProject
          ? (values.items || [])
              .filter((it) => it?.assemblyId && it?.planQty)
              .map((it) => ({
                assemblyId: it.assemblyId,
                planQty: it.planQty,
                bomId: it.bomId,
              }))
          : undefined,
        bomId: isProject ? undefined : values.bomId,
      });
      message.success('生产单已创建');
      setOpen(false);
      navigate(`/production/${created.id}`);
    } catch (e) {
      message.error(e.message || '创建失败');
    }
  }

  return (
    <div>
      <Title level={3} style={{ marginTop: 0, marginBottom: 16 }}>
        生产单
      </Title>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="搜索订单号 / 产品 / 项目"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={() => {
            setPage(1);
            load({ page: 1, q });
          }}
          style={{ width: 240 }}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 140 }}
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={PRODUCTION_FLOW.map((s) => ({ value: s.key, label: s.label }))}
        />
        <Select
          allowClear
          placeholder="外包工厂"
          style={{ width: 140 }}
          value={smtFactory}
          onChange={(v) => {
            setSmtFactory(v);
            setPage(1);
          }}
          options={SMT_FACTORY_OPTIONS}
        />
        <Select
          style={{ width: 160 }}
          value={sort}
          onChange={(v) => {
            setSort(v);
            setPage(1);
          }}
          options={[
            { value: 'due_date', label: '按交期' },
            { value: 'created_at', label: '按创建时间' },
            { value: 'updated_at', label: '按更新时间' },
          ]}
        />
        <Button
          icon={<SearchOutlined />}
          onClick={() => {
            setPage(1);
            load({ page: 1, q });
          }}
        >
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={() => load()}>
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
            新建生产订单
          </Button>
        ) : null}
      </Space>

      <Table
        rowKey="id"
        loading={loading}
        dataSource={list}
        scroll={{ x: 1320 }}
        pagination={{
          current: page,
          pageSize,
          total,
          pageSizeOptions: [20, 50, 100],
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 条`,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
        onRow={(row) => ({
          onClick: () => navigate(`/production/${row.id}`),
          style: { cursor: 'pointer' },
        })}
        columns={[
          { title: '订单号', dataIndex: 'orderNo', width: 140 },
          {
            title: '产品/项目',
            render: (_, r) => (
              <span>
                {r.productName || r.productCode || '-'}
                {r.customerProject ? <Text type="secondary">　{r.customerProject}</Text> : null}
              </span>
            ),
          },
          { title: '需求', dataIndex: 'planQty', width: 80 },
          { title: '交期', dataIndex: 'dueDate', width: 110, render: (v) => v || '-' },
          { title: '外包工厂', dataIndex: 'smtFactory', width: 110, render: (v) => v || '-' },
          {
            title: '备料',
            width: 110,
            render: (_, r) => (
              <span>
                {r.prepQty || 0}
                <Text type="secondary">　{r.prepStatusLabel || '-'}</Text>
              </span>
            ),
          },
          { title: '送厂', dataIndex: 'sentQty', width: 70 },
          { title: '已贴回', dataIndex: 'returnedQty', width: 80 },
          { title: '待贴回', dataIndex: 'pendingReturnQty', width: 80 },
          {
            title: '状态',
            width: 150,
            render: (_, r) => (
              <Space size={4} wrap>
                <Tag color={PRODUCTION_FLOW_COLOR[r.cockpitStatus]}>{r.cockpitStatusLabel}</Tag>
                {r.subStageLabel ? (
                  <Tag color={PRODUCTION_SUB_STAGE_COLOR[r.subStage]}>{r.subStageLabel}</Tag>
                ) : null}
              </Space>
            ),
          },
        ]}
      />

      <Modal title="新建生产订单" open={open} onOk={onCreate} onCancel={() => setOpen(false)} destroyOnHidden>
        <Form form={form} layout="vertical">
          <Form.Item label="订单号">
            <Input disabled placeholder="保存后自动生成" />
          </Form.Item>
          <Form.Item name="productId" label="项目 / 组成" rules={[{ required: true, message: '请选择项目或组成' }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={products.map((p) => ({
                value: p.id,
                label: `${p.kind === 'project' ? '[项目] ' : '[组成] '}${p.productCode} ${p.productName}`,
              }))}
            />
          </Form.Item>
          {isProject ? (
            <>
              <Form.Item name="planQty" label="项目套数" rules={[{ required: true }]}>
                <InputNumber
                  min={1}
                  style={{ width: '100%' }}
                  onChange={(n) => {
                    form.setFieldsValue({
                      items: (projectDetail?.components || []).map((c) => ({
                        assemblyId: c.assemblyId,
                        planQty: (Number(n) || 0) * (c.qtyPer || 1),
                        bomId: c.latestBomId || undefined,
                      })),
                    });
                  }}
                />
              </Form.Item>
              <Form.List name="items">
                {(fields) => (
                  <>
                    {fields.map((field) => {
                      const comp = (projectDetail?.components || [])[field.name];
                      return (
                        <Space key={field.key} style={{ display: 'flex', marginBottom: 8 }} align="baseline">
                          <Form.Item name={[field.name, 'assemblyId']} hidden>
                            <Input />
                          </Form.Item>
                          <Form.Item name={[field.name, 'bomId']} hidden>
                            <Input />
                          </Form.Item>
                          <div style={{ width: 280 }}>
                            {comp ? `${comp.assemblyCode} ${comp.assemblyName}` : '组成'}
                            {comp && !comp.latestBomId ? (
                              <Text type="danger" style={{ display: 'block', fontSize: 12 }}>
                                还没有 BOM，请先绑定
                              </Text>
                            ) : null}
                          </div>
                          <Form.Item
                            name={[field.name, 'planQty']}
                            rules={[{ required: true, message: '数量' }]}
                          >
                            <InputNumber min={1} placeholder="本次数量" />
                          </Form.Item>
                        </Space>
                      );
                    })}
                    {!fields.length ? (
                      <Text type="secondary">该项目还没有组成清单，请先到产品档案维护。</Text>
                    ) : null}
                  </>
                )}
              </Form.List>
            </>
          ) : (
            <>
              <Form.Item name="bomId" label="BOM（不选则取组成最新有效版）">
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
              <Form.Item name="planQty" label="需求数量" rules={[{ required: true }]}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </>
          )}
          <Form.Item name="dueDate" label="交期">
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="customerProject" label="客户/需求方">
            <Input />
          </Form.Item>
          <Form.Item name="smtFactory" label="外包工厂">
            <Select allowClear options={SMT_FACTORY_OPTIONS} placeholder="可不选" />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
