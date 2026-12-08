import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, App, Button, Input, Modal, Select, Space, Tag, Typography } from 'antd';
import Table from '../../components/StickyTable';
import MaterialSelect from '../../components/MaterialSelect';
import { useAuth } from '../../auth/AuthContext';
import { useUnsavedChanges, useWorkspaceActive } from '../../workspace/WorkspaceContext';
import { listLoose, listZones, saveLoose, saveZone, looseLogs } from '../../api/looseMaterials';
import { useLocalDraft } from '../../workspace/useLocalDraft';
import LooseDrafts from './LooseDrafts';

const labels = { create:'新增散料登记',move:'修改区域',remark:'修改备注',empty:'标记已无',restore:'恢复有料',rename_zone:'区域改名' };
function logDescription(row) {
  const before=JSON.parse(row.before_json || '{}'),after=JSON.parse(row.after_json);
  if(row.action==='create')return `位置：${after.zoneName || '—'}；备注：${after.remark || '—'}`;
  if(row.action==='move')return `${before.zoneName} → ${after.zoneName}`;
  if(row.action==='remark')return `${before.remark || '（空）'} → ${after.remark || '（空）'}`;
  if(row.action==='rename_zone')return `${before.name} → ${after.name}`;
  return row.action==='empty'?'有料 → 已无':'已无 → 有料';
}
export default function LooseMaterialsPage() {
  const active = useWorkspaceActive();
  const { user } = useAuth();
  const canEdit = ['admin','warehouse'].includes(user?.role);
  const { message, modal } = App.useApp();
  const [params,setParams] = useSearchParams();
  const materialId = params.get('materialId') || '';
  const [q,setQ] = useState('');
  const [filters,setFilters] = useState({q:'',zoneId:'',status:'',page:1});
  const [data,setData] = useState({items:[],total:0});
  const [zones,setZones] = useState([]);
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(false);
  const [saving,setSaving] = useState(false);
  const [editor,setEditor] = useState(null);
  const [baseline,setBaseline] = useState('');
  const [draftHidden,setDraftHidden] = useState(false);
  const clearDraft=useLocalDraft({
    name:'loose-material-editor',enabled:canEdit,
    value:{editor,baseline},
    apply:saved=>{
      setEditor(saved.editor||null);
      setBaseline(saved.baseline||'');
      setDraftHidden(!!saved.editor);
    },
  });
  const [zoneOpen,setZoneOpen] = useState(false);
  const [zoneEdit,setZoneEdit] = useState(null);
  const [zoneBaseline,setZoneBaseline] = useState('');
  const [history,setHistory] = useState(null);
  const [recordRequest,setRecordRequest]=useState(null);
  const requestId = useRef(0);
  const recordDirty = editor !== null && JSON.stringify(editor)!==baseline;
  const zoneDirty = zoneEdit !== null && JSON.stringify(zoneEdit)!==zoneBaseline;
  useUnsavedChanges(recordDirty || zoneDirty);
  const load = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true);
    try { const [rows,areas]=await Promise.all([listLoose({...filters,materialId}),listZones()]);if(current===requestId.current){setData(rows);setZones(areas);setError('');} }
    catch(e) {if(current===requestId.current)setError(e.message);}
    finally {if(current===requestId.current)setLoading(false);}
  },[filters,materialId]);
  useEffect(() => { if(active) void load(); },[active,load]);
  const changeFilter = (patch) => setFilters((f)=>({...f,...patch,page:1}));
  function editRecord(row) {
    if(editor){
      setDraftHidden(false);
      message.info('请先完成或放弃当前散料草稿');
      return;
    }
    const draft = row ? {id:row.id,materialId:row.material_id,zoneId:row.zone_id,remark:row.remark} : {materialId:materialId?Number(materialId):undefined,zoneId:undefined,remark:''};
    setEditor(draft);setBaseline(JSON.stringify(draft));setDraftHidden(false);
  }
  async function discard(dirty, close) {
    if(!dirty || await modal.confirm({title:'放弃未保存内容？',okText:'放弃',cancelText:'继续编辑'})) close();
  }
  async function save() {
    if(!editor.materialId || !editor.zoneId) {message.warning('请选择现有物料和散料区域');return;}
    setSaving(true);
    try {
      if(editor.id){
        const latest=await listLoose({materialId:editor.materialId,page:1,pageSize:100});
        const original=JSON.parse(baseline);
        const current=latest.items.find(row=>row.id===editor.id);
        if(!current||current.zone_id!==original.zoneId||current.remark!==original.remark){
          message.warning('该记录已发生变化，请保留草稿内容并重新核对后编辑');
          return;
        }
      }
      await saveLoose(editor,editor.id);setEditor(null);setBaseline('');
      clearDraft({editor:null,baseline:''});message.success('已保存');await load();
    }
    catch(e){message.error(e.message);}finally{setSaving(false);}
  }
  async function toggle(row) {
    setSaving(true);
    try {await saveLoose({status:row.status==='available'?'empty':'available'},row.id);message.success('状态已更新');await load();}
    catch(e){message.error(e.message);}finally{setSaving(false);}
  }
  function editZone(row) {
    const draft={id:row?.id,name:row?.name || ''};setZoneEdit(draft);setZoneBaseline(JSON.stringify(draft));
  }
  async function storeZone() {
    if(!zoneEdit.name.trim()){message.warning('请填写区域名称');return;}
    setSaving(true);
    try {await saveZone(zoneEdit,zoneEdit.id);setZoneEdit(null);await load();message.success('区域已保存');}
    catch(e){message.error(e.message);}finally{setSaving(false);}
  }
  async function showHistory(filter) {
    try{setHistory(await looseLogs(filter));}catch(e){message.error(e.message);}
  }
  const columns=[
    {title:'物料编码',dataIndex:'material_code',width:140,render:(v,r)=>r.record_kind==='free'?<Tag>无编码</Tag>:v},
    {title:'物料名称',dataIndex:'name',width:120,render:(v,r)=>v||r.material_name||'—'},
    {title:'型号',dataIndex:'spec',width:180},
    {title:'规格/封装',width:160,render:(_,r)=>[r.specification,r.package].filter(Boolean).join(' · ')||'—'},
    {title:'品牌',dataIndex:'brand',width:120},
    {title:'散料区域',dataIndex:'zone_name',width:140},
    {title:'状态',dataIndex:'status',width:90,render:v=><Tag color={v==='available'?'green':'default'}>{v==='available'?'有料':'已无'}</Tag>},
    {title:'备注',dataIndex:'remark',width:200},
    {title:'最后修改人',dataIndex:'updated_by_name',width:110},
    {title:'最后更新时间',dataIndex:'updated_at',width:165},
    {title:'创建人',dataIndex:'created_by_name',width:110},
    {title:'创建时间',dataIndex:'created_at',width:165},
    {title:'操作',width:210,render:(_,row)=>row.record_kind==='free'?<Space>
      {canEdit&&<Button type="link" onClick={()=>setRecordRequest({row,action:'edit'})}>编辑</Button>}
      <Button type="link" onClick={()=>setRecordRequest({row,action:'logs'})}>记录</Button>
    </Space>:<Space>{canEdit && <><Button type="link" onClick={()=>editRecord(row)}>编辑</Button><Button type="link" disabled={saving} onClick={()=>toggle(row)}>{row.status==='available'?'标记已无':'恢复有料'}</Button></>}<Button type="link" onClick={()=>showHistory({recordId:row.id})}>记录</Button></Space>},
  ];
  return <div>
    <Typography.Title level={3}>散料</Typography.Title>
    <Alert type="info" showIcon message="仅登记散料有无和位置，不计入正式库存，不参与生产、采购或盘点计算。" style={{marginBottom:16}} />
    {error && <Alert type="error" showIcon message={error} style={{marginBottom:16}} />}
    <Space wrap style={{marginBottom:16}}>
      <Input.Search aria-label="搜索散料物料" placeholder="编码 / 名称 / 型号 / 规格 / 备注" value={q} onChange={e=>setQ(e.target.value)} onSearch={()=>changeFilter({q})} allowClear style={{width:300}} />
      <Select aria-label="散料区域筛选" placeholder="全部区域" allowClear value={filters.zoneId || undefined} options={zones.map(z=>({value:z.id,label:z.name}))} onChange={v=>changeFilter({zoneId:v || ''})} style={{width:160}} />
      <Select aria-label="散料状态筛选" value={filters.status} options={[{value:'',label:'全部状态（有料优先）'},{value:'available',label:'有料'},{value:'empty',label:'已无'}]} onChange={v=>changeFilter({status:v})} style={{width:200}} />
      {materialId && <Button onClick={()=>setParams({})}>清除指定物料筛选</Button>}
      <Button onClick={load}>刷新</Button>
      <LooseDrafts canEdit={canEdit} zones={zones} onPublished={load} recordRequest={recordRequest}/>
      {canEdit && <><Button onClick={()=>editRecord(null)}>登记已有档案物料</Button>
        {editor&&<Button onClick={()=>setDraftHidden(false)}>继续本机档案草稿</Button>}
        <Button onClick={()=>setZoneOpen(true)}>区域管理</Button></>}
    </Space>
    <Table rowKey={r=>r.row_key||r.id} loading={loading} dataSource={data.items} columns={columns} scroll={{x:1760}} pagination={{current:filters.page,pageSize:30,total:data.total,showSizeChanger:false,onChange:page=>setFilters(f=>({...f,page}))}} />
    <Modal title={editor?.id?'编辑已有档案散料':'登记已有档案物料'} open={!!editor && !draftHidden && active}
      onCancel={()=>{if(!saving)setDraftHidden(true);}} closable={!saving} maskClosable={!saving}
      footer={<Space>
        <Button danger disabled={saving} onClick={()=>discard(true,()=>{
          setEditor(null);setBaseline('');clearDraft({editor:null,baseline:''});
        })}>放弃草稿</Button>
        <Button disabled={saving} onClick={()=>{setDraftHidden(true);message.success('草稿已保留在当前浏览器');}}>保存草稿</Button>
        <Button type="primary" loading={saving} onClick={save}>保存登记</Button>
      </Space>}>
      <Space direction="vertical" style={{width:'100%'}}>
        <Typography.Text type="secondary">填写内容自动暂存到当前浏览器，刷新后可继续草稿。</Typography.Text>
        <Typography.Text>现有物料</Typography.Text>
        <MaterialSelect compact={false} value={editor?.materialId} disabled={!!editor?.id || saving} onChange={materialId=>setEditor(e=>({...e,materialId}))} />
        <Typography.Text>散料区域</Typography.Text>
        <Select aria-label="选择散料区域" value={editor?.zoneId} disabled={saving} options={zones.map(z=>({value:z.id,label:z.name}))} onChange={zoneId=>setEditor(e=>({...e,zoneId}))} style={{width:'100%'}} placeholder="请选择散料区域" />
        {!zones.length && <Typography.Text type="secondary">尚未建立区域，请先到“区域管理”新增实际区域。</Typography.Text>}
        <Input.TextArea aria-label="散料备注" placeholder="备注（可选）" maxLength={2000} value={editor?.remark} disabled={saving} onChange={e=>setEditor(d=>({...d,remark:e.target.value}))} />
      </Space>
    </Modal>
    <Modal title="散料区域管理" open={zoneOpen && active} footer={null} onCancel={()=>setZoneOpen(false)}>
      <Button onClick={()=>editZone(null)} style={{marginBottom:12}}>新增区域</Button>
      <Table rowKey="id" dataSource={zones} pagination={false} columns={[{title:'区域名称',dataIndex:'name'},{title:'操作',render:(_,z)=><Space><Button type="link" onClick={()=>editZone(z)}>改名</Button><Button type="link" onClick={()=>showHistory({zoneId:z.id})}>记录</Button></Space>}]} />
    </Modal>
    <Modal title={zoneEdit?.id?'区域改名':'新增区域'} open={!!zoneEdit && active} onOk={storeZone} confirmLoading={saving} onCancel={()=>discard(zoneDirty,()=>setZoneEdit(null))} closable={!saving} maskClosable={!saving} cancelButtonProps={{disabled:saving}}>
      <Input aria-label="散料区域名称" maxLength={80} value={zoneEdit?.name} disabled={saving} onChange={e=>setZoneEdit(z=>({...z,name:e.target.value}))} />
    </Modal>
    <Modal title="简单操作记录（最近200条）" open={history!==null && active} onCancel={()=>setHistory(null)} footer={null} width={850}>
      <Table rowKey="id" dataSource={history || []} pagination={{pageSize:10}} columns={[{title:'时间',dataIndex:'created_at'},{title:'操作人',dataIndex:'operator_name'},{title:'操作',dataIndex:'action',render:a=>labels[a]},{title:'变更内容',render:(_,r)=><span style={{overflowWrap:'anywhere'}}>{logDescription(r)}</span>}]} />
    </Modal>
  </div>;
}
