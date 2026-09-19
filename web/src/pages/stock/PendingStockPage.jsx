import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useRef, useEffect, useState } from 'react';
import { Button, Card, Input, InputNumber, Space, Tag, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { fetchPendingStock } from '../../api/pendingStock';
import { confirmPurchaseReceipt, savePurchaseReceiptDraft } from '../../api/purchases';
import {
  openOverReceiptInboundConfirm,
  openUnderReceiptInboundConfirm,
} from '../../components/OperationConfirmModal';
import { stockShipment } from '../../api/workOrders';
import { useAuth } from '../../auth/AuthContext';
import LocationRemarkInput from '../../components/LocationRemarkInput';

const { Title, Paragraph, Text } = Typography;

const TYPE_META = {
  purchase: {
    title: '采购待入库',
    hint: '先点核对入库，对照编码、型号、规格、数量。品牌、备注、库位备注按实际填写。快递单号采购填了会带过来，没填仓库也可以补，闪送等没有单号的可以不填。供应商沿用采购单。填完再确认入库。',
  },
  production: {
    title: '生产待入库',
    hint: '批量贴回或订单里登记贴回后会出现在这里。按单板的成品 PCBA 编码入库，和贴回记录是同一笔。',
  },
};

function toDraftItems(items) {
  return (items || []).map((it) => ({
    ...it,
    quantity: Number(it.pendingQty) || 0,
    registeredQty: Number(it.pendingQty) || 0,
    brand: it.brand || '',
    remark: it.remark || '',
    locationRemark: it.locationRemark || '',
  }));
}

export default function PendingStockPage() {
  const { type: typeParam } = useParams();
  const type = typeParam === 'production' ? 'production' : typeParam === 'purchase' ? 'purchase' : null;
  const navigate = useNavigate();
  const { user } = useAuth();
  const canConfirm = user?.role === 'admin' || user?.role === 'warehouse';
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [q, setQ] = useState('');
  const [count, setCount] = useState(0);
  const [confirming, setConfirming] = useState(null);
  const [checkingId, setCheckingId] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [noteDrafts, setNoteDrafts] = useState({});

  useDataRefresh(['pending-stock'], (canApply) => load(canApply), { enabled: checkingId == null });

  const loadSequence = useRef(0);

  async function load(canApply = () => true) {
    const sequence = ++loadSequence.current;
    if (!type) return;
    setLoading(true);
    try {
      const data = await fetchPendingStock({ q, type });
      if (!canApply()) return false;
      if (sequence !== loadSequence.current) return false;
      setList(data.list || []);
      setCount(type === 'purchase' ? data.purchaseCount || 0 : data.productionCount || 0);
    } catch (e) {
      message.error(e.message || '加载失败');
      return false;
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }

  useEffect(() => {
    setQ('');
    setCheckingId(null);
    setDrafts({});
    setNoteDrafts({});
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  if (!type) {
    return <Navigate to="/pending-stock/purchase" replace />;
  }

  const meta = TYPE_META[type];

  function startCheck(row) {
    setCheckingId(row.receiptId);
    setDrafts((prev) => ({
      ...prev,
      [row.receiptId]: prev[row.receiptId] || toDraftItems(row.items),
    }));
    setNoteDrafts((prev) => ({
      ...prev,
      [row.receiptId]: prev[row.receiptId] ?? (row.deliveryNoteNo || ''),
    }));
  }

  function patchDraft(receiptId, itemId, patch) {
    setDrafts((prev) => ({
      ...prev,
      [receiptId]: (prev[receiptId] || []).map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
    }));
  }

  async function buildConfirmPayload(row) {
    const items = drafts[row.receiptId] || toDraftItems(row.items);
    let forceConfirm = false;
    for (const it of items) {
      const qty = Number(it.quantity) || 0;
      const ordered = Number(it.orderedQty) || 0;
      const registered = Number(it.registeredQty ?? it.pendingQty) || 0;
      const receivedBefore = Number(it.poReceivedQty) || 0;
      const totalAfter = receivedBefore - registered + qty;
      if (totalAfter > ordered + 1e-9) {
        const over = Math.round((totalAfter - ordered) * 1000) / 1000;
        const choice = await openOverReceiptInboundConfirm({
          materialCode: it.materialCode,
          orderedQty: ordered,
          receiptQty: qty,
          overQty: over,
        });
        if (choice === 'edit') return null;
        if (choice === 'draft') {
          await saveDraft(row, items);
          return null;
        }
        forceConfirm = true;
      } else if (qty + 1e-9 < registered) {
        const choice = await openUnderReceiptInboundConfirm({
          materialCode: it.materialCode,
          orderedQty: ordered,
          receiptQty: qty,
          registeredQty: registered,
        });
        if (choice === 'edit') return null;
        if (choice === 'draft') {
          await saveDraft(row, items);
          return null;
        }
      }
    }
    return {
      forceConfirm,
      deliveryNoteNo: noteDrafts[row.receiptId] ?? row.deliveryNoteNo ?? '',
      items: items.map((it) => ({
        receiptItemId: it.id,
        quantity: it.quantity,
        brand: it.brand,
        remark: it.remark,
        locationRemark: it.locationRemark,
        materialId: it.materialId,
      })),
    };
  }

  async function saveDraft(row, items) {
    await savePurchaseReceiptDraft(row.purchaseOrderId, row.receiptId, {
      deliveryNoteNo: noteDrafts[row.receiptId] ?? row.deliveryNoteNo ?? '',
      items: (items || drafts[row.receiptId] || []).map((it) => ({
        receiptItemId: it.id,
        quantity: it.quantity,
        brand: it.brand,
        remark: it.remark,
        materialId: it.materialId,
      })),
    });
    message.success('已暂存核对数量');
    await load();
  }

  async function confirmInbound(row) {
    const payload = await buildConfirmPayload(row);
    if (!payload) return;
    try {
      setConfirming(row.receiptId);
      await confirmPurchaseReceipt(row.purchaseOrderId, row.receiptId, payload);
      message.success('已确认入库');
      setCheckingId(null);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[row.receiptId];
        return next;
      });
      setNoteDrafts((prev) => {
        const next = { ...prev };
        delete next[row.receiptId];
        return next;
      });
      await load();
    } catch (e) {
      message.error(e.message || '入库失败');
    } finally {
      setConfirming(null);
    }
  }

  const productionColumns = [
    {
      title: '生产单',
      dataIndex: 'orderNo',
      width: 150,
      render: (v, r) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate(`/production/${r.workOrderId}`)}>
          {v}
        </Button>
      ),
    },
    {
      title: '产品',
      render: (_, r) => r.productName || r.productCode || '-',
    },
    {
      title: '单板',
      width: 160,
      ellipsis: true,
      render: (_, r) => r.assemblyName || r.assemblyCode || '整单',
    },
    { title: '成品编码', dataIndex: 'materialCode', width: 140, render: (v) => v || <Text type="warning">未生成</Text> },
    { title: '型号', dataIndex: 'spec', ellipsis: true, render: (v) => v || '-' },
    { title: '待入库', dataIndex: 'pendingQty', width: 90 },
    { title: '日期', dataIndex: 'shipDate', width: 110, render: (v) => (v ? String(v).slice(0, 10) : '-') },
    ...(canConfirm
      ? [
          {
            title: '入库',
            width: 110,
            render: (_, r) => (
              <Button
                type="link"
                disabled={!r.canStock}
                loading={confirming === r.shipmentId}
                title={r.canStock ? '' : '请先打开单板档案保存一次，生成成品 PCBA 编码'}
                onClick={async () => {
                  try {
                    setConfirming(r.shipmentId);
                    await stockShipment(r.workOrderId, r.shipmentId);
                    message.success('成品已入库');
                    await load();
                  } catch (e) {
                    message.error(e.message || '入库失败');
                  } finally {
                    setConfirming(null);
                  }
                }}
              >
                转入库
              </Button>
            ),
          },
        ]
      : []),
  ];

  function purchaseColumns(row, checking) {
    const cols = [
      { title: '编码', dataIndex: 'materialCode', width: 120 },
      { title: '名称', dataIndex: 'materialName', ellipsis: true, render: (v) => v || '-' },
      { title: '型号', dataIndex: 'spec', ellipsis: true, render: (v) => v || '-' },
      { title: '规格', dataIndex: 'package', width: 110, ellipsis: true, render: (v) => v || '-' },
      {
        title: '数量',
        dataIndex: 'quantity',
        width: checking ? 110 : 80,
        render: (v, r) =>
          checking ? (
            <InputNumber
              min={0}
              size="small"
              value={v}
              onChange={(n) => patchDraft(row.receiptId, r.id, { quantity: n })}
              style={{ width: '100%' }}
            />
          ) : (
            Number(r.pendingQty) || 0
          ),
      },
    ];
    if (!checking) return cols;
    return [
      ...cols,
      {
        title: '品牌',
        dataIndex: 'brand',
        width: 120,
        render: (v, r) => (
          <Input
            size="small"
            value={v || ''}
            onChange={(e) => patchDraft(row.receiptId, r.id, { brand: e.target.value })}
          />
        ),
      },
      {
        title: '库位备注',
        dataIndex: 'locationRemark',
        width: 150,
        render: (v, r) => (
          <LocationRemarkInput
            value={v || ''}
            onChange={(val) => patchDraft(row.receiptId, r.id, { locationRemark: val })}
          />
        ),
      },
      {
        title: '备注',
        dataIndex: 'remark',
        width: 150,
        render: (v, r) => (
          <Input
            size="small"
            value={v || ''}
            onChange={(e) => patchDraft(row.receiptId, r.id, { remark: e.target.value })}
          />
        ),
      },
    ];
  }

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        {meta.title}
      </Title>
      <Paragraph type="secondary">{meta.hint}</Paragraph>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder={type === 'purchase' ? '快递单/采购单/编码/型号' : '生产单/产品/单板/编码'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={load}
          style={{ width: 240 }}
        />
        <Button icon={<SearchOutlined />} onClick={load}>
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={load}>
          刷新
        </Button>
        <Tag color={type === 'purchase' ? 'blue' : 'orange'}>
          共 {count} {type === 'purchase' ? '单' : '笔'}
        </Tag>
      </Space>

      {type === 'purchase' ? (
        list.length || loading ? (
          list.map((row) => {
            const checking = checkingId === row.receiptId;
            return (
              <Card
                key={row.receiptId}
                size="small"
                loading={loading}
                style={{ marginBottom: 16 }}
                title={
                  <Space wrap>
                    <Text>快递单号 {row.deliveryNoteNo || '未填'}</Text>
                    <Text type="secondary">｜</Text>
                    <Button
                      type="link"
                      size="small"
                      style={{ padding: 0 }}
                      onClick={() => navigate(`/purchases/${row.purchaseOrderId}`)}
                    >
                      采购单 {row.orderNo}
                    </Button>
                    {row.supplierName ? <Text type="secondary">供应商 {row.supplierName}</Text> : null}
                  </Space>
                }
                extra={
                  canConfirm ? (
                    checking ? (
                      <Space>
                        <Button onClick={() => setCheckingId(null)}>取消</Button>
                        <Button onClick={() => saveDraft(row, drafts[row.receiptId])}>暂存</Button>
                        <Button
                          type="primary"
                          loading={confirming === row.receiptId}
                          onClick={() => confirmInbound(row)}
                        >
                          确认入库
                        </Button>
                      </Space>
                    ) : (
                      <Button type="primary" onClick={() => startCheck(row)}>
                        核对入库
                      </Button>
                    )
                  ) : null
                }
              >
                {checking ? (
                  <div style={{ marginBottom: 12 }}>
                    <Space wrap>
                      <Text>快递单号</Text>
                      <Input
                        style={{ width: 260 }}
                        placeholder="采购已填会带过来，没有可不填"
                        value={noteDrafts[row.receiptId] ?? row.deliveryNoteNo ?? ''}
                        onChange={(e) =>
                          setNoteDrafts((prev) => ({ ...prev, [row.receiptId]: e.target.value }))
                        }
                      />
                    </Space>
                  </div>
                ) : null}
                <Table
                  rowKey="id"
                  size="small"
                  pagination={false}
                  sticky={false}
                  scroll={checking ? { x: 1100 } : undefined}
                  dataSource={checking ? drafts[row.receiptId] || toDraftItems(row.items) : row.items || []}
                  columns={purchaseColumns(row, checking)}
                />
              </Card>
            );
          })
        ) : (
          <Text type="secondary">没有待入库的送货记录。</Text>
        )
      ) : (
        <Table
          rowKey="shipmentId"
          loading={loading}
          dataSource={list}
          pagination={false}
          locale={{ emptyText: '没有待入库的贴回。批量贴回提交后会出现在这里。' }}
          columns={productionColumns}
        />
      )}
    </div>
  );
}
