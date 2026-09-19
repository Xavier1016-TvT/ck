import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useEffect, useMemo, useState } from 'react';
import { Button, DatePicker, InputNumber, Space, Typography, message } from 'antd';
import dayjs from 'dayjs';
import Table from '../../components/StickyTable';
import { useNavigate } from 'react-router-dom';
import { batchAddShipments, fetchWorkOrders } from '../../api/workOrders';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

function qtyKey(workOrderId, itemId) {
  return `${workOrderId}:${itemId || 0}`;
}

export default function BatchReturnPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [list, setList] = useState([]);
  const [qtyMap, setQtyMap] = useState({});
  const [shipDate, setShipDate] = useState(() => dayjs());

  useDataRefresh(['production'], (canApply) => load(canApply), { enabled: !saving && !Object.values(qtyMap).some((qty) => Number(qty) > 0) });

  async function load(canApply = () => true) {
    setLoading(true);
    try {
      const data = await fetchWorkOrders({
        status: 'in_production',
        pendingReturn: 1,
        includeItems: 1,
        page: 1,
        pageSize: 100,
        sort: 'due_date',
        order: 'asc',
      });
      if (!canApply()) return false;
      setList(data.list || []);
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const filled = useMemo(() => {
    const rows = [];
    for (const wo of list) {
      const items = wo.items || [];
      if (items.length) {
        for (const item of items) {
          const quantity = Number(qtyMap[qtyKey(wo.id, item.id)]);
          if (Number.isFinite(quantity) && quantity > 0) {
            rows.push({
              workOrderId: wo.id,
              itemId: item.id,
              quantity,
              orderNo: wo.orderNo,
            });
          }
        }
      } else {
        const quantity = Number(qtyMap[qtyKey(wo.id, 0)]);
        if (Number.isFinite(quantity) && quantity > 0) {
          rows.push({ workOrderId: wo.id, quantity, orderNo: wo.orderNo });
        }
      }
    }
    return rows;
  }, [list, qtyMap]);

  async function submit() {
    if (!filled.length) {
      message.warning('请点开生产单，至少填写一块单板的本次贴回数量');
      return;
    }
    setSaving(true);
    try {
      const data = await batchAddShipments({
        shipDate: shipDate ? shipDate.format('YYYY-MM-DD') : undefined,
        items: filled.map((r) => ({
          workOrderId: r.workOrderId,
          itemId: r.itemId,
          quantity: r.quantity,
        })),
      });
      const closable = (data.list || []).filter((r) => r.reachedPlanReturn);
      if (closable.length) {
        message.success(
          `已登记贴回。${closable.map((r) => r.orderNo).join('、')} 已达到计划贴回数量，可以结单`
        );
      } else {
        message.success('已登记贴回');
      }
      setQtyMap({});
      await load();
    } catch (e) {
      message.error(e.message || '提交失败');
    } finally {
      setSaving(false);
    }
  }

  function qtyInput(max, key) {
    return (
      <InputNumber
        min={0}
        max={max}
        value={qtyMap[key]}
        onChange={(v) => setQtyMap((prev) => ({ ...prev, [key]: v }))}
        onClick={(e) => e.stopPropagation()}
        style={{ width: '100%' }}
      />
    );
  }

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Button onClick={() => navigate('/dashboard')}>返回看板</Button>
        <Title level={3} style={{ margin: 0 }}>
          批量贴回
        </Title>
      </Space>
      <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
        点开生产单，按单板填写本次回来的数量。尾数可以各填各的。未下单的不会出现。达到计划数量后需要到订单里手动结单。
      </Text>
      <Space wrap style={{ marginBottom: 16 }}>
        <span>
          贴回日期{' '}
          <DatePicker value={shipDate} onChange={setShipDate} allowClear={false} />
        </span>
        {canEdit ? (
          <Button type="primary" loading={saving} onClick={submit}>
            提交贴回
          </Button>
        ) : null}
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={list}
        pagination={false}
        expandable={{
          rowExpandable: (r) => (r.items || []).length > 0,
          expandedRowRender: (wo) => (
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              sticky={false}
              dataSource={wo.items || []}
              columns={[
                { title: '单板', dataIndex: 'name' },
                { title: '编码', dataIndex: 'assemblyCode', width: 140, render: (v) => v || '-' },
                { title: '需求', dataIndex: 'planQty', width: 80 },
                { title: '已贴回', dataIndex: 'returnedQty', width: 80 },
                { title: '待贴回', dataIndex: 'pendingReturnQty', width: 80 },
                {
                  title: '本次贴回',
                  width: 140,
                  render: (_, item) =>
                    canEdit ? qtyInput(item.pendingReturnQty, qtyKey(wo.id, item.id)) : item.pendingReturnQty,
                },
              ]}
            />
          ),
        }}
        columns={[
          { title: '生产单', dataIndex: 'orderNo', width: 150 },
          {
            title: '产品',
            render: (_, r) => r.productName || r.productCode || '-',
          },
          {
            title: '单板',
            width: 180,
            ellipsis: true,
            render: (_, r) =>
              (r.items || []).length
                ? r.items.map((it) => it.name).filter(Boolean).join('、')
                : '点开后按单板填写',
          },
          { title: '需求', dataIndex: 'planQty', width: 80 },
          { title: '已贴回', dataIndex: 'returnedQty', width: 80 },
          { title: '待贴回', dataIndex: 'pendingReturnQty', width: 80 },
          {
            title: '本次贴回',
            width: 140,
            render: (_, r) =>
              (r.items || []).length ? (
                <Text type="secondary">点开按单板填</Text>
              ) : canEdit ? (
                qtyInput(r.pendingReturnQty, qtyKey(r.id, 0))
              ) : (
                r.pendingReturnQty
              ),
          },
        ]}
      />
    </div>
  );
}
