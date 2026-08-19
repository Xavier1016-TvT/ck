import { useEffect, useState } from 'react';
import { Button, Card, Form, Input, Space, Tag, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { useNavigate, useParams } from 'react-router-dom';
import {
  fetchPurchase,
  receivePurchase,
  setPurchaseStatus,
  updatePurchase,
} from '../../api/purchases';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

export default function PurchaseDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [po, setPo] = useState(null);
  const [form] = Form.useForm();

  async function load() {
    try {
      const data = await fetchPurchase(id);
      setPo(data);
      form.setFieldsValue({
        supplierName: data.supplierName,
        orderDate: data.orderDate,
        expectDate: data.expectDate,
        remark: data.remark,
      });
    } catch (e) {
      message.error(e.message || '加载失败');
    }
  }

  useEffect(() => {
    load();
  }, [id]);

  if (!po) return null;

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Button onClick={() => navigate('/purchases')}>返回列表</Button>
        <Title level={3} style={{ margin: 0 }}>
          {po.orderNo}
        </Title>
        <Tag>{po.statusLabel}</Tag>
      </Space>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Text>
          来源：{po.sourceType === 'shortage' ? '缺料' : '手工'}　生产单：
          {po.workOrderNo || '-'}　入库单ID：{po.inboundOrderId || '-'}
        </Text>
        {canEdit && po.status !== 'done' ? (
          <Form
            form={form}
            layout="inline"
            style={{ marginTop: 12 }}
            onFinish={async (values) => {
              try {
                setPo(await updatePurchase(id, values));
                message.success('已保存');
              } catch (e) {
                message.error(e.message);
              }
            }}
          >
            <Form.Item name="supplierName" label="供应商">
              <Input />
            </Form.Item>
            <Form.Item name="orderDate" label="下单日">
              <Input placeholder="YYYY-MM-DD" />
            </Form.Item>
            <Form.Item name="expectDate" label="预计交期">
              <Input placeholder="YYYY-MM-DD" />
            </Form.Item>
            <Form.Item name="remark" label="备注">
              <Input />
            </Form.Item>
            <Button htmlType="submit">保存</Button>
          </Form>
        ) : null}
        {canEdit && po.status === 'pending' ? (
          <div style={{ marginTop: 12 }}>
            <Button
              type="primary"
              onClick={async () => {
                try {
                  setPo(await setPurchaseStatus(id, 'ordering'));
                  message.success('已转采购中（同步采购待入库）');
                } catch (e) {
                  message.error(e.message);
                }
              }}
            >
              开始采购
            </Button>
          </div>
        ) : null}
        {canEdit && po.status === 'ordering' ? (
          <div style={{ marginTop: 12 }}>
            <Button
              type="primary"
              onClick={async () => {
                try {
                  setPo(await receivePurchase(id));
                  message.success('已收货并入库');
                } catch (e) {
                  message.error(e.message);
                }
              }}
            >
              确认收货入库
            </Button>
          </div>
        ) : null}
      </Card>
      <Table
        rowKey="id"
        dataSource={po.items || []}
        pagination={false}
        columns={[
          { title: '料号', dataIndex: 'materialCode' },
          { title: '名称', dataIndex: 'materialName' },
          { title: '规格', dataIndex: 'spec' },
          { title: '数量', dataIndex: 'quantity' },
          { title: '单价', dataIndex: 'unitPrice' },
          { title: '备注', dataIndex: 'remark' },
        ]}
      />
    </div>
  );
}
