import {isDualWarehouseFactory,warehouseLabels} from '../../utils/subcontractWarehouses';
import { useCallback,useEffect,useRef,useState } from 'react';
import { Alert,Button,Checkbox,Descriptions,Drawer,Form,Input,InputNumber,Modal,Select,Space,Tag,Typography,Upload,message } from 'antd';
import { useNavigate } from 'react-router-dom';
import Table from '../../components/StickyTable';
import { request,getToken } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useUnsavedChanges,useWorkspaceActive } from '../../workspace/WorkspaceContext';
import { useDataRefresh } from '../../workspace/useDataRefresh';
import { importFields,readSubcontractWorkbook,suggestSubcontractMapping,subcontractImportMatrix,excelColumnLabel } from '../../utils/subcontractImport';

const api='/api/subcontract';
const qty=v=>Number(v).toLocaleString('zh-CN',{maximumFractionDigits:6});
const itemColumns=[{title:'工厂原编码',dataIndex:'factory_code'},{title:'型号',dataIndex:'model'},{title:'规格',dataIndex:'specification'},{title:'单位',dataIndex:'unit'}];
const display=value=>value==null||value===''?'—':value;
const net=value=>value==null?'—':qty(value);
const operator=(value,row)=>value||(row.operator_id?`#${row.operator_id}`:'—');
const kinds={shipment:'寄料',shipment_adjust:'寄料调整',shipment_link:'寄料',return_link:'退料',link_reversal:'关联撤销',order_confirm:'订单消耗',order_cancel:'订单取消',production_issue:'生产发料订单',initial_issue:'首次发料',stock_consumption:'库存直接消耗',legacy_convert:'历史占用转换'};
const amount=(value,direction)=>value*direction>0
  ? <Typography.Text type={direction>0?'success':'danger'}>{direction>0?'+':'−'}{qty(Math.abs(value))}</Typography.Text> : '—';
const flowType=row=>row.document_id?'基准校准'
  :row.source?.issueAction==='consume'?'整单消耗'
  :row.source?.issueAction==='reverse'?'消耗撤销'
  :kinds[row.source?.kind]||kinds[row.kind]||display(row.kind);
const flowColumns=[
  {title:'时间',render:(_,r)=>display(r.occurred_at||r.created_at)},
  {title:'单据编号',render:(_,r)=>r.order_no||(r.document_id?`基准 #${r.document_id}`:`流水 #${r.event_id}`)},
  {title:'业务类型',render:(_,r)=><Tag color={r.document_id?'blue':r.change<0?'orange':'green'}>{flowType(r)}</Tag>},
  {title:'入库量',align:'right',render:(_,r)=>r.document_id?'—':amount(r.change,1)},
  {title:'出库量',align:'right',render:(_,r)=>r.document_id?'—':amount(r.change,-1)},
  {title:'变动后余额',dataIndex:'after',align:'right',render:net},
  {title:'操作人',dataIndex:'operator_name',render:operator},
];
const descriptions=fields=><Descriptions size="small" column={{xs:1,sm:2,lg:3}} items={fields.map(([label,value])=>({key:label,label,children:display(value)}))}/>;
function BaselineDetail({line,material,factory,onDownload}){
  const raw=line.raw;
  const sources=Array.isArray(raw?.sources)?raw.sources:line.source_row?[{sourceRow:line.source_row,quantity:line.reported}]:[];
  return <>
    {descriptions([
      ['工厂原编码',line.factory_code||material?.factory_code],['型号',line.model??material?.model],
      ['规格',line.specification??material?.specification],['单位',line.unit||material?.unit],['工厂',factory?.name],
      ...(isDualWarehouseFactory(factory?.name)?[['存储仓库',warehouseLabels[raw?.warehouse||material?.warehouse]||'历史未分仓']]:[]),
      ['库存基准',net(line.after)],['当前参考净额',net(material?.referenceNet)],['统计时间',line.as_of],
      ['校准前基准',net(line.before)],['校准差额',net(line.change)],
      ['ERP对应编码',line.current_erp_code||material?.erp_code],
    ])}
    <Typography.Title level={5}>来源信息</Typography.Title>
    {descriptions([['原始文件名称',line.filename],['工作表名称',line.sheet_name],['导入时间',line.imported_at||line.created_at],
      ['确认时间',line.created_at],['操作人',operator(line.operator_name,line)],['库存口径',raw?.stockBasis]])}
    {line.document_id&&<Button type="link" onClick={()=>onDownload({id:line.document_id,filename:line.filename})}>下载原始文件</Button>}
    <Table size="small" sticky={false} pagination={false} rowKey="sourceRow" dataSource={sources} locale={{emptyText:raw?.omitted?'本次基准未报告该物料':'未记录 Excel 来源行'}}
      columns={[{title:'Excel 来源行号',dataIndex:'sourceRow',render:display},{title:'原始数量',dataIndex:'quantity',render:display}]}/>
    {raw!=null&&<details style={{marginTop:12}}><summary>原始导入数据</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(raw,null,2)}</pre></details>}
  </>;
}
const localTime=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;};
export default function SubcontractPage({mode='inventory'}){
  const {user}=useAuth();const canEdit=['admin','warehouse'].includes(user?.role);const active=useWorkspaceActive();const navigate=useNavigate();
  const [available,setAvailable]=useState(null),[factories,setFactories]=useState([]),[factoryId,setFactoryId]=useState(null),[rows,setRows]=useState([]),[q,setQ]=useState('');
  const [upload,setUpload]=useState(null),[sheet,setSheet]=useState(0),[header,setHeader]=useState(0),[mapping,setMapping]=useState({}),[asOf,setAsOf]=useState(localTime),[remember,setRemember]=useState(true);
  const [preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[editor,setEditor]=useState(null),[detail,setDetail]=useState(null);const [form]=Form.useForm();
  const [stockBasis,setStockBasis]=useState('库存单位');
  const [warehouseScope,setWarehouseScope]=useState(null);
  const [coverage,setCoverage]=useState({});
  const ticket=useRef(0);const currentFactory=factories.find(f=>f.id===factoryId);const matrix=upload?.sheets[sheet]?.matrix||[];
  useUnsavedChanges(!!upload||!!editor);
  const load=useCallback(async()=>{
    const version=++ticket.current;
    try{
      const data=await request(api+'/factories');if(version!==ticket.current)return;
      setAvailable(data.available);setFactories(data.factories);
      if(!factoryId&&data.factories.length){setFactoryId(data.factories[0].id);return;}
      if(data.available&&factoryId&&mode!=='factories'){
        const result=await request(`${api}/${mode==='inventory'?'inventory':'documents'}?factoryId=${factoryId}`);
        if(version===ticket.current)setRows(result);
      }
    }catch(e){message.error(e.message);}
  },[factoryId,mode]);
  useEffect(()=>{load();},[load]);
  useDataRefresh(['subcontract'],async()=>{await load();},{protectDraft:false});
  function clearImport(){setUpload(null);setWarehouseScope(null);setPreview(null);setCoverage({});}
  function chooseFactory(value){const go=()=>{clearImport();setRows([]);setFactoryId(value);};if(upload)Modal.confirm({title:'切换工厂会丢弃本次未确认导入，继续？',onOk:go});else go();}
  function chooseLayout(s,h,sheets=upload?.sheets){
    setSheet(s);setHeader(h);setPreview(null);setCoverage({});
    const suggestion=suggestSubcontractMapping(sheets?.[s]?.matrix[h]||[],currentFactory?.templates||{});setMapping(suggestion.mapping);
    if(suggestion.remembered)message.info('已套用该工厂保存的字段模板，请核对');
  }
  async function readFile(file){
    if(!factoryId){message.warning('请先建立并选择外协厂');return false;}
    if(file.size>5*1024*1024){message.error('文件不能超过5MB');return false;}
    setBusy(true);
    try{
      const buffer=await file.arrayBuffer();const sheets=readSubcontractWorkbook(buffer);
      if(!sheets.length)throw Error('工作簿没有工作表');
      const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});
      setUpload({sheets,filename:file.name,fileBase64:encoded,requestKey:crypto.randomUUID()});setAsOf(localTime());chooseLayout(0,0,sheets);
    }catch(e){message.error(e.message||'无法读取文件');}finally{setBusy(false);}return false;
  }
  const payload=()=>({mode:"full-replacement",factoryId,warehouseScope,filename:upload.filename,fileBase64:upload.fileBase64,matrix:subcontractImportMatrix(upload.sheets[sheet],mapping.quantity,header),headerRow:header,sheetName:upload.sheets[sheet].name,mapping,stockBasis,asOf,rememberTemplate:remember,requestKey:upload.requestKey,coverage});
  async function review(decisions=coverage){if(["code","model","specification","quantity"].some(key=>mapping[key]==null)){message.error("必须完整映射编码、型号、规格和数量列");return;}if(mapping.stockBasis==null&&!stockBasis.trim()){message.error("请填写默认库存口径");return;}setBusy(true);try{setPreview(await request(api+'/imports/preview',{method:'POST',body:JSON.stringify({...payload(),coverage:decisions})}));}catch(e){setPreview(null);message.error(e.message);}finally{setBusy(false);}}
  function decideCoverage(line,quantity){const next={...coverage,[line.lineId]:{quantity,reason:'人工核对新库存基准与对应历史业务'}};setCoverage(next);review(next);}
  async function commit(){setBusy(true);try{const result=await request(api+'/imports/confirm',{method:'POST',body:JSON.stringify({...payload(),confirmFullReplacement:true,token:preview.token})});message.success(`基准已确认，记录 #${result.id}，未报告物料已归零`);clearImport();await load();}catch(e){message.error(e.message);setPreview(null);}finally{setBusy(false);}}
  function editFactory(row){setEditor(row||{});form.setFieldsValue({name:row?.name||'',note:row?.note||''});}
  async function saveFactory(){try{const values=await form.validateFields();setBusy(true);await request(api+'/factories'+(editor.id?`/${editor.id}`:''),{method:editor.id?'PATCH':'POST',body:JSON.stringify({...values,revision:editor.revision})});setEditor(null);await load();}catch(e){if(e.message)message.error(e.message);}finally{setBusy(false);}}
  async function showDetail(url,type,material){
    try{
      const [data,events,inventory]=await Promise.all([
        request(api+url),
        type==='ledger'?request(`${api}/materials/${material.id}/reference-ledger`):[],
        type==='document'?request(`${api}/inventory?factoryId=${factoryId}`):[],
      ]);
      setDetail({type,data,events,material,inventory:new Map(inventory.map(row=>[row.id,row])),factory:currentFactory});
    }catch(e){message.error(e.message);}
  }
  async function download(doc){try{const response=await fetch(`${api}/documents/${doc.id}/source`,{headers:{Authorization:`Bearer ${getToken()}`}});if(!response.ok)throw Error('原文件下载失败');const url=URL.createObjectURL(await response.blob());const a=document.createElement('a');a.href=url;a.download=doc.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){message.error(e.message);}}
  const filtered=rows.filter(r=>!q||[r.factory_code,r.model,r.specification,r.erp_code].some(v=>String(v||'').toLowerCase().includes(q.toLowerCase())));
  return <div style={{padding:20}}>
    <Typography.Title level={3}>外协仓库 · {mode==='inventory'?'库存总览':mode==='imports'?'基准导入与记录':'工厂管理'}</Typography.Title>
    <Space wrap style={{marginBottom:16}}><Button onClick={()=>navigate('/subcontract')}>库存总览</Button><Button onClick={()=>navigate('/subcontract/imports')}>基准导入与记录</Button><Button onClick={()=>navigate('/subcontract/factories')}>工厂管理</Button><Button onClick={load}>刷新</Button></Space>
    <Alert type="info" showIcon title="独立外协参考库存，不修改我司库存或FIFO。基准校准前须核对历史寄料及订单消耗是否已包含。" />
    {available===false?<Alert style={{marginTop:16}} type="warning" title="外协仓库尚未升级。请等待独立升级脚本执行；正常启动不会自动建表。"/>:available===null?<p>正在读取…</p>:<>
      {mode==='factories'?<>
        {canEdit&&<Button type="primary" style={{margin:'16px 0'}} onClick={()=>editFactory(null)}>新增外协厂</Button>}
        <Table rowKey="id" dataSource={factories} columns={[{title:'外协厂',dataIndex:'name'},{title:'备注',dataIndex:'note'},...(canEdit?[{title:'操作',render:(_,r)=><Button onClick={()=>editFactory(r)}>编辑</Button>}]:[])]}/>
      </>:<>
        <Space style={{margin:'16px 0'}} wrap><span>外协厂</span><Select aria-label="外协厂" style={{width:240}} value={factoryId} onChange={chooseFactory} options={factories.map(f=>({value:f.id,label:f.name}))} disabled={busy}/>{!factories.length&&<Button onClick={()=>navigate('/subcontract/factories')}>先新增外协厂</Button>}</Space>
        {mode==='inventory'?<>
          <Input.Search style={{maxWidth:480,display:'block',marginBottom:16}} placeholder="搜索工厂编码 / 型号 / 规格 / ERP编码" value={q} onChange={e=>setQ(e.target.value)} allowClear/>
          <Table rowKey="id" dataSource={filtered} scroll={{x:950}} columns={[...(isDualWarehouseFactory(currentFactory?.name)?[{title:"存储仓库",render:(_,r)=>warehouseLabels[r.warehouse]}]:[]),...itemColumns.map(c=>({...c,ellipsis:true})),{title:'库存基准',dataIndex:'quantity',render:qty},{title:'参考净额',dataIndex:'referenceNet',render:net},{title:'ERP对应编码',dataIndex:'erp_code',render:v=>v||'未关联'},{title:'最近统计时间',dataIndex:'baseline_date'},{title:'操作',render:(_,r)=><Button onClick={()=>showDetail(`/materials/${r.id}/ledger`,'ledger',r)}>查看流水</Button>}]}/>
        </>:<>
          {canEdit&&<Space wrap style={{display:'flex',marginBottom:12}}><Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={readFile} disabled={!factoryId||busy||!!upload}><Button type="primary" disabled={!factoryId||!!upload}>上传库存基准表</Button></Upload>{upload&&<Button disabled={busy} onClick={()=>Modal.confirm({title:'放弃本次未确认导入？',onOk:clearImport})}>放弃导入</Button>}</Space>}
          {upload&&<div style={{border:'1px solid #ddd',padding:16,marginBottom:20}}>
            <p>来源文件：{upload.filename} · 工厂：{currentFactory?.name}</p>
            <Space wrap><span>工作表</span><Select style={{width:220}} value={sheet} onChange={s=>chooseLayout(s,0)} options={upload.sheets.map((s,i)=>({value:i,label:s.name}))} disabled={busy}/><span>表头行</span><InputNumber min={1} max={matrix.length} value={header+1} onChange={v=>v&&chooseLayout(sheet,v-1)} disabled={busy}/><span>库存统计时间</span><Input type="datetime-local" value={asOf} onChange={e=>{setAsOf(e.target.value);setPreview(null);}} disabled={busy}/></Space>
            <Space wrap style={{margin:'16px 0'}}>{importFields.filter(([key])=>key!=="warehouse"||isDualWarehouseFactory(currentFactory?.name)).map(([key,label])=><div key={key}><div>{label}</div><Select aria-label={label+'列'} style={{width:180}} value={mapping[key]??null} disabled={busy} onChange={v=>{setMapping(m=>({...m,[key]:v}));setPreview(null);}} options={[{value:null,label:key==='unit'?'未选列（默认PCS）':'未选择'},...(matrix[header]||[]).map((h,i)=>({value:i,label:excelColumnLabel(i,h)}))]}/></div>)}</Space>
            {isDualWarehouseFactory(currentFactory?.name)&&<Select aria-label="完整覆盖范围" placeholder="选择完整覆盖范围" value={warehouseScope} style={{width:260,marginBottom:12}} disabled={busy} onChange={v=>{setWarehouseScope(v);setPreview(null);setCoverage({});}} options={[{value:'customer',label:'仅客供仓'},{value:'aibot',label:'仅 AIBOT 仓'},{value:'both',label:'完整双仓库存表'}]}/>}
            <Space style={{marginBottom:12}}><span>未映射口径列时，全表库存口径</span><Input aria-label="全表库存口径" value={stockBasis} disabled={busy||mapping.stockBasis!=null} onChange={e=>{setStockBasis(e.target.value);setPreview(null);}}/></Space>
            <Alert type="warning" title="仅上传该厂最新完整库存表。重复编码或解析异常会阻止全量替换，未报告的旧物料归零。"/>
            <Space wrap style={{margin:'12px 0'}}><Checkbox checked={remember} disabled={busy} onChange={e=>{setRemember(e.target.checked);setPreview(null);}}>保存本厂字段模板</Checkbox><Button onClick={()=>review()} loading={busy}>预览校准</Button></Space>
            {!preview&&<Table size="small" rowKey="index" dataSource={matrix.slice(header+1,header+6).map((r,index)=>({index,cells:r}))} columns={(matrix[header]||[]).map((h,i)=>({title:String(h||`列${i+1}`),key:i,render:(_,r)=>String(r.cells[i]??'')}))} pagination={false} scroll={{x:true}}/>}
            {preview&&<>
              {!!preview.coverage?.lines.length&&<><Alert type="warning" title="核对本次基准已包含的历史业务；待核对项不会自动加减或丢弃"/><Table rowKey="lineId" size="small" dataSource={preview.coverage.lines} columns={[{title:'流水',render:(_,r)=>`#${r.lineId} ${r.kind} ${r.orderId?'订单#'+r.orderId:'出库#'+r.outboundId}`},{title:'原变化',dataIndex:'delta'},{title:'此前已覆盖',dataIndex:'previous'},{title:'本次已包含数量',render:(_,r)=><Space><Select style={{width:170}} disabled={busy||r.previous===r.total} value={r.quantity==null?'pending':r.quantity===r.total?'all':r.quantity===r.previous?'none':'partial'} options={[{value:'pending',label:'待核对'},{value:'all',label:'全部已包含'},{value:'none',label:'未新增包含'},{value:'partial',label:'部分已包含'}]} onChange={v=>{if(v==='all')decideCoverage(r,r.total);else if(v==='none')decideCoverage(r,r.previous);else{setCoverage(c=>({...c,[r.lineId]:{quantity:'',reason:'人工核对新库存基准与对应历史业务'}}));}}}/><Input style={{width:130}} disabled={busy||r.previous===r.total} placeholder="精确包含数量" value={coverage[r.lineId]?.quantity??r.quantity??''} onChange={e=>{setCoverage(c=>({...c,[r.lineId]:{quantity:e.target.value,reason:'人工核对新库存基准与对应历史业务'}}));setPreview(p=>({...p,errors:[...p.errors,{row:0,message:'包含数量已调整，请重新预览校准'}]}));}}/></Space>}]} /></>}
              <p>原始行数：{preview.stats.originalRowCount} · 有效物料数：{preview.stats.materialCount} · 冲突数：{preview.stats.conflictCount}</p>
              <Table rowKey="sourceRow" size="small" pagination={false} dataSource={preview.rows} columns={[{title:'工厂编码',dataIndex:'code'},{title:'库存口径',dataIndex:'stockBasis'},{title:'来源行数',render:(_,r)=>r.sources.length}]} expandable={{expandedRowRender:r=><Table rowKey="sourceRow" size="small" pagination={false} dataSource={r.sources} columns={[{title:'Excel 原行号',dataIndex:'sourceRow'},{title:'原始数量',dataIndex:'quantity',render:v=>String(v)},{title:'来源数据',dataIndex:'raw',render:v=>JSON.stringify(v)}]}/>}}/>
              {!!preview.errors.length&&<Alert type="error" title="无法确认，请修正来源表或字段映射" description={preview.errors.map((e,i)=><div key={i}>{e.row?`第${e.row}行：`:''}{e.message}</div>)}/>}
              <Table rowKey="sourceRow" size="small" dataSource={preview.rows} columns={[...(preview.warehouses?.length?[{title:'存储仓库',render:(_,r)=>warehouseLabels[r.warehouse]}]:[]),{title:'原行',dataIndex:'sourceRow'},{title:'工厂编码',dataIndex:'code'},{title:'型号',dataIndex:'model'},{title:'规格',dataIndex:'specification'},{title:'单位',dataIndex:'unit'},{title:'原数量',dataIndex:'before',render:qty},{title:'本次基准',dataIndex:'quantity',render:qty},{title:'变化',dataIndex:'change',render:qty},{title:'识别',render:(_,r)=>r.materialId?'现有物料':'新建外协物料'}]}/>
              <Alert type={preview.omitted.length >= 20 || preview.omitted.length > preview.rows.length / 4 ? 'warning' : 'info'} title={`新增 ${preview.stats.added} · 更新 ${preview.stats.updated} · 归零 ${preview.stats.zeroed}`} description={preview.omitted.length >= 20 || preview.omitted.length > preview.rows.length / 4 ? '归零范围较大，请核对文件是否完整。' : undefined}/>
              {!!preview.rows.some(r=>r.oldSpecification!==undefined&&r.oldSpecification!==r.specification)&&<details><summary>规格覆盖（旧 → 新）</summary>{preview.rows.filter(r=>r.oldSpecification!==undefined&&r.oldSpecification!==r.specification).map(r=><p key={r.identity}>{r.warehouse ? warehouseLabels[r.warehouse]+" · " : ""}{r.code} · {r.oldSpecification} → {r.specification}</p>)}</details>}
              <details><summary>本次未报告 {preview.omitted.length} 项（全部归零）</summary><Table size="small" rowKey="id" dataSource={preview.omitted} columns={[...(preview.warehouses?.length?[{title:'存储仓库',render:(_,r)=>warehouseLabels[r.warehouse]}]:[]),...itemColumns,{title:'归零前数量',dataIndex:'quantity',render:qty}]}/></details>
              <Button type="primary" style={{marginTop:12}} loading={busy} disabled={!!preview.errors.length||!preview.rows.length} onClick={()=>Modal.confirm({title:'全量替换该厂库存基准？',content:`请确认文件是本次覆盖范围的完整库存表且表头映射正确。${preview.warehouses?.length ? "覆盖范围："+preview.warehouses.map(w=>warehouseLabels[w]).join("、")+"。" : ""}新增 ${preview.stats.added} 项，更新 ${preview.stats.updated} 项，归零 ${preview.stats.zeroed} 项。${preview.sameFile ? "该文件曾用于另一统计时间，请核对本次日期。" : ""}`,onOk:commit})}>确认全量替换</Button>
            </>}
          </div>}
          <Table rowKey="id" dataSource={rows} columns={[{title:'记录',dataIndex:'id'},{title:'统计时间',dataIndex:'as_of'},{title:'确认时间',dataIndex:'created_at'},{title:'原文件',dataIndex:'filename'},{title:'条数',dataIndex:'line_count'},{title:'操作人',dataIndex:'operator_name',render:(v,r)=>v||`#${r.operator_id}`},{title:'操作',render:(_,r)=><Button onClick={()=>showDetail(`/documents/${r.id}`,'document')}>原始数据与流水</Button>}]}/>
        </>}
      </>}
    </>}
    <Modal title={editor?.id?'编辑外协厂':'新增外协厂'} open={!!editor&&active} confirmLoading={busy} onOk={saveFactory} onCancel={()=>{if(!busy)Modal.confirm({title:'放弃未保存的工厂编辑？',onOk:()=>setEditor(null)});}}>
      <Form form={form} layout="vertical"><Form.Item name="name" label="名称" rules={[{required:true,whitespace:true}]}><Input maxLength={100}/></Form.Item><Form.Item name="note" label="备注"><Input.TextArea maxLength={1000}/></Form.Item></Form>
    </Modal>
    <Drawer width="min(1100px, 100vw)" title={detail?.type==='document'?'库存基准详情':`库存流水 · ${detail?.material?.factory_code||''}`} open={!!detail&&active} onClose={()=>setDetail(null)}>
      {detail&&<>{detail.type==='document'&&<><p>{detail.data.filename} · {detail.data.as_of} · {detail.data.sheet_name}</p><Button onClick={()=>download(detail.data)}>下载原始文件</Button><p>字段映射：{importFields.map(([k,label])=>`${label}：${detail.data.mapping[k]==null?'未选列':excelColumnLabel(detail.data.mapping[k],detail.data.original.matrix[detail.data.original.headerRow]?.[detail.data.mapping[k]])}`).join('；')}</p><details><summary>原始表格数据</summary><pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(detail.data.original.matrix,null,2)}</pre></details></>}
        <Table rowKey={r=>`${r.document_id?'baseline':'event'}-${r.id}`}
          dataSource={detail.type==='document'?detail.data.lines:[...detail.data,...detail.events].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))}
          columns={detail.type==='document'?[...itemColumns,...flowColumns]:flowColumns}
          scroll={{x:detail.type==='document'?'max-content':680}} size="small" sticky={false}
          expandable={{expandedRowRender:r=>r.document_id
            ? <BaselineDetail line={r} material={detail.material||detail.inventory.get(r.material_id)} factory={detail.factory} onDownload={download}/>
            : descriptions([['流水编号',r.id],['来源明细',r.linked_inbound_item_id||r.linked_outbound_item_id||r.source_outbound_item_id],
              ['登记时间',r.created_at],['变动前余额',net(r.before)],['变动后余额',net(r.after)],['说明',r.reason||r.source?.reason]])}}/>
      </>}
    </Drawer>
  </div>;
}
