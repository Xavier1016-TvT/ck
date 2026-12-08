import {useEffect,useState} from 'react';
import {App,Alert,Button,Input,Modal,Radio,Select,Space,Table,Tag} from 'antd';
import MaterialSelect from '../../components/MaterialSelect';
import {request} from '../../api/client';
import {useUnsavedChanges,useWorkspaceActive} from '../../workspace/WorkspaceContext';

const api='/api/loose-materials';
const empty={mode:'free',name:'',specification:'',package:'',brand:'',remark:''};
const labels={name:'型号／名称',specification:'规格',package:'封装',brand:'品牌',remark:'备注'};
export default function LooseDrafts({canEdit,zones,onPublished,recordRequest}){
  const {message,modal}=App.useApp(),active=useWorkspaceActive();
  const [data,setData]=useState({available:false,items:[]}),[notes,setNotes]=useState([]);
  const [editor,setEditor]=useState(null),[baseline,setBaseline]=useState(''),[busy,setBusy]=useState(false),[logs,setLogs]=useState(null);
  const [managerOpen,setManagerOpen]=useState(false);
  useUnsavedChanges(!!editor&&JSON.stringify(editor)!==baseline);
  async function load(){
    try{
      const [drafts,records]=await Promise.all([request(api+'/drafts'),request(api+'/notes')]);
      setData(drafts);setNotes(records);
    }catch(e){message.error(e.message);}
  }
  useEffect(()=>{if(active)void load();},[active]);
  function open(value){setEditor(value);setBaseline(JSON.stringify(value));}
  useEffect(()=>{
    if(!recordRequest)return;
    const r=recordRequest.row;
    if(recordRequest.action==='logs'){
      request(api+'/notes/'+r.id+'/logs').then(setLogs).catch(e=>message.error(e.message));
    }else{
      open({...r,zoneId:r.zone_id,noteId:r.id,mode:'free',updatedAt:r.updated_at});
    }
  },[recordRequest]);
  function patch(key,value){setEditor(e=>({...e,[key]:value}));}
  async function close(){
    if(JSON.stringify(editor)!==baseline&&!await modal.confirm({title:'放弃本次尚未保存的修改？',content:'已保存到 ERP 的草稿仍然保留。'}))return;
    setEditor(null);
  }
  async function save(){
    setBusy(true);
    try{
      if(editor.noteId){
        await request(api+'/notes/'+editor.noteId,{method:'PATCH',body:JSON.stringify(editor)});
      }else{
        const {draftId,...body}=editor;
        await request(api+'/drafts'+(draftId?'/'+draftId:''),{method:draftId?'PATCH':'POST',body:JSON.stringify(body)});
      }
      setEditor(null);message.success(editor.noteId?'登记已保存':'草稿已保存到 ERP');await load();
      if(editor.noteId)await onPublished();
    }catch(e){message.error(e.message);}finally{setBusy(false);}
  }
  async function publish(row){
    if(!await modal.confirm({title:'确认登记这条散料？',content:'将从草稿转为散料登记。'}))return;
    setBusy(true);
    try{await request(api+'/drafts/'+row.id+'/publish',{method:'POST',body:JSON.stringify({revision:row.revision})});await load();await onPublished();message.success('已登记');}
    catch(e){message.error(e.message);}finally{setBusy(false);}
  }
  async function discard(row){
    if(!await modal.confirm({title:'删除这条草稿？',okButtonProps:{danger:true}}))return;
    try{await request(api+'/drafts/'+row.id,{method:'DELETE',body:JSON.stringify({revision:row.revision})});await load();}
    catch(e){message.error(e.message);}
  }
  const zoneName=id=>zones.find(z=>z.id===id)?.name||'未填写';
  const columns=[
    {title:'型号／名称',render:(_,r)=>r.payload.mode==='coded'
      ?<div>{[r.material_name,r.material_spec].filter(Boolean).join(' · ')||'未选择物料'}<br/><small>{r.material_code||''}</small></div>
      :r.payload.name||'未填写'},
    {title:'规格／封装',render:(_,r)=>r.payload.mode==='coded'?r.material_package||'—':[r.payload.specification,r.payload.package].filter(Boolean).join(' · ')||'—'},
    {title:'区域',render:(_,r)=>zoneName(r.payload.zoneId)},
    {title:'备注',render:(_,r)=>r.payload.remark},
    {title:'最后保存',dataIndex:'updated_at'},
    {title:'操作',render:(_,r)=>canEdit&&<Space wrap>
      <Button disabled={busy} onClick={()=>open({...r.payload,draftId:r.id,revision:r.revision})}>继续编辑</Button>
      <Button disabled={busy} onClick={()=>publish(r)}>确认登记</Button>
      <Button danger disabled={busy} onClick={()=>discard(r)}>删除</Button>
    </Space>},
  ];
  if(!data.available)return <Alert style={{marginTop:16}} type="info" message="无编码散料和多条 ERP 草稿尚未升级，原有散料登记可继续使用。"/>;
  return <>
    <Button onClick={()=>{setManagerOpen(true);void load();}}>草稿与无档案散料</Button>
    <Modal title="散料草稿与无档案登记" open={managerOpen&&active} onCancel={()=>setManagerOpen(false)}
      footer={null} width="min(1100px, calc(100vw - 32px))" styles={{body:{maxHeight:'70vh',overflowY:'auto'}}}>
    <h4>散料草稿</h4>
    <Space style={{marginBottom:12}}>
      {canEdit&&<Button type="primary" onClick={()=>open({...empty})}>新增散料草稿</Button>}
      <Button onClick={load}>刷新草稿与无编码登记</Button>
      <span>没有档案也能登记，直接填写型号；支持保存多条草稿</span>
    </Space>
    <Table size="small" rowKey="id" dataSource={data.items} columns={columns} pagination={{pageSize:10}}/>
    <h4>无编码散料登记</h4>
    <Table size="small" rowKey="id" dataSource={notes} pagination={{pageSize:10}} columns={[
      {title:'型号／名称',dataIndex:'name'},{title:'规格',dataIndex:'specification'},{title:'封装',dataIndex:'package'},
      {title:'品牌',dataIndex:'brand'},{title:'区域',dataIndex:'zone_name'},{title:'备注',dataIndex:'remark'},
      {title:'状态',render:(_,r)=><Tag color={r.status==='available'?'green':'default'}>{r.status==='available'?'有料':'已无'}</Tag>},
      {title:'操作',render:(_,r)=><Space>
        {canEdit&&<Button onClick={()=>open({...r,zoneId:r.zone_id,noteId:r.id,mode:'free',updatedAt:r.updated_at})}>编辑</Button>}
        <Button onClick={async()=>{try{setLogs(await request(api+'/notes/'+r.id+'/logs'));}catch(e){message.error(e.message);}}}>记录</Button>
      </Space>},
    ]}/>
    </Modal>
    <Modal title={editor?.noteId?'编辑无编码散料':'散料草稿'} open={!!editor&&active} onCancel={()=>{if(!busy)void close();}}
      maskClosable={!busy} closable={!busy} confirmLoading={busy} onOk={save} okText={editor?.noteId?'保存登记':'保存草稿'} cancelButtonProps={{disabled:busy}}>
      <Space direction="vertical" style={{width:'100%'}}>
        {!editor?.noteId&&<Radio.Group disabled={busy} value={editor?.mode} onChange={e=>patch('mode',e.target.value)} options={[{value:'free',label:'无编码／试验物料'},{value:'coded',label:'已有物料档案'}]}/>}
        {editor?.mode==='coded'
          ?<MaterialSelect compact={false} value={editor.materialId} disabled={busy} onChange={value=>patch('materialId',value)}/>
          :Object.entries(labels).filter(([key])=>key!=='remark').map(([key,label])=><label key={key} style={{width:'100%'}}>{label}<Input disabled={busy} maxLength={300} value={editor?.[key]} onChange={e=>patch(key,e.target.value)}/></label>)}
        <label>散料区域</label>
        <Select disabled={busy} allowClear style={{width:'100%'}} placeholder="草稿可暂不填写" value={editor?.zoneId}
          options={zones.map(z=>({value:z.id,label:z.name}))} onChange={value=>patch('zoneId',value)}/>
        <Input.TextArea disabled={busy} placeholder="备注" maxLength={2000} value={editor?.remark} onChange={e=>patch('remark',e.target.value)}/>
        {editor?.noteId&&<Select disabled={busy} value={editor.status} options={[{value:'available',label:'有料'},{value:'empty',label:'已无'}]} onChange={value=>patch('status',value)}/>}
      </Space>
    </Modal>
    <Modal title="无编码散料操作记录" open={!!logs&&active} onCancel={()=>setLogs(null)} footer={null} width={760}>
      <Table size="small" rowKey="id" dataSource={logs||[]} columns={[{title:'时间',dataIndex:'created_at'},{title:'操作人',dataIndex:'operator_name'},
        {title:'记录',render:(_,r)=>{const after=JSON.parse(r.after_json);return <div>{after.name} · {after.specification} · {after.package} · {after.brand}<br/>区域 #{after.zone_id} · {after.status==='available'?'有料':'已无'}<br/>{after.remark}</div>;}}]}/>
    </Modal>
  </>;
}
