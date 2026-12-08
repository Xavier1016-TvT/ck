import { useState } from 'react';
import { Button, Select, Space, Typography } from 'antd';

const cleared = { batchId: null, selectionBrand: null, selectionSupplier: null, selectionRemark: null };

export default function OutboundStrategySelect({ row, readonly, onChange }) {
  const [stage, setStage] = useState(null);
  const special = row.selectionMode === 'restricted';
  const fields = [
    ['selectionBrand', '品牌', row.brandOptions],
    ['selectionSupplier', '供应商', row.supplierOptions],
    ['batchId', '批次', (row.batches || []).map((b) => ({ value: b.id, label: `${b.lotNo}（可扣 ${b.unfrozenQty ?? b.remainingQty}）` }))],
    ['selectionRemark', '入库备注', row.remarkOptions],
  ];
  const selected = fields.filter(([field]) => row[field] != null && row[field] !== '');
  const summary = selected.map(([field, label]) => {
    const value = field === 'batchId'
      ? row.batches?.find((b) => b.id === row.batchId)?.lotNo || row.batchAllocs?.find((b) => b.batchId === row.batchId)?.lotNo || row.batchId
      : row[field];
    return `${label} > ${value}`;
  }).join('；');
  const current = fields.find(([field]) => field === stage);
  const reset = () => { onChange({ selectionMode: 'fifo', ...cleared }); setStage(null); };

  if (!special) return readonly ? 'FIFO自动出库' : <Select aria-label="出库策略" value="fifo" style={{ width: '100%' }}
    options={[{ value: 'fifo', label: 'FIFO自动出库' }, { value: 'restricted', label: '指定条件出库' }]}
    onChange={(mode) => {
      if (mode === 'restricted') { onChange({ selectionMode: mode, ...cleared }); setStage('type'); }
    }} />;

  return <Space direction="vertical" size={4} style={{ width: '100%' }}>
    <Typography.Text strong style={{ color: '#ad6800', overflowWrap: 'anywhere' }}>
      {selected.length ? `指定条件 > ${summary}` : '指定条件出库 · 尚未完成选择'}
    </Typography.Text>
    {!readonly && <>
      {(stage === 'type' || (!stage && !selected.length)) && <>
        {selected.length > 1 && <Typography.Text type="secondary">原有组合条件仍生效，选择新的值后将替换全部条件。</Typography.Text>}
        <Select aria-label="指定类型" placeholder="选择指定类型" value={undefined} style={{ width: '100%' }}
          options={fields.map(([value, label]) => ({ value, label }))} onChange={setStage} />
      </>}
      {current && <>
        <Select aria-label={`选择${current[1]}`} placeholder={`选择${current[1]}`} showSearch optionFilterProp="label"
          style={{ width: '100%' }} value={row[current[0]] ?? undefined} options={current[2] || []}
          notFoundContent="暂无可选批次条件"
          onChange={(value) => { onChange({ ...cleared, selectionMode: 'restricted', [current[0]]: value }); setStage(null); }} />
        <Button size="small" type="link" onClick={() => setStage('type')}>返回指定类型</Button>
      </>}
      <Space>
        {!stage && selected.length > 0 && <Button size="small" type="link" onClick={() => setStage('type')}>修改条件</Button>}
        <Button size="small" type="link" onClick={reset}>返回FIFO自动出库</Button>
      </Space>
    </>}
  </Space>;
}
