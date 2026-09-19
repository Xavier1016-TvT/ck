import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  AutoComplete,
  Button,
  Checkbox,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import { DownloadOutlined, DownOutlined } from '@ant-design/icons';
import * as XLSX from 'xlsx';
import Table from '../../components/StickyTable';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import {
  confirmPrepSend,
  fetchPrepList,
  fetchPurchaseRequestPreview,
  fetchWorkOrders,
  generatePrepList,
  resyncBomFromLatest,
  saveWorkOrderLocks,
  submitPurchaseRequest,
  transferWorkOrderLock,
  updatePrepList,
} from '../../api/workOrders';
import { openPurchaseQtyConfirm } from '../../components/OperationConfirmModal';
import { fetchMaterialBatches } from '../../api/stock';
import { fetchKit } from '../../api/kits';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

function hasUsefulText(v) {
  if (v == null) return false;
  const s = String(v).trim();
  return s !== '' && s !== '0';
}

const STATUS_COLOR = {
  pending: 'default',
  preparing: 'processing',
  done: 'success',
};

function canKit(r) {
  return !r.unmatched && Number(r.canSendQty) > 0;
}

/** 已发出数量已覆盖 BOM 需求，补料时不再列出，避免和待补物料看混 */
function demandFulfilled(r) {
  const remaining = Number(r.remainingQty);
  if (Number.isFinite(remaining)) return remaining <= 1e-9;
  return (Number(r.issuedQty) || 0) + 1e-9 >= (Number(r.bomQty) || 0);
}

function uniqueTextOptions(values) {
  const seen = new Set();
  const options = [];
  for (const raw of values || []) {
    if (!hasUsefulText(raw)) continue;
    const text = String(raw).trim();
    if (seen.has(text)) continue;
    seen.add(text);
    options.push({ value: text, label: text });
  }
  return options;
}

function remarkOptionsFromBatches(batches) {
  const seen = new Set();
  const options = [];
  for (const b of batches || []) {
    if (!hasUsefulText(b.inboundRemark)) continue;
    const text = String(b.inboundRemark).trim();
    if (seen.has(text)) continue;
    seen.add(text);
    options.push({
      value: text,
      label: text,
      batchId: b.id,
    });
  }
  return options;
}

function exportPrepExcel(wo, lines) {
  const rows = (lines || []).map((r, i) => ({
    序号: i + 1,
    物料编码: r.materialCode,
    型号: r.spec || '',
    规格: r.package || '',
    品牌: hasUsefulText(r.brand) ? String(r.brand).trim() : '',
    BOM需求: r.bomQty,
    当前库存: r.unmatched ? '' : r.bookQty ?? r.stockQty,
    当前锁定: r.unmatched ? '' : r.lockedQty,
    已出库: r.issuedQty || 0,
    本次寄送: r.actualQty == null ? '' : r.actualQty,
    备注: hasUsefulText(r.remark) ? String(r.remark).trim() : '',
    配料: canKit(r) ? (r.kitChecked ? '已配' : '待配') : '不寄',
    单板来源: (r.sources || [])
      .map((s) => `${s.assemblyName || '单板'} ${s.bomQty}`)
      .join('；'),
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '备料表');
  XLSX.writeFile(wb, `备料表-${wo?.productName || wo?.productCode || wo?.orderNo || 'export'}.xlsx`);
}

export default function PrepListPage() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const fromKits = location.pathname.startsWith('/kits') || location.state?.from === 'kits';
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [data, setData] = useState(null);
  const [lines, setLines] = useState([]);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [lockOpen, setLockOpen] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  const [lockDraft, setLockDraft] = useState([]);
  const [lockReason, setLockReason] = useState('');
  const [buyDraft, setBuyDraft] = useState([]);
  const [buyUnmatched, setBuyUnmatched] = useState([]);
  const [woOptions, setWoOptions] = useState([]);
  const [transfer, setTransfer] = useState({ materialId: undefined, toWorkOrderId: undefined, qty: undefined, reason: '' });
  const [batchMap, setBatchMap] = useState({});
  const [sendForm] = Form.useForm();

  async function loadBatches(items) {
    const ids = [...new Set((items || []).map((r) => r.materialId).filter(Boolean))];
    if (!ids.length) return;
    const entries = await Promise.all(
      ids.map(async (materialId) => {
        try {
          const data = await fetchMaterialBatches(materialId);
          const list = data.list || [];
          return [
            materialId,
            {
              remarks: remarkOptionsFromBatches(list),
              brands: uniqueTextOptions(list.map((b) => b.inboundBrand)),
            },
          ];
        } catch {
          return [materialId, { remarks: [], brands: [] }];
        }
      })
    );
    setBatchMap(Object.fromEntries(entries));
  }

  useDataRefresh(['production', 'inventory', 'purchases'], async (canApply) => {
    try {
      // A refresh is read-only: never use load()'s generate-on-missing fallback here.
      const fresh = await fetchPrepList(id);
      if (!canApply()) return false;
      setData(fresh);
      setLines(fresh.items || []);
      await loadBatches(fresh.items || []);
    } catch (error) {
      message.error(error.message || '刷新备料数据失败');
      return false;
    }
  }, { enabled: !!data && !dirty && !saving && !sendOpen && !lockOpen && !buyOpen });

  async function load() {
    try {
      let list;
      try {
        list = await fetchPrepList(id);
      } catch {
        try {
          list = await generatePrepList(id);
        } catch (inner) {
          try {
            const kit = await fetchKit(id);
            navigate(`/kits/${kit.workOrderId}`, { replace: true, state: { from: 'kits' } });
            return;
          } catch {
            throw inner;
          }
        }
      }
      setData(list);
      setLines(list.items || []);
      setDirty(false);
      loadBatches(list.items || []);
    } catch (e) {
      message.error(e.message || '加载失败');
    }
  }

  useEffect(() => {
    load();
  }, [id]);

  const wo = data?.workOrder;
  const replenish = (data?.sendCount || 0) > 0 || data?.nextIssueKind === 'replenish';
  const locked = !canEdit || !!wo?.closed;
  const visibleLines = useMemo(
    () => (replenish ? lines.filter((r) => !demandFulfilled(r)) : lines),
    [lines, replenish]
  );
  const fulfilledCount = useMemo(
    () => (replenish ? lines.filter((r) => demandFulfilled(r)).length : 0),
    [lines, replenish]
  );

  function patchLine(lineId, patch) {
    setLines((prev) =>
      prev.map((row) => {
        if (row.id !== lineId) return row;
        const next = { ...row, ...patch };
        if (patch.kitChecked === true && (next.actualQty == null || Number(next.actualQty) === 0)) {
          next.actualQty = Number(next.canSendQty) || 0;
        }
        return next;
      })
    );
    setDirty(true);
  }

  async function save() {
    setSaving(true);
    try {
      const saved = await updatePrepList(id, {
        items: lines.map((r) => ({
          id: r.id,
          actualQty: r.actualQty,
          brand: r.brand,
          remark: r.remark,
          batchId: r.batchId || null,
          kitChecked: r.kitChecked,
        })),
      });
      setData(saved);
      setLines(saved.items || []);
      setDirty(false);
      message.success('本次数量已保存');
      return saved;
    } catch (e) {
      message.error(e.message || '保存失败');
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function syncLatestBom() {
    setSaving(true);
    try {
      const saved = await resyncBomFromLatest(id);
      if (saved?.items) {
        setData(saved);
        setLines(saved.items || []);
        setDirty(false);
        loadBatches(saved.items || []);
      } else {
        await load();
      }
      message.success('已从最新 BOM 同步');
    } catch (e) {
      message.error(e.message || '同步失败');
    } finally {
      setSaving(false);
    }
  }

  async function onConfirmSend() {
    let values;
    try {
      values = await sendForm.validateFields();
    } catch {
      return;
    }
    const current = dirty || data?.needReconfirm ? await save() : data;
    if ((dirty || data?.needReconfirm) && !current) return;
    const payload = {
      expressNo: values.expressNo,
      items: (current?.items || lines).map((r) => ({
        id: r.id,
        actualQty: replenish && demandFulfilled(r) ? 0 : r.actualQty,
        brand: r.brand,
        remark: r.remark,
        batchId: r.batchId || null,
      })),
    };
    try {
      setSaving(true);
      const saved = await confirmPrepSend(id, payload);
      setData(saved);
      setLines(saved.items || []);
      setDirty(false);
      setSendOpen(false);
      message.success(replenish ? '已确认补料并出库' : '已确认寄送并出库');
    } catch (e) {
      message.error(e.message || '确认失败');
    } finally {
      setSaving(false);
    }
  }

  function buildLockDraft(source) {
    return (source || [])
      .filter((r) => r.materialId)
      .map((r) => ({
        materialId: r.materialId,
        materialCode: r.materialCode,
        spec: r.spec,
        package: r.package,
        bomQty: r.bomQty,
        bookQty: r.bookQty ?? r.stockQty,
        availableQty: (Number(r.availableQty) || 0) + (Number(r.lockedQty) || 0),
        lockedQty: Number(r.lockedQty) || 0,
        qty: Number(r.lockedQty) || 0,
      }));
  }

  function openLockDrawer() {
    setLockDraft(buildLockDraft(lines));
    setLockReason('');
    setTransfer({ materialId: undefined, toWorkOrderId: undefined, qty: undefined, reason: '' });
    setLockOpen(true);
    fetchWorkOrders({ page: 1, pageSize: 50 })
      .then((d) => setWoOptions((d.list || []).filter((w) => String(w.id) !== String(id))))
      .catch(() => setWoOptions([]));
  }

  async function openBuyDrawer() {
    try {
      setSaving(true);
      const preview = await fetchPurchaseRequestPreview(id);
      setBuyDraft(
        (preview.lines || []).map((r) => ({
          ...r,
          qty: r.qty ?? r.suggestedQty,
          remark: r.remark || '',
        }))
      );
      setBuyUnmatched(preview.unmatched || []);
      setBuyOpen(true);
    } catch (e) {
      message.error(e.message || '加载采购需求失败');
    } finally {
      setSaving(false);
    }
  }

  async function submitLocks() {
    const items = lockDraft
      .filter((r) => Math.abs(Number(r.qty) - Number(r.lockedQty)) > 1e-9)
      .map((r) => ({ materialId: r.materialId, qty: r.qty ?? 0 }));
    if (!items.length) {
      message.info('锁定数量没有变化');
      return Promise.reject();
    }
    try {
      setSaving(true);
      const result = await saveWorkOrderLocks(id, {
        reason: lockReason,
        items,
      });
      if (result?.warnings?.length) {
        message.warning(result.warnings[0].message);
      } else {
        message.success('锁定参考已更新');
      }
      setLockOpen(false);
      await load();
    } catch (e) {
      message.error(e.message || '锁定失败');
      return Promise.reject();
    } finally {
      setSaving(false);
    }
  }

  async function submitTransfer() {
    if (!transfer.materialId || !transfer.toWorkOrderId || !(Number(transfer.qty) > 0)) {
      message.error('请填写调入生产单、物料和数量');
      return;
    }
    if (!String(transfer.reason || '').trim()) {
      message.error('请填写调拨原因');
      return;
    }
    try {
      setSaving(true);
      await transferWorkOrderLock(id, {
        materialId: transfer.materialId,
        toWorkOrderId: transfer.toWorkOrderId,
        qty: transfer.qty,
        reason: transfer.reason,
      });
      message.success('已调拨锁定参考');
      setTransfer({ materialId: undefined, toWorkOrderId: undefined, qty: undefined, reason: '' });
      const list = await fetchPrepList(id);
      setData(list);
      setLines(list.items || []);
      setLockDraft(buildLockDraft(list.items || []));
    } catch (e) {
      message.error(e.message || '调拨失败');
    } finally {
      setSaving(false);
    }
  }

  async function submitBuy() {
    const items = buyDraft
      .filter((r) => Number(r.qty) > 0)
      .map((r) => ({ materialId: r.materialId, qty: r.qty, remark: r.remark, _row: r }));
    if (!items.length) {
      message.error('请填写本次采购需求');
      return Promise.reject();
    }
    for (const it of items) {
      const r = it._row;
      const shortage = Math.max(
        0,
        (Number(r.remainingNeed) || Number(r.bomQty) || 0) -
          (Number(r.availableQty) || 0) -
          (Number(r.lockedQty) || 0)
      );
      const ok = await openPurchaseQtyConfirm({
        materialCode: r.materialCode,
        shortageQty: shortage,
        purchaseQty: it.qty,
      });
      if (!ok) return Promise.reject();
    }
    try {
      setSaving(true);
      const created = await submitPurchaseRequest(id, {
        items: items.map(({ materialId, qty, remark }) => ({ materialId, qty, remark })),
      });
      message.success(`已提交采购需求 ${created.requestNo || ''}`.trim());
      setBuyOpen(false);
      await load();
    } catch (e) {
      message.error(e.message || '提交失败');
      return Promise.reject();
    } finally {
      setSaving(false);
    }
  }

  const kitableCount = useMemo(() => visibleLines.filter((r) => canKit(r)).length, [visibleLines]);
  const kitCheckedCount = useMemo(
    () => visibleLines.filter((r) => canKit(r) && r.kitChecked).length,
    [visibleLines]
  );
  const skipCount = useMemo(() => visibleLines.filter((r) => !canKit(r)).length, [visibleLines]);

  if (!data || !wo) return null;

  return (
    <div>
      <Space style={{ marginBottom: 12 }} wrap>
        <Button onClick={() => navigate(fromKits ? '/kits' : `/production/${id}`)}>
          {fromKits ? '返回列表' : '返回订单'}
        </Button>
        <Title level={3} style={{ margin: 0 }}>
          生产单 {wo.orderNo}
        </Title>
        <Tag color={STATUS_COLOR[data.status]}>{replenish ? '可补料' : data.statusLabel}</Tag>
        {dirty ? <Tag color="orange">未保存</Tag> : null}
      </Space>

      <Space wrap size="large" style={{ marginBottom: 12 }}>
        <Text>
          <Text type="secondary">{replenish ? '待补料' : 'BOM需求'}</Text>{' '}
          {replenish ? visibleLines.length : lines.length} 种
          {replenish ? ` / BOM ${lines.length} 种` : ''} / 计划 {wo.planQty}
        </Text>
        <Text>
          <Text type="secondary">库存/锁定参考</Text> 已锁 {data.lockedKindCount || 0} 种
        </Text>
        <Text>
          <Text type="secondary">采购需求</Text> 待处理 {data.purchaseRequestCount || 0} 张
        </Text>
        <Text>
          <Text type="secondary">备料状态</Text> {replenish ? '可补料' : data.statusLabel}
        </Text>
      </Space>

      <div style={{ marginBottom: 12 }}>
        <Text>
          {wo.productName || wo.productCode || ''}
          {wo.productCode && wo.productName ? `　${wo.productCode}` : ''}
          {'　'}外协厂 {wo.smtFactory || '-'}　交期 {wo.dueDate || '-'}
          {data.expressNo ? `　快递 ${data.expressNo}` : ''}
        </Text>
        <div>
          <Text type="secondary">
            锁定只是占用参考，不限制实际出库。确认寄送按填写数量扣库存。采购需求只告诉采购缺什么，不自动生成采购单。
          </Text>
        </div>
      </div>

      {data.stockArrivedHint ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="该生产单关联物料已有新库存到货，可以重新进行库存锁定。到货不会自动变成备料完成。"
        />
      ) : null}

      {data.needReconfirm ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="BOM 需求已变化，请重新确认实际寄送"
          description={
            <div>
              <div>需求已按新 BOM 刷新。实际寄送和备注未改动。</div>
              {(data.demandChanges || []).length ? (
                <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                  {(data.demandChanges || []).map((c) => (
                    <li key={`${c.type}-${c.materialCode}`}>
                      {c.materialCode}
                      {c.type === 'added'
                        ? ` 新增需求 ${c.newBomQty}`
                        : c.type === 'removed'
                          ? ` 已从 BOM 移除（原需求 ${c.oldBomQty}），当前实际寄送 ${c.actualQty ?? '-'}`
                          : ` 需求 ${c.oldBomQty} → ${c.newBomQty}，当前实际寄送 ${c.actualQty ?? '-'}`}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          }
        />
      ) : null}

      <Space wrap style={{ marginBottom: 12 }}>
        {canEdit && !wo?.closed ? (
          <Button type="primary" onClick={openLockDrawer}>
            库存锁定/调整
          </Button>
        ) : null}
        {canEdit && !wo?.closed ? (
          <Button loading={saving} onClick={openBuyDrawer}>
            采购缺料
          </Button>
        ) : null}
        {canEdit && !wo?.closed && data?.status !== 'done' ? (
          <Popconfirm
            title="从最新 BOM 同步？"
            description="按单板当前最新 BOM 重建需求。已填实际寄送和备注会保留，请核对后再寄送。"
            onConfirm={syncLatestBom}
            okText="同步"
          >
            <Button loading={saving}>从最新 BOM 同步</Button>
          </Popconfirm>
        ) : null}
        <Dropdown
          menu={{
            items: [
              { key: 'prep', label: '打印配料表' },
              { key: 'factory', label: '打印送厂单' },
            ],
            onClick: ({ key }) => {
              window.open(`/production/${id}/prep/print?kind=${key}`, '_blank', 'noopener');
            },
          }}
        >
          <Button>
            打印 <DownOutlined />
          </Button>
        </Dropdown>
        {canEdit && !wo?.closed ? (
          <Button
            danger
            onClick={() => {
              sendForm.resetFields();
              setSendOpen(true);
            }}
          >
            {replenish ? '确认补料' : '确认寄送'}
          </Button>
        ) : null}
        {canEdit && !wo?.closed ? (
          <Button loading={saving} onClick={save}>
            {data.needReconfirm ? '保存并确认' : '保存'}
          </Button>
        ) : null}
        <Button icon={<DownloadOutlined />} onClick={() => exportPrepExcel(wo, visibleLines)}>
          导出 Excel
        </Button>
        <Text type="secondary">
          已配 {kitCheckedCount} / {kitableCount}　不寄 {skipCount}
          {fulfilledCount > 0 ? `　已发齐 ${fulfilledCount} 种不显示` : ''}
        </Text>
      </Space>

      <Table
        rowKey="id"
        size="small"
        dataSource={visibleLines}
        pagination={false}
        locale={{
          emptyText: replenish ? '需求量已全部发齐，没有待补物料' : '暂无备料物料',
        }}
        scroll={{ x: replenish ? 1700 : 1540 }}
        expandable={{
          rowExpandable: (r) => (r.sources || []).length > 1,
          expandedRowRender: (r) => (
            <div style={{ padding: '4px 8px' }}>
              {(r.sources || []).map((s, i) => (
                <div key={`${s.assemblyId || i}-${s.snapshotId || i}`}>
                  {s.assemblyName || '单板'} 需要 {s.bomQty}
                </div>
              ))}
            </div>
          ),
        }}
        columns={[
          { title: '序号', width: 56, render: (_, __, i) => i + 1 },
          { title: '物料编码', dataIndex: 'materialCode', width: 110 },
          { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true, render: (v) => v || '-' },
          { title: '规格', dataIndex: 'package', width: 110, ellipsis: true, render: (v) => v || '-' },
          { title: 'BOM需求', dataIndex: 'bomQty', width: 90 },
          {
            title: '当前库存',
            dataIndex: 'bookQty',
            width: 90,
            render: (v, r) => (r.unmatched ? <Text type="secondary">未匹配</Text> : v ?? r.stockQty),
          },
          {
            title: '当前锁定',
            dataIndex: 'lockedQty',
            width: 90,
            render: (v, r) => (r.unmatched ? '-' : Number(v) || 0),
          },
          ...(replenish
            ? [
                {
                  title: '已出库',
                  dataIndex: 'issuedQty',
                  width: 80,
                  render: (v) => Number(v) || 0,
                },
                {
                  title: '待补',
                  dataIndex: 'remainingQty',
                  width: 80,
                  render: (v) => Number(v) || 0,
                },
              ]
            : []),
          {
            title: replenish ? '本次补料' : '实际寄送',
            dataIndex: 'actualQty',
            width: 110,
            render: (v, r) => (
              <InputNumber
                size="small"
                min={0}
                disabled={locked}
                value={v}
                style={{ width: '100%' }}
                onChange={(n) => patchLine(r.id, { actualQty: n })}
              />
            ),
          },
          {
            title: '品牌',
            dataIndex: 'brand',
            width: 130,
            render: (v, r) => {
              const options = batchMap[r.materialId]?.brands || [];
              const text = hasUsefulText(v) ? String(v).trim() : '';
              return (
                <AutoComplete
                  size="small"
                  allowClear
                  disabled={locked || r.unmatched}
                  placeholder="选择该物料入库品牌"
                  style={{ width: '100%' }}
                  options={options}
                  value={text}
                  filterOption={(input, option) =>
                    String(option?.value || '')
                      .toLowerCase()
                      .includes(String(input || '').toLowerCase())
                  }
                  onChange={(val) => {
                    const next = val == null ? '' : String(val);
                    patchLine(r.id, {
                      brand: hasUsefulText(next) ? next.trim() : '',
                    });
                  }}
                />
              );
            },
          },
          {
            title: '备注',
            dataIndex: 'remark',
            width: 240,
            render: (v, r) => {
              const options = batchMap[r.materialId]?.remarks || [];
              const text = hasUsefulText(v) ? String(v).trim() : '';
              return (
                <AutoComplete
                  size="small"
                  allowClear
                  disabled={locked || r.unmatched}
                  placeholder="手填备注；要选就选该物料入库备注"
                  style={{ width: '100%' }}
                  options={options}
                  value={text}
                  filterOption={(input, option) =>
                    String(option?.value || '')
                      .toLowerCase()
                      .includes(String(input || '').toLowerCase())
                  }
                  onChange={(val) => {
                    const next = val == null ? '' : String(val);
                    const match = options.find((o) => o.value === next);
                    patchLine(r.id, {
                      remark: hasUsefulText(next) ? next.trim() : '',
                      batchId: match?.batchId || null,
                    });
                  }}
                />
              );
            },
          },
          {
            title: '配料',
            width: 80,
            align: 'center',
            render: (_, r) =>
              canKit(r) ? (
                <Space size={4}>
                  <Checkbox
                    disabled={locked}
                    checked={!!r.kitChecked}
                    onChange={(e) => patchLine(r.id, { kitChecked: e.target.checked })}
                  />
                  {r.kitChecked ? <Text type="success">已配</Text> : null}
                </Space>
              ) : (
                <Text type="secondary">不寄</Text>
              ),
          },
        ]}
      />

      <Modal
        title="库存锁定 / 调整"
        open={lockOpen}
        onCancel={() => setLockOpen(false)}
        onOk={submitLocks}
        okText="保存锁定"
        confirmLoading={saving}
        width={920}
        destroyOnHidden
      >
        <Text type="secondary">
          锁定只是占用参考。可以高于或低于需求，也可以锁 0。库存已扣除其他生产单锁定，仅作参考。
        </Text>
        <Table
          rowKey="materialId"
          size="small"
          pagination={false}
          style={{ marginTop: 12 }}
          scroll={{ y: 420 }}
          dataSource={lockDraft}
          columns={[
            { title: '编码', dataIndex: 'materialCode', width: 110 },
            { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true, render: (v) => v || '-' },
            { title: '规格', dataIndex: 'package', width: 110, ellipsis: true, render: (v) => v || '-' },
            { title: '需求量', dataIndex: 'bomQty', width: 80 },
            { title: '库存', dataIndex: 'bookQty', width: 80 },
            {
              title: '锁定',
              dataIndex: 'qty',
              width: 110,
              render: (v, r) => (
                <InputNumber
                  size="small"
                  min={0}
                  value={v}
                  style={{ width: '100%' }}
                  onChange={(n) =>
                    setLockDraft((prev) =>
                      prev.map((row) => (row.materialId === r.materialId ? { ...row, qty: n ?? 0 } : row))
                    )
                  }
                />
              ),
            },
          ]}
        />
        <Input
          style={{ marginTop: 12 }}
          placeholder="调整原因（加急调拨等请填写）"
          value={lockReason}
          onChange={(e) => setLockReason(e.target.value)}
        />
        <div style={{ marginTop: 16 }}>
          <Text strong>加急调拨</Text>
          <div>
            <Text type="secondary">把本单锁定调到另一张生产单。不会自动计算，只记录人工决定。</Text>
          </div>
          <Space wrap style={{ marginTop: 8 }}>
            <Select
              placeholder="物料"
              style={{ width: 160 }}
              value={transfer.materialId}
              onChange={(v) => setTransfer((s) => ({ ...s, materialId: v }))}
              options={lockDraft
                .filter((r) => Number(r.lockedQty) > 0)
                .map((r) => ({ value: r.materialId, label: r.materialCode }))}
            />
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="调入生产单"
              style={{ width: 220 }}
              value={transfer.toWorkOrderId}
              onChange={(v) => setTransfer((s) => ({ ...s, toWorkOrderId: v }))}
              options={woOptions.map((w) => ({
                value: w.id,
                label: `${w.orderNo} ${w.productName || ''}`.trim(),
              }))}
            />
            <InputNumber
              min={0}
              placeholder="数量"
              value={transfer.qty}
              onChange={(n) => setTransfer((s) => ({ ...s, qty: n }))}
            />
            <Input
              placeholder="原因，例如：AB002 加急，调拨库存"
              style={{ width: 240 }}
              value={transfer.reason}
              onChange={(e) => setTransfer((s) => ({ ...s, reason: e.target.value }))}
            />
            <Button loading={saving} onClick={submitTransfer}>
              确认调拨
            </Button>
          </Space>
        </div>
      </Modal>

      <Modal
        title="采购缺料"
        open={buyOpen}
        onCancel={() => setBuyOpen(false)}
        onOk={submitBuy}
        okText="提交采购需求"
        confirmLoading={saving}
        width={1080}
        destroyOnHidden
      >
        <Text type="secondary">
          只列出当前这张生产单需要采购的物料。建议数量仅供参考。指定品牌或型号请写在备注里。
        </Text>
        {buyUnmatched.length ? (
          <Alert
            type="warning"
            showIcon
            style={{ marginTop: 12 }}
            message={`有 ${buyUnmatched.length} 种未匹配物料，无法提交采购`}
          />
        ) : null}
        <Table
          rowKey="materialId"
          size="small"
          pagination={false}
          style={{ marginTop: 12 }}
          scroll={{ y: 420 }}
          locale={{ emptyText: '当前没有需要采购的物料' }}
          dataSource={buyDraft}
          columns={[
            { title: '编码', dataIndex: 'materialCode', width: 110 },
            { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true, render: (v) => v || '-' },
            { title: '规格', dataIndex: 'package', width: 110, ellipsis: true, render: (v) => v || '-' },
            { title: '需求量', dataIndex: 'bomQty', width: 80 },
            { title: '库存', dataIndex: 'bookQty', width: 80, render: (v) => Number(v) || 0 },
            {
              title: '采购',
              dataIndex: 'qty',
              width: 100,
              render: (v, r) => (
                <InputNumber
                  size="small"
                  min={0}
                  value={v}
                  style={{ width: '100%' }}
                  onChange={(n) =>
                    setBuyDraft((prev) =>
                      prev.map((row) => (row.materialId === r.materialId ? { ...row, qty: n ?? 0 } : row))
                    )
                  }
                />
              ),
            },
            {
              title: '备注',
              dataIndex: 'remark',
              width: 180,
              render: (v, r) => (
                <Input
                  size="small"
                  placeholder="指定品牌/型号"
                  value={v || ''}
                  onChange={(e) =>
                    setBuyDraft((prev) =>
                      prev.map((row) =>
                        row.materialId === r.materialId ? { ...row, remark: e.target.value } : row
                      )
                    )
                  }
                />
              ),
            },
          ]}
        />
      </Modal>

      <Modal
        title={replenish ? '确认补料' : '确认寄送'}
        open={sendOpen}
        onCancel={() => setSendOpen(false)}
        onOk={onConfirmSend}
        okText={replenish ? '确认补料并出库' : '确认寄送并出库'}
        confirmLoading={saving}
        destroyOnHidden
      >
        <Form form={sendForm} layout="vertical">
          <Form.Item
            name="expressNo"
            label="快递单号"
            rules={[{ required: true, message: '请填写快递单号，方便事后追溯' }]}
          >
            <Input placeholder="寄往外协厂的快递单号" autoFocus />
          </Form.Item>
          <Text type="secondary">
            确认后按本次填写数量生成生产出库单并扣库存。出库数量可以高于锁定；超过锁定时本单锁定归零，不会阻止出库。库存不足整单失败。
          </Text>
        </Form>
      </Modal>
    </div>
  );
}
