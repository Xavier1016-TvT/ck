import {hasIssueHeader,productionIssueHeader} from '../../utils/subcontractProductionIssueHeader';
import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Input,Modal,Popover,Space,Table,Upload,message} from 'antd';
import {request} from '../../api/client';
import {readSubcontractWorkbook} from '../../utils/subcontractImport';
import {downloadProductionIssueTemplate} from '../../utils/subcontractProductionIssueTemplate';
import {warehouseLabels,isDualWarehouseFactory} from '../../utils/subcontractWarehouses';
import {MaterialSearchSelect} from '../../components/StockImportMatchModal';
import SubcontractDocumentLinks from './SubcontractDocumentLinks';
const api='/api/subcontract/comparison';
const post=(path,body)=>request(api+path,{method:'POST',body:JSON.stringify(body)});
const qty=n=>Number(n||0)/1000000;
const supplementUnits=row=>row.supplements.filter(line=>!line.reversed).reduce((total,line)=>total+line.linked_quantity_units,0);
const issuedTotal=row=>row.issued_units+supplementUnits(row);

export default function SubcontractProductionIssues({factoryId,factoryName,enabled,documentLinksAvailable}){
 const [list,setList]=useState(null),[draft,setDraft]=useState(null);
 const [preview,setPreview]=useState(null),[detail,setDetail]=useState(null),[busy,setBusy]=useState(false);
 const changes=useRef({matches:{},version:0});
 const [matching,setMatching]=useState(false);
 useEffect(()=>{changes.current={matches:{},version:changes.current.version+1};setMatching(false);setDraft(null);setPreview(null);setDetail(null);},[factoryId]);
 const run=async fn=>{setBusy(true);try{await fn();}catch(error){message.error(error.message);}finally{setBusy(false);}};
 const load=async()=>setList(await request(api+'/production-issues?factoryId='+factoryId));
 const view=async id=>setDetail(await request(api+'/production-issues/'+id));
 async function file(f){
  await run(async()=>{
   const bytes=await f.arrayBuffer(),sheets=readSubcontractWorkbook(bytes);
   const fileBase64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(f);});
   const candidates=sheets.filter(hasIssueHeader);
   if(candidates.length!==1)throw Error('请检查原文件，必须有且仅有一张包含完整发料表头的工作表');
   const sheet=candidates[0],metadata=productionIssueHeader(sheet);
   if(metadata.standard&&metadata.factoryName!==factoryName)throw Error("标准模板 C2 外协厂与当前选择不一致");
   const next={factoryId,orderName:metadata.orderName,productionQty:metadata.productionQty,filename:f.name,sheetName:sheet.name,fileBase64,matches:{}};
   changes.current={matches:{},version:changes.current.version+1};
   setDraft(next);
   setPreview(null);
   setPreview(await post('/production-issues/preview',next));
  });
  return false;
 }
 const previewBody=()=>draft;
 const choose=async(row,patchChoice)=>{
  const current=changes.current;
  const matches={...current.matches,[row.sourceRow]:{...current.matches[row.sourceRow],...patchChoice}};
  const version=current.version+1;
  changes.current={matches,version};
  setMatching(true);
  setDraft(d=>({...d,matches}));
  try{
   const next=await post('/production-issues/preview',{...draft,matches});
   if(changes.current.version!==version)return;
   setPreview(previous=>{
    const changed=new Set(Object.keys(matches));
    const old=new Map(previous.rows.map(item=>[item.sourceRow,item]));
    return {...next,rows:next.rows.map(item=>changed.has(String(item.sourceRow))?item:old.get(item.sourceRow)??item)};
   });
  }catch(error){
   if(changes.current.version===version){message.error(error.message);setPreview(p=>({...p,token:null}));}
  }finally{if(changes.current.version===version)setMatching(false);}
 };
 const consumed=order=>order.consumption?.action==='consume';
 const consumption=order=>run(async()=>{
  const current=await request(api+'/production-issues/'+order.id),reverse=consumed(current);
  const rows=current.rows.filter(row=>row.demand_units&&!row.consume_units&&(reverse||row.matchedExternalId));
  const total=rows.reduce((n,row)=>n+BigInt(row.demand_units),0n);
  const invalid=rows.filter(row=>!row.external).map(row=>row.source_row);
  const demands=new Map();
  for(const row of rows){
   if(!row.external)continue;
   const group=demands.get(row.matchedExternalId)||{code:row.factory_code,stock:Math.round(row.external.reference*1000000),units:0n,lines:[]};
   group.stock+=row.unbookedIssueUnits||0;
   group.units+=BigInt(row.demand_units);
   group.lines.push(row.source_row);
   demands.set(row.matchedExternalId,group);
  }
  const shortages=[...demands.values()].filter(group=>BigInt(group.stock)<group.units);
  Modal.confirm({
   title:reverse?'撤销整单消耗':'确认整单消耗',
   width:760,okButtonProps:{disabled:!reverse&&(!!invalid.length||!!shortages.length)},
   content:<><p>{current.order_name} · {factoryName} · 生产数量 {current.production_qty}</p>
    {!reverse&&<p>未匹配行不参与本次消耗。</p>}<p>{reverse?'预计恢复':'预计扣减'}总量 {Number(total)/1000000}</p>
    {!reverse&&!!invalid.length&&<Alert type="warning" title={`第 ${invalid.join('、')} 行外协物料无效，请重新匹配`}/>}
    {!reverse&&shortages.map(group=><Alert key={group.lines.join(',')} type="warning"
     title={`第 ${group.lines.join('、')} 行 · ${group.code}：参考库存 ${qty(group.stock)}，需求 ${qty(group.units)}`}/>)}
    <Table rowKey="id" size="small" pagination={false} scroll={{y:320}} dataSource={rows}
     columns={[{title:'来源行',dataIndex:'source_row'},{title:'外协物料',dataIndex:'factory_code'},
      {title:'仓库',render:(_,r)=>warehouseLabels[r.matchedWarehouse]||'单仓'},
      ...(!reverse?[{title:'本次补记已发料',render:(_,r)=>qty(r.unbookedIssueUnits)}]:[]),
      {title:'数量',render:(_,r)=>qty(r.demand_units)},
      ...(!reverse?[{title:'预计参考库存',render:(_,r)=>{const group=demands.get(r.matchedExternalId);return group?qty(BigInt(group.stock)-group.units):'—';}}]:[])]}/></>,
   onOk:async()=>{
    try{
     await post('/production-issues/'+current.id+'/consumption',{reverse,expected:current.consumption?.id??null,requestKey:crypto.randomUUID()});
     await load();if(detail?.id===current.id)await view(current.id);
    }catch(error){message.error(error.message);throw error;}
   },
  });
 });
 const saveItem=async(row,patch)=>{
  try{
  const path='/production-issues/'+detail.id+'/items'+(row?'/'+row.id+'/edit':'');
  const saved=await post(path,patch);
  setDetail(current=>current?.id===detail.id?{...current,rows:row?current.rows.flatMap(r=>r.id===row.id?(saved?[saved]:[]):[r]):[...current.rows,saved]}:current);
  if(!row||!saved)await load();
  }catch(error){message.error(error.message);throw error;}
 };
 const detailMatch=(row,domain)=>{
  const erp=domain==='erp',m=erp?row.company:row.external,code=erp?row.material_code:row.factory_code;
  const fields=erp?[['编码',code],['型号',m?.mpn||m?.spec],['规格',m?.spec],['封装',m?.package],['大分类',m?.category],['小分类',m?.subcategory],['状态',m?.status===1?'启用':'停用'],['当前库存',m?.quantity]]:[['外协编码',code],['型号',m?.model],['规格',m?.specification],['封装',m?.specification],['外协厂',factoryName],...(isDualWarehouseFactory(factoryName)?[['仓库',warehouseLabels[row.matchedWarehouse]]]:[]),['参考库存',m?.reference]];
  const description=<dl style={{maxWidth:480}}>{fields.map(([label,value])=><div key={label}><b>{label} </b>{value??'—'}</div>)}</dl>;
  const search=q=>request(api+'/candidates?factoryId='+factoryId+'&domain='+domain+'&manualWarehouse=1&q='+encodeURIComponent(q))
   .then(rows=>rows.map(v=>({...v,materialCode:v.code,spec:[warehouseLabels[v.warehouse],v.model,v.specification].filter(Boolean).join(' · ')})));
  function openMatch(){
   let selected;
   Modal.confirm({title:(erp?'公司物料':'外协物料')+'匹配',okText:'确认保存',width:520,
    content:<>{description}{enabled&&<IssueMatchEditor search={search} onChange={value=>{selected=value;}} companyCode={!erp?row.material_code:null}/>}</>,
    onOk:()=>selected===undefined?undefined:saveItem(row,selected==='company'?{useCompanyCode:true}:erp?{erpId:selected}:{targetId:selected}),
   });
  }
  return <Popover trigger="hover" content={description}>
   <Button type="link" size="small" onClick={openMatch}>{code||'未匹配'}</Button>
  </Popover>;
 };
 const editDemand=(row=null)=>{
  const fields={demand:row?String(qty(row.demand_units)):''};
  Modal.confirm({title:row?'修改需求':'新增物料行',content:<Space direction="vertical">
   {!row&&['model','package','per'].map((key,i)=><Input key={key} placeholder={['型号','封装','单台用量'][i]} onChange={e=>{fields[key]=e.target.value;}}/>)}
   <Input placeholder="总需求" defaultValue={fields.demand} onChange={e=>{fields.demand=e.target.value;}}/>
  </Space>,onOk:()=>saveItem(row,fields)});
 };
 const picked=(r,domain)=>{const m=r[domain].material||r[domain].selection?.material;
  const label=m?[m.code,warehouseLabels[m.warehouse],m.model,m.specification,domain==='erp'?m.package:null].filter(Boolean).join(' · '):r.companyStock&&domain==='external'?r.companyStock.code+'（公司编码记账）':'未匹配';
  return <div style={{display:'grid',gap:4}}>
   <span title={label} style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{label}</span>
   <MaterialSearchSelect value={m?.id} label={m?.code}
    placeholder="搜索编码、型号或规格"
    fetchOptions={q=>request(api+'/candidates?factoryId='+factoryId+'&domain='+domain+'&manualWarehouse=1&q='+encodeURIComponent(q)).then(rows=>rows.map(c=>({...c,materialCode:c.code,spec:[warehouseLabels[c.warehouse],c.model,c.specification,c.package].filter(Boolean).join(' · ')})))}
    onSelect={m=>choose(r,domain==='external'?{targetId:m.id,useCompanyCode:false,warehouse:m.warehouse}:{erpId:m.id,useCompanyCode:false})}/>
   <Space size={4} wrap>
    {domain==='external'&&isDualWarehouseFactory(factoryName)&&<Button size="small" onClick={()=>choose(r,{targetId:undefined,warehouse:r.matchWarehouse?'customer':'aibot',useCompanyCode:false})}>{r.matchWarehouse?'切换客供仓':'切换 AIBOT 仓'}</Button>}
    {domain==='external'&&!m&&r.erp.targetId&&<Button size="small" onClick={()=>choose(r,{targetId:null,useCompanyCode:!r.companyStock})}>{r.companyStock?'取消公司编码记账':'使用公司编码记账'}</Button>}
    {m&&<Button size="small" onClick={()=>choose(r,domain==='external'?{targetId:null,useCompanyCode:false}:{erpId:null,useCompanyCode:false})}>清空匹配</Button>}
   </Space>
  </div>;
 };
 useEffect(()=>{
  let active=true;
  setList(null);
  if(factoryId)request(api+'/production-issues?factoryId='+factoryId)
   .then(result=>{if(active)setList(result);})
   .catch(error=>{if(active)message.error(error.message);});
  return ()=>{active=false;};
 },[factoryId]);
 return <>
 <h3>生产发料订单</h3>
 {list?.available===false&&<Alert type="warning" title="生产发料订单尚未独立升级"/>}
 {list?.available&&<>
  <Space wrap>
   <Button onClick={()=>downloadProductionIssueTemplate(false,factoryName)}>下载标准模板</Button>
  <Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={file} disabled={!enabled||busy}><Button>导入首次发料清单</Button></Upload></Space>
  <Table rowKey="id" dataSource={list.orders} columns={[{title:'订单名称',dataIndex:'order_name'},{title:'内部编号',dataIndex:'order_no'},{title:'生产数量',dataIndex:'production_qty'},{title:'外协厂',render:()=>factoryName},{title:'物料种类',dataIndex:'row_count'},{title:'消耗状态',render:(_,r)=>consumed(r)?'已确认消耗':'待确认消耗'},{title:'操作',render:(_,r)=><Space><Button onClick={()=>run(()=>view(r.id))}>查看详情</Button><Button disabled={!enabled||busy} onClick={()=>consumption(r)}>{consumed(r)?'撤销消耗':'确认整单消耗'}</Button>{enabled&&!consumed(r)&&<Button danger onClick={()=>Modal.confirm({title:'删除订单？',content:'订单将从列表移除，已经产生的库存流水保留。',onOk:async()=>{try{await request(api+'/production-issues/'+r.id,{method:'DELETE'});await load();}catch(error){message.error(error.message);throw error;}}})}>删除订单</Button>}</Space>}]}/>
 </>}
 <Modal open={!!draft||!!detail} title={'生产发料订单 · '+factoryName} width={draft?'min(1440px, calc(100vw - 32px))':'94%'} footer={null} onCancel={()=>{if(!busy&&!matching){setDetail(null);setDraft(null);setPreview(null);}}}>
 {draft&&<>
  <Space wrap><b>{draft.orderName}</b><span>生产数量 {draft.productionQty}</span><span>工作表 {draft.sheetName}</span>
   <Button loading={busy} disabled={matching} onClick={()=>run(async()=>setPreview(await post('/production-issues/preview',previewBody())))}>预览发料订单</Button>
   <Button disabled={busy||matching} onClick={()=>{setDraft(null);setPreview(null);}}>返回</Button>
  </Space>
  {preview&&<><Alert title={'完整保留 '+preview.rows.length+' 行，空白发出数量按 0'}/>
   {!!preview.errors.length&&<Alert type="error" title={preview.errors.map(e=>'第'+e.row+'行 '+e.message).join('；')}/>}
   <Table rowKey="sourceRow" size="small" pagination={false} tableLayout="fixed"
    scroll={{x:950,y:'max(200px, calc(100dvh - 340px))'}} dataSource={preview.rows} columns={[
     {title:'来源行',dataIndex:'sourceRow',width:64,align:'right'},
     {title:'型号',dataIndex:'model',width:180,ellipsis:true},
     {title:'封装',dataIndex:'pack',width:90,ellipsis:true},
     {title:'单台',dataIndex:'per',width:60,align:'right'},
     {title:'总用量',width:76,align:'right',render:(_,r)=>r.demandUnknown?'未填写':r.demand},
     {title:'首次发料',dataIndex:'issued',width:82,align:'right'},
     {title:'备注',dataIndex:'remark',width:80,ellipsis:true},
     {title:'系统物料',width:210,render:(_,r)=>picked(r,'erp')},
     {title:'外协物料及仓库',render:(_,r)=>picked(r,'external')},
    ]}/>
   <Button type="primary" disabled={busy||matching||!preview.token||!!preview.errors.length} onClick={()=>Modal.confirm({title:'确认首次生产发料？',content:'保存完整清单。已匹配行记账，未匹配行保留原始数量并等待处理。',onOk:()=>run(async()=>{const r=await post('/production-issues',{...previewBody(),token:preview.token});setDraft(null);setPreview(null);await load();await view(r.id);})})}>确认生成生产发料订单</Button>
  </>}
 </>}
 {detail&&<>
  <Space><b>{detail.order_name} · {detail.order_no} · 生产数量 {detail.production_qty}</b><Button onClick={()=>setDetail(null)}>返回</Button><Button disabled={!enabled||busy||consumed(detail)} onClick={()=>editDemand()}>新增物料行</Button><Button disabled={!enabled||busy} onClick={()=>consumption(detail)}>{consumed(detail)?'撤销消耗':'确认整单消耗'}</Button>
   <SubcontractDocumentLinks factoryId={factoryId} factoryName={factoryName} enabled={enabled} available={documentLinksAvailable} issue={detail} onChanged={()=>view(detail.id)}/></Space>
  <Table rowKey="id" dataSource={detail.rows} columns={[{title:'来源行',dataIndex:'source_row'},{title:'系统物料',render:(_,r)=>detailMatch(r,'erp')},{title:'外协物料',render:(_,r)=>detailMatch(r,'external')},...(isDualWarehouseFactory(factoryName)?[{title:'仓库',render:(_,r)=>warehouseLabels[r.matchedWarehouse]||(r.matchedExternalId?'未登记仓库':'—')}]:[]),{title:'需求',render:(_,r)=>qty(r.demand_units)},{title:'首次发料',render:(_,r)=>qty(r.issued_units)},{title:'后续补料',render:(_,r)=>qty(supplementUnits(r))},{title:'累计发料',render:(_,r)=>qty(issuedTotal(r))},{title:'匹配状态',dataIndex:'matchStatus'},{title:'库存记账',dataIndex:'bookingStatus'},{title:'需求状态',dataIndex:'demandStatus'},{title:'累计消耗',render:(_,r)=>qty((r.effective_material_id?r.consume_units:0)+(consumed(detail)&&!r.consume_units?r.demand_units:0))},{title:'直接消耗',render:(_,r)=>qty(r.consume_units)},{title:'编辑',render:(_,r)=>enabled&&!busy&&!consumed(detail)&&(!r.hasBusiness||!r.matchedExternalId)&&<Space><Button size="small" disabled={!!(r.hasBusiness||r.issued_units||r.consume_units)} onClick={()=>editDemand(r)}>修改需求</Button><Button danger size="small" onClick={()=>Modal.confirm({title:'从订单删除该物料行？',content:'该行将移出本单，已有库存流水保留。',onOk:()=>saveItem(r,{deleted:true})})}>删除</Button></Space>}]}
   expandable={{expandedRowRender:r=><><div>来源 {r.manual?'手工新增':'Excel 第 '+r.source_row+' 行'}</div><dl>{JSON.parse(r.raw_json).map((value,index)=><div key={index} style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}><b>{(r.manual?['单台用量','型号','封装','总用量','备注','发出数量']:r.headers)?.[index]||'第 '+(index+1)+' 列'} </b>{value==null||value===''?'（空）':String(value)}</div>)}</dl>{r.supplements.map(l=><p key={l.id}>{l.order_no} · 明细 {l.linked_outbound_item_id} · {qty(l.linked_quantity_units)} {l.reversed?'已撤销':''}</p>)}</>}}/>
 </>}
 </Modal></>;
}

function IssueMatchEditor({search,onChange,companyCode}){
 const [value,setValue]=useState(undefined);
 return <Space direction="vertical" style={{width:'100%'}}>
  <MaterialSearchSelect value={value?.id} label={value?.code} fetchOptions={search} onSelect={item=>{setValue(item);onChange(item.id);}}/>
  <Button size="small" onClick={()=>{setValue(null);onChange(null);}}>清空匹配</Button>{companyCode&&<Button size="small" onClick={()=>{setValue({code:companyCode});onChange('company');}}>使用公司编码 {companyCode}</Button>}{value?.code&&!value.id&&<span>将使用 {value.code}</span>}
  {value===null&&<span>保存后解除对应关系</span>}
 </Space>;
}
