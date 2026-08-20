import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  AutoComplete,
  Button,
  Checkbox,
  InputNumber,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import Table from '../../components/StickyTable';
import { useNavigate, useParams } from 'react-router-dom';
import {
  confirmPrepSend,
  fetchPrepList,
  generatePrepList,
  recalcPrepList,
  updatePrepList,
} from '../../api/workOrders';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

const REMARK_OPTIONS = ['外协库存', '上批剩余', '不寄', '库存不足', '其他'].map((v) => ({
  value: v,
}));

const STATUS_COLOR = {
  pending: 'default',
  preparing: 'processing',
  done: 'success',
};

function suggestedSend(bomQty, factoryStock) {
  return Math.max(0, (Number(bomQty) || 0) - (Number(factoryStock) || 0));
}

export default function PrepListPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [data, setData] = useState(null);
  const [lines, setLines] = useState([]);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  async function load() {
    try {
      let list;
      try {
        list = await fetchPrepList(id);
      } catch {
        list = await generatePrepList(id);
      }
      setData(list);
      setLines(list.items || []);
      setDirty(false);
    } catch (e) {
      message.error(e.message || '加载失败');
    }
  }

  useEffect(() => {
    load();
  }, [id]);

  const locked = data?.status === 'done' || !canEdit;
  const wo = data?.workOrder;

  function patchLine(lineId, patch, opts = {}) {
    setLines((prev) =>
      prev.map((row) => {
        if (row.id !== lineId) return row;
        const next = { ...row, ...patch };
        if (opts.fromFactoryStock) {
          next.suggestedQty = suggestedSend(next.bomQty, next.factoryStock);
          if (!next.planQtyManual && !data?.needReconfirm) next.planQty = next.suggestedQty;
        }
        if (opts.fromPlanQty) next.planQtyManual = true;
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
          factoryStock: r.factoryStock,
          planQty: r.planQty,
          actualQty: r.actualQty,
          remark: r.remark,
          pickChecked: r.pickChecked,
        })),
      });
      setData(saved);
      setLines(saved.items || []);
      setDirty(false);
      message.success('备料表已保存');
      return saved;
    } catch (e) {
      message.error(e.message || '保存失败');
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function onRecalc() {
    setSaving(true);
    try {
      const saved = await recalcPrepList(id);
      setData(saved);
      setLines(saved.items || []);
      setDirty(false);
      if (saved.needReconfirm) {
        message.warning('BOM 需求有变化，建议寄送已更新，请重新确认计划寄送');
      } else {
        message.success('已按 BOM 重算建议寄送');
      }
    } catch (e) {
      message.error(e.message || '重算失败');
    } finally {
      setSaving(false);
    }
  }

  async function applySuggested() {
    setLines((prev) =>
      prev.map((row) =>
        row.planQtyManual ? row : { ...row, planQty: row.suggestedQty }
      )
    );
    setDirty(true);
  }

  async function onConfirmSend() {
    const current = dirty || data?.needReconfirm ? await save() : data;
    if ((dirty || data?.needReconfirm) && !current) return;
    const payload = {
      items: (current?.items || lines).map((r) => ({
        id: r.id,
        actualQty: r.actualQty,
        remark: r.remark,
      })),
    };
    try {
      const saved = await confirmPrepSend(id, payload);
      setData(saved);
      setLines(saved.items || []);
      setDirty(false);
      message.success('已确认送厂（未扣库存）');
    } catch (e) {
      message.error(e.message || '确认失败');
    }
  }

  const checkedCount = useMemo(
    () => lines.filter((r) => r.pickChecked).length,
    [lines]
  );

  if (!data || !wo) return null;

  return (
    <div>
      <Space style={{ marginBottom: 12 }} wrap>
        <Button onClick={() => navigate(`/production/${id}`)}>返回订单</Button>
        <Title level={3} style={{ margin: 0 }}>
          备料表
        </Title>
        <Tag color={STATUS_COLOR[data.status]}>{data.statusLabel}</Tag>
        <Text type="secondary">
          已完成 {checkedCount} / {lines.length}
        </Text>
        {dirty ? <Tag color="orange">未保存</Tag> : null}
      </Space>

      <div style={{ marginBottom: 12 }}>
        <Text>
          订单号 {wo.orderNo}　产品 {wo.productName || wo.productCode}　生产数量 {wo.planQty}
          　外协厂 {wo.smtFactory || '-'}　交期 {wo.dueDate || '-'}
        </Text>
        <div>
          <Text type="secondary">
            系统重算 BOM 时只更新建议寄送，不会改你手改过的计划寄送和备注。基础需求变了会提示重新确认。配料勾选可选，仓库以打印纸对料为准。
          </Text>
        </div>
      </div>

      {data.needReconfirm ? (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="BOM 需求已变化，请重新确认计划寄送"
          description={
            <div>
              <div>建议寄送已按新需求重算。计划寄送数量和备注未改动。</div>
              {(data.demandChanges || []).length ? (
                <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                  {data.demandChanges.map((c) => (
                    <li key={`${c.type}-${c.materialCode}`}>
                      {c.materialCode}
                      {c.type === 'added'
                        ? ` 新增需求 ${c.newBomQty}`
                        : ` 需求 ${c.oldBomQty} → ${c.newBomQty}，当前计划寄送 ${c.planQty}`}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          }
        />
      ) : null}

      <Space wrap style={{ marginBottom: 12 }}>
        {canEdit && data.status !== 'done' ? (
          <Button type="primary" loading={saving} onClick={save}>
            {data.needReconfirm ? '保存并确认' : '保存'}
          </Button>
        ) : null}
        {canEdit && data.status !== 'done' ? (
          <Button loading={saving} onClick={onRecalc}>
            按 BOM 重算建议
          </Button>
        ) : null}
        {canEdit && data.status !== 'done' ? (
          <Button onClick={applySuggested}>未手改行按建议填入</Button>
        ) : null}
        <Button
          onClick={() => {
            window.open(`/production/${id}/prep/print`, '_blank', 'noopener');
          }}
        >
          打印备料表
        </Button>
        {canEdit && data.status !== 'done' ? (
          <Button danger onClick={onConfirmSend}>
            确认送厂
          </Button>
        ) : null}
      </Space>

      <Table
        rowKey="id"
        size="small"
        dataSource={lines}
        pagination={false}
        scroll={{ x: 1480 }}
        expandable={{
          rowExpandable: (r) => (r.sources || []).length > 1,
          expandedRowRender: (r) => (
            <div style={{ padding: '4px 8px' }}>
              {(r.sources || []).map((s, i) => (
                <div key={`${s.assemblyId || i}-${s.snapshotId || i}`}>
                  {s.assemblyName || '组成'} 需要 {s.bomQty}
                </div>
              ))}
            </div>
          ),
        }}
        columns={[
          { title: '序号', width: 56, render: (_, __, i) => i + 1 },
          { title: '物料编码', dataIndex: 'materialCode', width: 110 },
          { title: '物料名称', dataIndex: 'materialName', width: 120, ellipsis: true, render: (v) => v || '-' },
          { title: '规格型号', dataIndex: 'spec', width: 140, ellipsis: true, render: (v) => v || '-' },
          { title: 'BOM需求', dataIndex: 'bomQty', width: 90 },
          {
            title: '外协厂库存',
            dataIndex: 'factoryStock',
            width: 110,
            render: (v, r) => (
              <InputNumber
                size="small"
                min={0}
                disabled={locked}
                value={v}
                style={{ width: '100%' }}
                onChange={(n) => patchLine(r.id, { factoryStock: n || 0 }, { fromFactoryStock: true })}
              />
            ),
          },
          { title: '建议寄送', dataIndex: 'suggestedQty', width: 90 },
          {
            title: '计划寄送',
            dataIndex: 'planQty',
            width: 110,
            render: (v, r) => (
              <Space size={4}>
                <InputNumber
                  size="small"
                  min={0}
                  disabled={locked}
                  value={v}
                  style={{ width: 90 }}
                  onChange={(n) => patchLine(r.id, { planQty: n || 0 }, { fromPlanQty: true })}
                />
                {r.planQtyManual ? <Tag>已手改</Tag> : null}
              </Space>
            ),
          },
          {
            title: '实际寄送',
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
            title: '备注',
            dataIndex: 'remark',
            width: 160,
            render: (v, r) => (
              <AutoComplete
                size="small"
                disabled={locked}
                value={v || ''}
                options={REMARK_OPTIONS}
                style={{ width: '100%' }}
                onChange={(val) => patchLine(r.id, { remark: val })}
              />
            ),
          },
          {
            title: '配料状态',
            width: 110,
            render: (_, r) => (
              <Space>
                <Checkbox
                  disabled={locked}
                  checked={!!r.pickChecked}
                  onChange={(e) => patchLine(r.id, { pickChecked: e.target.checked })}
                />
                <span>{r.pickChecked ? '已勾选' : Number(r.planQty) === 0 ? '不寄' : '待配料'}</span>
              </Space>
            ),
          },
        ]}
      />
    </div>
  );
}
