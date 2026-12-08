import { useDataRefresh } from '../../workspace/useDataRefresh';
import {useLocalDraft} from '../../workspace/useLocalDraft';
import {usePageState} from '../../workspace/usePageState';
import {pickFields} from '../../workspace/localState';
import { useRef, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import Table from '../../components/StickyTable';
import MaterialSelect from '../../components/MaterialSelect';
import { useNavigate } from 'react-router-dom';
import { createPurchase, fetchPurchaseRequests, fetchPurchases } from '../../api/purchases';
import { fetchSuppliers } from '../../api/suppliers';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

const COLOR = {
  pending: 'default',
  ordering: 'processing',
  partial: 'warning',
  done: 'success',
  cancelled: 'default',
};

function todayText() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
}

function emptyCreateRow() {
  return {
    key: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    materialId: undefined,
    materialCode: '',
    materialName: '',
    spec: '',
    package: '',
    selected: true,
    qty: 0,
    quantity: undefined,
    unitPrice: undefined,
    remark: '',
  };
}

export default function PurchaseListPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = usePageState('page',1);
  const [pageSize, setPageSize] = usePageState('pageSize',20);
  const [q, setQ] = usePageState('query','');
  const [status, setStatus] = usePageState('status',undefined);
  const [requests, setRequests] = useState([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [createItems, setCreateItems] = useState([]);
  const [supplierId, setSupplierId] = useState();
  const [supplierName, setSupplierName] = useState('');
  const [orderDate, setOrderDate] = useState(todayText());
  const [expectDate, setExpectDate] = useState('');
  const [headerRemark, setHeaderRemark] = useState('');
  const [shipDest, setShipDest] = useState('warehouse');
  const [factoryName, setFactoryName] = useState('');
  const [suppliers, setSuppliers] = useState([]);
  const [saving, setSaving] = useState(false);
  const clearCreateDraft=useLocalDraft({name:'purchase-create',enabled:canEdit,
    value:createOpen ? {items:createItems.map(item=>pickFields(item,['key','materialId','materialCode','materialName','spec','package','quantity','unitPrice','remark'])),supplierId,supplierName,orderDate,expectDate,headerRemark,shipDest,factoryName} : null,
    apply:draft=>{
      setCreateItems(draft.items||[]);setSupplierId(draft.supplierId);setSupplierName(draft.supplierName||'');setOrderDate(draft.orderDate||todayText());
      setExpectDate(draft.expectDate||'');setHeaderRemark(draft.headerRemark||'');setShipDest(draft.shipDest||'warehouse');setFactoryName(draft.factoryName||'');setCreateOpen(true);
      fetchSuppliers({activeOnly:1}).then(data=>setSuppliers(data.list||[])).catch(()=>{});
    }});

  useDataRefresh(['purchases'], () => load(), { protectDraft: false });

  const loadSequence = useRef(0);

  async function load() {
    const sequence = ++loadSequence.current;
    setLoading(true);
    try {
      const [data, reqs] = await Promise.all([
        fetchPurchases({ page, pageSize, q, status }),
        fetchPurchaseRequests({ status: 'open', page: 1, pageSize: 50 }).catch(() => ({ list: [] })),
      ]);
      if (sequence !== loadSequence.current) return false;
      setList(data.list || []);
      setTotal(data.total || 0);
      setRequests(reqs.list || []);
    } catch (e) {
      message.error(e.message || '加载失败');
      return false;
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [page, pageSize, status]);

  function resetCreateHeader() {
    setSupplierId(undefined);
    setSupplierName('');
    setOrderDate(todayText());
    setExpectDate('');
    setHeaderRemark('');
    setShipDest('warehouse');
    setFactoryName('');
  }

  async function openBlank() {
    setCreateItems([emptyCreateRow()]);
    resetCreateHeader();
    setCreateOpen(true);
    try {
      const s = await fetchSuppliers({ activeOnly: 1 });
      setSuppliers(s.list || []);
    } catch {
      setSuppliers([]);
    }
  }

  function closeCreate() {
    clearCreateDraft(null);
    setCreateOpen(false);
    setCreateItems([]);
  }

  async function submitCreate() {
    const items = createItems
      .filter((it) => it.materialId && Number(it.quantity) > 0)
      .map((it) => ({
        materialId: it.materialId,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        remark: it.remark || undefined,
      }));
    if (!items.length) {
      message.error('请选择物料并填写采购数量');
      return;
    }
    if (!supplierId && !String(supplierName || '').trim()) {
      message.error('请选择供应商');
      return;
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
        sourceKind: 'other',
        items,
      });
      message.success(`已建立采购单 ${po.orderNo}`);
      closeCreate();
      navigate(`/purchases/${po.id}`);
    } catch (e) {
      message.error(e.message || '创建失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        采购管理
      </Title>

      {requests.length ? (
        <Card title="待处理采购需求" size="small" style={{ marginBottom: 16 }}>
          <Text type="secondary">
            备料提交的缺料需求。点进去按供应商、数量、品牌分次开采购单。
          </Text>
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            style={{ marginTop: 12 }}
            dataSource={requests}
            onRow={(row) => ({
              onClick: () => navigate(`/purchases/requests/${row.id}`),
              style: { cursor: 'pointer' },
            })}
            columns={[
              {
                title: '需求单号',
                dataIndex: 'requestNo',
                width: 140,
                render: (v, r) => (
                  <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate(`/purchases/requests/${r.id}`)}>
                    {v}
                  </Button>
                ),
              },
              {
                title: '生产单',
                dataIndex: 'workOrderNo',
                width: 140,
                render: (v, r) =>
                  v ? (
                    <Button
                      type="link"
                      size="small"
                      style={{ padding: 0 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/production/${r.workOrderId}`);
                      }}
                    >
                      {v}
                    </Button>
                  ) : (
                    '-'
                  ),
              },
              { title: '产品', dataIndex: 'productName', ellipsis: true, render: (v) => v || '-' },
              { title: '物料种数', dataIndex: 'itemCount', width: 90 },
              { title: '提交时间', dataIndex: 'createdAt', width: 160, render: (v) => (v ? String(v).slice(0, 16) : '-') },
              {
                title: '操作',
                width: 80,
                render: (_, row) => (
                  <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate(`/purchases/requests/${row.id}`)}>
                    开单
                  </Button>
                ),
              },
            ]}
          />
        </Card>
      ) : null}

      <Title level={4}>采购单</Title>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="单号/供应商/生产单"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={() => {
            setPage(1);
            load();
          }}
          style={{ width: 220 }}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 140 }}
          value={status}
          onChange={setStatus}
          options={[
            { value: 'pending', label: '待采购' },
            { value: 'ordering', label: '采购中' },
            { value: 'partial', label: '部分到货' },
            { value: 'done', label: '采购完成' },
            { value: 'cancelled', label: '已取消' },
          ]}
        />
        <Button
          icon={<SearchOutlined />}
          onClick={() => {
            setPage(1);
            load();
          }}
        >
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={load}>
          刷新
        </Button>
        {canEdit ? (
          <Button type="primary" icon={<PlusOutlined />} onClick={openBlank}>
            新建采购单
          </Button>
        ) : null}
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={list}
        pagination={{
          current: page,
          pageSize,
          total,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
        columns={[
          { title: '采购单号', dataIndex: 'orderNo', width: 140 },
          { title: '供应商', dataIndex: 'supplierName', render: (v) => v || '-' },
          { title: '发往', dataIndex: 'shipToLabel', width: 120, render: (v, r) => v || (r.shipTo ? r.shipTo : '公司仓库') },
          { title: '来源', dataIndex: 'sourceKindLabel', width: 100, render: (v) => v || '-' },
          { title: '下单日期', dataIndex: 'orderDate', width: 120, render: (v) => v || '-' },
          { title: '预计交期', dataIndex: 'expectDate', width: 120, render: (v) => v || '-' },
          {
            title: '当前状态',
            dataIndex: 'statusLabel',
            width: 100,
            render: (t, r) => <Tag color={COLOR[r.displayStatus || r.status]}>{t}</Tag>,
          },
          {
            title: '来源生产单',
            dataIndex: 'workOrderNo',
            width: 140,
            render: (v, r) =>
              v ? (
                <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate(`/production/${r.workOrderId}`)}>
                  {v}
                </Button>
              ) : (
                '-'
              ),
          },
          { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v || '-' },
          {
            title: '操作',
            width: 80,
            render: (_, row) => (
              <Button type="link" onClick={() => navigate(`/purchases/${row.id}`)}>
                详情
              </Button>
            ),
          },
        ]}
      />

      <Modal
        title="新建采购单"
        open={createOpen}
        onCancel={async()=>{if(await clearCreateDraft.confirmDiscard())closeCreate();}}
        onOk={submitCreate}
        confirmLoading={saving}
        okText="建立采购单"
        width={1100}
        destroyOnHidden
      >
        <Text type="secondary">自行选择供应商和物料。一张采购单只能属于一个供应商。</Text>
        <Space wrap style={{ margin: '12px 0' }}>
          <Select
            showSearch
            allowClear
            placeholder="供应商"
            style={{ width: 220 }}
            value={supplierId}
            optionFilterProp="label"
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
            disabled={!!supplierId}
            onChange={(e) => setSupplierName(e.target.value)}
          />
          <Input
            style={{ width: 150 }}
            placeholder="下单日期 YYYY-MM-DD"
            value={orderDate}
            onChange={(e) => setOrderDate(e.target.value)}
          />
          <Input
            style={{ width: 150 }}
            placeholder="预计交期 YYYY-MM-DD"
            value={expectDate}
            onChange={(e) => setExpectDate(e.target.value)}
          />
          <Input
            style={{ width: 260 }}
            placeholder="整单备注"
            value={headerRemark}
            onChange={(e) => setHeaderRemark(e.target.value)}
          />
          <Select
            style={{ width: 150 }}
            value={shipDest}
            onChange={setShipDest}
            options={[
              { value: 'warehouse', label: '发往公司仓库' },
              { value: 'factory', label: '发往外协厂' },
            ]}
          />
          {shipDest === 'factory' ? (
            <Input
              style={{ width: 180 }}
              placeholder="外协厂名称，可不填"
              value={factoryName}
              onChange={(e) => setFactoryName(e.target.value)}
            />
          ) : null}
        </Space>
        <Table
          rowKey={(r) => r.key}
          size="small"
          pagination={false}
          dataSource={createItems}
          columns={[
            {
              title: '产品编码',
              dataIndex: 'materialCode',
              width: 160,
              render: (_, r, index) => (
                <MaterialSelect
                  value={r.materialId}
                  compact
                  onChange={(materialId, mat) => {
                    setCreateItems((prev) =>
                      prev.map((it, i) =>
                        i === index
                          ? {
                              ...it,
                              materialId,
                              materialCode: mat?.materialCode || '',
                              materialName: mat?.materialName || '',
                              spec: mat?.spec || '',
                              package: mat?.package || '',
                            }
                          : it
                      )
                    );
                  }}
                />
              ),
            },
            { title: '产品名称', dataIndex: 'materialName', width: 140, ellipsis: true, render: (v) => v || '-' },
            { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true, render: (v) => v || '-' },
            { title: '规格', dataIndex: 'package', width: 110, ellipsis: true, render: (v) => v || '-' },
            {
              title: '采购数量',
              dataIndex: 'quantity',
              width: 110,
              render: (v, r) => (
                <InputNumber
                  min={0}
                  size="small"
                  value={v}
                  style={{ width: '100%' }}
                  onChange={(n) =>
                    setCreateItems((prev) =>
                      prev.map((it) => (it.key === r.key ? { ...it, quantity: n } : it))
                    )
                  }
                />
              ),
            },
            {
              title: '采购单价',
              dataIndex: 'unitPrice',
              width: 110,
              render: (v, r) => (
                <InputNumber
                  min={0}
                  size="small"
                  value={v}
                  style={{ width: '100%' }}
                  onChange={(n) =>
                    setCreateItems((prev) =>
                      prev.map((it) => (it.key === r.key ? { ...it, unitPrice: n } : it))
                    )
                  }
                />
              ),
            },
            {
              title: '备注',
              dataIndex: 'remark',
              width: 160,
              render: (v, r) => (
                <Input
                  size="small"
                  placeholder="品牌/型号"
                  value={v || ''}
                  onChange={(e) =>
                    setCreateItems((prev) =>
                      prev.map((it) => (it.key === r.key ? { ...it, remark: e.target.value } : it))
                    )
                  }
                />
              ),
            },
            {
              title: '',
              width: 60,
              render: (_, r) => (
                <Button
                  type="link"
                  size="small"
                  danger
                  onClick={() =>
                    setCreateItems((prev) =>
                      prev.length <= 1 ? [emptyCreateRow()] : prev.filter((it) => it.key !== r.key)
                    )
                  }
                >
                  删
                </Button>
              ),
            },
          ]}
        />
        <Button
          type="dashed"
          style={{ marginTop: 8, width: '100%' }}
          icon={<PlusOutlined />}
          onClick={() => setCreateItems((prev) => [...prev, emptyCreateRow()])}
        >
          添加物料
        </Button>
      </Modal>
    </div>
  );
}
