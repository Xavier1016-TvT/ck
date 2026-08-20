import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Tag,
  Typography,
  message,
  Alert,
} from 'antd';
import dayjs from 'dayjs';
import Table from '../../components/StickyTable';
import { useNavigate, useParams } from 'react-router-dom';
import {
  addDelivery,
  addShipment,
  addWorkOrderItem,
  closeWorkOrder,
  fetchWorkOrder,
  generatePrepList,
  sendToFactory,
  startProduction,
  stockShipment,
  updateWorkOrder,
} from '../../api/workOrders';
import { fetchProducts } from '../../api/products';
import { useAuth } from '../../auth/AuthContext';
import { PRODUCTION_FLOW_COLOR, PRODUCTION_SUB_STAGE_COLOR } from '../../constants/productionFlow';
import { SMT_FACTORY_OPTIONS } from '../../constants/smtFactories';
import ProductionProgress from '../../components/ProductionProgress';

const { Title, Text } = Typography;

function buildProgressSteps(wo) {
  const m = wo.milestones || {};
  const plan = Number(wo.planQty) || 0;
  const returned = Number(wo.returnedQty) || 0;
  const summary = wo.prepSummary || wo.match?.prepSummary || {};
  const shortage = Number(summary.shortage) || 0;
  const prepDone = !!m.prepDone;
  const sent = !!m.shipFactory;
  const closed = wo.cockpitStatus === 'closed';
  const draft = wo.cockpitStatus === 'draft';

  function tone(done, current, warn) {
    if (warn && !done) return 'warn';
    if (done) return 'done';
    if (current) return 'current';
    return 'wait';
  }

  return [
    {
      key: 'order',
      label: '订单',
      tone: tone(true, draft),
    },
    {
      key: 'prep',
      label: '备料',
      extra: shortage > 0 ? `缺料 ${shortage} 种` : prepDone ? '已确认' : undefined,
      tone: tone(
        prepDone,
        !closed && !prepDone && (draft || wo.subStage === 'wait_prep' || wo.subStage === 'prepping'),
        shortage > 0
      ),
    },
    {
      key: 'sent',
      label: '送厂',
      extra: sent && wo.smtFactory ? wo.smtFactory : undefined,
      tone: tone(sent, wo.subStage === 'prepped' || wo.subStage === 'sent'),
    },
    {
      key: 'factory',
      label: '生产中',
      tone: tone(returned > 0 || wo.subStage === 'at_factory', wo.subStage === 'at_factory' || wo.subStage === 'sent'),
    },
    {
      key: 'return',
      label: `贴回 ${returned}/${plan}`,
      tone: tone(plan > 0 && returned >= plan, wo.subStage === 'partial_return' || wo.subStage === 'all_returned'),
    },
  ];
}

export default function WorkOrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [wo, setWo] = useState(null);
  const [shipForm] = Form.useForm();
  const [itemForm] = Form.useForm();
  const [deliveryForm] = Form.useForm();
  const [itemOpen, setItemOpen] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [sendForm] = Form.useForm();
  const [assemblies, setAssemblies] = useState([]);

  async function load() {
    try {
      setWo(await fetchWorkOrder(id));
    } catch (e) {
      message.error(e.message || '加载失败');
    }
  }

  useEffect(() => {
    load();
    fetchProducts({ kind: 'assembly', page: 1, pageSize: 200 })
      .then((d) => setAssemblies(d.list || []))
      .catch(() => {});
  }, [id]);

  if (!wo) return null;
  const actions = wo.actions || {};
  const items = wo.items || [];
  const summary = wo.prepSummary || wo.match?.prepSummary || { total: 0, ready: 0, pending: 0, partial: 0, shortage: 0 };
  const prepList = wo.prepList;
  const factorySends = wo.factorySends || [];

  async function openPrepList() {
    try {
      if (!prepList) await generatePrepList(id);
      navigate(`/production/${id}/prep`);
    } catch (e) {
      message.error(e.message || '无法打开备料表');
    }
  }

  async function run(fn, okText) {
    try {
      setWo(await fn());
      if (okText) message.success(okText);
      return true;
    } catch (e) {
      message.error(e.message || '操作失败');
      return false;
    }
  }

  return (
    <div>
      <Space style={{ marginBottom: 8 }} wrap>
        <Button onClick={() => navigate('/production')}>返回列表</Button>
        <Tag color={PRODUCTION_FLOW_COLOR[wo.cockpitStatus]}>{wo.cockpitStatusLabel}</Tag>
        {wo.subStageLabel ? (
          <Tag color={PRODUCTION_SUB_STAGE_COLOR[wo.subStage]}>{wo.subStageLabel}</Tag>
        ) : null}
      </Space>
      <Title level={3} style={{ marginTop: 0, marginBottom: 16 }}>
        {wo.productName || wo.productCode || wo.orderNo}
      </Title>

      {wo.overReturned || wo.overShipped ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="数量异常"
          description={[
            wo.overReturned ? `已贴回 ${wo.returnedQty} 超过需求 ${wo.planQty}` : null,
            wo.overShipped ? `已出货 ${wo.shippedQty} 超过已贴回 ${wo.returnedQty}` : null,
          ]
            .filter(Boolean)
            .join('；')}
        />
      ) : null}

      <Card title="订单信息" size="small" style={{ marginBottom: 16 }}>
        <Row gutter={[16, 12]}>
          <Col xs={24} sm={12} md={8}>
            <Text type="secondary">订单号</Text>
            <div>
              <Text strong>{wo.orderNo}</Text>
            </div>
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="需求数量" value={wo.planQty} />
          </Col>
          <Col xs={12} sm={8} md={5}>
            <Text type="secondary">交期</Text>
            <div>{wo.dueDate || '-'}</div>
          </Col>
          <Col xs={12} sm={8} md={7}>
            <Text type="secondary">外包工厂</Text>
            <div>
              <Select
                size="small"
                disabled={!canEdit || wo.cockpitStatus === 'closed'}
                value={wo.smtFactory || undefined}
                placeholder="可不选"
                allowClear
                style={{ width: '100%', maxWidth: 180 }}
                options={SMT_FACTORY_OPTIONS}
                onChange={async (v) => {
                  try {
                    setWo(await updateWorkOrder(id, { smtFactory: v || null }));
                  } catch (e) {
                    message.error(e.message || '保存失败');
                  }
                }}
              />
            </div>
          </Col>
        </Row>
        {wo.customerProject || wo.remark ? (
          <div style={{ marginTop: 8 }}>
            {wo.customerProject ? <Text type="secondary">客户/需求方 {wo.customerProject}　</Text> : null}
            {wo.remark ? <Text type="secondary">备注 {wo.remark}</Text> : null}
          </div>
        ) : null}
      </Card>

      <Card title="当前进度" size="small" style={{ marginBottom: 16 }}>
        <ProductionProgress steps={buildProgressSteps(wo)} />
      </Card>

      <Card
        id="prep"
        title="备料情况"
        size="small"
        style={{ marginBottom: 16 }}
        extra={
          <Button type="link" onClick={openPrepList}>
            {prepList ? '打开备料表' : '生成备料表'}
          </Button>
        }
      >
        <Space wrap size="large">
          {prepList ? (
            <>
              <Tag color={prepList.status === 'done' ? 'success' : prepList.status === 'preparing' ? 'processing' : 'default'}>
                {prepList.statusLabel}
              </Tag>
              <Text>
                已完成 {prepList.checkedCount || 0} / {prepList.total || 0}
              </Text>
            </>
          ) : (
            <Text type="secondary">尚未生成备料表。点右上角按 BOM 生成，再填外协库存和本次寄送。</Text>
          )}
          {summary.shortage > 0 ? (
            <Text type="danger">公司库存对照缺料 {summary.shortage} 种（仅供参考，不扣库存）</Text>
          ) : null}
          {prepList?.needReconfirm ? (
            <Text type="warning">BOM 需求已变化，请打开备料表重新确认计划寄送</Text>
          ) : null}
        </Space>
      </Card>

      <Card title="送厂资料" size="small" style={{ marginBottom: 16 }}>
        {!factorySends.length ? (
          <Text type="secondary">
            {prepList?.status === 'done'
              ? '已确认送厂，资料生成中或尚未回填。'
              : '确认送厂后，这里会留下送厂日期、外协厂、物料和实际寄送数量，方便事后追溯。'}
          </Text>
        ) : (
          factorySends.map((send) => (
            <div key={send.id} style={{ marginBottom: factorySends.length > 1 ? 16 : 0 }}>
              <Space wrap size="large" style={{ marginBottom: 8 }}>
                <Text>送厂日期 {send.sendDate || '-'}</Text>
                <Text>外协厂 {send.smtFactory || wo.smtFactory || '-'}</Text>
                {send.createdByName ? <Text type="secondary">确认人 {send.createdByName}</Text> : null}
                {send.remark ? <Text type="secondary">备注 {send.remark}</Text> : null}
              </Space>
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={send.items || []}
                sticky={false}
                expandable={{
                  rowExpandable: (r) => (r.sources || []).length > 1,
                  expandedRowRender: (r) =>
                    (r.sources || []).map((s, i) => (
                      <div key={i}>
                        {s.assemblyName || '组成'} 需要 {s.bomQty}
                      </div>
                    )),
                }}
                columns={[
                  { title: '物料编码', dataIndex: 'materialCode', width: 120 },
                  { title: '物料名称', dataIndex: 'materialName', ellipsis: true, render: (v) => v || '-' },
                  { title: '规格', dataIndex: 'spec', ellipsis: true, width: 140, render: (v) => v || '-' },
                  { title: '计划寄送', dataIndex: 'planQty', width: 90 },
                  { title: '实际寄送', dataIndex: 'actualQty', width: 90 },
                  { title: '备注', dataIndex: 'remark', render: (v) => v || '-' },
                ]}
              />
            </div>
          ))
        )}
      </Card>

      <Card
        title="产品组成"
        size="small"
        style={{ marginBottom: 16 }}
        extra={
          canEdit && actions.canAddItem ? (
            <Button
              type="link"
              onClick={() => {
                itemForm.resetFields();
                setItemOpen(true);
              }}
            >
              新增组成
            </Button>
          ) : null
        }
      >
        {!items.length ? (
          <Text type="secondary">单板订单会自动带一行组成。项目订单在建单时勾选组成。</Text>
        ) : (
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={items}
            columns={[
              { title: '名称', dataIndex: 'name' },
              { title: '组成编码', dataIndex: 'assemblyCode', width: 120, render: (v) => v || '-' },
              { title: 'BOM', width: 160, render: (_, r) => (r.bomName ? `${r.bomName} ${r.bomVersion || ''}` : '-') },
              { title: '需求数量', dataIndex: 'planQty', width: 100 },
              { title: '已贴回', dataIndex: 'returnedQty', width: 90 },
              { title: '待贴回', dataIndex: 'pendingReturnQty', width: 90 },
            ]}
          />
        )}
      </Card>

      <Card title="贴回记录" size="small" style={{ marginBottom: 16 }}>
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={wo.shipments || []}
          locale={{ emptyText: '暂无贴回' }}
          columns={[
            { title: '批次', width: 90, render: (_, __, i) => `第${i + 1}批` },
            { title: '数量', dataIndex: 'quantity', width: 90 },
            { title: '日期', dataIndex: 'shipDate', width: 120 },
            { title: '组成', dataIndex: 'itemName', width: 120, render: (v) => v || '整单' },
            {
              title: '入库',
              dataIndex: 'stocked',
              width: 100,
              render: (v, row) =>
                v ? (
                  <Tag color="green">已入库</Tag>
                ) : canEdit && wo.cockpitStatus !== 'closed' ? (
                  <Button
                    type="link"
                    onClick={async () => {
                      try {
                        setWo(await stockShipment(id, row.id));
                        message.success('成品已入库');
                      } catch (e) {
                        message.error(e.message);
                      }
                    }}
                  >
                    转入库
                  </Button>
                ) : (
                  <Tag>待入库</Tag>
                ),
            },
          ]}
        />
      </Card>

      <Card title="出货记录" size="small" style={{ marginBottom: 16 }}>
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={wo.deliveries || []}
          locale={{ emptyText: '暂无出货' }}
          columns={[
            { title: '批次', dataIndex: 'batchNo', width: 90, render: (v) => `第${v}批` },
            { title: '数量', dataIndex: 'quantity', width: 90 },
            { title: '日期', dataIndex: 'shipDate', width: 120 },
            { title: '备注', dataIndex: 'remark', render: (v) => v || '-' },
          ]}
        />
      </Card>

      {canEdit ? (
        <Space wrap style={{ marginBottom: 24 }}>
          {canEdit && wo.cockpitStatus !== 'closed' ? (
            <Button type="primary" onClick={openPrepList}>
              {prepList ? '打开备料表' : '生成备料表'}
            </Button>
          ) : null}
          {actions.canStart ? (
            <Button onClick={() => run(() => startProduction(id), '已开始生产')}>
              开始生产
            </Button>
          ) : null}
          {actions.canSendFactory ? (
            <Button
              onClick={() => {
                sendForm.resetFields();
                setSendOpen(true);
              }}
            >
              送厂
            </Button>
          ) : null}
          {actions.canReturn ? (
            <Button
              onClick={() => {
                shipForm.resetFields();
                shipForm.setFieldsValue({ shipDate: dayjs() });
                setReturnOpen(true);
              }}
            >
              新增贴回
            </Button>
          ) : null}
          {actions.canDeliver ? (
            <Button
              onClick={() => {
                deliveryForm.setFieldsValue({
                  shipDate: dayjs(),
                  quantity: undefined,
                  remark: undefined,
                });
                setDeliveryOpen(true);
              }}
            >
              新增出货
            </Button>
          ) : null}
          {actions.canClose ? (
            <Button type="primary" danger onClick={() => run(() => closeWorkOrder(id), '已结单')}>
              结单
            </Button>
          ) : null}
          {wo.cockpitStatus === 'closed' ? <Text type="secondary">已结单，仅查看记录</Text> : null}
        </Space>
      ) : null}

      <Modal
        title="新增产品组成"
        open={itemOpen}
        onCancel={() => setItemOpen(false)}
        onOk={async () => {
          const values = await itemForm.validateFields();
          const ok = await run(() => addWorkOrderItem(id, values), '产品组成已添加');
          if (!ok) return Promise.reject();
          setItemOpen(false);
        }}
        destroyOnHidden
      >
        <Form form={itemForm} layout="vertical">
          <Form.Item name="assemblyId" label="组成" rules={[{ required: true, message: '请选择组成' }]}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="选择组成档案"
              options={assemblies.map((a) => ({
                value: a.id,
                label: `${a.productCode} ${a.productName}`,
              }))}
            />
          </Form.Item>
          <Form.Item name="planQty" label="需求数量" rules={[{ required: true }]}>
            <InputNumber min={1} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="送厂"
        open={sendOpen}
        onCancel={() => setSendOpen(false)}
        onOk={async () => {
          const values = await sendForm.validateFields();
          const ok = await run(() => sendToFactory(id, values), '已送厂');
          if (!ok) return Promise.reject();
          setSendOpen(false);
        }}
        destroyOnHidden
      >
        <Form form={sendForm} layout="vertical">
          <Form.Item name="expressNo" label="快递单号">
            <Input placeholder="可不填" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="新增贴回"
        open={returnOpen}
        onCancel={() => setReturnOpen(false)}
        onOk={async () => {
          const values = await shipForm.validateFields();
          const ok = await run(
            () =>
              addShipment(id, {
                ...values,
                shipDate: values.shipDate ? values.shipDate.format('YYYY-MM-DD') : undefined,
              }),
            '已登记贴回'
          );
          if (!ok) return Promise.reject();
          setReturnOpen(false);
        }}
        destroyOnHidden
      >
        <Form form={shipForm} layout="vertical">
          <Form.Item name="shipDate" label="日期" rules={[{ required: true }]}>
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="quantity" label="数量" rules={[{ required: true }]}>
            <InputNumber min={1} max={wo.pendingReturnQty || undefined} style={{ width: '100%' }} />
          </Form.Item>
          {items.length ? (
            <Form.Item name="itemId" label="组成">
              <Select
                allowClear
                placeholder="整单"
                options={items.map((it) => ({
                  value: it.id,
                  label: `${it.name}（待 ${it.pendingReturnQty}）`,
                  disabled: it.pendingReturnQty <= 0,
                }))}
              />
            </Form.Item>
          ) : null}
          <Form.Item name="expressNo" label="快递/送货单">
            <Input />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="新增出货"
        open={deliveryOpen}
        onCancel={() => setDeliveryOpen(false)}
        onOk={async () => {
          const values = await deliveryForm.validateFields();
          const ok = await run(
            () =>
              addDelivery(id, {
                ...values,
                shipDate: values.shipDate ? values.shipDate.format('YYYY-MM-DD') : undefined,
              }),
            '出货批次已登记'
          );
          if (!ok) return Promise.reject();
          setDeliveryOpen(false);
        }}
        destroyOnHidden
      >
        <Form form={deliveryForm} layout="vertical">
          <Form.Item name="quantity" label="出货数量" rules={[{ required: true }]}>
            <InputNumber min={1} max={wo.pendingShipQty || undefined} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="shipDate" label="出货日期" rules={[{ required: true }]}>
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input />
          </Form.Item>
          <Text type="secondary">
            已贴回 {wo.returnedQty}，已出货 {wo.shippedQty}，本次最多 {wo.pendingShipQty}
          </Text>
        </Form>
      </Modal>
    </div>
  );
}
