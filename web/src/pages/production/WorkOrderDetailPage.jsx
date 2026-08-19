import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  Checkbox,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import dayjs from 'dayjs';
import Table from '../../components/StickyTable';
import { useNavigate, useParams } from 'react-router-dom';
import {
  addShipment,
  closeWorkOrder,
  createKit,
  fetchWorkOrder,
  purchaseFromShortage,
  startProduction,
  stockShipment,
  updateMilestones,
} from '../../api/workOrders';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

export default function WorkOrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [wo, setWo] = useState(null);
  const [shipForm] = Form.useForm();
  const [closeForm] = Form.useForm();

  async function load() {
    try {
      setWo(await fetchWorkOrder(id));
    } catch (e) {
      message.error(e.message || '加载失败');
    }
  }

  useEffect(() => {
    load();
  }, [id]);

  if (!wo) return null;
  const m = wo.milestones || {};

  async function toggleMilestone(patch) {
    try {
      setWo(await updateMilestones(id, patch));
      message.success('节点已更新');
    } catch (e) {
      message.error(e.message);
    }
  }

  return (
    <div>
      <Space style={{ marginBottom: 12 }} wrap>
        <Button onClick={() => navigate('/production')}>返回列表</Button>
        <Title level={3} style={{ margin: 0 }}>
          {wo.orderNo}
        </Title>
        <Tag>{wo.statusLabel}</Tag>
        <Tag color={wo.materialReady === '料齐' ? 'green' : 'gold'}>{wo.materialReady || '-'}</Tag>
      </Space>

      <Card size="small" style={{ marginBottom: 16 }}>
        <Text>
          产品：{wo.productCode} {wo.productName}　计划：{wo.planQty}　已贴回：{wo.shippedQty || 0}
          　BOM：{wo.bomName || '-'} / {wo.bomVersion || '-'}　交期：{wo.dueDate || '-'}
        </Text>
      </Card>

      <Card title="流程节点" size="small" style={{ marginBottom: 16 }}>
        <Space direction="vertical" style={{ width: '100%' }}>
          <Checkbox
            disabled={!canEdit || wo.status === 'closed'}
            checked={m.prepDone}
            onChange={(e) => toggleMilestone({ prepDone: e.target.checked })}
          >
            1. 仓库备料完成 {m.prepAt ? `（${m.prepAt}）` : ''}
          </Checkbox>
          <Space>
            <Checkbox
              disabled={!canEdit || wo.status === 'closed'}
              checked={m.shipFactory}
              onChange={(e) => toggleMilestone({ shipFactory: e.target.checked })}
            >
              2. 寄送工厂
            </Checkbox>
            <Input
              disabled={!canEdit}
              placeholder="快递单号"
              style={{ width: 200 }}
              defaultValue={m.shipExpressNo || ''}
              onBlur={(e) => {
                if (e.target.value !== (m.shipExpressNo || '')) {
                  toggleMilestone({ shipExpressNo: e.target.value, shipFactory: true });
                }
              }}
            />
          </Space>
          <Checkbox
            disabled={!canEdit || wo.status === 'closed'}
            checked={m.factoryRecv}
            onChange={(e) => toggleMilestone({ factoryRecv: e.target.checked })}
          >
            3. 工厂确认收货 {m.factoryRecvAt ? `（${m.factoryRecvAt}）` : ''}
          </Checkbox>
          <Checkbox
            disabled={!canEdit || wo.status === 'closed'}
            checked={m.factoryReady}
            onChange={(e) => toggleMilestone({ factoryReady: e.target.checked })}
          >
            4. 工厂齐料（可开工） {m.factoryReadyAt ? `（${m.factoryReadyAt}）` : ''}
          </Checkbox>
          {canEdit && wo.status !== 'closed' && wo.status !== 'in_production' ? (
            <Button
              type="primary"
              onClick={async () => {
                try {
                  setWo(await startProduction(id));
                  message.success('已进入生产中');
                } catch (e) {
                  message.error(e.message);
                }
              }}
            >
              进入生产中
            </Button>
          ) : null}
        </Space>
      </Card>

      <Card
        title="库存匹配（BOM 零件 + 产品关联 PCB）"
        size="small"
        style={{ marginBottom: 16 }}
        extra={
          canEdit && wo.status !== 'closed' ? (
            <Space>
              <Button
                onClick={async () => {
                  try {
                    const kit = await createKit(id);
                    message.success(`配料单 ${kit.orderNo}`);
                    navigate(`/kits/${kit.id}`);
                  } catch (e) {
                    message.error(e.message);
                  }
                }}
              >
                生成配料单
              </Button>
              <Button
                onClick={async () => {
                  try {
                    const po = await purchaseFromShortage(id);
                    message.success(`采购单 ${po.orderNo}`);
                    navigate(`/purchases/${po.id}`);
                  } catch (e) {
                    message.error(e.message);
                  }
                }}
              >
                生成缺料采购
              </Button>
            </Space>
          ) : null
        }
      >
        <Table
          rowKey="id"
          size="small"
          dataSource={wo.match?.lines || []}
          pagination={false}
          scroll={{ x: 900 }}
          columns={[
            { title: '料号', dataIndex: 'materialCode', width: 120, render: (v, r) => (
              <Space size={4}>
                <span>{v || '-'}</span>
                {r.isPcb ? <Tag color="blue">PCB</Tag> : null}
              </Space>
            ) },
            { title: '型号', dataIndex: 'spec', width: 160, ellipsis: true, render: (v) => v || '-' },
            { title: '规格', dataIndex: 'package', width: 100, ellipsis: true, render: (v) => v || '-' },
            { title: '单机用量', dataIndex: 'qtyPer', width: 90 },
            { title: '需求', dataIndex: 'requiredQty', width: 90 },
            { title: '库存', dataIndex: 'stockQty', width: 90 },
            { title: '可配', dataIndex: 'availableQty', width: 90 },
            {
              title: '缺料',
              dataIndex: 'shortageQty',
              width: 90,
              render: (v, r) =>
                r.unmatched ? <Tag color="gold">待建档</Tag> : v > 0 ? <Tag color="red">{v}</Tag> : 0,
            },
          ]}
        />
      </Card>

      <Card title="贴回批次" size="small" style={{ marginBottom: 16 }}>
        {canEdit && wo.status !== 'closed' ? (
          <Form
            form={shipForm}
            layout="inline"
            style={{ marginBottom: 12 }}
            onFinish={async (values) => {
              try {
                setWo(
                  await addShipment(id, {
                    ...values,
                    shipDate: values.shipDate
                      ? values.shipDate.format('YYYY-MM-DD')
                      : undefined,
                  })
                );
                shipForm.resetFields();
                message.success('已登记贴回');
              } catch (e) {
                message.error(e.message);
              }
            }}
          >
            <Form.Item name="shipDate" label="日期" initialValue={dayjs()}>
              <DatePicker />
            </Form.Item>
            <Form.Item name="quantity" label="数量" rules={[{ required: true }]}>
              <InputNumber min={1} />
            </Form.Item>
            <Form.Item name="expressNo" label="快递/送货单">
              <Input />
            </Form.Item>
            <Form.Item name="remark" label="备注">
              <Input />
            </Form.Item>
            <Button type="primary" htmlType="submit">
              登记贴回
            </Button>
          </Form>
        ) : null}
        <Table
          rowKey="id"
          size="small"
          dataSource={wo.shipments || []}
          pagination={false}
          columns={[
            { title: '日期', dataIndex: 'shipDate' },
            { title: '数量', dataIndex: 'quantity' },
            { title: '单号', dataIndex: 'expressNo' },
            {
              title: '入库',
              dataIndex: 'stocked',
              render: (v, row) =>
                v ? (
                  <Tag color="green">已入库</Tag>
                ) : canEdit ? (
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
            { title: '备注', dataIndex: 'remark' },
          ]}
        />
      </Card>

      {canEdit && wo.status !== 'closed' ? (
        <Card title="结单" size="small">
          <Form
            form={closeForm}
            layout="inline"
            onFinish={async (values) => {
              try {
                setWo(await closeWorkOrder(id, values));
                message.success('已结单');
              } catch (e) {
                message.error(e.message);
              }
            }}
          >
            <Form.Item name="stopShip" valuePropName="checked">
              <Checkbox>不再出货（未出满时必选）</Checkbox>
            </Form.Item>
            <Form.Item name="stopShipReason">
              <Input placeholder="未出满原因" style={{ width: 240 }} />
            </Form.Item>
            <Button danger htmlType="submit">
              确认结单
            </Button>
          </Form>
        </Card>
      ) : null}
    </div>
  );
}
