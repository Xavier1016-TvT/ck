import { useState } from 'react';
import { Alert, Button, Descriptions, Input, Modal, Radio, Space, message } from 'antd';
import MaterialSelect from '../../components/MaterialSelect';
import { request } from '../../api/client';

const fields = [
  ['materialCode','编码','material_code'], ['materialName','名称','material_name'],
  ['spec','型号 / 规格','spec'], ['package','封装','package'], ['brand','品牌','manufacturer'],
];

function Archive({ title, row }) {
  return <Descriptions title={title} size="small" column={2} items={fields.map(([key,label,column]) => ({
    key, label, children: row[column] || '—',
  }))} />;
}

export default function MaterialArchiveCorrectionModal({ historyId, onClose, onSaved }) {
  const [sourceId, setSource] = useState(null);
  const [mode, setMode] = useState('existing');
  const [targetId, setTarget] = useState(null);
  const [material, setMaterial] = useState({});
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState(null);
  const [history, setHistory] = useState(null);
  const [busy, setBusy] = useState(false);
  const change = (setter, value) => { setter(value); setPreview(null); };
  async function loadHistory(id) {
    setBusy(true);
    try { setHistory(await request('/api/materials/'+id+'/archive-correction')); }
    catch (error) { message.error(error.message); }
    finally { setBusy(false); }
  }
  async function submit(apply) {
    setBusy(true);
    try {
      const data = await request('/api/materials/'+sourceId+'/archive-correction'+(apply?'':'-preview'), {
        method: 'POST', body: JSON.stringify({ mode, targetId, material, reason, token: preview?.token }),
      });
      if (apply) { message.success('档案纠正完成'); onSaved(); }
      else setPreview(data);
    } catch (error) { message.error(error.message); }
    finally { setBusy(false); }
  }
  return <Modal open title={historyId?'档案纠正记录':'物料档案纠正'} width={760}
    onCancel={() => !busy && onClose()} footer={null} maskClosable={false}>
    {historyId ? <>
      {!history && <Button loading={busy} onClick={() => loadHistory(historyId)}>查询纠正记录</Button>}
      {history && (!history.available ? <Alert message="档案纠正尚未安装" /> :
        history.path.length ? history.path.map(row => <div key={row.source_id}>
          <Archive title="原档案（已停用）" row={JSON.parse(row.source_after)} />
          <Archive title={row.mode === 'new' ? '新建正确档案' : '已有正确档案'} row={JSON.parse(row.target_snapshot)} />
          <p>{row.created_at} · 操作人编号 {row.operator_id} · {row.reason}</p>
        </div>) : <Alert message="没有档案纠正记录" />)}
    </> : <Space direction="vertical" style={{width:'100%'}}>
      <MaterialSelect value={sourceId} disabled={busy} placeholder="选择错误物料"
        onChange={(id, option) => { change(setSource,id); setMaterial({category:option?.category,subcategory:option?.subcategory}); }} />
      <Radio.Group disabled={busy} value={mode} onChange={e => change(setMode,e.target.value)}
        options={[{label:'纠正到已有编码',value:'existing'},{label:'新建正确物料',value:'new'}]} />
      {mode === 'existing' ? <MaterialSelect value={targetId} disabled={busy} placeholder="选择正确物料" onChange={id => change(setTarget,id)} /> :
        fields.map(([key,label]) => <Input key={key} disabled={busy} aria-label={label} placeholder={label}
          value={material[key] || ''} onChange={e => change(setMaterial,{...material,[key]:e.target.value})} />)}
      {mode === 'new' && <span>沿用原档案分类，填写正确编码和型号。</span>}
      <Input.TextArea disabled={busy} placeholder="纠正原因" value={reason} onChange={e => setReason(e.target.value)} />
      {preview && <>
        <Archive title="原档案（确认后停用）" row={preview.source} />
        <Archive title="正确档案" row={preview.target} />
        {preview.blockers.map(item => <Alert type="warning" message={item} key={item} />)}
      </>}
      <Space>
        <Button loading={busy} disabled={!sourceId || (mode==='existing'&&!targetId)} onClick={() => submit(false)}>预览</Button>
        <Button type="primary" loading={busy} disabled={!preview || preview.blockers.length>0 || !reason.trim()} onClick={() => submit(true)}>确认纠正</Button>
      </Space>
    </Space>}
  </Modal>;
}
