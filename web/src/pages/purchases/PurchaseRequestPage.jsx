import { useUnsavedChanges } from '../../workspace/WorkspaceContext';
import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  Collapse,
  Input,
  InputNumber,
  Select,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import Table from '../../components/StickyTable';
import { useNavigate, useParams } from 'react-router-dom';
import {
  closePurchaseRequest,
  createPurchase,
  fetchPurchaseRequest,
  fetchPurchases,
} from '../../api/purchases';
import { openPurchaseQtyConfirm } from '../../components/OperationConfirmModal';
import { fetchSuppliers } from '../../api/suppliers';
import { useAuth } from '../../auth/AuthContext';
import { formatAmount, lineAmount } from '../../utils/purchase';

const { Title, Text } = Typography;

const PO_COLOR = {
  pending: 'default',
  ordering: 'processing',
  partial: 'warning',
  done: 'success',
  cancelled: 'default',
};

function todayText() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
}

function requestItemColumns({ canEdit, open, setItems }) {
  return [
    { title: '产品编码', dataIndex: 'materialCode', width: 120 },
    { title: '产品名称', dataIndex: 'materialName', ellipsis: true, render: (v) => v || '-' },
    { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true, render: (v) => v || '-' },
    { title: '规格', dataIndex: 'package', width: 110, ellipsis: true, render: (v) => v || '-' },
    { title: '采购需求', dataIndex: 'qty', width: 90 },
    {
      title: '需求备注',
      dataIndex: 'remark',
      width: 140,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '本次采购数量',
      dataIndex: 'quantity',
      width: 120,
      render: (v, r) =>
        canEdit && open ? (
          <InputNumber
            min={0}
            size="small"
            value={v}
            style={{ width: '100%' }}
            onChange={(n) =>
              setItems((prev) =>
                prev.map((it) => (it.materialId === r.materialId ? { ...it, quantity: n } : it))
              )
            }
          />
        ) : (
          v ?? '-'
        ),
    },
    {
      title: '采购单价',
      dataIndex: 'unitPrice',
      width: 110,
      render: (v, r) =>
        canEdit && open ? (
          <InputNumber
            min={0}
            size="small"
            value={v}
            style={{ width: '100%' }}
            onChange={(n) =>
              setItems((prev) =>
                prev.map((it) => (it.materialId === r.materialId ? { ...it, unitPrice: n } : it))
              )
            }
          />
        ) : (
          formatAmount(v)
        ),
    },
    {
      title: '备注',
      dataIndex: 'lineRemark',
      width: 160,
      render: (v, r) =>
        canEdit && open ? (
          <Input
            size="small"
            placeholder="品牌/型号"
            value={v || ''}
            onChange={(e) =>
              setItems((prev) =>
                prev.map((it) =>
                  it.materialId === r.materialId ? { ...it, lineRemark: e.target.value } : it
                )
              )
            }
          />
        ) : (
          v || '-'
        ),
    },
  ];
}

function toDraftItems(items) {
  return (items || []).map((it) => {
    const opened = !!it.opened;
    return {
      ...it,
      selected: !opened,
      quantity: Number(it.qty) || undefined,
      unitPrice: undefined,
      lineRemark: it.remark || '',
    };
  });
}

export default function PurchaseRequestPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [loading, setLoading] = useState(true);
  const [req, setReq] = useState(null);
  const [orders, setOrders] = useState([]);
  const [items, setItems] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [supplierId, setSupplierId] = useState();
  const [supplierName, setSupplierName] = useState('');
  const [orderDate, setOrderDate] = useState(todayText());
  const [expectDate, setExpectDate] = useState('');
  const [headerRemark, setHeaderRemark] = useState('');
  const [shipDest, setShipDest] = useState('warehouse');
  const [factoryName, setFactoryName] = useState('');
  const [saving, setSaving] = useState(false);

  const [draftBaseline, setDraftBaseline] = useState(null);
  const snapshot = (rows = items, destination = shipDest, factory = factoryName) => JSON.stringify({
    rows, supplierId, supplierName, orderDate, expectDate, headerRemark, destination, factory,
  });
  useUnsavedChanges(canEdit && !!req && draftBaseline !== null && draftBaseline !== snapshot());
  useDataRefresh(['purchases'], (canApply) => load(canApply), { enabled: !!req && !saving });

  async function load(canApply = () => true) {
    setLoading(true);
    try {
      const [detail, poList, supplierList] = await Promise.all([
        fetchPurchaseRequest(id),
        fetchPurchases({ requestId: id, page: 1, pageSize: 100 }).catch(() => ({ list: [] })),
        fetchSuppliers({ activeOnly: 1 }).catch(() => ({ list: [] })),
      ]);
      if (!canApply()) return false;
      setReq(detail);
      setOrders(poList.list || []);
      setItems(toDraftItems(detail.items || []));
      setSuppliers(supplierList.list || []);
      setShipDest('warehouse');
      setFactoryName(detail.smtFactory || '');
      setDraftBaseline(snapshot(toDraftItems(detail.items || []), 'warehouse', detail.smtFactory || ''));
    } catch (e) {
      message.error(e.message || '加载采购需求失败');
      return false;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [id]);

  async function submitCreate() {
    const selected = items
      .filter((it) => it.selected && it.materialId && Number(it.quantity) > 0)
      .map((it) => ({ ...it }));
    if (!selected.length) {
      message.error('请勾选物料并填写本次采购数量');
      return;
    }
    if (!supplierId && !String(supplierName || '').trim()) {
      message.error('请选择供应商');
      return;
    }
    for (const it of selected) {
      const shortage = Number(it.remainingQty ?? it.qty) || 0;
      const ok = await openPurchaseQtyConfirm({
        materialCode: it.materialCode,
        shortageQty: shortage,
        purchaseQty: it.quantity,
      });
      if (!ok) return;
    }
    try {
      setSaving(true);
      const po = await createPurchase({
        supplierId,
        supplierName: supplierName || undefined,
        orderDate: orderDate || undefined,
        expectDate: expectDate || undefined,
        remark: headerRemark || undefined,
        shipTo: shipDest === 'factory' ? factoryName.trim() || '外协厂' : undefined,
        workOrderId: req.workOrderId,
        requestId: req.id,
        sourceKind: 'production',
        items: selected.map((it) => ({
          materialId: it.materialId,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          remark: it.lineRemark || undefined,
        })),
      });
      message.success(`已建立采购单 ${po.orderNo}，请到详情确认采购。已开单物料会从需求里拿掉。`);
      await load();
    } catch (e) {
      message.error(e.message || '创建失败');
    } finally {
      setSaving(false);
    }
  }

  if (!req) {
    return (
      <div>
        <Button onClick={() => navigate('/purchases')}>返回列表</Button>
        {loading ? null : <Text type="secondary">　采购需求不存在或加载失败</Text>}
      </div>
    );
  }

  const open = req?.status === 'open';
  const openItems = items.filter((it) => !it.opened);
  const openedItems = items.filter((it) => it.opened);
  const selectedTotal = items
    .filter((it) => it.selected)
    .map((it) => lineAmount(it.quantity, it.unitPrice))
    .filter((v) => v != null)
    .reduce((s, v) => s + v, 0);

  return (
    <div>
      <Space style={{ marginBottom: 12 }} wrap>
        <Button onClick={() => navigate('/purchases')}>返回列表</Button>
        <Title level={3} style={{ margin: 0 }}>
          {req?.requestNo || '采购需求'}
        </Title>
        {req ? <Tag>{req.statusLabel}</Tag> : null}
      </Space>

      <Card size="small" style={{ marginBottom: 16 }} loading={loading && !req}>
        <Space wrap size="large">
          <Text>
            生产单{' '}
            {req?.workOrderNo ? (
              <Button
                type="link"
                size="small"
                style={{ padding: 0 }}
                onClick={() => navigate(`/production/${req.workOrderId}`)}
              >
                {req.workOrderNo}
              </Button>
            ) : (
              '-'
            )}
          </Text>
          <Text>产品 {req?.productName || '-'}</Text>
          <Text>提交时间 {req?.createdAt ? String(req.createdAt).slice(0, 16) : '-'}</Text>
          {req?.remark ? <Text>需求备注 {req.remark}</Text> : null}
        </Space>
        <div style={{ marginTop: 8 }}>
          <Text type="secondary">
            一张采购单只能属于一个供应商。可按品牌、包装或交期分多次开单，不必一次买完。
          </Text>
        </div>
        {canEdit && open ? (
          <div style={{ marginTop: 12 }}>
            <Button
              onClick={async () => {
                try {
                  await closePurchaseRequest(id);
                  message.success('已标记处理');
                  await load();
                } catch (e) {
                  message.error(e.message || '操作失败');
                }
              }}
            >
              标记已处理
            </Button>
          </div>
        ) : null}
      </Card>

      <Card title="已开采购单" size="small" style={{ marginBottom: 16 }}>
        {orders.length ? (
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={orders}
            columns={[
              {
                title: '采购单号',
                dataIndex: 'orderNo',
                width: 140,
                render: (v, r) => (
                  <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate(`/purchases/${r.id}`)}>
                    {v}
                  </Button>
                ),
              },
              { title: '供应商', dataIndex: 'supplierName', render: (v) => v || '-' },
              { title: '发往', dataIndex: 'shipToLabel', width: 120, render: (v, r) => v || (r.shipTo ? r.shipTo : '公司仓库') },
              { title: '下单日期', dataIndex: 'orderDate', width: 120, render: (v) => v || '-' },
              { title: '预计交期', dataIndex: 'expectDate', width: 120, render: (v) => v || '-' },
              {
                title: '当前状态',
                dataIndex: 'statusLabel',
                width: 100,
                render: (t, r) => <Tag color={PO_COLOR[r.displayStatus || r.status]}>{t}</Tag>,
              },
              { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v || '-' },
            ]}
          />
        ) : (
          <Text type="secondary">还没有根据这份需求开过采购单。</Text>
        )}
      </Card>

      <Card title="建立采购单" size="small">
        <Text type="secondary">
          赶时间可直发外协厂，发往可不填（默认公司仓库）。已开过采购单的物料会从下面列表消失，避免重复采购；真要再买一次，用最底下「再采」。
        </Text>
        <Space wrap style={{ margin: '12px 0' }}>
          <Select
            showSearch
            allowClear
            placeholder="供应商"
            style={{ width: 220 }}
            value={supplierId}
            optionFilterProp="label"
            disabled={!canEdit || !open}
            onChange={(v) => {
              setSupplierId(v);
              const s = suppliers.find((x) => x.id === v);
              setSupplierName(s?.name || '');
            }}
            options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
          />
          <Input
            style={{ width: 180 }}
            placeholder="或填写供应商名称"
            value={supplierId ? '' : supplierName}
            disabled={!canEdit || !open || !!supplierId}
            onChange={(e) => setSupplierName(e.target.value)}
          />
          <Select
            style={{ width: 140 }}
            value={shipDest}
            disabled={!canEdit || !open}
            onChange={setShipDest}
            options={[
              { value: 'warehouse', label: '发往公司仓库' },
              { value: 'factory', label: '发往外协厂' },
            ]}
          />
          {shipDest === 'factory' ? (
            <Input
              style={{ width: 180 }}
              placeholder={req.smtFactory ? `外协厂 ${req.smtFactory}` : '外协厂名称'}
              value={factoryName}
              disabled={!canEdit || !open}
              onChange={(e) => setFactoryName(e.target.value)}
            />
          ) : null}
          <Input
            style={{ width: 160 }}
            placeholder="下单日期 YYYY-MM-DD"
            value={orderDate}
            disabled={!canEdit || !open}
            onChange={(e) => setOrderDate(e.target.value)}
          />
          <Input
            style={{ width: 160 }}
            placeholder="预计交期 YYYY-MM-DD"
            value={expectDate}
            disabled={!canEdit || !open}
            onChange={(e) => setExpectDate(e.target.value)}
          />
          <Input
            style={{ width: 220 }}
            placeholder="整单备注"
            value={headerRemark}
            disabled={!canEdit || !open}
            onChange={(e) => setHeaderRemark(e.target.value)}
          />
          {canEdit && open ? (
            <Button type="primary" loading={saving} onClick={submitCreate}>
              建立采购单
            </Button>
          ) : null}
          {selectedTotal ? <Text>本次总价 {formatAmount(selectedTotal)}</Text> : null}
        </Space>
        {openItems.length ? (
          <Table
            rowKey="materialId"
            size="small"
            loading={loading}
            pagination={false}
            dataSource={openItems}
            rowSelection={
              canEdit && open
                ? {
                    selectedRowKeys: openItems.filter((it) => it.selected).map((it) => it.materialId),
                    onChange: (keys) =>
                      setItems((prev) =>
                        prev.map((it) =>
                          it.opened ? it : { ...it, selected: keys.includes(it.materialId) }
                        )
                      ),
                  }
                : undefined
            }
            columns={requestItemColumns({ canEdit, open, setItems })}
          />
        ) : (
          <Text type="secondary">这份需求里的物料都已开过采购单。</Text>
        )}
        {openedItems.length ? (
          <Collapse
            style={{ marginTop: 16 }}
            items={[
              {
                key: 'reorder',
                label: `已开单物料（${openedItems.length}）· 重复采购再勾选`,
                children: (
                  <Table
                    rowKey="materialId"
                    size="small"
                    pagination={false}
                    dataSource={openedItems}
                    rowSelection={
                      canEdit && open
                        ? {
                            selectedRowKeys: openedItems.filter((it) => it.selected).map((it) => it.materialId),
                            onChange: (keys) =>
                              setItems((prev) =>
                                prev.map((it) =>
                                  it.opened ? { ...it, selected: keys.includes(it.materialId) } : it
                                )
                              ),
                          }
                        : undefined
                    }
                    columns={requestItemColumns({ canEdit, open, setItems })}
                  />
                ),
              },
            ]}
          />
        ) : null}
      </Card>
    </div>
  );
}
