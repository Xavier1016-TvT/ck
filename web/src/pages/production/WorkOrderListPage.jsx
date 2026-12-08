import { useDataRefresh } from '../../workspace/useDataRefresh';
import {useLocalDraft} from '../../workspace/useLocalDraft';
import {usePageState} from '../../workspace/usePageState';
import {pickFields} from '../../workspace/localState';
import dayjs from 'dayjs';
import { useRef, useEffect, useState } from 'react';
import {
  Button,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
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
import { PRODUCTION_FLOW } from '../../constants/productionFlow';
import { workOrderTableColumns } from './workOrderTableColumns';
import { productKindTag } from '../../constants/productKinds';

const { Title, Text } = Typography;

export default function WorkOrderListPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = usePageState('page',1);
  const [pageSize, setPageSize] = usePageState('pageSize',50);
  const [q, setQ] = usePageState('query','');
  const [status, setStatus] = usePageState('status',undefined);
  const [smtFactory, setSmtFactory] = usePageState('factory',undefined);
  const [sort, setSort] = usePageState('sort','due_date');
  const [open, setOpen] = useState(false);
  const [products, setProducts] = useState([]);
  const [boms, setBoms] = useState([]);
  const [projectDetail, setProjectDetail] = useState(null);
  const [form] = Form.useForm();
  const productId = Form.useWatch('productId', form);
  const selectedProduct = products.find((p) => p.id === productId);
  const isProject = selectedProduct?.kind === 'project';
  const restoredProduct=useRef(null);
  Form.useWatch(all=>all,{form,preserve:true});
  const createFields=['productId','bomId','planQty','dueDate','customerProject','smtFactory','remark','items'];
  const clearCreateDraft=useLocalDraft({name:'production-create',enabled:canEdit,
    value:open ? pickFields(form.getFieldsValue(true),createFields) : null,
    apply:async(draft,canApply)=>{
      if(!products.length){const data=await fetchProducts({page:1,pageSize:200});if(!canApply())throw Error('Input changed');setProducts(data.list||[]);}
      if(!canApply())throw Error('Input changed');
      restoredProduct.current=draft.productId;form.setFieldsValue({...pickFields(draft,createFields),dueDate:draft.dueDate ? dayjs(draft.dueDate) : undefined});setOpen(true);
    }});

  useDataRefresh(['production'], () => load(), { protectDraft: false });

  const loadSequence = useRef(0);

  async function load(next = {}) {
    const sequence = ++loadSequence.current;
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
      if (sequence !== loadSequence.current) return false;
      setList(data.list || []);
      setTotal(data.total || 0);
      setPage(data.page || p);
      setPageSize(data.pageSize || ps);
    } catch (e) {
      message.error(e.message || '加载失败');
      return false;
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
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
    const preserveRestored=restoredProduct.current===productId;
    restoredProduct.current=null;
    if (p?.kind === 'project') {
      setBoms([]);
      fetchProduct(productId)
        .then((d) => {
          setProjectDetail(d);
          if(!preserveRestored)form.setFieldsValue({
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
      clearCreateDraft(null);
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
          placeholder="外协厂"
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
        {canEdit ? (
          <Button onClick={() => navigate('/production/returns')}>批量贴回</Button>
        ) : null}
      </Space>

      <Table
        rowKey="id"
        loading={loading}
        dataSource={list}
        scroll={{ x: 1220 }}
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
        columns={workOrderTableColumns()}
      />

      <Modal title="新建生产订单" open={open} onOk={onCreate} onCancel={async() => {if(await clearCreateDraft.confirmDiscard()){clearCreateDraft(null);setOpen(false);}}} destroyOnHidden>
        <Form form={form} layout="vertical">
          <Form.Item label="订单号">
            <Input disabled placeholder="AB + 日期 + 两位流水，保存后生成" />
          </Form.Item>
          <Form.Item name="productId" label="项目 / 单板 / 半成品" rules={[{ required: true, message: '请选择产品' }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={products.map((p) => ({
                value: p.id,
                label: `[${productKindTag(p.kind)}] ${p.productCode} ${p.productName}`,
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
                            {comp ? `${comp.assemblyCode} ${comp.assemblyName}` : '单板'}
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
              <Form.Item name="bomId" label="BOM（不选则取该单板当前有效 BOM）">
                <Select
                  allowClear
                  options={boms.map((b) => ({
                    value: b.id,
                    label: `${b.bomName}${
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
          <Form.Item name="smtFactory" label="外协厂">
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
