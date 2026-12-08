import {useCallback,useEffect,useEffectEvent,useRef,useState} from 'react';
import {Alert,Button,Checkbox,Drawer,Input,InputNumber,Modal,Select,Space,Typography,Upload,message} from 'antd';
import Table from '../../components/StickyTable';
import {request} from '../../api/client';
import {useAuth} from '../../auth/AuthContext';
import {useUnsavedChanges,useWorkspaceActive} from '../../workspace/WorkspaceContext';
import {useDataRefresh} from '../../workspace/useDataRefresh';
import {excelColumnLabel} from '../../utils/subcontractImport';
import {readSubcontractWorkbook,bomFields,suggestBomMapping,bomMatrix,detectBomHeader} from '../../utils/subcontractBomImport';
import {referenceRows} from '../../utils/subcontractReferenceRows';
import {createPreviewRequest} from '../../utils/subcontractPreviewRequest';
import SubcontractShipmentDialog from './SubcontractShipmentDialog';

const api='/api/subcontract/planning';
const key=()=>crypto.randomUUID();
const describe=s=>[s.code||s.factory_code||'无料号',s.name,s.model,s.specification,s.package,s.brand,s.unit,s.referenceCurrent!=null?`外协净额 ${s.referenceCurrent}`:null,s.companyAvailable!=null?`公司可用 ${s.companyAvailable}`:null,s.reason].filter(Boolean).join(' | ');
const externalChoices=(row,stocks)=>[...(row.external?.candidates||[]),...stocks.filter(s=>!row.external?.candidates?.some(c=>c.id===s.id))];
const dimensionColumns=[{title:'工厂料号',dataIndex:'factory_code'},{title:'BOM编码',dataIndex:'bom_code'},{title:'型号',dataIndex:'model'},{title:'规格',dataIndex:'specification'},{title:'封装',dataIndex:'package'},{title:'品牌',dataIndex:'brand'},{title:'单位',dataIndex:'unit'}];
const matchLabel={auto:'已确认对应（自动）',manual:'已确认对应',remembered:'已确认对应（记忆）',multiple:'已找到待核对（多个候选）',review:'已找到待核对',conflict:'明确冲突',unmatched:'未找到',dnp:'不贴'};
const needsMatch=r=>!r.dnp&&[r.external,r.erp].some(m=>!m?.targetId);
const quantityColumns=[{title:'原始型号 / 规格 / 封装',render:(_,r)=><span>型号：{r.model||'—'}<br/>规格：{r.specification||'—'}<br/>封装：{r.package||'未提供'}{r.dnp?' · NC/DNP（不计需求）':''}{needsMatch(r)?' · 展开核实':''}</span>},{title:'订单需求',dataIndex:'demand'},{title:'外协厂料号',render:(_,r)=>r.external?.code||'—'},{title:'外协参考可分配量',render:(_,r)=>r.referenceAvailable??r.available??'—'},{title:'ERP料号',render:(_,r)=>r.erp?.code||'—'},{title:'公司仓库可用量',render:(_,r)=>r.companyAvailable??'—'},{title:'待补料',dataIndex:'shortage'}];
const post=(url,body,method='POST')=>request(url,{method,body:JSON.stringify(body)});
const matchedDescription=m=>{const shown=m?.targetId?m:m?.selection;if(!shown)return m?.status==='multiple'?'多个候选':m?.status==='conflict'?'存在冲突':m?.status==='review'?'候选待核对':'未找到';const v=shown.material||m.candidates?.find(c=>c.id===shown.targetId)||{};return <span>{shown.code}<br/>{[v.name,v.model,v.specification,v.package,v.brand,v.unit].filter(Boolean).join(' | ')}{!m.targetId&&<><br/>{m.status==='conflict'?'存在冲突，禁止确认':'已选择，待核对'}</>}</span>;};
const pendingQuantity=m=>m?.candidates?.length?'选择候选后显示':m?.status==='dnp'?'—':'未找到';
const referenceColumns=[quantityColumns[0],{title:'本订单总需求',render:(_,r)=>r.referenceGroupDemand??r.demand},{title:'外协对应物料',render:(_,r)=>matchedDescription(r.external)},{title:'当前参考净额',render:(_,r)=>r.referenceCurrent!=null?<span>{r.referenceCurrent}<br/>参考可用：{r.referenceAvailable}</span>:r.selectedReferenceCurrent!=null?<span>{r.selectedReferenceCurrent}<br/>参考可用：{r.selectedReferenceAvailable}<br/>已选择，待核对（不参与扣减）</span>:pendingQuantity(r.external)},{title:'确认后预计余额',render:(_,r)=>r.referenceProjected??(r.external?.selection?'核对后计算':pendingQuantity(r.external))},{title:'预计缺口',render:(_,r)=>r.referenceGap??(r.dnp?'0':r.external?.selection?'核对后计算':pendingQuantity(r.external))},{title:'公司ERP对应物料',render:(_,r)=>matchedDescription(r.erp)},{title:'公司可用量',render:(_,r)=>r.companyAvailable??pendingQuantity(r.erp)}];
function ReferenceTable({dataSource,expandable,...props}){const [onlyExceptions,setOnlyExceptions]=useState(false);const summary=domain=>{const rows=dataSource.filter(r=>!r.dnp);return `找到 ${rows.filter(r=>r[domain]?.candidates?.length||r[domain]?.targetId||r[domain]?.selection).length} / 已确认 ${rows.filter(r=>r[domain]?.targetId).length} / 待核对 ${rows.filter(r=>!r[domain]?.targetId&&r[domain]?.status!=='unmatched'&&r[domain]?.status!=='conflict').length} / 未找到 ${rows.filter(r=>r[domain]?.status==='unmatched').length} / 明确冲突 ${rows.filter(r=>r[domain]?.status==='conflict').length}`;};const ledger=dataSource.some(r=>r.ledger_mode),warnings=[...new Set(dataSource.map(r=>r.referenceWarning).filter(Boolean))];return <><p>外协：{summary('external')}<br/>ERP：{summary('erp')}</p><Checkbox checked={onlyExceptions} onChange={e=>setOnlyExceptions(e.target.checked)}>仅看需要核对的物料</Checkbox>{warnings.map(w=><Alert key={w} type="warning" title={w}/>)}<Table {...props} columns={ledger?referenceColumns:props.columns} dataSource={referenceRows(onlyExceptions?dataSource.filter(needsMatch):dataSource)} expandable={{expandedRowRender:r=>r.sources.length>1?<><p>合并 {r.sources.length} 行，总需求及余额只在主行计算；下列原始行仅核对来源：</p><Table sticky={false} rowKey="source_row" dataSource={r.sources} columns={ledger?[{title:'来源行',dataIndex:'source_row'},...dimensionColumns,{title:'单用量',dataIndex:'per'},{title:'该行需求',dataIndex:'demand'}]:[{title:'来源行',dataIndex:'source_row'},...quantityColumns]} expandable={expandable}/></>:expandable.expandedRowRender(r)}}/></>;}
export default function SubcontractOrdersPage(){
 const {user}=useAuth(),canEdit=['admin','warehouse'].includes(user?.role),active=useWorkspaceActive();
 const [available,setAvailable]=useState(null),[factories,setFactories]=useState([]),[fid,setFid]=useState(null),[orders,setOrders]=useState([]),[stocks,setStocks]=useState([]);
 const [ledgerReady,setLedgerReady]=useState(false),[shipmentOpen,setShipmentOpen]=useState(false);
 const [referenceEvents,setReferenceEvents]=useState([]);
 const [detail,setDetail]=useState(null),[editor,setEditor]=useState(null),[demandPreview,setDemandPreview]=useState(null),[matches,setMatches]=useState({}),[allocation,setAllocation]=useState(null),[busy,setBusy]=useState(false);
 const [draftDirty,setDraftDirty]=useState(false);const ticket=useRef(0),allocationKey=useRef(key());
 const [erpOptions,setErpOptions]=useState({});const searchTickets=useRef({});
 const demandTicket=useRef(createPreviewRequest()),allocationTicket=useRef(createPreviewRequest());
 const [matchingPending,setMatchingPending]=useState(false);
 const autoDemand=useEffectEvent(input=>reviewDemand(input)),autoAllocation=useEffectEvent(input=>reviewAllocation(input));
 const detailId=detail?.id;
 useEffect(()=>{if(!editor?.matches)return;const timer=setTimeout(()=>autoDemand(editor),200);return ()=>clearTimeout(timer);},[editor]);
 useEffect(()=>{if(!detailId||!Object.keys(matches).length)return;const timer=setTimeout(()=>autoAllocation(matches),200);return ()=>clearTimeout(timer);},[matches,detailId]);
 useEffect(()=>()=>{demandTicket.current.invalidate();allocationTicket.current.invalidate();},[]);
 useUnsavedChanges(!!editor||draftDirty);
 const load=useCallback(async()=>{
  const version=++ticket.current;
  try{
   const [cap,f]=await Promise.all([request(api+'/capability'),request('/api/subcontract/factories')]);
   if(version!==ticket.current)return;setAvailable(cap.available);setLedgerReady(cap.referenceAvailable===true);setFactories(f.factories);
   if(!fid&&f.factories.length){setFid(f.factories[0].id);return;}
   if(fid&&cap.available){const [list,stock,events]=await Promise.all([request(`${api}/orders?factoryId=${fid}`),request(`/api/subcontract/inventory?factoryId=${fid}`),cap.referenceAvailable?request(`${api}/reference-events?factoryId=${fid}`):Promise.resolve([])]);if(version===ticket.current){setOrders(list);setStocks(stock);setReferenceEvents(events);}}
  }catch(e){message.error(e.message);}
 },[fid]);
 useEffect(()=>{load();},[load]);
 useDataRefresh(['subcontract','inventory','materials','production'],async canApply=>{await load();if(detail){const latest=await request(`${api}/orders/${detail.id}`);if(canApply())setDetail(current=>current?.id===latest.id?latest:current);}if(canApply())setAllocation(null);},{protectDraft:false});
 async function openOrder(id){allocationTicket.current.invalidate();setMatchingPending(false);setBusy(true);try{setDetail(await request(`${api}/orders/${id}`));setMatches({});setAllocation(null);setDraftDirty(false);allocationKey.current=key();}catch(e){message.error(e.message);}finally{setBusy(false);}}
 const confirmDiscard=fn=>{const proceed=()=>{demandTicket.current.invalidate();allocationTicket.current.invalidate();setMatchingPending(false);fn();};if(editor||draftDirty)Modal.confirm({title:'放弃当前未保存的导入或匹配调整？',onOk:proceed});else proceed();};
 function newOrder(){setEditor({factoryId:fid,orderNo:'',orderQuantity:1,matrix:[],mapping:{},headerRow:0,sheetName:'',filename:'',fileBase64:'',overrides:{},defaults:{unit:'PCS',stock_basis:'库存单位'},requestKey:key()});setDemandPreview(null);}
 function editOrder(){const s=detail.source;setEditor({...s,id:detail.id,revision:detail.revision,factoryId:detail.factory_id,orderNo:detail.order_no,orderQuantity:detail.demandRevision.order_quantity,requestKey:key(),overrides:s.overrides||{}});setDemandPreview(null);}
 function changeEditor(patch){demandTicket.current.invalidate();setMatchingPending(false);setEditor(e=>({...e,...patch,matches:undefined,requestKey:key()}));setDemandPreview(null);}
 function chooseLayout(s,h,sheets=editor?.sheets){const selected=sheets[s];changeEditor({sheets,sheetIndex:s,headerRow:h,sheetName:selected.name,matrix:bomMatrix(selected,suggestBomMapping(selected.matrix[h]||[]),h),mapping:suggestBomMapping(selected.matrix[h]||[]),overrides:{}});}
 async function readFile(file){
  demandTicket.current.invalidate();
  setBusy(true);try{
   if(file.size>5*1024*1024)throw Error('文件不超过5MB');
   const buffer=await file.arrayBuffer(),sheets=readSubcontractWorkbook(buffer);if(!sheets.length)throw Error('没有工作表');
   const encoded=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});
   const headerRow=detectBomHeader(sheets[0].matrix),mapping=suggestBomMapping(sheets[0].matrix[headerRow]||[]);
   const next={...editor,matches:undefined,filename:file.name,orderNo:editor.orderNo||file.name.replace(/\.[^.]+$/,''),fileBase64:encoded,sheets,sheetIndex:0,sheetName:sheets[0].name,headerRow,mapping,matrix:bomMatrix(sheets[0],mapping,headerRow),overrides:{},requestKey:key()};
   setEditor(next);setDemandPreview(null);await reviewDemand(next);
  }catch(e){message.error(e.message);}finally{setBusy(false);}return false;
 }
 async function reviewDemand(input=editor){setMatchingPending(true);await demandTicket.current.run(()=>post(api+'/demand/preview',input),{apply:setDemandPreview,error:e=>{message.error(e.message);setDemandPreview(null);},settled:()=>setMatchingPending(false)});}
 async function saveDemand(){setBusy(true);try{const saved=await post(api+'/orders'+(editor.id?`/${editor.id}`:''),{...editor,token:demandPreview.token},editor.id?'PUT':'POST');setEditor(null);setDemandPreview(null);setDraftDirty(false);await load();await openOrder(saved.id);message.success('需求草稿已保存；确认订单后才扣减或调整参考余额');}catch(e){message.error(e.message);}finally{setBusy(false);}}
 function matchValue(r){return {targetId:r.external?.targetId??r.external?.selection?.targetId??r.targetId??null,...r.external?.evidence,...r.evidence,erpId:r.erp?.targetId??r.erp?.selection?.targetId??null,erpVerified:r.erp?.evidence?.verified??false,erpReason:r.erp?.evidence?.reason??'',remember:true,rememberErp:true,...matches[r.id]};}
 function updateMatch(id,patch){allocationTicket.current.invalidate();setMatchingPending(true);const existing=(allocation?.rows||detail?.matching?.rows)?.find(r=>r.id===id);let base={};if(existing){const values=matchValue(existing);const erp=Object.keys(patch).some(k=>k.startsWith('erp')||k==='rememberErp');const fields=erp?['erpId','erpVerified','erpReason','rememberErp']:['targetId','targetPackage','targetBrand','reason','verified','remember'];base=Object.fromEntries(fields.map(k=>[k,values[k]]));}setMatches(m=>({...m,[id]:{...base,...m[id],...patch}}));setAllocation(current=>current?{...current,dirty:true}:null);setDraftDirty(true);allocationKey.current=key();}
 async function searchErp(id,keyword){const version=(searchTickets.current[id]||0)+1;searchTickets.current[id]=version;try{const rows=await request(`${api}/erp-materials?q=${encodeURIComponent(keyword)}`);if(searchTickets.current[id]===version)setErpOptions(m=>({...m,[id]:rows}));}catch(e){message.error(e.message);}}
 async function reviewAllocation(input=matches){setMatchingPending(true);await allocationTicket.current.run(()=>post(`${api}/orders/${detail.id}/allocation/preview`,{matches:input}),{apply:setAllocation,error:e=>{message.error(e.message);setAllocation(null);},settled:()=>setMatchingPending(false)});}
 async function commitAllocationWith(current){setBusy(true);try{await post(`${api}/orders/${detail.id}/allocation/confirm`,{matches,token:current.token,requestKey:allocationKey.current});message.success('订单已确认，外协参考余额已更新；公司库存未改变');setDraftDirty(false);await load();await openOrder(detail.id);}catch(e){message.error(e.message);setAllocation(null);}finally{setBusy(false);}}
 async function commitMatches(){setBusy(true);try{await post(`${api}/orders/${detail.id}/matches/confirm`,{matches,token:allocation.token,requestKey:allocationKey.current});message.success('匹配记忆已保存，可在本厂其他订单和BOM复用；未登记占用');setDraftDirty(false);await openOrder(detail.id);}catch(e){message.error(e.message);setAllocation(null);}finally{setBusy(false);}}
 async function cancel(kind){setBusy(true);try{await post(`${api}/orders/${detail.id}/cancel`,{kind,revision:detail.revision});setDraftDirty(false);await load();await openOrder(detail.id);message.success(kind==='order'?'订单已取消，需求及历史保留':'参考分配已取消，需求保留');}catch(e){message.error(e.message);}finally{setBusy(false);}}
 function sourceRows(){return (editor.matrix||[]).slice(editor.headerRow+1).map((raw,i)=>({row:i+editor.headerRow+2,raw})).filter(r=>r.raw.some(c=>String(c??'').trim()));}
 function sourceValue(row,field){const overrides=editor.overrides?.[row.row];return overrides&&Object.hasOwn(overrides,field)?overrides[field]:editor.mapping[field]==null?'':row.raw[editor.mapping[field]]??'';}
 function changeSource(row,field,value){changeEditor({overrides:{...editor.overrides,[row.row]:{...editor.overrides?.[row.row],[field]:value}}});}
 function updateDraftMatch(r,patch){
  const choice={targetId:r.external?.targetId??r.external?.selection?.targetId,erpId:r.erp?.targetId??r.erp?.selection?.targetId,...editor.matches?.[r.source_row]};
  demandTicket.current.invalidate();setMatchingPending(true);setEditor(e=>({...e,requestKey:key(),matches:{...e.matches,[r.source_row]:{...(Object.keys(patch).some(k=>k.startsWith('erp')||k==='rememberErp')?{erpId:choice.erpId}:{targetId:choice.targetId}),...e.matches?.[r.source_row],...patch}}}));setDemandPreview(p=>({...p,dirty:true}));
 }
 function draftMatchForm(r){
  const choice={targetId:r.external?.selection?.targetId,erpId:r.erp?.selection?.targetId,...editor.matches?.[r.source_row]};
  const update=patch=>updateDraftMatch(r,patch);
  return <Space direction="vertical">
   {!r.external?.targetId&&<Select aria-label={`预览第${r.source_row}行外协物料`} showSearch optionFilterProp="label" allowClear style={{width:460}} value={choice.targetId} options={externalChoices(r,stocks).map(s=>({value:s.id,label:describe({...s,...r.external?.candidates?.find(c=>c.id===s.id)})}))} onChange={v=>update({targetId:v||null,verified:false,reason:'',targetPackage:'',targetBrand:'',remember:true})}/>}
   {!r.erp?.targetId&&<Select aria-label={`预览第${r.source_row}行ERP物料`} showSearch filterOption={false} allowClear style={{width:460}} value={choice.erpId} onSearch={q=>searchErp(r.source_row,q)} options={(erpOptions[r.source_row]||r.erp?.candidates||[]).map(s=>({value:s.id,label:describe(s)}))} onChange={v=>update({erpId:v||null,erpVerified:false,erpReason:'',rememberErp:true})}/>}
   <div><p>核对所选原始档案；明确冲突不能确认。只需填写简短依据，不必重复填写型号、封装。</p>
    {!r.external?.targetId&&<Space wrap><Input placeholder="外协核实依据" value={choice.reason||''} onChange={e=>update({reason:e.target.value})}/><Checkbox checked={!!choice.verified} onChange={e=>update({verified:e.target.checked})}>已核实同一物料</Checkbox></Space>}
    {!r.erp?.targetId&&<Space><Input placeholder="ERP核实依据" value={choice.erpReason||''} onChange={e=>update({erpReason:e.target.value})}/><Checkbox checked={!!choice.erpVerified} onChange={e=>update({erpVerified:e.target.checked})}>已核实同一ERP物料</Checkbox></Space>}
   </div>
  </Space>;
 }
 const effectiveRun=detail?.history.find(h=>h.effective);
 const allocationRows=allocation?.rows||(detail?.lines||[]).map(r=>{
  const live=detail?.matching?.rows.find(l=>l.id===r.id);
  const saved=effectiveRun?.lines.find(l=>l.order_line_id===r.id);
  const historicalExternal=saved?.match?.external;
  return saved?{...r,...live,external:historicalExternal||live?.external,book:saved.book,other:saved.other,allocated:saved.allocated,shortage:saved.shortage,status:'已确认快照'}:{...r,...live};
 });
 return <div style={{padding:20}}>
  <Typography.Title level={3}>外协参考订单与备料</Typography.Title>
  <Alert type="info" showIcon title="确认订单即扣减外协参考净额；负净额表示预计缺口。公司库存仅对比，不锁定、不扣减。"/>
  {available&&!ledgerReady&&<Alert type="warning" title="参考库存新模式尚未独立升级，可查看和保存需求；确认订单与寄料登记须等待单独批准升级，正常启动不会迁移。"/>}
  {available===false?<Alert style={{marginTop:16}} type="warning" title="参考订单尚未升级，请等待独立迁移；正常启动不会自动建表。"/>:available===null?<p>正在检查模块…</p>:<>
   <Space wrap style={{margin:'16px 0'}}><span>外协厂</span><Select aria-label="参考订单外协厂" style={{width:220}} value={fid} options={factories.map(f=>({value:f.id,label:f.name}))} disabled={busy} onChange={value=>confirmDiscard(()=>{setFid(value);setDetail(null);setEditor(null);setDraftDirty(false);setAllocation(null);setMatches({});})}/><Button disabled={busy} onClick={load}>刷新</Button>{canEdit&&<Button type="primary" disabled={!fid||busy} onClick={()=>confirmDiscard(newOrder)}>新建参考订单 / 导入 BOM</Button>}</Space>
   {canEdit&&<Button style={{marginBottom:12}} disabled={!ledgerReady||!fid||busy} onClick={()=>setShipmentOpen(true)}>关联实际寄料出库单</Button>}
   <Table rowKey="id" dataSource={orders} columns={[{title:'订单编号',dataIndex:'order_no'},{title:'订单数量',dataIndex:'order_quantity'},{title:'订单状态',dataIndex:'status',render:v=>v==='open'?'进行中':'已取消'},{title:'确认状态',dataIndex:'allocation_state'},{title:'操作',render:(_,r)=><Button disabled={busy} onClick={()=>confirmDiscard(()=>openOrder(r.id))}>查看 / 备料</Button>}]}/>
   {!!referenceEvents.length&&<details><summary>寄料及参考库存流水（最近100笔）</summary><Table rowKey="id" dataSource={referenceEvents} columns={[{title:'业务',dataIndex:'kind',render:v=>({order_confirm:'确认订单/调整需求',order_cancel:'取消订单',shipment:'关联寄料',shipment_adjust:'追加寄料',legacy_convert:'旧占用转换'}[v]||v)},{title:'来源',render:(_,r)=>r.order_no||r.outbound_no},{title:'时间',dataIndex:'created_at'},{title:'说明',dataIndex:'reason'}]} expandable={{expandedRowRender:e=><Table sticky={false} rowKey="id" dataSource={e.lines} columns={[{title:'外协料号',dataIndex:'factory_code'},{title:'型号',dataIndex:'model'},{title:'规格',dataIndex:'specification'},{title:'变化',dataIndex:'delta'},{title:'变化前净额',dataIndex:'before'},{title:'变化后净额',dataIndex:'after'}]}/>}}/></details>}
  </>}
  <Drawer size="95%" title={`参考订单 ${detail?.order_no||''}`} open={!!detail&&active} onClose={()=>confirmDiscard(()=>{setDetail(null);setDraftDirty(false);})}>
   {detail&&<>
    <p>订单数量 {detail.demandRevision?.order_quantity} · 需求版本 {detail.current_revision} · 当前库存基准 #{detail.currentBaseline||'无'}</p>
    {!allocation&&effectiveRun&&<p>外协数量及对应关系为上次确认快照，ERP可用量为只读实时值；重新分配请先预览。</p>}
    {!detail.ledgerMode&&detail.history.some(h=>h.status==='confirmed'&&!h.effective)&&<Alert type="warning" title="存在旧模式分配历史，升级前须核对，不能重复扣减。"/>}
    {canEdit&&detail.status==='open'&&<Space wrap style={{margin:'12px 0'}}><Button onClick={editOrder} disabled={busy||matchingPending}>修改数量 / BOM需求</Button><Button onClick={()=>reviewAllocation()} loading={busy||matchingPending}>核对确认后余额</Button><Button danger disabled={busy||matchingPending||!ledgerReady} onClick={()=>Modal.confirm({title:'取消订单并冲回尚未被快照覆盖的预计扣减？',content:'已被基准覆盖的实际消耗不会自动加回，原需求和流水保留。',onOk:()=>cancel('order')})}>取消订单</Button></Space>}
    <Alert type="info" title="自动分别匹配外协与ERP档案；仅对冲突、多候选或缺失参数人工核实。公司库存按原软锁定口径只读展示，未为本订单预留；待补料不扣减公司库存。"/>
    {!!allocation?.errors.length&&<Alert type="error" title="尚有待核对或冲突项，不能确认" description={allocation.errors.map((e,i)=><p key={i}>第{e.row}行：{e.message}</p>)}/>}
    <ReferenceTable rowKey="id" size="small" scroll={{x:1050}} dataSource={allocationRows} columns={quantityColumns} expandable={{expandedRowRender:r=><>
      <p>来源行 {r.source_row} · 单用量 {r.per} · 该行原始需求 {r.demand}{!r.ledger_mode&&` · 旧模式分配 ${r.allocated}`}</p>
      <p>外协：{matchLabel[r.external?.status]} {r.external?.reason}；ERP：{matchLabel[r.erp?.status]} {r.erp?.reason}</p>
      {canEdit&&detail.status==='open'&&<Space>{r.external?.targetId&&<Button size="small" onClick={()=>updateMatch(r.id,{targetId:null,verified:false,reason:'',targetPackage:'',targetBrand:''})}>改选外协物料</Button>}{r.erp?.targetId&&<Button size="small" onClick={()=>updateMatch(r.id,{erpId:null,erpVerified:false,erpReason:''})}>改选ERP物料</Button>}</Space>}
      <details><summary>原始来源</summary><pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify(detail.lines.find(l=>l.id===r.id)?.source,null,2)}</pre></details>
      {canEdit&&detail.status==='open'&&needsMatch(r)&&<Space wrap>
       {!r.external?.targetId&&<Space wrap><span>外协人工选择</span><Select aria-label={`第${r.source_row}行匹配物料`} showSearch optionFilterProp="label" allowClear style={{width:460}} value={matchValue(r).targetId} disabled={busy} options={externalChoices(r,stocks).map(s=>({value:s.id,label:describe({...s,...r.external?.candidates?.find(c=>c.id===s.id)})}))} onChange={targetId=>updateMatch(r.id,{targetId:targetId||null,targetPackage:'',targetBrand:'',reason:'',verified:false,remember:true})}/>
       <details><summary>补充封装 / 品牌（可选）</summary><Space><Input aria-label="核实的库存封装" placeholder="核实的库存封装" value={matchValue(r).targetPackage??''} disabled={busy} style={{width:160}} onChange={e=>updateMatch(r.id,{targetPackage:e.target.value})}/>
       <Input aria-label="核实的库存品牌" placeholder="核实的库存品牌" value={matchValue(r).targetBrand??''} disabled={busy} style={{width:160}} onChange={e=>updateMatch(r.id,{targetBrand:e.target.value})}/></Space></details>
       <Input aria-label="核实依据" placeholder="核实依据（必填）" value={matchValue(r).reason??''} disabled={busy} style={{width:260}} onChange={e=>updateMatch(r.id,{reason:e.target.value})}/>
       <Checkbox checked={matchValue(r).verified??false} disabled={busy} onChange={e=>updateMatch(r.id,{verified:e.target.checked})}>已核实同一物料，未使用替代料</Checkbox>
       </Space>}
       {!r.erp?.targetId&&<Space wrap><span>ERP人工选择</span><Select aria-label={`第${r.source_row}行ERP物料`} showSearch filterOption={false} allowClear style={{width:450}} value={matchValue(r).erpId} disabled={busy} onSearch={q=>searchErp(r.id,q)} options={[...(erpOptions[r.id]||r.erp?.candidates||[]),...(r.erp?.targetId?[{id:r.erp.targetId,code:r.erp.code}]:[])].filter((s,i,list)=>list.findIndex(v=>v.id===s.id)===i).map(s=>({value:s.id,label:describe(s)}))} onChange={erpId=>updateMatch(r.id,{erpId:erpId||null,erpVerified:false,erpReason:'',rememberErp:true})}/>
       <Input aria-label="ERP核实依据" placeholder="ERP参数不完整时填写核实依据" style={{width:260}} value={matchValue(r).erpReason} disabled={busy} onChange={e=>updateMatch(r.id,{erpReason:e.target.value})}/>
       <Checkbox checked={matchValue(r).erpVerified} disabled={busy} onChange={e=>updateMatch(r.id,{erpVerified:e.target.checked})}>已核实ERP为同一物料，非替代</Checkbox>
       </Space>}
      </Space>}
     </>}}/>
    {canEdit&&detail.status==='open'&&(allocation||detail.matching)&&<Space><Button disabled={busy||matchingPending||!!allocation?.errors.length||!allocation} onClick={commitMatches}>保存匹配记忆（不扣减）</Button><Button type="primary" disabled={busy||matchingPending||!ledgerReady||!!(allocation||detail.matching)?.errors.length||orders.find(o=>o.id===detail.id)?.allocation_state==='已确认扣减'} onClick={()=>{const latest=allocation||detail.matching;setAllocation(latest);Modal.confirm({title:'确认订单并立即扣减外协参考库存？',content:'按完整需求记账；库存不足保留负参考净额和预计缺口。公司库存不锁定、不扣减。',onOk:()=>commitAllocationWith(latest)});}}>确认订单</Button></Space>}
    {!!detail.referenceHistory?.length&&<details><summary>参考库存扣减与调整历史</summary><Table rowKey="id" dataSource={detail.referenceHistory} columns={[{title:'业务',dataIndex:'kind'},{title:'时间',dataIndex:'created_at'},{title:'说明',dataIndex:'reason'}]} expandable={{expandedRowRender:e=><Table rowKey="id" sticky={false} dataSource={e.lines} columns={[{title:'外协物料',dataIndex:'material_id'},{title:'变化',dataIndex:'delta'},{title:'变化前净额',dataIndex:'before'},{title:'变化后净额',dataIndex:'after'}]}/>}}/></details>}
    <details><summary>需求与分配历史</summary>
    {detail.revisions.map(v=><details key={v.id}><summary>需求 v{v.revision_no} · {v.order_quantity} 套/块 · {v.created_at}</summary><Table sticky={false} rowKey="id" dataSource={v.lines} columns={[{title:'来源行',dataIndex:'source_row'},...dimensionColumns,{title:'单套用量',dataIndex:'per'},{title:'总需求',dataIndex:'demand'}]} expandable={{expandedRowRender:l=><pre>{JSON.stringify(l.source,null,2)}</pre>}}/></details>)}
    <Table rowKey="id" dataSource={detail.history} columns={[{title:'分配批次',dataIndex:'id'},{title:'库存基准',dataIndex:'baseline_document_id'},{title:'记录状态',dataIndex:'status'},{title:'当前有效',dataIndex:'effective',render:v=>v?'有效':'已失效 / 已释放'},{title:'原因',dataIndex:'reason'},{title:'确认时间',dataIndex:'created_at'}]} expandable={{expandedRowRender:h=><Table sticky={false} rowKey="id" dataSource={h.lines} columns={[{title:'需求行ID',dataIndex:'order_line_id'},{title:'外协物料ID',dataIndex:'target_id'},{title:'分配量',dataIndex:'allocated'},{title:'待补料',dataIndex:'shortage'},{title:'确认依据',render:(_,l)=>JSON.stringify(l.match)}]}/>}}/>
    </details>
   </>}
  </Drawer>
  <SubcontractShipmentDialog factoryId={fid} factoryName={factories.find(f=>f.id===fid)?.name} open={shipmentOpen&&active} onClose={()=>setShipmentOpen(false)} onChanged={async()=>{await load();if(detail)await openOrder(detail.id);}}/>
  <Modal width="95%" title={editor?.id?'修改需求（保存草稿不改余额，确认后调整差额）':'导入独立参考订单 BOM'} open={!!editor&&active} footer={null} onCancel={()=>confirmDiscard(()=>{setEditor(null);setDemandPreview(null);})}>
   {editor&&<>
    <Space wrap><span>订单编号</span><Input value={editor.orderNo} disabled={busy} style={{width:220}} onChange={e=>changeEditor({orderNo:e.target.value})}/><span>订单数量（整数套/块）</span><InputNumber min={1} max={1000000000} precision={0} value={editor.orderQuantity} disabled={busy} onChange={v=>changeEditor({orderQuantity:v})}/><Upload accept=".xlsx,.xls,.csv" beforeUpload={readFile} showUploadList={false} disabled={busy}><Button disabled={busy}>选择 / 更换 BOM</Button></Upload></Space>
    <p>来源：{editor.filename||'尚未选择'} · {editor.sheetName}</p>
    {!!editor.sheets&&<Space><span>工作表</span><Select value={editor.sheetIndex} disabled={busy} style={{width:200}} options={editor.sheets.map((s,i)=>({value:i,label:s.name}))} onChange={s=>chooseLayout(s,detectBomHeader(editor.sheets[s].matrix))}/><span>表头行</span><InputNumber min={1} max={editor.matrix.length} value={editor.headerRow+1} disabled={busy} onChange={v=>v&&chooseLayout(editor.sheetIndex,v-1)}/></Space>}
    <details><summary>识别不正确？调整导入设置与原始行</summary>
    <Space wrap style={{margin:'12px 0'}}>{bomFields.map(([field,label])=><div key={field}><div>{label}</div><Select aria-label={`${label}列`} style={{width:170}} disabled={busy} value={editor.mapping[field]??''} options={[{value:'',label:'未选择'},...(editor.matrix[editor.headerRow]||[]).map((h,i)=>({value:i,label:excelColumnLabel(i,h)}))]} onChange={col=>{const mapping={...editor.mapping,[field]:col===''?null:col};changeEditor({mapping,matrix:editor.sheets?bomMatrix(editor.sheets[editor.sheetIndex],mapping,editor.headerRow):editor.matrix,overrides:{}});}}/></div>)}</Space>
    <Space><span>未选单位列时默认</span><Input style={{width:100}} disabled={busy} value={editor.defaults.unit} onChange={e=>changeEditor({defaults:{...editor.defaults,unit:e.target.value}})}/><span>库存口径</span><Input style={{width:150}} disabled={busy} value={editor.defaults.stock_basis} onChange={e=>changeEditor({defaults:{...editor.defaults,stock_basis:e.target.value}})}/></Space>
    <Alert style={{margin:'12px 0'}} type="info" title="无编码BOM可直接导入。单用量优先，总用量仅核对；单用量缺失时可按位号推导。型号、规格或备注中的NC/DNP/不贴行保留但不计需求。"/>
    <Table rowKey="row" size="small" scroll={{x:1700}} dataSource={sourceRows()} columns={[{title:'原行',dataIndex:'row'},...bomFields.map(([field,label])=>({title:label,key:field,render:(_,r)=><Input style={{minWidth:110}} disabled={busy} value={String(sourceValue(r,field))} onChange={e=>changeSource(r,field,e.target.value)}/>}))]} expandable={{expandedRowRender:r=><pre>{JSON.stringify(r.raw)}</pre>}}/>
    </details>
    <Button onClick={()=>reviewDemand()} loading={busy||matchingPending} disabled={!editor.fileBase64}>查看数量对比（不保存）</Button>
    {demandPreview&&<>
     {!!demandPreview.errors.length&&<Alert type="error" title="请修正需求" description={demandPreview.errors.map((e,i)=><p key={i}>第{e.row}行：{e.message}</p>)}/>}
     <ReferenceTable rowKey="source_row" size="small" scroll={{x:1050}} dataSource={demandPreview.rows} columns={quantityColumns} expandable={{expandedRowRender:r=><><p>来源行 {r.source_row} · 单用量 {r.per} · 该行原始需求 {r.demand}</p><p>外协：{matchLabel[r.external?.status]} {r.external?.reason}；ERP：{matchLabel[r.erp?.status]} {r.erp?.reason}</p><p>{r.source?.warnings?.join('；')}</p><Space>{r.external?.targetId&&<Button size="small" onClick={()=>updateDraftMatch(r,{targetId:null,verified:false,reason:'',targetPackage:'',targetBrand:''})}>改选外协物料</Button>}{r.erp?.targetId&&<Button size="small" onClick={()=>updateDraftMatch(r,{erpId:null,erpVerified:false,erpReason:''})}>改选ERP物料</Button>}</Space>{needsMatch(r)&&draftMatchForm(r)}</>}}/>
     {matchingPending&&<p>正在自动核对匹配与数量，尚未写入或占用库存。</p>}
     <Button type="primary" disabled={busy||matchingPending||demandPreview.dirty||!!demandPreview.errors.length||!demandPreview.rows.length} onClick={()=>Modal.confirm({title:'保存订单需求草稿？',content:'保存不改参考余额。确认订单后才按完整需求扣减或调整差额。',onOk:saveDemand})}>保存需求</Button>
    </>}
   </>}
  </Modal>
 </div>;
}
