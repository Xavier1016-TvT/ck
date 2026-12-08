import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Radio, Select, Space, message } from 'antd';
import Table from './StickyTable';
import { request } from '../api/client';
import { fetchInbounds, fetchInbound, fetchOutbounds, fetchOutbound, fetchInventoryFilterOptions } from '../api/stock';

export function fetchCountSnapshot(materialIds) {
  return request('/api/adjusts/material-snapshot', {
    method: 'POST', body: JSON.stringify({ materialIds }),
  });
}

const columns = [
  { title: '编码', dataIndex: 'materialCode' },
  { title: '名称', dataIndex: 'materialName' },
  { title: '型号', dataIndex: 'spec' },
  { title: '规格', dataIndex: 'package' },
  { title: '整仓账面', dataIndex: 'quantity' },
  { title: '库位备注', dataIndex: 'locationRemark' },
];
const pageSize = 20;

export default function AdjustMaterialPicker({ onClose, onAdd }) {
  const [mode, setMode] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [location, setLocation] = useState();
  const [locations, setLocations] = useState([]);
  const [type, setType] = useState('inbound');
  const [orderId, setOrderId] = useState();
  const [orders, setOrders] = useState([]);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState({ list: [], total: 0 });
  const [selected, setSelected] = useState([]);
  const [reviewed, setReviewed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const query = (extra = {}) => new URLSearchParams({
    page, pageSize, q: mode === 'search' ? keyword : '',
    location: mode === 'location' ? location || '' : '', ...extra,
  });
  const canList = mode !== 'location' || !!location;

  useEffect(() => {
    fetchInventoryFilterOptions().then(data => setLocations(data.locations || [])).catch(error => message.error(error.message));
  }, []);

  useEffect(() => {
    if (mode !== 'document') return;
    let active = true;
    const list = type === 'inbound' ? fetchInbounds : fetchOutbounds;
    list({ q: keyword, pageSize: 100 }).then(data => {
      if (active) setOrders(data.list || []);
    }).catch(error => { if (active) message.error(error.message); });
    return () => { active = false; };
  }, [mode, type, keyword]);

  useEffect(() => {
    let active = true;
    setResult({ list: [], total: 0 });
    setLoading(true);
    async function load() {
      if (!canList) return { list: [], total: 0 };
      if (mode !== 'document') return request('/api/adjusts/material-candidates?' + query());
      if (!orderId) return { list: [], total: 0 };
      const detail = await (type === 'inbound' ? fetchInbound : fetchOutbound)(orderId);
      const rows = await fetchCountSnapshot([...new Set(detail.items.map(item => item.materialId))]);
      return { list: rows, total: rows.length };
    }
    load().then(data => { if (active) setResult(data); })
      .catch(error => { if (active) message.error(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [mode, keyword, location, page, type, orderId, canList]);

  function resetSelection() {
    setSelected([]);
    setPage(1);
    setReviewed(false);
  }

  async function selectAll() {
    setBusy(true);
    try {
      const data = mode === 'document' ? result : await request('/api/adjusts/material-candidates?' + query({ all: '1' }));
      setSelected(data.list.map(row => row.materialId));
    } catch (error) { message.error(error.message); }
    finally { setBusy(false); }
  }

  async function add() {
    setBusy(true);
    try {
      const rows = await fetchCountSnapshot(selected);
      onAdd(rows);
    } catch (error) { message.error(error.message); }
    finally { setBusy(false); }
  }

  return <Modal open title="批量加入盘点物料" width={950} onCancel={() => { if (!busy) onClose(); }}
    onOk={add} okText={`加入已选 ${selected.length} 项`} confirmLoading={busy}
    okButtonProps={{ disabled: loading || !selected.length || (mode === 'location' && !reviewed) }}>
    <Space wrap style={{ marginBottom: 12 }}>
      <Radio.Group aria-label="物料来源" optionType="button" value={mode} disabled={busy} onChange={event => {
        setMode(event.target.value); setKeyword(''); setOrderId(undefined); resetSelection();
      }} options={[
        { value: 'all', label: '全部库存' }, { value: 'location', label: '按库位' },
        { value: 'document', label: '按单据' }, { value: 'search', label: '搜索选择' },
      ]} />
      {mode === 'location' && <Select showSearch allowClear style={{ width: 180 }} placeholder="选择库位"
        getPopupContainer={node => node.parentElement}
        value={location} disabled={busy} onChange={value => { setLocation(value); resetSelection(); }}
        options={locations.map(value => ({ value, label: value }))} />}
      {mode === 'search' && <Input placeholder="搜索编码、型号、规格" value={keyword} disabled={busy}
        onChange={event => { setKeyword(event.target.value); resetSelection(); }} />}
      {mode === 'document' && <>
        <Radio.Group aria-label="单据类型" optionType="button" value={type} disabled={busy} onChange={event => {
          setType(event.target.value); setOrders([]); setOrderId(undefined); resetSelection();
        }} options={[{ value: 'inbound', label: '入库单' }, { value: 'outbound', label: '出库单' }]} />
        <Select showSearch filterOption={false} placeholder="搜索并选择单号" style={{ width: 240 }}
          getPopupContainer={node => node.parentElement}
          disabled={busy} value={orderId} onSearch={setKeyword}
          onChange={value => { setOrderId(value); resetSelection(); }}
          options={orders.map(order => ({ value: order.id, label: order.orderNo }))} />
      </>}
      <Button disabled={busy || loading || !result.total} onClick={selectAll}>全选筛选结果（{result.total}）</Button>
      <Button disabled={busy || !selected.length} onClick={() => setSelected([])}>清空选择</Button>
      <span>已选 {selected.length} 项</span>
    </Space>
    {mode === 'location' && <Alert type="warning" showIcon
      title="当前按整仓数量盘点，请核对该物料所有库位。"
      description={<Checkbox checked={reviewed} disabled={busy}
        onChange={event => setReviewed(event.target.checked)}>本次将核对所有库位的整仓实盘数量</Checkbox>} />}
    <Table rowKey="materialId" columns={columns} dataSource={result.list} loading={loading}
      rowSelection={{ selectedRowKeys: selected, preserveSelectedRowKeys: true, onChange: setSelected,
        getCheckboxProps: () => ({ disabled: busy || loading }) }}
      pagination={mode === 'document' ? { pageSize } : { current: page, pageSize, total: result.total,
        showSizeChanger: false, onChange: setPage }} scroll={{ y: 340 }} />
  </Modal>;
}
