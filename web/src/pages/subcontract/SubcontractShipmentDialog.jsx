import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Checkbox,Input,Modal,Select,Space,message} from 'antd';
import Table from '../../components/StickyTable';
import {request} from '../../api/client';
import {createPreviewRequest} from '../../utils/subcontractPreviewRequest';
const api='/api/subcontract/planning';
export default function SubcontractShipmentDialog({factoryId,factoryName,open,onClose,onChanged}){
 const [sources,setSources]=useState([]),[draft,setDraft]=useState(null),[preview,setPreview]=useState(null),[pending,setPending]=useState(false),[busy,setBusy]=useState(false);
 const gate=useRef(createPreviewRequest());
 useEffect(()=>{if(!open)return;let cancelled=false;const currentGate=gate.current;setDraft(null);setPreview(null);request(`${api}/outbound-sources?factoryId=${factoryId}`).then(rows=>{if(!cancelled)setSources(rows);}).catch(e=>message.error(e.message));return ()=>{cancelled=true;currentGate.invalidate();};},[factoryId,open]);
 useEffect(()=>{if(!open||!draft)return;const timer=setTimeout(()=>{setPending(true);gate.current.run(()=>request(api+'/shipments/preview',{method:'POST',body:JSON.stringify(draft)}),{apply:setPreview,error:e=>{message.error(e.message);setPreview(null);},settled:()=>setPending(false)});},200);return ()=>clearTimeout(timer);},[draft,open]);
 function update(patch){gate.current.invalidate();setPending(true);setDraft(d=>({...d,...patch,requestKey:crypto.randomUUID()}));}
 async function confirm(){setBusy(true);try{await request(api+'/shipments/confirm',{method:'POST',body:JSON.stringify({...draft,token:preview.token})});message.success('寄料参考流水已登记；未修改正式出库或公司库存');await onChanged();onClose();}catch(e){message.error(e.message);setPreview(null);}finally{setBusy(false);}}
 const choice=(id,patch)=>update({lines:{...draft.lines,[id]:{...draft.lines?.[id],...patch}}});
 return <Modal width="90%" open={open} title={`关联实际寄料出库单 · ${factoryName||''}`} footer={null} onCancel={()=>{gate.current.invalidate();onClose();}} destroyOnHidden>
  <Space wrap><span>已确认出库单</span><Select aria-label="寄料来源出库单" style={{width:440}} showSearch optionFilterProp="label" disabled={busy} options={sources.map(s=>({value:s.id,label:[s.order_no,s.department,s.express_no].filter(Boolean).join(' | ')}))} onChange={outboundId=>{gate.current.invalidate();setPreview(null);setPending(true);setDraft({factoryId,outboundId,actuallySent:false,occurredAt:'',lines:{},requestKey:crypto.randomUUID()});}}/></Space>
  {draft&&<><Space wrap style={{margin:'12px 0'}}><span>实际寄料时间</span><Input type="datetime-local" value={draft.occurredAt} disabled={busy} onChange={e=>update({occurredAt:e.target.value})}/><Checkbox checked={draft.actuallySent} disabled={busy} onChange={e=>update({actuallySent:e.target.checked})}>已核对实际寄往 {factoryName}</Checkbox></Space>
   {preview&&<Table rowKey="sourceItemId" size="small" dataSource={preview.rows} columns={[{title:'公司物料',render:(_,r)=><>{r.erpCode}<br/>{r.description}</>},{title:'出库数量',dataIndex:'sourceQuantity'},{title:'本单累计实际寄料量',render:(_,r)=><Input value={draft.lines?.[r.sourceItemId]?.quantity??r.quantity} disabled={busy} onChange={e=>choice(r.sourceItemId,{quantity:e.target.value})}/>},{title:'外协对应物料',render:(_,r)=>r.external?.code||<Select style={{width:300}} placeholder="仅异常项核对" options={(r.external?.candidates||[]).map(c=>({value:c.id,label:[c.code,c.model,c.specification,c.package,c.brand,c.reason].filter(Boolean).join(' | ')}))} value={draft.lines?.[r.sourceItemId]?.targetId} onChange={targetId=>choice(r.sourceItemId,{targetId})}/>},{title:'本次参考增加',dataIndex:'referenceIncrease'},{title:'不属于本次寄料',render:(_,r)=><Checkbox checked={!!draft.lines?.[r.sourceItemId]?.skip} onChange={e=>choice(r.sourceItemId,{skip:e.target.checked})}/>}]}/>}
   {preview?.errors.some(e=>/快照|包含/.test(e.message))&&<Space wrap><span>历史寄料与快照</span><Select style={{width:180}} value={draft.snapshotTreatment} placeholder="必须核对" options={[{value:'included',label:'已包含，不再增加'},{value:'not_included',label:'未包含，本次增加'}]} onChange={snapshotTreatment=>update({snapshotTreatment})}/><Input style={{width:350}} placeholder="核对依据" value={draft.coverageReason||''} onChange={e=>update({coverageReason:e.target.value})}/></Space>}
   {!!preview?.errors.length&&<Alert type="warning" title="请核对寄料信息" description={preview.errors.map((e,i)=><p key={i}>{e.message}</p>)}/>}
   <Button type="primary" loading={busy||pending} disabled={!preview||!!preview.errors.length||pending} onClick={confirm}>确认关联并增加参考库存</Button>
  </>}
 </Modal>;
}
