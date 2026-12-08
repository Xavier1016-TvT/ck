import{useEffect,useState}from'react';
import{App,Button,DatePicker,Descriptions,Image,Input,Modal,Select,Space,Table,Tabs,Upload}from'antd';
import{request,getToken}from'../api/client';
import{useAuth}from'../auth/AuthContext';
import{useWorkspaceActive}from'../workspace/WorkspaceContext';
const api='/api/batch-archives';
const photos=['实物整体','包装标签','数量照片','其他照片'],attachments=['供应商送货单','包装标签','采购随货资料','检验记录','其他资料'];
export default function BatchArchives(){
 const{message,modal}=App.useApp(),{user}=useAuth(),editable=['admin','warehouse'].includes(user?.role);
 const active=useWorkspaceActive();
 const[open,setOpen]=useState(false),[query,setQuery]=useState({}),[data,setData]=useState({items:[]}),[detail,setDetail]=useState(null),[busy,setBusy]=useState(false);
 const[photoType,setPhotoType]=useState(photos[0]),[attachmentType,setAttachmentType]=useState(attachments[0]);
 const[preview,setPreview]=useState(null);
 const[tab,setTab]=useState('photos');
 useEffect(()=>{
   if(!detail||!active||!editable||busy||!['photos','attachments'].includes(tab)||preview)return;
   const paste=e=>{
     const files=Array.from(e.clipboardData?.items||[]).filter(i=>i.kind==='file'&&i.type.startsWith('image/')).map(i=>i.getAsFile()).filter(Boolean);
     if(!files.length)return;
     e.preventDefault();
     void pastePhotos(files);
   };
   document.addEventListener('paste',paste);
   return()=>document.removeEventListener('paste',paste);
 },[detail,active,editable,busy,photoType,attachmentType,tab,preview]);
 async function pastePhotos(files,kind=tab==='attachments'?'attachment':'photo'){
   for(const file of files){
     const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[file.type];
     if(!ext){message.error('粘贴图片仅支持 JPG、PNG、WEBP');continue;}
     await upload(new File([file],`粘贴图片-${Date.now()}.${ext}`,{type:file.type}),kind);
   }
 }
 async function readClipboard(kind){
   try{
     if(!navigator.clipboard?.read){message.info('请复制图片后，在本窗口按 Ctrl+V 粘贴');return;}
     const items=await navigator.clipboard.read(),files=[];
     for(const item of items){
       const type=item.types.find(t=>['image/png','image/jpeg','image/webp'].includes(t));
       if(type)files.push(await item.getType(type));
     }
     if(!files.length){message.warning('剪贴板没有图片，请先复制截图或图片');return;}
     await pastePhotos(files,kind);
   }catch{message.info('浏览器未允许读取剪贴板，请在本窗口按 Ctrl+V 粘贴图片');}
 }
 async function load(q=query){try{setData(await request(api+'?'+new URLSearchParams(Object.entries(q).filter(([,v])=>v))));}catch(e){message.error(e.message);}}
 async function view(id){try{setDetail(await request(api+'/'+id));}catch(e){message.error(e.message);}}
 async function upload(file,kind,replaceId){
 setBusy(true);
 try{
 const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('文件读取失败'));r.readAsDataURL(file);});
 await request(api+'/'+detail.batch.id+'/files',{method:'POST',body:JSON.stringify({kind,category:kind==='photo'?photoType:attachmentType,replaceId,files:[{filename:file.name,base64}]})});
 await view(detail.batch.id);await load();message.success('文件已保存');
 }catch(e){message.error('上传失败：'+e.message);}finally{setBusy(false);}
 return false;
 }
 async function fileView(f){
 try{
 const r=await fetch(api+'/files/'+f.id,{headers:{Authorization:'Bearer '+getToken()}});
 if(!r.ok)throw Error('文件读取失败');
 const url=URL.createObjectURL(await r.blob());
 if(f.mime.startsWith('image/'))setPreview({url,name:f.filename});
 else{const a=document.createElement('a');a.href=url;a.download=f.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 }catch(e){message.error(e.message);}
 }
 async function remove(f){
 if(!await modal.confirm({title:'删除这个文件？',content:'操作会保留历史日志。'}))return;
 try{await request(api+'/files/'+f.id,{method:'DELETE'});await view(detail.batch.id);await load();}catch(e){message.error(e.message);}
 }
 async function metadata(complete){
 try{const b=detail.batch;await request(api+'/'+b.id,{method:'PATCH',body:JSON.stringify({revision:b.archive_revision,supplierLot:b.supplier_lot,productionDate:b.production_date,complete})});await view(b.id);await load();message.success('档案已保存');}catch(e){message.error(e.message);}
 }
 const b=detail?.batch;
 const files=kind=><>
 {editable&&<Space wrap style={{marginBottom:12}}>
 <Select value={kind==='photo'?photoType:attachmentType} onChange={kind==='photo'?setPhotoType:setAttachmentType} options={(kind==='photo'?photos:attachments).map(v=>({value:v,label:v}))}/>
 <Upload multiple showUploadList={false} disabled={busy} beforeUpload={f=>upload(f,kind)} accept={kind==='photo'?'.jpg,.jpeg,.png,.webp':'.jpg,.jpeg,.png,.webp,.pdf,.xls,.xlsx,.csv'}><Button loading={busy}>选择文件／相册</Button></Upload>
 {kind==='photo'&&<label><Button disabled={busy} onClick={e=>e.currentTarget.parentElement.querySelector('input').click()}>手机拍照</Button><input hidden type="file" accept="image/*" capture="environment" onChange={e=>{const f=e.target.files?.[0];if(f)void upload(f,'photo');e.target.value='';}}/></label>}
 <Button disabled={busy} onClick={()=>readClipboard(kind)}>粘贴图片（Ctrl+V）</Button>
 </Space>}
 <p>复制截图或图片后按 Ctrl+V，将保存为当前{kind==='photo'?'实物照片':'辅助附件'}分类。</p>
 <Table rowKey="id" size="small" dataSource={detail.files.filter(f=>f.kind===kind)} columns={[
 {title:'分类',dataIndex:'category'},{title:'文件',dataIndex:'filename'},{title:'上传时间',dataIndex:'created_at'},
 {title:'操作',render:(_,f)=><Space wrap><Button onClick={()=>fileView(f)}>查看原文件</Button>{editable&&<><Upload showUploadList={false} disabled={busy} beforeUpload={file=>upload(file,kind,f.id)}><Button disabled={busy}>替换</Button></Upload><Button danger disabled={busy} onClick={()=>remove(f)}>删除</Button></>}</Space>},
 ]}/>
 </>;
 return <>
 <Button onClick={()=>{setOpen(true);void load();}}>库存批次档案</Button>
 <Modal title="库存批次档案" open={open} onCancel={()=>setOpen(false)} footer={null} width="min(1200px, 96vw)">
 <Space wrap style={{marginBottom:16}}>
 <Input placeholder="型号／料号／内部批次／供应商批号／供应商" style={{width:360}} onChange={e=>setQuery(q=>({...q,q:e.target.value,page:1}))}/>
 <Select allowClear placeholder="照片留档状态" style={{width:180}} options={['待补照片','部分留档','已完成照片留档'].map(v=>({value:v,label:v}))} onChange={v=>setQuery(q=>({...q,status:v,page:1}))}/>
 <DatePicker.RangePicker onChange={(_,dates)=>setQuery(q=>({...q,from:dates[0],to:dates[1],page:1}))}/>
 <Button onClick={()=>load()}>查询</Button>
 </Space>
 <Table rowKey="id" dataSource={data.items} pagination={{total:data.total,current:data.page,pageSize:20,onChange:page=>{const q={...query,page};setQuery(q);void load(q);}}} scroll={{x:900}} columns={[
 {title:'内部批次',dataIndex:'lot_no'},{title:'物料编码',dataIndex:'material_code'},{title:'型号',dataIndex:'spec'},
 {title:'供应商批号',dataIndex:'supplier_lot'},{title:'收货日期',dataIndex:'inbound_date'},
 {title:'原始数量',dataIndex:'inbound_qty'},{title:'剩余数量',dataIndex:'remaining_qty'},{title:'照片状态',dataIndex:'photo_status'},
 {title:'操作',render:(_,r)=><Button onClick={()=>view(r.id)}>查看档案</Button>},
 ]}/>
 </Modal>
 <Modal title="批次收货与实物档案" open={!!detail} onCancel={()=>{if(!busy)setDetail(null);}} footer={null} width="min(1100px, 96vw)" styles={{body:{maxHeight:'75vh',overflow:'auto'}}}>
 {b&&<>
 <Descriptions column={2} items={Object.entries({'内部批次':b.lot_no,'物料编码':b.material_code,'型号':b.spec,'封装':b.package,'原始收货数量':b.inbound_qty,'当前剩余':b.remaining_qty,'收货日期':b.inbound_date,'供应商':b.supplier_name,'品牌':b.brand,'库位':b.location_remark,'入库来源':b.order_no||b.source_type,'批次状态':b.status==='closed'?'已出清':'在库','照片状态':b.photo_status}).map(([label,children])=>({key:label,label,children:children??'—'}))}/>
 <Space wrap style={{margin:'12px 0'}}>
 <Input disabled={!editable||busy} placeholder="供应商批号（可空）" value={b.supplier_lot} onChange={e=>setDetail(d=>({...d,batch:{...d.batch,supplier_lot:e.target.value}}))}/>
 <Input disabled={!editable||busy} type="date" aria-label="生产日期" value={b.production_date||''} onChange={e=>setDetail(d=>({...d,batch:{...d.batch,production_date:e.target.value||null}}))}/>
 {editable&&<><Button disabled={busy} onClick={()=>metadata(false)}>保存基础资料</Button><Button disabled={busy||!b.photo_count} onClick={()=>metadata(true)}>完成照片留档</Button></>}
 </Space>
 <Tabs activeKey={tab} onChange={setTab} items={[
 {key:'photos',label:'实物照片',children:files('photo')},{key:'attachments',label:'辅助附件',children:files('attachment')},
 {key:'outbounds',label:'实际出库记录',children:<Table rowKey="id" dataSource={detail.outbounds} columns={[{title:'单号',dataIndex:'order_no'},{title:'实际扣减',dataIndex:'quantity'},{title:'确认时间',dataIndex:'confirmed_at'}]}/>},
 {key:'transactions',label:'库存流水',children:<Table rowKey="id" dataSource={detail.transactions} columns={[{title:'时间',dataIndex:'created_at'},{title:'单据',dataIndex:'ref_no'},{title:'数量',render:(_,r)=>(r.direction===1?'+':'−')+r.quantity},{title:'变动前',dataIndex:'before_qty'},{title:'变动后',dataIndex:'after_qty'}]}/>},
 {key:'logs',label:'档案操作记录',children:<Table rowKey="id" dataSource={detail.logs} columns={[{title:'时间',dataIndex:'created_at'},{title:'操作人',dataIndex:'operator_name'},{title:'操作',dataIndex:'action',render:v=>({upload:'上传',replace:'替换',delete:'删除',metadata:'更新档案'}[v]||v)},{title:'文件',render:(_,r)=>JSON.parse(r.after_json).filename||'档案资料'}]}/>},
 ]}/>
 </>}
 </Modal>
 <Modal title={preview?.name} open={!!preview} footer={null} onCancel={()=>{URL.revokeObjectURL(preview.url);setPreview(null);}} width="min(1100px,96vw)">{preview&&<Image src={preview.url} style={{maxHeight:'75vh',objectFit:'contain'}}/>}</Modal>
 </>;
}
