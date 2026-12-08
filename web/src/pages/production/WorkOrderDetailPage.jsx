import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useDraftGuard, useUnsavedChanges, useWorkspaceActive } from '../../workspace/WorkspaceContext';
import {useLocalDraft} from '../../workspace/useLocalDraft';
import {documentRevision} from '../../workspace/localState';
import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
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
  addShipment,
  addWorkOrderItem,
  abortWorkOrder,
  closeWorkOrder,
  fetchPurchaseProgress,
  fetchWorkOrder,
  generatePrepList,
  resyncBomFromLatest,
  setPurchaseArrived,
  startProduction,
  stockShipment,
  updateWorkOrder,
} from '../../api/workOrders';
import { fetchProducts } from '../../api/products';
import { useAuth } from '../../auth/AuthContext';
import { PRODUCTION_FLOW_COLOR } from '../../constants/productionFlow';
import { SMT_FACTORY_OPTIONS } from '../../constants/smtFactories';
import ProductionProgress from '../../components/ProductionProgress';

const { Title, Text } = Typography;

function buildProgressSteps(wo) {
  const m = wo.milestones || {};
  const plan = Number(wo.planQty) || 0;
  const returned = Number(wo.returnedQty) || 0;
  const sentQty = Number(wo.sentQty) || 0;
  const ready = wo.prepSituation === 'ready';
  const sent = !!m.shipFactory || sentQty > 0;
  const producing = wo.cockpitStatus === 'in_production' || wo.cockpitStatus === 'closed' || wo.cockpitStatus === 'aborted';
  const finished = wo.cockpitStatus === 'closed' || wo.cockpitStatus === 'aborted';

  function tone(active, current) {
    if (finished && active) return 'done';
    if (active) return 'current';
    if (current) return 'current';
    return 'wait';
  }

  return [
    { key: 'order', label: '订单', extra: wo.orderNo, tone: 'done' },
    {
      key: 'prep',
      label: '备料',
      extra: wo.prepSituationLabel,
      tone: tone(ready, !ready),
    },
    {
      key: 'sent',
      label: '送厂',
      extra: sent ? `已送厂 ${sentQty || plan}` : undefined,
      tone: tone(sent, producing && !sent),
    },
    {
      key: 'factory',
      label: '生产',
      extra: producing ? wo.cockpitStatusLabel : '未下单',
      tone: tone(producing, wo.cockpitStatus === 'draft'),
    },
    {
      key: 'return',
      label: '贴回',
      extra: `${returned} / ${plan}`,
      tone: tone(plan > 0 && returned >= plan, returned > 0),
    },
  ];
}

export default function WorkOrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [wo, setWo] = useState(null);
  const [remarkDraft, setRemarkDraft] = useState('');
  const [shipForm] = Form.useForm();
  const [itemForm] = Form.useForm();
  const [itemOpen, setItemOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [progress, setProgress] = useState(null);
  const [assemblies, setAssemblies] = useState([]);
  const returnItemId = Form.useWatch('itemId', shipForm);
  const workspaceActive = useWorkspaceActive();
  const clearRemarkDraft=useLocalDraft({name:'production-remark',ready:!!wo,
    enabled:canEdit&&wo?.cockpitStatus!=='closed'&&wo?.cockpitStatus!=='aborted',serverRevision:documentRevision(wo),value:remarkDraft,apply:setRemarkDraft});
  useUnsavedChanges(canEdit && !!wo && remarkDraft !== (wo.remark || ''));
  useDraftGuard({ form: itemForm, ready: itemOpen, enabled: canEdit, resetKey: itemOpen });
  useDraftGuard({ form: shipForm, ready: returnOpen, enabled: canEdit, resetKey: returnOpen });

  useDataRefresh(['production'], (canApply) => load(canApply), { enabled: !!wo && !itemOpen && !returnOpen });

  async function load(canApply = () => true) {
    try {
      const [data, prog] = await Promise.all([
        fetchWorkOrder(id),
        fetchPurchaseProgress(id).catch(() => null),
      ]);
      if (!canApply()) return false;
      setWo(data);
      setRemarkDraft(data.remark || '');
      setProgress(prog);
    } catch (e) {
      message.error(e.message || '加载失败');
      return false;
    }
  }

  useEffect(() => {
    let alive=true;
    load(()=>alive);
    fetchProducts({ kind: 'board', page: 1, pageSize: 200 })
      .then((d) => setAssemblies(d.list || []))
      .catch(() => {});
    return ()=>{alive=false;};
  }, [id]);

  if (!wo) return null;
  const actions = wo.actions || {};
  const items = wo.items || [];
  const summary = wo.prepSummary || wo.match?.prepSummary || { total: 0, ready: 0, pending: 0, partial: 0, shortage: 0 };
  const prepList = wo.prepList;
  const factorySends = wo.factorySends || [];
  const materialOutbounds = wo.materialOutbounds || {};
  const outboundLines = materialOutbounds.list || [];
  const outboundSummary = materialOutbounds.summary || {};

  async function openPrepList() {
    try {
      if (!prepList) await generatePrepList(id);
      navigate(`/production/${id}/prep`);
    } catch (e) {
      message.error(e.message || '无法打开备料表');
    }
  }

  async function syncLatestBom() {
    try {
      const data = await resyncBomFromLatest(id);
      message.success('已从最新 BOM 同步到本生产单');
      await load();
      if (data?.needReconfirm || data?.demandChanges?.length) {
        message.info('备料需求已变，请打开备料表核对实际寄送');
      }
    } catch (e) {
      message.error(e.message || '同步失败');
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
        <Tag color={wo.prepSituation === 'ready' ? 'success' : 'processing'}>
          {wo.prepSituationLabel || '备料中'}
        </Tag>
      </Space>
      <Title level={3} style={{ marginTop: 0, marginBottom: 16 }}>
        {wo.productName || wo.productCode || wo.orderNo}
      </Title>

      {wo.reachedPlanReturn && wo.cockpitStatus === 'in_production' ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="该生产单已达到计划贴回数量，可以结单"
        />
      ) : null}
      {wo.overReturned ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="数量异常"
          description={`已贴回 ${wo.returnedQty} 超过需求 ${wo.planQty}`}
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
          <Col xs={12} sm={8} md={4}>
            <Statistic title="已送厂" value={wo.sentQty || 0} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="已贴回" value={wo.returnedQty || 0} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="待贴回" value={wo.pendingReturnQty || 0} />
          </Col>
          <Col xs={12} sm={8} md={5}>
            <Text type="secondary">交期</Text>
            <div>{wo.dueDate || '-'}</div>
          </Col>
          <Col xs={12} sm={8} md={7}>
            <Text type="secondary">外协厂</Text>
            <div>
              <Select
                size="small"
                disabled={!canEdit || wo.cockpitStatus === 'closed' || wo.cockpitStatus === 'aborted'}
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
        <div style={{ marginTop: 12 }}>
          <Text type="secondary">备注</Text>
          <Input.TextArea
            value={remarkDraft}
            disabled={!canEdit || wo.cockpitStatus === 'closed' || wo.cockpitStatus === 'aborted'}
            placeholder="订单备注，失焦后保存"
            autoSize={{ minRows: 2, maxRows: 4 }}
            style={{ marginTop: 4 }}
            onChange={(e) => setRemarkDraft(e.target.value)}
            onBlur={async () => {
              const next = remarkDraft.trim();
              if (next === (wo.remark || '')) return;
              try {
                const saved = await updateWorkOrder(id, { remark: next || null });
                setWo(saved);
                setRemarkDraft(saved.remark || '');
                clearRemarkDraft(saved.remark||'');
              } catch (e) {
                message.error(e.message || '备注保存失败');
              }
            }}
          />
        </div>
        {wo.customerProject ? (
          <div style={{ marginTop: 8 }}>
            <Text type="secondary">客户/需求方 {wo.customerProject}</Text>
            {wo.cockpitStatus === 'aborted' ? (
              <Text type="warning">　中止数量 {wo.abortQty || wo.pendingReturnQty || 0}</Text>
            ) : null}
          </div>
        ) : wo.cockpitStatus === 'aborted' ? (
          <div style={{ marginTop: 8 }}>
            <Text type="warning">中止数量 {wo.abortQty || wo.pendingReturnQty || 0}</Text>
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
          wo.cockpitStatus === 'closed' || wo.cockpitStatus === 'aborted' ? null : (
            <Button type="link" onClick={openPrepList}>
              {prepList ? (prepList.status === 'done' ? '打开补料' : '打开备料表') : '生成备料表'}
            </Button>
          )
        }
      >
        <Space wrap size="large">
          {prepList ? (
            <>
              <Tag color={prepList.status === 'done' ? 'success' : prepList.status === 'preparing' ? 'processing' : 'default'}>
                {prepList.statusLabel}
              </Tag>
              <Text>
                已配 {prepList.kitCheckedCount || 0}　不寄 {prepList.skipCount || 0}
              </Text>
            </>
          ) : (
            <Text type="secondary">尚未生成备料表。请打开备料页做库存锁定、采购缺料和确认寄送。</Text>
          )}
          {summary.shortage > 0 ? (
            <Text type="danger">缺料参考 {summary.shortage} 种（可用库存不足以覆盖剩余需求）</Text>
          ) : null}
          {prepList?.needReconfirm ? (
            <Text type="warning">BOM 需求已变化，请打开备料表重新确认实际寄送</Text>
          ) : null}
        </Space>
      </Card>

      <Collapse
        size="small"
        style={{ marginBottom: 16 }}
        items={[
          {
            key: 'purchase-progress',
            label: (
              <Space wrap size="middle">
                <span>采购进度</span>
                <Text type="secondary">
                  {(progress?.lines || []).length
                    ? `采购需求 ${(progress?.lines || []).length} 种　已采购 ${progress?.orderedCount || 0} 种　已到货 ${progress?.receivedCount || 0} 种`
                    : '还没有提交采购需求'}
                  {'　'}需要时展开查看
                </Text>
              </Space>
            ),
            children: (
              <Table
                rowKey={(r) => r.materialId || r.materialCode}
                size="small"
                pagination={false}
                sticky={false}
                dataSource={progress?.lines || []}
                locale={{ emptyText: '还没有提交采购需求。备料页「采购缺料」提交后会出现在这里。' }}
                columns={[
                  { title: '编码', dataIndex: 'materialCode', width: 110 },
                  { title: '型号', dataIndex: 'spec', ellipsis: true, render: (v) => v || '-' },
                  { title: '规格', dataIndex: 'package', width: 120, ellipsis: true, render: (v) => v || '-' },
                  {
                    title: '采购需求',
                    dataIndex: 'requestQty',
                    width: 90,
                    render: (v, r) => Number(v) || Number(r.requiredQty) || 0,
                  },
                  {
                    title: '已采购',
                    dataIndex: 'orderedQty',
                    width: 90,
                    render: (v) => Number(v) || 0,
                  },
                  {
                    title: '已到货',
                    dataIndex: 'receivedQty',
                    width: 90,
                    render: (v) => Number(v) || 0,
                  },
                  {
                    title: '到货',
                    dataIndex: 'arrived',
                    width: 80,
                    align: 'center',
                    render: (v, r) => (
                      <Checkbox
                        disabled={!canEdit || !r.materialId || wo.cockpitStatus === 'closed' || wo.cockpitStatus === 'aborted'}
                        checked={!!v}
                        onChange={async (e) => {
                          try {
                            await setPurchaseArrived(id, {
                              materialId: r.materialId,
                              arrived: e.target.checked,
                            });
                            setProgress((prev) => ({
                              ...prev,
                              lines: (prev?.lines || []).map((line) =>
                                line.materialId === r.materialId
                                  ? { ...line, arrived: e.target.checked }
                                  : line
                              ),
                            }));
                          } catch (err) {
                            message.error(err.message || '更新失败');
                          }
                        }}
                      />
                    ),
                  },
                ]}
              />
            ),
          },
        ]}
      />

      <Collapse
        size="small"
        style={{ marginBottom: 16 }}
        items={[
          {
            key: 'material-outbounds',
            label: (
              <Space wrap size="middle">
                <span>物料出库记录</span>
                <Text type="secondary">
                  首次备料 {outboundSummary.firstKitQty || 0}　补料 {outboundSummary.replenishQty || 0}　累计{' '}
                  {outboundSummary.totalQty || 0}
                  {'　'}需要时展开查看
                </Text>
              </Space>
            ),
            children: (
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                sticky={false}
                dataSource={outboundLines}
                locale={{ emptyText: '还没有出库。确认寄送工厂或确认补料后会出现在这里。' }}
                columns={[
                  {
                    title: '种类',
                    dataIndex: 'issueKindLabel',
                    width: 100,
                    render: (v) => v || '-',
                  },
                  {
                    title: '出库时间',
                    dataIndex: 'confirmedAt',
                    width: 160,
                    render: (v) => (v ? String(v).slice(0, 16) : '-'),
                  },
                  {
                    title: '出库单号',
                    dataIndex: 'outboundOrderNo',
                    width: 140,
                    render: (v, row) =>
                      v ? (
                        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate(`/outbounds/${row.outboundOrderId}`)}>
                          {v}
                        </Button>
                      ) : (
                        '-'
                      ),
                  },
                  { title: '物料编码', dataIndex: 'materialCode', width: 120 },
                  { title: '型号', dataIndex: 'spec', ellipsis: true, width: 140, render: (v) => v || '-' },
                  { title: '数量', dataIndex: 'quantity', width: 90 },
                ]}
              />
            ),
          },
        ]}
      />

      {factorySends.length ? (
        <Collapse
          size="small"
          style={{ marginBottom: 16 }}
          items={[
            {
              key: 'factory-sends',
              label: (
                <Space wrap size="middle">
                  <span>送厂资料</span>
                  <Text type="secondary">
                    {factorySends
                      .map((send) => {
                        const express = send.expressNo || wo.milestones?.shipExpressNo;
                        return [
                          send.sendDate,
                          send.smtFactory || wo.smtFactory,
                          express ? `快递 ${express}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ');
                      })
                      .join('；')}
                    {'　'}需要时展开查看
                  </Text>
                </Space>
              ),
              children: factorySends.map((send) => (
                <div key={send.id} style={{ marginBottom: factorySends.length > 1 ? 16 : 0 }}>
                  <Space wrap size="large" style={{ marginBottom: 8 }}>
                    <Text>送厂日期 {send.sendDate || '-'}</Text>
                    <Text>外协厂 {send.smtFactory || wo.smtFactory || '-'}</Text>
                    <Text>快递单号 {send.expressNo || wo.milestones?.shipExpressNo || '-'}</Text>
                    {send.createdByName ? <Text type="secondary">确认人 {send.createdByName}</Text> : null}
                    {send.outboundOrderNo ? (
                      <Button
                        type="link"
                        size="small"
                        style={{ padding: 0 }}
                        onClick={() => navigate(`/outbounds/${send.outboundOrderId}`)}
                      >
                        出库 {send.outboundOrderNo}
                      </Button>
                    ) : null}
                    {send.issueKindLabel ? <Tag>{send.issueKindLabel}</Tag> : null}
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
                            {s.assemblyName || '单板'} 需要 {s.bomQty}
                          </div>
                        )),
                    }}
                    columns={[
                      { title: '物料编码', dataIndex: 'materialCode', width: 120 },
                      { title: '型号', dataIndex: 'spec', ellipsis: true, width: 140, render: (v) => v || '-' },
                      { title: '规格', dataIndex: 'package', ellipsis: true, width: 110, render: (v) => v || '-' },
                      { title: 'BOM需求', dataIndex: 'bomQty', width: 90 },
                      { title: '实际寄送', dataIndex: 'actualQty', width: 90 },
                      { title: '品牌', dataIndex: 'brand', width: 100, ellipsis: true, render: (v) => v || '-' },
                      { title: '备注', dataIndex: 'remark', render: (v) => v || '-' },
                    ]}
                  />
                </div>
              )),
            },
          ]}
        />
      ) : null}

      <Card
        title="单板明细"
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
              新增单板
            </Button>
          ) : null
        }
      >
        {!items.length ? (
          <Text type="secondary">单板订单会自动带一行。项目订单在建单时勾选要生产的单板。</Text>
        ) : (
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={items}
            columns={[
              { title: '名称', dataIndex: 'name' },
              { title: '单板编码', dataIndex: 'assemblyCode', width: 120, render: (v) => v || '-' },
              { title: 'BOM', width: 160, render: (_, r) => r.bomName || '-' },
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
            { title: '单板', dataIndex: 'itemName', width: 120, render: (v) => v || '整单' },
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

      {canEdit ? (
        <Space wrap style={{ marginBottom: 24 }}>
          {canEdit && wo.cockpitStatus !== 'closed' && wo.cockpitStatus !== 'aborted' ? (
            <Button type="primary" onClick={openPrepList}>
              {prepList ? (prepList.status === 'done' ? '打开补料' : '打开备料表') : '生成备料表'}
            </Button>
          ) : null}
          {canEdit &&
          wo.cockpitStatus !== 'closed' &&
          wo.cockpitStatus !== 'aborted' &&
          prepList?.status !== 'done' ? (
            <Popconfirm
              title="从最新 BOM 同步到本生产单？"
              description="会重建本单物料需求。已填的实际寄送数量和备注会保留，请同步后打开备料表核对。"
              onConfirm={syncLatestBom}
              okText="同步"
            >
              <Button>从最新 BOM 同步</Button>
            </Popconfirm>
          ) : null}
          {actions.canStart ? (
            <Button onClick={() => run(() => startProduction(id), '已开始生产')}>
              开始生产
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
          {actions.canClose ? (
            <Popconfirm
              title="确认结单？结单后不再登记贴回。"
              onConfirm={() => run(() => closeWorkOrder(id), '已结单')}
            >
              <Button type="primary">结单</Button>
            </Popconfirm>
          ) : null}
          {actions.canAbort ? (
            <Popconfirm
              title="确认中止？历史备料和贴回都会保留，未贴回数量记为中止。"
              onConfirm={() => run(() => abortWorkOrder(id), '已中止')}
            >
              <Button danger>中止</Button>
            </Popconfirm>
          ) : null}
          {wo.cockpitStatus === 'closed' ? <Text type="secondary">已结单，仅查看记录</Text> : null}
          {wo.cockpitStatus === 'aborted' ? <Text type="secondary">已中止，仅查看记录</Text> : null}
        </Space>
      ) : null}

      <Modal
        title="新增单板"
        open={itemOpen && workspaceActive}
        onCancel={() => setItemOpen(false)}
        onOk={async () => {
          const values = await itemForm.validateFields();
          const ok = await run(() => addWorkOrderItem(id, values), '单板已添加');
          if (!ok) return Promise.reject();
          setItemOpen(false);
        }}
        destroyOnHidden
      >
         <Form name={`production-item-${id}`} form={itemForm} layout="vertical">
          <Form.Item name="assemblyId" label="单板 / 半成品" rules={[{ required: true, message: '请选择' }]}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="选择档案"
              options={assemblies.map((a) => ({
                value: a.id,
                label: `[${a.kind === 'semi' ? '半成品' : '单板'}] ${a.productCode} ${a.productName}`,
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
        title="新增贴回"
        open={returnOpen && workspaceActive}
        onCancel={() => setReturnOpen(false)}
        onOk={async () => {
          const values = await shipForm.validateFields();
          try {
            const next = await addShipment(id, {
              ...values,
              shipDate: values.shipDate ? values.shipDate.format('YYYY-MM-DD') : undefined,
            });
            setWo(next);
            message.success(
              next.reachedPlanReturn
                ? '已登记贴回。该生产单已达到计划贴回数量，可以结单'
                : '已登记贴回'
            );
            setReturnOpen(false);
          } catch (e) {
            message.error(e.message || '操作失败');
            return Promise.reject();
          }
        }}
        destroyOnHidden
      >
         <Form name={`production-return-${id}`} form={shipForm} layout="vertical">
          <Form.Item name="shipDate" label="日期" rules={[{ required: true }]}>
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="quantity" label="数量" rules={[{ required: true }]}>
            <InputNumber
              min={1}
              max={
                items.find((it) => it.id === returnItemId)?.pendingReturnQty ||
                (items.length ? undefined : wo.pendingReturnQty || undefined)
              }
              style={{ width: '100%' }}
            />
          </Form.Item>
          {items.length ? (
            <Form.Item name="itemId" label="单板" rules={[{ required: true, message: '请选择单板' }]}>
              <Select
                placeholder="选择本次贴回的单板"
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
    </div>
  );
}
