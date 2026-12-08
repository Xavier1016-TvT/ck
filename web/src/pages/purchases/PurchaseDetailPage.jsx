import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useDraftGuard } from '../../workspace/WorkspaceContext';
import {useFormLocalDraft} from '../../workspace/useFormLocalDraft';
import {useLocalDraft} from '../../workspace/useLocalDraft';
import {documentRevision} from '../../workspace/localState';
import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import Table from '../../components/StickyTable';
import { useNavigate, useParams } from 'react-router-dom';
import {
  createPurchaseReceipt,
  fetchPurchase,
  setPurchaseStatus,
  updatePurchase,
} from '../../api/purchases';
import { useAuth } from '../../auth/AuthContext';
import { formatAmount, isWarehouseShipTo, lineAmount, shipToLabel } from '../../utils/purchase';
import { openOverReceiptConfirm } from '../../components/OperationConfirmModal';

const { Title, Text } = Typography;

const COLOR = {
  pending: 'default',
  ordering: 'processing',
  partial: 'warning',
  done: 'success',
  cancelled: 'default',
};

const RECEIPT_COLOR = {
  draft: 'warning',
  confirmed: 'success',
  direct: 'blue',
};

export default function PurchaseDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [po, setPo] = useState(null);
  const [form] = Form.useForm();
  const [receiptForm] = Form.useForm();
  const shipDestWatch = Form.useWatch('shipDest', form);
  const [receiptQty, setReceiptQty] = useState({});
  const [itemDraft, setItemDraft] = useState([]);
  const [saving, setSaving] = useState(false);
  const [draftVersion, setDraftVersion] = useState(0);
  const clearHeaderDraft=useFormLocalDraft({name:'purchase-header',form,fields:['supplierName','orderDate','expectDate','remark','shipDest','factoryName'],
    rows:itemDraft,setRows:setItemDraft,rowFields:['id','key','materialId','quantity','unitPrice','remark'],ready:!!po,enabled:canEdit&&po?.status!=='done'&&!po?.cancelled,
    serverRevision:documentRevision(po),restoreRows:rows=>rows.map(row=>({...itemDraft.find(item=>item.id===row.id),...row}))});
  Form.useWatch(all=>all,{form:receiptForm,preserve:true});
  const clearReceiptDraft=useLocalDraft({name:'purchase-receipt',ready:!!po,enabled:canEdit&&po?.status!=='done'&&!po?.cancelled,
    serverRevision:documentRevision(po),value:{form:receiptForm.getFieldsValue(['deliveryNoteNo','remark','expressNo']),quantities:receiptQty},
    apply:draft=>{receiptForm.setFieldsValue(draft.form);setReceiptQty(draft.quantities||{});}});
  const markHeaderSaved = useDraftGuard({ form, values: itemDraft, ready: !!po, enabled: canEdit, resetKey: draftVersion });
  useDraftGuard({ form: receiptForm, values: receiptQty, ready: !!po, enabled: canEdit, resetKey: draftVersion });

  useDataRefresh(['purchases'], (canApply) => load(canApply), { enabled: !!po && !saving });

  async function load(canApply = () => true) {
    try {
      const data = await fetchPurchase(id);
      if (!canApply()) return false;
      setPo(data);
      form.setFieldsValue({
        supplierName: data.supplierName,
        orderDate: data.orderDate,
        expectDate: data.expectDate,
        remark: data.remark,
        shipDest: isWarehouseShipTo(data.shipTo) ? 'warehouse' : 'factory',
        factoryName: isWarehouseShipTo(data.shipTo) ? '' : data.shipTo,
      });
      setItemDraft(
        (data.items || []).map((it) => ({
          ...it,
          unitPrice: it.unitPrice,
          quantity: it.quantity,
          remark: it.remark || '',
        }))
      );
      const next = {};
      (data.items || []).forEach((it) => {
        next[it.id] = it.pendingQty > 0 ? it.pendingQty : null;
      });
      setReceiptQty(next);
      setDraftVersion((v) => v + 1);
      return data;
    } catch (e) {
      message.error(e.message || '加载失败');
      return false;
    }
  }

  useEffect(() => {
    let alive=true;
    load(()=>alive);
    return ()=>{alive=false;};
  }, [id]);

  const totals = useMemo(() => {
    const priced = itemDraft
      .map((it) => lineAmount(it.quantity, it.unitPrice))
      .filter((v) => v != null);
    return priced.length ? priced.reduce((s, v) => s + v, 0) : null;
  }, [itemDraft]);

  if (!po) return null;
  const locked = po.status === 'done' || po.cancelled;
  const pending = po.status === 'pending' && !po.cancelled;
  const ordering = po.status === 'ordering' && !po.cancelled;
  const canSaveItems = canEdit && !locked;

  function shipToFromForm(values) {
    if (values.shipDest === 'factory') {
      return String(values.factoryName || '').trim() || '外协厂';
    }
    return null;
  }

  async function saveHeaderAndItems(values) {
    const items = itemDraft.map((it) => ({
      materialId: it.materialId,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      remark: it.remark || undefined,
    }));
    setPo(
      await updatePurchase(id, {
        ...values,
        shipTo: shipToFromForm(values),
        items,
      })
    );
    markHeaderSaved();
    clearHeaderDraft();
  }

  return (
    <div>
      <Space style={{ marginBottom: 12 }} wrap>
        <Button onClick={() => navigate('/purchases')}>返回列表</Button>
        <Title level={3} style={{ margin: 0 }}>
          {po.orderNo}
        </Title>
        <Tag color={COLOR[po.displayStatus || po.status]}>{po.statusLabel}</Tag>
      </Space>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Space wrap size="large">
          <Text>供应商 {po.supplierName || '-'}</Text>
          <Text>下单日期 {po.orderDate || '-'}</Text>
          <Text>预计交期 {po.expectDate || '-'}</Text>
          <Text>
            当前状态 <Tag color={COLOR[po.displayStatus || po.status]}>{po.statusLabel}</Tag>
          </Text>
          <Text>发往 {shipToLabel(po.shipTo)}</Text>
          <Text>总价 {formatAmount(po.totalAmount)}</Text>
          <Text>备注 {po.remark || '-'}</Text>
        </Space>
        <div style={{ marginTop: 8 }}>
          <Text type="secondary">
            来源：{po.sourceKindLabel || (po.sourceType === 'shortage' ? '生产缺料' : '其他')}　生产单：
            {po.workOrderNo ? (
              <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate(`/production/${po.workOrderId}`)}>
                {po.workOrderNo}
              </Button>
            ) : (
              '-'
            )}
            {po.requestId ? (
              <>
                {'　'}采购需求：
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0 }}
                  onClick={() => navigate(`/purchases/requests/${po.requestId}`)}
                >
                  查看
                </Button>
              </>
            ) : null}
          </Text>
        </div>
        <div style={{ marginTop: 8 }}>
          <Text type="secondary">
            寄到公司仓库的到货，采购只登记数量；仓库在「采购待入库」核对后确认入库，账面库存才会增加。直发外协厂不入库。
          </Text>
        </div>
        {canSaveItems ? (
           <Form name={`purchase-${id}`} form={form}
            layout="inline"
            style={{ marginTop: 12 }}
            onFinish={async (values) => {
              try {
                setSaving(true);
                await saveHeaderAndItems(values);
                message.success('已保存');
                await load();
              } catch (e) {
                message.error(e.message);
              } finally {
                setSaving(false);
              }
            }}
          >
            <Form.Item name="supplierName" label="供应商">
              <Input />
            </Form.Item>
            <Form.Item name="orderDate" label="下单日期">
              <Input placeholder="YYYY-MM-DD" />
            </Form.Item>
            <Form.Item name="expectDate" label="预计交期">
              <Input placeholder="YYYY-MM-DD" />
            </Form.Item>
            <Form.Item name="shipDest" label="发往">
              <Select
                style={{ width: 130 }}
                options={[
                  { value: 'warehouse', label: '公司仓库' },
                  { value: 'factory', label: '外协厂' },
                ]}
              />
            </Form.Item>
            {shipDestWatch === 'factory' ? (
              <Form.Item name="factoryName" label="外协厂">
                <Input placeholder="厂名，可不填" style={{ width: 160 }} />
              </Form.Item>
            ) : null}
            <Form.Item name="remark" label="备注">
              <Input />
            </Form.Item>
            <Button htmlType="submit" loading={saving}>
              保存
            </Button>
          </Form>
        ) : null}
        {canEdit && pending ? (
          <Space wrap style={{ marginTop: 12 }}>
            <Button
              type="primary"
              loading={saving}
              onClick={async () => {
                try {
                  setSaving(true);
                  await saveHeaderAndItems(form.getFieldsValue());
                  setPo(await setPurchaseStatus(id, 'ordering'));
                  message.success('已确认采购');
                  await load();
                } catch (e) {
                  message.error(e.message || '确认失败');
                } finally {
                  setSaving(false);
                }
              }}
            >
              确认采购
            </Button>
            <Popconfirm
              title="取消后，需求里的物料会重新出现，确定取消？"
              onConfirm={async () => {
                try {
                  setPo(await setPurchaseStatus(id, 'cancelled'));
                  message.success('已取消采购');
                } catch (e) {
                  message.error(e.message);
                }
              }}
            >
              <Button danger>取消采购</Button>
            </Popconfirm>
          </Space>
        ) : null}
        {canEdit && ordering ? (
          <Space wrap style={{ marginTop: 12 }}>
            <Button
              type="primary"
              disabled={!po.canComplete}
              onClick={async () => {
                try {
                  setPo(await setPurchaseStatus(id, 'done'));
                  message.success('采购完成');
                  await load();
                } catch (e) {
                  message.error(e.message);
                }
              }}
            >
              采购完成
            </Button>
            <Popconfirm
              title="取消后，需求里的物料会重新出现，确定取消？"
              onConfirm={async () => {
                try {
                  setPo(await setPurchaseStatus(id, 'cancelled'));
                  message.success('已取消采购');
                } catch (e) {
                  message.error(e.message);
                }
              }}
            >
              <Button danger>取消采购</Button>
            </Popconfirm>
            {!po.canComplete ? (
              <Text type="secondary">到货数量达到采购数量后，可以点采购完成。</Text>
            ) : null}
          </Space>
        ) : null}
      </Card>

      <Card title="采购明细" size="small" style={{ marginBottom: 16 }}>
        <Table
          rowKey="id"
          dataSource={itemDraft}
          pagination={false}
          columns={[
            { title: '产品编码', dataIndex: 'materialCode', width: 120 },
            { title: '产品名称', dataIndex: 'materialName', ellipsis: true, render: (v) => v || '-' },
            {
              title: '型号规格',
              width: 180,
              ellipsis: true,
              render: (_, r) => [r.spec, r.package].filter(Boolean).join(' / ') || '-',
            },
            {
              title: '发往',
              width: 110,
              render: (_, r) => shipToLabel(r.shipTo || po.shipTo),
            },
            {
              title: '采购单价',
              dataIndex: 'unitPrice',
              width: 110,
              render: (v, r) =>
                canSaveItems ? (
                  <InputNumber
                    min={0}
                    size="small"
                    value={v}
                    style={{ width: '100%' }}
                    onChange={(n) =>
                      setItemDraft((prev) =>
                        prev.map((it) => (it.id === r.id ? { ...it, unitPrice: n } : it))
                      )
                    }
                  />
                ) : (
                  formatAmount(v)
                ),
            },
            {
              title: '采购数量',
              dataIndex: 'quantity',
              width: 110,
              render: (v, r) =>
                canSaveItems ? (
                  <InputNumber
                    min={r.receivedQty || 0}
                    size="small"
                    value={v}
                    style={{ width: '100%' }}
                    onChange={(n) =>
                      setItemDraft((prev) =>
                        prev.map((it) => (it.id === r.id ? { ...it, quantity: n } : it))
                      )
                    }
                  />
                ) : (
                  v
                ),
            },
            {
              title: '金额',
              width: 100,
              render: (_, r) => formatAmount(lineAmount(r.quantity, r.unitPrice)),
            },
            { title: '已到货', dataIndex: 'receivedQty', width: 80, render: (v) => Number(v) || 0 },
            {
              title: '待到货',
              width: 80,
              render: (_, r) => Math.max(0, Number(r.quantity || 0) - Number(r.receivedQty || 0)),
            },
            {
              title: '备注',
              dataIndex: 'remark',
              render: (v, r) =>
                canSaveItems ? (
                  <Input
                    size="small"
                    value={v || ''}
                    onChange={(e) =>
                      setItemDraft((prev) =>
                        prev.map((it) => (it.id === r.id ? { ...it, remark: e.target.value } : it))
                      )
                    }
                  />
                ) : (
                  v || '-'
                ),
            },
          ]}
        />
        <div style={{ marginTop: 8, textAlign: 'right' }}>
          <Text>总价 {formatAmount(totals != null ? totals : po.totalAmount)}</Text>
        </div>
      </Card>

      {canEdit && ordering ? (
        <Card title="登记到货" size="small" style={{ marginBottom: 16 }}>
          <Text type="secondary">
            有快递单号就填，没有（闪送等）可以不填。登记后会同步到采购待入库，仓库也可以补填。
          </Text>
           <Form name={`purchase-receipt-${id}`} form={receiptForm}
            layout="inline"
            style={{ margin: '12px 0' }}
            onFinish={async (values) => {
              const items = (po.items || [])
                .map((it) => ({
                  purchaseItemId: it.id,
                  quantity: receiptQty[it.id],
                  _line: it,
                }))
                .filter((it) => Number(it.quantity) > 0);
              if (!items.length) {
                message.error('请填写至少一行本次到货数量');
                return;
              }
              for (const it of items) {
                const line = it._line;
                const qty = Number(it.quantity) || 0;
                const pending = Number(line.pendingQty) || 0;
                if (qty > pending + 1e-9) {
                  const choice = await openOverReceiptConfirm({
                    materialCode: line.materialCode,
                    orderedQty: line.quantity,
                    receivedQty: line.receivedQty,
                    receiptQty: qty,
                  });
                  if (choice === false) return;
                }
              }
              try {
                setPo(
                  await createPurchaseReceipt(id, {
                    deliveryNoteNo: values.deliveryNoteNo,
                    remark: values.remark,
                    forceConfirm: true,
                    items: items.map(({ purchaseItemId, quantity }) => ({ purchaseItemId, quantity })),
                  })
                );
                message.success(
                  isWarehouseShipTo(po.shipTo)
                    ? '已登记到货。寄到仓库的请让仓库在采购待入库确认入库。'
                    : '已登记到货（直发外协厂，不入公司仓库）。'
                );
                receiptForm.resetFields();
                const fresh=await load();
                if(fresh)clearReceiptDraft({form:{},quantities:Object.fromEntries((fresh.items||[]).map(item=>[item.id,item.pendingQty>0?item.pendingQty:null]))});
              } catch (e) {
                message.error(e.message || '登记失败');
              }
            }}
          >
            <Form.Item name="deliveryNoteNo" label="快递单号">
              <Input placeholder="没有可不填" />
            </Form.Item>
            <Form.Item name="remark" label="备注">
              <Input />
            </Form.Item>
            <Button type="primary" htmlType="submit">
              保存到货记录
            </Button>
          </Form>
          <Table
            rowKey="id"
            dataSource={po.items || []}
            pagination={false}
            columns={[
              { title: '编码', dataIndex: 'materialCode', width: 120 },
              { title: '型号', dataIndex: 'spec', ellipsis: true, render: (v) => v || '-' },
              { title: '规格', dataIndex: 'package', width: 120, ellipsis: true, render: (v) => v || '-' },
              { title: '待到货', dataIndex: 'pendingQty', width: 90 },
              {
                title: '本次到货',
                width: 120,
                render: (_, r) => (
                  <InputNumber
                    min={0}
                    value={receiptQty[r.id]}
                    onChange={(n) => setReceiptQty((prev) => ({ ...prev, [r.id]: n }))}
                    style={{ width: '100%' }}
                  />
                ),
              },
            ]}
          />
        </Card>
      ) : null}

      <Card title="到货记录" size="small">
        {(po.receipts || []).length ? (
          (po.receipts || []).map((r) => (
            <div key={r.id} style={{ marginBottom: 16 }}>
              <Space wrap>
                <Text strong>快递单号 {r.deliveryNoteNo || '-'}</Text>
                <Tag color={RECEIPT_COLOR[r.status]}>{r.statusLabel || r.status}</Tag>
                <Text>发往 {r.shipToLabel || shipToLabel(r.shipTo || po.shipTo)}</Text>
                {r.inboundOrderNo ? (
                  <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate(`/inbounds/${r.inboundOrderId}`)}>
                    入库 {r.inboundOrderNo}
                  </Button>
                ) : null}
                {r.status === 'draft' ? (
                  <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate('/pending-stock/purchase')}>
                    去采购待入库
                  </Button>
                ) : null}
              </Space>
              <Table
                rowKey="id"
                size="small"
                pagination={false}
                sticky={false}
                style={{ marginTop: 8 }}
                dataSource={r.items || []}
                columns={[
                  { title: '编码', dataIndex: 'materialCode', width: 120 },
                  { title: '型号', dataIndex: 'spec', ellipsis: true, render: (v) => v || '-' },
                  { title: '规格', dataIndex: 'package', width: 120, ellipsis: true, render: (v) => v || '-' },
                  { title: '数量', dataIndex: 'quantity', width: 90 },
                  { title: '备注', dataIndex: 'remark', render: (v) => v || '-' },
                ]}
              />
            </div>
          ))
        ) : (
          <Text type="secondary">还没有到货记录。分批到货在上方登记本次数量即可。</Text>
        )}
      </Card>
    </div>
  );
}
