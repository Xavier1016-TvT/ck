import { useDataRefresh } from '../../workspace/useDataRefresh';
import { useDraftGuard } from '../../workspace/WorkspaceContext';
import {useFormLocalDraft} from '../../workspace/useFormLocalDraft';
import {documentRevision} from '../../workspace/localState';
import { useEffect, useState } from 'react';
import {
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Typography,
  message,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useNavigate, useParams } from 'react-router-dom';
import MaterialSelect from '../../components/MaterialSelect';
import AdjustMaterialPicker, { fetchCountSnapshot } from '../../components/AdjustMaterialPicker';
import LocationRemarkInput from '../../components/LocationRemarkInput';
import Table from '../../components/StickyTable';
import {
  confirmAdjust,
  createAdjust,
  fetchAdjust,
  updateAdjust,
} from '../../api/stock';
import { useAuth } from '../../auth/AuthContext';
import { openStockSimilarAlert } from '../../components/SimilarMaterialAlert';

const { Title } = Typography;

export default function AdjustEditPage() {
  const { id } = useParams();
  const isNew = id === 'new' || !id;
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [form] = Form.useForm();
  const [items, setItems] = useState([
    {
      key: 1,
      materialId: undefined,
      materialCode: '',
      spec: '',
      package: '',
      bookQuantity: 0,
      actualQuantity: null,
      locationRemark: '',
      remark: '',
    },
  ]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [readonly, setReadonly] = useState(false);
  const [orderNo, setOrderNo] = useState('');
  const [draftReady, setDraftReady] = useState(false);
  const [dataRevision, setDataRevision] = useState(0);
  const [serverRevision,setServerRevision]=useState(isNew?'new':null);
  const clearLocalDraft=useFormLocalDraft({name:'adjust',form,fields:['adjustType','reason','warehouseRemark'],rows:items,setRows:setItems,
    rowFields:['key','materialId','materialCode','materialName','spec','package','bookQuantity','actualQuantity','locationRemark','remark'],
    ready:draftReady&&serverRevision!==null,enabled:canEdit&&!readonly,serverRevision});
  const markSaved = useDraftGuard({ form, ready: draftReady, enabled: canEdit && !readonly, resetKey: `${id}:${dataRevision}`,
    values: items.map((row) => [row.materialId, row.bookQuantity, row.actualQuantity, row.locationRemark, row.remark]),
  });

  useEffect(() => {
    let alive=true;
    setDraftReady(false);
    if (isNew) {
      form.setFieldsValue({ adjustType: 'inventory_check' });
      setDraftReady(true);
      return;
    }
    loadOrder(()=>alive);
    return ()=>{alive=false;};
  }, [id]);
  useDataRefresh([`adjusts:${id}`], (canApply) => loadOrder(canApply, true), { enabled: !isNew && draftReady && !saving });

  function loadOrder(canApply = () => true, background = false) {
    if (!background) setLoading(true);
    return fetchAdjust(id)
      .then((data) => {
        if (!canApply()) return false;
        setServerRevision(documentRevision(data));
        form.setFieldsValue({
          adjustType: data.adjustType,
          reason: data.reason,
          warehouseRemark: data.warehouseRemark,
        });
        setOrderNo(data.orderNo);
        setReadonly(data.status !== 'draft' || !canEdit);
        setItems(
          (data.items || []).map((it, idx) => ({
            key: idx + 1,
            materialId: it.materialId,
            materialCode: it.materialCode || '',
              currentMaterialCode: it.currentMaterialCode,
            materialName: it.materialName || '',
            spec: it.spec || '',
            package: it.package || '',
            brand: it.brand || '',
            bookQuantity: it.bookQuantity,
            actualQuantity: it.actualQuantity,
            locationRemark: it.locationRemark || '',
            remark: it.remark || '',
          }))
        );
        setDataRevision((value) => value + 1);
      })
      .catch((err) => { message.error(err.message || '加载失败'); return false; })
      .finally(() => { if (!background) { setLoading(false); setDraftReady(true); } });
  }


  async function handleMaterialChange(index, materialId) {
    const original = items[index];
    if (!materialId || original.materialId === materialId) return;
    try {
      const [row] = await fetchCountSnapshot([Number(materialId)]);
      setItems(current => {
        if (current.some(item => item.key !== original.key && item.materialId === row.materialId)) {
          message.warning('该物料已在盘点单中');
          return current;
        }
        return current.map(item => item === original
          ? { ...item, ...row, bookQuantity: row.quantity, actualQuantity: null }
          : item);
      });
    } catch (error) { message.error(error.message); }
  }

  function addMaterials(rows) {
    setItems(current => {
      const seen = new Set(current.map(row => row.materialId));
      const added = [];
      for (const row of rows) {
        if (seen.has(row.materialId)) continue;
        seen.add(row.materialId);
        added.push({ ...row, key: crypto.randomUUID(), bookQuantity: row.quantity, actualQuantity: null });
      }
      return added.length ? [...current.filter(row => row.materialId || row.remark || row.locationRemark), ...added] : current;
    });
    setPickerOpen(false);
  }

  function refreshBookQuantities() {
    Modal.confirm({
      title: '重新核对盘点账面',
      content: '更新为当前整仓账面数量。原实盘数会保留，请按同一盘点时点重新核对后再确认。',
      onOk: async () => {
        const ids = [...new Set(items.map(row => row.materialId).filter(Boolean))];
        const latest = new Map((await fetchCountSnapshot(ids)).map(row => [row.materialId, row.quantity]));
        setItems(current => current.map(row => latest.has(row.materialId)
          ? { ...row, bookQuantity: latest.get(row.materialId) } : row));
      },
    });
  }

  async function save(andConfirm = false) {
    const values = await form.validateFields();
    if (!items.length || items.some((it) => !it.materialId)) {
      message.warning('请完善明细');
      return;
    }
    if (items.some(it => it.actualQuantity == null || String(it.actualQuantity).trim() === '')) {
      message.warning('请填写所有实盘数量。未盘完的明细可在本地暂存');
      return;
    }
    if (items.some(it => it.bookQuantity == null)) {
      message.warning('请重新核对账面数量');
      return;
    }
    if (andConfirm) {
      const ok = await openStockSimilarAlert({
        items: items.map((it) => ({
          materialId: it.materialId,
          materialCode: it.materialCode,
          materialName: it.materialName,
          spec: it.spec,
          package: it.package,
          brand: it.brand,
        })),
      });
      if (!ok) return;
    }
    const payload = {
      ...values,
      items: items.map((it) => ({
        materialId: it.materialId,
        bookQuantity: it.bookQuantity,
        actualQuantity: it.actualQuantity,
        locationRemark: it.locationRemark || values.warehouseRemark,
        remark: it.remark,
      })),
    };
    setSaving(true);
    try {
      let order;
      if (isNew) order = await createAdjust(payload);
      else order = await updateAdjust(id, payload);
      if (andConfirm) {
        try {
          order = await confirmAdjust(order.id);
          message.success('已确认调整');
        } catch (error) {
          message.error(error.message);
        }
      } else {
        message.success('已保存草稿');
      }
      markSaved();
      clearLocalDraft();
      navigate(`/adjusts/${order.id}`, { replace: true });
      setOrderNo(order.orderNo);
      setReadonly(order.status !== 'draft');
    } catch (err) {
      message.error(err.message || '操作失败');
    } finally {
      setSaving(false);
    }
  }

  const columns = [
    ...(readonly
      ? []
      : [
          {
            title: '选择物料',
            dataIndex: 'materialId',
            width: 150,
            render: (v, row, index) => (
              <MaterialSelect
                value={v}
                knownCode={row.materialCode}
                onChange={(mid, material) => handleMaterialChange(index, mid, material)}
              />
            ),
          },
        ]),
    {
      title: '编码',
      dataIndex: 'materialCode',
      width: 120,
      render: (v) => v || '-',
    },
    {
      title: '型号',
      dataIndex: 'spec',
      width: 160,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '规格',
      dataIndex: 'package',
      width: 120,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '账面数量',
      dataIndex: 'bookQuantity',
      width: 120,
      render: (v) => v,
    },
    {
      title: '实盘数量',
      dataIndex: 'actualQuantity',
      width: 140,
      render: (v, row, index) =>
        readonly ? (
          v
        ) : (
          <InputNumber
            min={0}
            value={v}
            style={{ width: '100%' }}
            onChange={(val) => {
              const next = [...items];
              next[index] = { ...next[index], actualQuantity: val };
              setItems(next);
            }}
          />
        ),
    },
    {
      title: '差额',
      width: 100,
      render: (_, row) => {
        if (row.actualQuantity == null || row.bookQuantity == null) return '—';
        const diff = Number(row.actualQuantity || 0) - Number(row.bookQuantity || 0);
        return (
          <span style={{ color: diff === 0 ? undefined : diff > 0 ? 'green' : 'red' }}>
            {diff > 0 ? `+${diff}` : diff}
          </span>
        );
      },
    },
    {
      title: '库位备注',
      dataIndex: 'locationRemark',
      width: 150,
      render: (v, row, index) =>
        readonly ? (
          v || '-'
        ) : (
          <LocationRemarkInput
            value={v}
            onChange={(val) => {
              const next = [...items];
              next[index] = { ...next[index], locationRemark: val };
              setItems(next);
            }}
          />
        ),
    },
    {
      title: '备注',
      dataIndex: 'remark',
      width: 160,
      render: (v, row, index) =>
        readonly ? (
          v || '-'
        ) : (
          <Input
            value={v}
            onChange={(e) => {
              const next = [...items];
              next[index] = { ...next[index], remark: e.target.value };
              setItems(next);
            }}
          />
        ),
    },
    ...(readonly
      ? []
      : [
          {
            title: '',
            width: 70,
            render: (_, __, index) => (
              <Button
                type="link"
                danger
                disabled={items.length <= 1}
                onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
              >
                删
              </Button>
            ),
          },
        ]),
  ];

  return (
    <div>
      <Space style={{ marginBottom: 16, width: '100%', justifyContent: 'space-between' }}>
        <div>
          <Title level={3} style={{ margin: 0 }}>
            {isNew ? '新建盘点调整' : readonly ? '盘点详情' : '编辑盘点'}
          </Title>
        </div>
        <Space>
          <Button onClick={() => navigate('/adjusts')}>返回</Button>
          <BatchArchives/>
          {!readonly && canEdit ? (
            <>
              <Button disabled={loading || saving} onClick={() => setPickerOpen(true)}>批量加入</Button>
              <Button disabled={loading || saving} onClick={refreshBookQuantities}>重新核对账面</Button>
              <Button loading={saving} onClick={() => save(false)}>
                保存草稿
              </Button>
              <Button type="primary" loading={saving} onClick={() => save(true)}>
                确认调整
              </Button>
            </>
          ) : null}
        </Space>
      </Space>
      {pickerOpen && <AdjustMaterialPicker onClose={() => setPickerOpen(false)} onAdd={addMaterials} />}
      <p>当前按整仓数量盘点，请核对该物料所有库位。账面含冻结库存，未填写实盘的明细仅保存在本地草稿。</p>

       <Form name={`adjust-${id}`} form={form} layout="inline" style={{ marginBottom: 16 }} disabled={readonly || loading}>
        <Form.Item name="adjustType" label="类型" rules={[{ required: true }]}>
          <Select
            style={{ width: 140 }}
            options={[
              { value: 'inventory_check', label: '盘点' },
              { value: 'manual', label: '手工调整' },
            ]}
          />
        </Form.Item>
        <Form.Item name="reason" label="原因">
          <Input style={{ width: 180 }} />
        </Form.Item>
        <Form.Item name="warehouseRemark" label="库位备注">
          <LocationRemarkInput style={{ width: 200 }} />
        </Form.Item>
      </Form>

      <Table
        rowKey="key"
        loading={loading}
        pagination={false}
        columns={columns}
        dataSource={items}
        scroll={{ x: 1480 }}
        footer={
          readonly
            ? undefined
            : () => (
                <Button
                  type="dashed"
                  block
                  icon={<PlusOutlined />}
                  onClick={() =>
                    setItems((prev) => [
                      ...prev,
                      {
                        key: Date.now(),
                        materialId: undefined,
                        materialCode: '',
                        spec: '',
                        package: '',
                        bookQuantity: 0,
                        actualQuantity: null,
                        locationRemark: '',
                        remark: '',
                      },
                    ])
                  }
                >
                  添加明细
                </Button>
              )
        }
      />
    </div>
  );
}
import BatchArchives from '../../components/BatchArchives';
