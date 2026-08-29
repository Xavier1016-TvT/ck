import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Input, Modal, Select, Space, Table, Typography, message } from 'antd';
import LocationRemarkInput from './LocationRemarkInput';
import { fetchInventoryFilterOptions, fetchLocationUpdateBatches, updateBatchLocations } from '../api/stock';

const { Text, Paragraph } = Typography;

export default function LocationUpdateModal({ open, onClose, onSuccess }) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [locationFilter, setLocationFilter] = useState(undefined);
  const [keyword, setKeyword] = useState('');
  const [locationOptions, setLocationOptions] = useState([]);
  const [selectedRowKeys, setSelectedRowKeys] = useState([]);
  const [bulkLocation, setBulkLocation] = useState('');
  const [drafts, setDrafts] = useState({});

  const loadOptions = useCallback(() => {
    fetchInventoryFilterOptions()
      .then((data) => setLocationOptions(data.locations || []))
      .catch(() => {});
  }, []);

  const loadBatches = useCallback(
    async (next = {}) => {
      const p = next.page ?? page;
      const ps = next.pageSize ?? pageSize;
      const loc = next.locationFilter !== undefined ? next.locationFilter : locationFilter;
      const q = next.keyword !== undefined ? next.keyword : keyword;
      setLoading(true);
      try {
        const data = await fetchLocationUpdateBatches({
          page: p,
          pageSize: ps,
          location: loc,
          q,
        });
        setList(data.list || []);
        setTotal(data.total || 0);
        setPage(data.page || p);
        setPageSize(data.pageSize || ps);
        setDrafts((prev) => {
          const nextDrafts = { ...prev };
          for (const row of data.list || []) {
            if (nextDrafts[row.batchId] === undefined) {
              nextDrafts[row.batchId] = row.locationRemark || '';
            }
          }
          return nextDrafts;
        });
      } catch (err) {
        message.error(err.message || '加载批次失败');
      } finally {
        setLoading(false);
      }
    },
    [page, pageSize, locationFilter, keyword]
  );

  useEffect(() => {
    if (!open) return;
    loadOptions();
    setSelectedRowKeys([]);
    setBulkLocation('');
    setDrafts({});
    setLocationFilter(undefined);
    setKeyword('');
    setPage(1);
    loadBatches({ page: 1, locationFilter: undefined, keyword: '' });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const locationSelectOptions = useMemo(
    () => locationOptions.map((v) => ({ value: v, label: v })),
    [locationOptions]
  );

  function patchDraft(batchId, locationRemark) {
    setDrafts((prev) => ({ ...prev, [batchId]: locationRemark }));
  }

  function applyBulkToSelected() {
    const target = String(bulkLocation || '').trim();
    if (!target) {
      message.warning('请先填写新库位');
      return;
    }
    if (!selectedRowKeys.length) {
      message.warning('请先勾选要更新的批次');
      return;
    }
    setDrafts((prev) => {
      const next = { ...prev };
      for (const id of selectedRowKeys) next[id] = target;
      return next;
    });
    message.success(`已将 ${selectedRowKeys.length} 条新库位填入表格，请确认后保存`);
  }

  async function handleSave() {
    const targetRows =
      selectedRowKeys.length > 0
        ? list.filter((row) => selectedRowKeys.includes(row.batchId))
        : list;

    const updates = targetRows
      .map((row) => ({
        batchId: row.batchId,
        locationRemark: drafts[row.batchId] ?? row.locationRemark ?? '',
      }))
      .filter((row) => {
        const original = list.find((it) => it.batchId === row.batchId)?.locationRemark || '';
        const next = String(row.locationRemark || '').trim();
        return next !== String(original).trim();
      });

    if (!updates.length) {
      message.warning(selectedRowKeys.length ? '选中批次库位未改动' : '当前页没有库位变更');
      return;
    }

    setSaving(true);
    try {
      const result = await updateBatchLocations({ updates });
      message.success(`已更新 ${result.updated} 条库位`);
      setSelectedRowKeys([]);
      await loadBatches({ page });
      onSuccess?.();
    } catch (err) {
      message.error(err.message || '保存失败');
    } finally {
      setSaving(false);
    }
  }

  const columns = [
    { title: '编码', dataIndex: 'materialCode', width: 100 },
    { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true, render: (v) => v || '-' },
    { title: '规格', dataIndex: 'package', width: 100, ellipsis: true, render: (v) => v || '-' },
    { title: '剩余', dataIndex: 'remainingQty', width: 72 },
    {
      title: '原库位',
      dataIndex: 'locationRemark',
      width: 110,
      ellipsis: true,
      render: (v) => v || <Text type="secondary">（空）</Text>,
    },
    {
      title: '新库位',
      dataIndex: 'batchId',
      width: 160,
      render: (batchId) => (
        <LocationRemarkInput
          value={drafts[batchId] ?? ''}
          onChange={(val) => patchDraft(batchId, val)}
          placeholder="货架位"
        />
      ),
    },
    { title: '入库日', dataIndex: 'inboundDate', width: 100, render: (v) => v || '-' },
  ];

  return (
    <Modal
      title="库位更新"
      open={open}
      onCancel={onClose}
      width={980}
      destroyOnClose
      footer={
        <Space wrap>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={saving} onClick={handleSave}>
            保存变更
          </Button>
        </Space>
      }
    >
      <Paragraph type="secondary" style={{ marginBottom: 12 }}>
        只改库位备注，不动库存数量。适合门口临时堆放后搬到货架的场景。勾选批次后批量填新库位，或在表格里逐条改。
      </Paragraph>

      <Space wrap style={{ marginBottom: 12 }} align="start">
        <Select
          allowClear
          showSearch
          placeholder="按当前库位筛选"
          style={{ width: 200 }}
          value={locationFilter}
          options={locationSelectOptions}
          optionFilterProp="label"
          onChange={(v) => {
            setLocationFilter(v);
            setPage(1);
            loadBatches({ page: 1, locationFilter: v });
          }}
        />
        <Input
          allowClear
          placeholder="编码 / 型号 / 规格"
          style={{ width: 200 }}
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onPressEnter={() => {
            setPage(1);
            loadBatches({ page: 1, keyword });
          }}
        />
        <Button
          onClick={() => {
            setPage(1);
            loadBatches({ page: 1 });
          }}
        >
          查询
        </Button>
      </Space>

      <Space wrap style={{ marginBottom: 12 }} align="center">
        <Text type="secondary">批量新库位</Text>
        <LocationRemarkInput
          value={bulkLocation}
          onChange={setBulkLocation}
          style={{ width: 180 }}
          placeholder="如 A-01-03"
        />
        <Button onClick={applyBulkToSelected} disabled={!selectedRowKeys.length}>
          应用到选中 ({selectedRowKeys.length})
        </Button>
      </Space>

      <Table
        rowKey="batchId"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 860, y: 360 }}
        rowSelection={{
          selectedRowKeys,
          onChange: setSelectedRowKeys,
        }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          pageSizeOptions: ['20', '50', '100', '200'],
          showTotal: (t) => `共 ${t} 条在库批次`,
          onChange: (p, ps) => loadBatches({ page: p, pageSize: ps }),
        }}
        locale={{ emptyText: '没有在库批次，或筛选无结果' }}
      />
    </Modal>
  );
}
