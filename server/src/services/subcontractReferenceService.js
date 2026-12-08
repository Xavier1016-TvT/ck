import {issueDeleted,issueItemEdit} from './subcontractIssueItemEdits.js';
import {warehouseOf,isDualWarehouseFactory} from '../../../web/src/utils/subcontractWarehouses.js';
import { activeBaselineMaterials } from '../utils/subcontractActiveBaseline.js';
import {documentLinksAvailable} from '../db/subcontractDocumentLinksSchema.js';
import {createHash} from 'node:crypto';
import {getDb} from '../db/index.js';
import {AppError} from '../utils/AppError.js';
import {referenceAvailable} from '../db/subcontractReferenceSchema.js';
import {matchContext,dualMatch} from './subcontractBomMatchService.js';

const fail=(s,status=400)=>{throw new AppError(s,status);};
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const id=v=>{if(!Number.isSafeInteger(Number(v))||Number(v)<=0)fail('无效编号');return Number(v);};
export const decimalUnits=n=>{n=BigInt(n);const sign=n<0n?'-':'';if(n<0n)n=-n;return sign+`${n/1000000n}.${String(n%1000000n).padStart(6,'0')}`.replace(/\.?0+$/,'');};
export function exactUnits(value){const s=String(value??'').trim();if(!/^\d+(?:\.\d{1,6})?$/.test(s))fail('数量必须为最多六位小数的非负十进制');const [a,b='']=s.split('.');return checked(BigInt(a)*1000000n+BigInt(b.padEnd(6,'0')));}
function checked(n){n=BigInt(n);if(n>9000000000000000n||n< -9000000000000000n)fail('参考数量超出安全范围');return Number(n);}
function actor(db,operator){if(!db.prepare('SELECT id FROM users WHERE id=?').get(id(operator)))fail('操作人不存在');}
function ready(db,fid){if(!referenceAvailable(db))fail('参考库存新模式尚未独立升级',409);if(!db.prepare('SELECT id FROM subcontract_factories WHERE id=?').get(id(fid)))fail('外协厂不存在');if(db.prepare('SELECT 1 FROM subcontract_valid_allocations WHERE factory_id=? LIMIT 1').get(fid))fail('存在旧有效占用，需先列清单并单独批准转换，禁止混用库存口径',409);}
function tx(db,fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
function replay(db,body,payload){if(!/^[\w-]{16,100}$/.test(String(body.requestKey||'')))fail('缺少请求防重编号');const old=db.prepare('SELECT id,payload_hash FROM subcontract_reference_events WHERE request_key=?').get(body.requestKey);if(old){if(old.payload_hash!==hash(payload))fail('请求编号已用于其他内容',409);return {id:old.id,replayed:true};}return null;}
function event(db,data){const previous=data.orderId?db.prepare('SELECT id FROM subcontract_reference_events WHERE order_id=? ORDER BY id DESC LIMIT 1').get(data.orderId)?.id:null;return Number(db.prepare('INSERT INTO subcontract_reference_events(factory_id,kind,request_key,payload_hash,order_id,revision_id,order_state_revision,source_outbound_order_id,previous_event_id,occurred_at,operator_id,reason,source_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(data.factoryId,data.kind,data.requestKey,hash(data.payload),data.orderId??null,data.revisionId??null,data.orderRevision??null,data.outboundId??null,previous??null,data.occurredAt||new Date().toISOString(),data.operator,data.reason||'',JSON.stringify(data.source||{})).lastInsertRowid);}
function material(db,fid,mid){const row=db.prepare('SELECT * FROM subcontract_materials WHERE id=? AND factory_id=?').get(id(mid),fid);if(!row)fail('物料不属于当前外协厂');return row;}
const seal=(db,eid)=>db.prepare("UPDATE subcontract_reference_events SET status='confirmed' WHERE id=?").run(eid);
export function materialLines(db,fid,mid){return db.prepare(`SELECT l.*,e.kind,e.order_id,e.revision_id,e.source_outbound_order_id,e.occurred_at,e.created_at,
 COALESCE(c.covered_units,0) covered_units FROM subcontract_reference_event_lines l JOIN subcontract_reference_events e ON e.id=l.event_id
 JOIN subcontract_materials m ON m.id=l.material_id LEFT JOIN subcontract_reference_snapshot_coverage c ON c.event_line_id=l.id AND c.baseline_document_id=m.last_document_id
 WHERE l.factory_id=? AND l.material_id=? ORDER BY l.id`).all(fid,mid);}
export function balance(db,fid,mid){const m=material(db,fid,mid);let net=BigInt(m.quantity_units);for(const l of materialLines(db,fid,mid))net+=BigInt(l.delta_units)-(l.delta_units<0?-1n:1n)*BigInt(l.covered_units);return checked(net);}
function orderAmounts(db,fid,oid,mid){let outstanding=0n,absorbed=0n;const basis=[];for(const l of materialLines(db,fid,mid).filter(l=>l.order_id===oid)){const covered=(l.delta_units<0?-1n:1n)*BigInt(l.covered_units);outstanding-=BigInt(l.delta_units)-covered;absorbed-=covered;basis.push({lineId:l.id,eventId:l.event_id,deltaUnits:l.delta_units,coveredUnits:l.covered_units});}return {outstanding:checked(outstanding),absorbed:checked(absorbed),basis};}
function append(db,eid,fid,mid,delta,source={},extra={}){const before=balance(db,fid,mid),after=checked(BigInt(before)+BigInt(delta));const columns=['event_id','factory_id','material_id','delta_units','before_units','after_units','source_outbound_item_id','source_quantity_units','root_line_id','source_json'],values=[eid,fid,mid,checked(delta),before,after,extra.itemId??null,extra.quantity??null,extra.root??null,JSON.stringify(source)];
 if(extra.linkedUnits!=null){columns.push('linked_outbound_item_id','linked_inbound_item_id','linked_quantity_units','reversal_of_line_id');values.push(extra.outboundItem??null,extra.inboundItem??null,extra.linkedUnits,extra.reversalOf??null);}
 return Number(db.prepare('INSERT INTO subcontract_reference_event_lines('+columns.join(',')+') VALUES('+columns.map(()=>'?').join(',')+')').run(...values).lastInsertRowid);}
function groupsFor(rows){const groups=new Map();for(const row of rows){if(row.dnp)continue;const mid=row.external?.targetId;if(!mid)continue;const g=groups.get(mid)||{targetId:mid,demand:0n,sourceRows:[]};g.demand+=BigInt(row.demand_units);g.sourceRows.push(row.source_row);groups.set(mid,g);}return groups;}
export function referencePreview(db,fid,rows,oid=null){ready(db,fid);const groups=groupsFor(rows),adjustments=[];
 const previous=oid?db.prepare('SELECT DISTINCT l.material_id FROM subcontract_reference_event_lines l JOIN subcontract_reference_events e ON e.id=l.event_id WHERE e.order_id=?').all(oid).map(r=>r.material_id):[];
 for(const mid of new Set([...groups.keys(),...previous])){const g=groups.get(mid),amounts=oid?orderAmounts(db,fid,oid,mid):{outstanding:0,absorbed:0};const desired=g?g.demand:0n,remaining=desired>BigInt(amounts.absorbed)?desired-BigInt(amounts.absorbed):0n,delta=BigInt(amounts.outstanding)-remaining,current=balance(db,fid,mid),after=checked(BigInt(current)+delta);
  adjustments.push({targetId:mid,demand_units:checked(desired),outstanding_units:amounts.outstanding,absorbed_units:amounts.absorbed,basis:amounts.basis||[],delta_units:checked(delta),current_units:current,after_units:after,sourceRows:g?.sourceRows||[],current:decimalUnits(current),available:decimalUnits(current>0?current:0),projected:decimalUnits(after),gap:decimalUnits(after<0?-after:0),warning:desired<BigInt(amounts.absorbed)?`已有基准覆盖 ${decimalUnits(amounts.absorbed)} 的实际消耗，减少需求不会加回该部分`:''});
 }
 const byId=new Map(adjustments.map(r=>[r.targetId,r]));for(const row of rows){const g=byId.get(row.external?.targetId);Object.assign(row,{ledger_mode:true,referenceCurrent:g?.current??null,referenceAvailable:g?.available??null,referenceProjected:g?.projected??null,referenceGap:g?.gap??null,referenceWarning:g?.warning||'',referenceGroupDemand:g?decimalUnits(g.demand_units):null,referenceGroup:g||null});}
 const state=db.prepare('SELECT COALESCE(MAX(id),0) sequence FROM subcontract_reference_events WHERE factory_id=?').get(fid).sequence;
 return {rows,adjustments,state};
}
export function orderHistory(db,oid){return db.prepare('SELECT * FROM subcontract_reference_events WHERE order_id=? ORDER BY id DESC').all(oid).map(e=>({...e,lines:db.prepare('SELECT * FROM subcontract_reference_event_lines WHERE event_id=? ORDER BY id').all(e.id).map(l=>({...l,delta:decimalUnits(l.delta_units),before:decimalUnits(l.before_units),after:decimalUnits(l.after_units),source:JSON.parse(l.source_json)}))}));}
// Called inside the planning service's existing IMMEDIATE transaction, after a fresh preview/token check.
export function confirmOrder(db,p,body,operator,{allowUnmatched=false}={}){ready(db,p.o.factory_id);const payload={orderId:p.o.id,token:body.token,matches:body.matches||{}},old=replay(db,body,payload);if(old)return old;
 if(db.prepare("SELECT id FROM subcontract_reference_events WHERE order_id=? AND revision_id=? AND kind='order_confirm'").get(p.o.id,p.v.id))fail('该需求版本已经确认，修改请先保存新需求版本',409);
 for(const r of p.rows)if(!allowUnmatched&&!r.dnp&&!r.external?.targetId)fail(`第${r.source_row}行外协物料待匹配或冲突，不能确认订单`);
 const ref=referencePreview(db,p.o.factory_id,p.rows,p.o.id),eid=event(db,{factoryId:p.o.factory_id,kind:'order_confirm',requestKey:body.requestKey,payload,orderId:p.o.id,revisionId:p.v.id,orderRevision:p.o.revision,operator,source:{revision:p.v.revision_no,adjustments:ref.adjustments}});
 for(const a of ref.adjustments)append(db,eid,p.o.factory_id,a.targetId,a.delta_units,{...a,rows:p.rows.filter(r=>r.external?.targetId===a.targetId).map(r=>({sourceRow:r.source_row,external:r.external,erp:r.erp}))});
 seal(db,eid);
 return {id:eid,replayed:false};
}
export function cancelOrder(db,o,body,operator){ready(db,o.factory_id);if(body.kind!=='order')fail('新模式请取消订单，或保存新需求后确认差额调整');if(o.status==='cancelled')return {id:o.id,replayed:true};
 const v=db.prepare('SELECT id FROM subcontract_order_revisions WHERE order_id=? AND revision_no=?').get(o.id,o.current_revision);if(!v)return;
 const mids=db.prepare('SELECT DISTINCT l.material_id FROM subcontract_reference_event_lines l JOIN subcontract_reference_events e ON e.id=l.event_id WHERE e.order_id=?').all(o.id);
 const eid=event(db,{factoryId:o.factory_id,kind:'order_cancel',requestKey:body.requestKey||`cancel:${o.id}:${o.revision}`,payload:{orderId:o.id,revision:o.revision},orderId:o.id,revisionId:v.id,orderRevision:o.revision,operator,reason:'取消只冲回未被基准覆盖的预计扣减'});
 for(const {material_id:mid} of mids){const a=orderAmounts(db,o.factory_id,o.id,mid);append(db,eid,o.factory_id,mid,a.outstanding,{absorbed:a.absorbed,basis:a.basis,reason:'已覆盖实际消耗不自动加回'});}
 seal(db,eid);
}

export function snapshotCoverage(db,fid,rows,body){if(!referenceAvailable(db))return null;ready(db,fid);const decisions=body.coverage||{},lines=[],errors=[];
 for(const row of rows){if(!row.materialId)continue;for(const l of materialLines(db,fid,row.materialId)){const total=Math.abs(l.delta_units),prior=l.covered_units;let covered=prior;
   if(prior<total){const choice=decisions[l.id];if(choice==null&&body.fullSnapshotAsOf&&l.occurred_at&&l.created_at&&String(l.occurred_at).replace('T',' ').slice(0,19)<=body.fullSnapshotAsOf&&String(l.created_at).replace('T',' ').slice(0,19)<=body.fullSnapshotAsOf){covered=total;}else if(choice==null){errors.push({row:row.sourceRow,message:`流水#${l.id}是否已包含在新库存基准中尚待核对`});covered=null;}else{try{covered=exactUnits(choice.quantity);if(covered<prior||covered>total)fail('覆盖量不得小于已核实覆盖量或超过原流水');if(!String(choice.reason||'').trim())fail('缺少快照覆盖核对依据');}catch(e){errors.push({row:row.sourceRow,message:`流水#${l.id}：${e.message}`});covered=null;}}}
   lines.push({lineId:l.id,materialId:row.materialId,delta:decimalUnits(l.delta_units),total:decimalUnits(total),previous:decimalUnits(prior),covered:covered==null?null:covered,quantity:covered==null?null:decimalUnits(covered),reason:decisions[l.id]?.reason||(prior===covered?'沿用此前已核实覆盖事实':'完整快照覆盖统计时间之前已发生并登记的流水'),orderId:l.order_id,outboundId:l.source_outbound_order_id,kind:l.kind});
  }}
 const orderGroups=new Map();for(const l of lines.filter(l=>l.orderId)){const key=`${l.orderId}:${l.materialId}`,g=orderGroups.get(key)||{orderId:l.orderId,raw:0n,covered:0n,pending:false};const original=db.prepare('SELECT delta_units FROM subcontract_reference_event_lines WHERE id=?').get(l.lineId).delta_units;g.raw+=BigInt(original);if(l.covered==null)g.pending=true;else g.covered+=(original<0?-1n:1n)*BigInt(l.covered);orderGroups.set(key,g);}
 for(const g of orderGroups.values())if(!g.pending&&(g.covered>0n||g.raw-g.covered>0n))errors.push({row:0,message:`订单#${g.orderId}的消耗与冲回覆盖不一致，会重复增加参考库存；请一起核对关联流水`});
 if(documentLinksAvailable(db)){const groups=new Map();for(const l of lines){const r=db.prepare('SELECT * FROM subcontract_reference_event_lines WHERE id=?').get(l.lineId);const root=r.reversal_of_line_id||r.root_line_id||(r.linked_quantity_units!=null||r.source_outbound_item_id?r.id:null);if(!root)continue;const g=groups.get(root)||{raw:0n,covered:0n,pending:false};g.raw+=BigInt(r.delta_units);if(l.covered==null)g.pending=true;else g.covered+=(r.delta_units<0?-1n:1n)*BigInt(l.covered);groups.set(root,g);}for(const [root,g]of groups)if(!g.pending&&(g.covered<(g.raw<0n?g.raw:0n)||g.covered>(g.raw>0n?g.raw:0n)))errors.push({row:0,message:'关联流水#'+root+'及撤销的覆盖关系不一致，必须成组核对，禁止重复加减'});}
 return {lines,errors,sequence:db.prepare('SELECT COALESCE(MAX(id),0) n FROM subcontract_reference_events WHERE factory_id=?').get(fid).n};
}
export function saveCoverage(db,documentId,fid,plan,operator){for(const l of plan?.lines||[]){if(l.covered==null)fail('存在未核对流水，不能启用新基准');db.prepare('INSERT INTO subcontract_reference_snapshot_coverage(baseline_document_id,factory_id,material_id,event_line_id,covered_units,reason,operator_id) VALUES(?,?,?,?,?,?,?)').run(documentId,fid,l.materialId,l.lineId,l.covered,l.reason,operator);}}

export function outboundSources(query,db=getDb()){const fid=id(query.factoryId);ready(db,fid);const like=`%${String(query.q||'').trim()}%`;return db.prepare("SELECT id,order_no,outbound_type,department,express_no,confirmed_at,ref_inbound_order_id,ref_outbound_order_id,correction_type FROM outbound_orders WHERE status='confirmed' AND outbound_type!='scrap' AND correction_type IS NULL AND (order_no LIKE ? OR COALESCE(department,'') LIKE ?) ORDER BY id DESC LIMIT 100").all(like,like);}
export function shipmentPreview(body,db=getDb(),resolver=null){const fid=id(body.factoryId);ready(db,fid);const outbound=db.prepare('SELECT * FROM outbound_orders WHERE id=?').get(id(body.outboundId));if(!outbound||outbound.status!=='confirmed'||outbound.outbound_type==='scrap'||outbound.correction_type||outbound.ref_inbound_order_id||outbound.ref_outbound_order_id)fail('仅能关联普通已确认实际寄料出库单');
 if(resolver?.validateOutbound)resolver.validateOutbound(db,fid,outbound);
 if(db.prepare("SELECT 1 FROM outbound_orders WHERE ref_outbound_order_id=? AND status='confirmed' LIMIT 1").get(outbound.id))fail('该出库单存在后续更正，请先核对实际寄料，不自动关联');
 if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='inbound_orders'").get()&&db.prepare("SELECT 1 FROM inbound_orders WHERE ref_outbound_order_id=? AND status='confirmed' LIMIT 1").get(outbound.id))fail('该出库单存在退回或冲减，请先核对实际寄料');
 const stocks=db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=?').all(fid).map(r=>({...r,stock_basis:'库存单位'})),context=resolver?resolver.matchContext(db,fid,stocks):matchContext(db,fid,stocks),errors=[],rows=[];
 for(const source of db.prepare('SELECT i.*,m.spec,m.package,m.mpn,m.material_name,m.manufacturer,m.unit,m.material_code FROM outbound_items i JOIN materials m ON m.id=i.material_id WHERE i.outbound_order_id=? ORDER BY i.id').all(outbound.id)){
  const chosen=body.lines?.[source.id];if(chosen?.skip){rows.push({sourceItemId:source.id,erpCode:source.material_code,description:[source.material_name,source.spec,source.package].filter(Boolean).join(' | '),quantity:String(source.quantity),sourceQuantity:String(source.quantity),skipped:true,referenceIncrease:'0',external:{candidates:[]}});continue;}const match=(resolver?.dualMatch||dualMatch)({model:source.mpn||source.spec,specification:source.mpn?source.spec:'',package:source.package,brand:source.manufacturer,unit:source.unit,kindHint:source.material_name,...(resolver?{erpMaterialId:source.material_id,bom_code:source.material_code}:{})},context,chosen?.targetId?{targetId:chosen.targetId,...(resolver?{verified:chosen.confirmed===true,targetFingerprint:chosen.fingerprint,basis:'用户核对实际寄料及原始物料档案'}:{})}:undefined).external;
  const root=db.prepare('SELECT * FROM subcontract_reference_event_lines WHERE source_outbound_item_id=?').get(source.id),quantity=chosen?.quantity??String(source.quantity);let amount=0,delta=0,covered=0,baselineId=null;
  try{amount=exactUnits(quantity);const maximum=exactUnits(String(source.quantity));if(amount<=0||amount>maximum)fail('实际寄料数量须大于零且不能超过出库明细');if(!match.targetId)fail('寄料物料待匹配或存在冲突');if(root){if(root.factory_id!==fid||root.material_id!==match.targetId)fail('该出库明细已关联其他工厂或其他物料');const net=BigInt(root.delta_units)+db.prepare('SELECT delta_units FROM subcontract_reference_event_lines WHERE root_line_id=?').all(root.id).reduce((s,l)=>s+BigInt(l.delta_units),0n);delta=checked(BigInt(amount)-net);if(delta<=0)fail('已关联或数量没有增加；不允许重复增加或静默冲减寄料');}else delta=amount;
   const basis=db.prepare('SELECT d.id,d.as_of FROM subcontract_materials m JOIN subcontract_documents d ON d.id=m.last_document_id WHERE m.id=?').get(match.targetId);baselineId=basis?.id||null;
   if(basis&&(String(body.occurredAt||'').replace('T',' ')<=basis.as_of||resolver&&outbound.confirmed_at&&String(outbound.confirmed_at).replace('T',' ')<=basis.as_of)){const treatment=chosen?.snapshotTreatment||body.snapshotTreatment;if(!['included','not_included'].includes(treatment))fail('该寄料或正式出库不晚于现有快照，必须核对是否已包含，不能自动重复增加');if(!String(body.coverageReason||'').trim())fail('请填写历史寄料与快照的核对依据');if(treatment==='included')covered=delta;}
  }catch(e){errors.push({row:source.id,message:e.message});}
  rows.push({sourceItemId:source.id,erpId:source.material_id,erpCode:source.material_code,description:[source.material_name,source.spec,source.package,source.manufacturer,source.unit].filter(Boolean).join(' | '),quantity:String(quantity),sourceQuantity:String(source.quantity),targetId:match.targetId,external:match,amount,delta,covered,baselineId,referenceIncrease:decimalUnits(delta-covered),rootId:root?.id||null,sourceQuantityUnits:exactUnits(String(source.quantity)),current:match.targetId?decimalUnits(balance(db,fid,match.targetId)):null});
 }
 if(!rows.some(r=>!r.skipped))errors.push({row:0,message:'未选择实际寄料明细'});
 const payload={factoryId:fid,outboundId:outbound.id,lines:body.lines||{},actuallySent:body.actuallySent===true,occurredAt:body.occurredAt||'',snapshotTreatment:body.snapshotTreatment||'',coverageReason:body.coverageReason||''};
 if(!payload.actuallySent)errors.push({row:0,message:'请核对该单据已实际寄往所选外协厂'});
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(payload.occurredAt)||!Number.isFinite(Date.parse(payload.occurredAt)))errors.push({row:0,message:'请填写实际寄料时间'});
 return {factoryId:fid,outbound,rows,errors,payload,token:hash({payload,outbound,rows,state:db.prepare('SELECT COALESCE(MAX(id),0) n FROM subcontract_reference_events WHERE factory_id=?').get(fid).n})};
}
export function confirmShipment(body,operator,db=getDb(),resolver=null){if(documentLinksAvailable(db))fail('旧寄料写入入口已停用，请使用关联出入库单；旧记录仍保留',410);return tx(db,()=>{actor(db,operator);const payload={factoryId:id(body.factoryId),outboundId:id(body.outboundId),lines:body.lines||{},actuallySent:body.actuallySent===true,occurredAt:body.occurredAt||'',snapshotTreatment:body.snapshotTreatment||'',coverageReason:body.coverageReason||''},old=replay(db,body,payload);if(old)return old;const p=shipmentPreview(body,db,resolver);if(p.errors.length)fail(p.errors.map(e=>`第${e.row}行：${e.message}`).join('；'));if(body.token!==p.token)fail('寄料来源、映射或参考库存已变化，请重新核对',409);
 const events=[];for(const rootMode of [false,true]){const rows=p.rows.filter(r=>!r.skipped&&!!r.rootId===rootMode);if(!rows.length)continue;const eid=event(db,{factoryId:p.factoryId,kind:rootMode?'shipment_adjust':'shipment',requestKey:rootMode&&events.length?`${body.requestKey}:adjust`:body.requestKey,payload,operator,outboundId:p.outbound.id,occurredAt:body.occurredAt,source:{outbound:p.outbound,actuallySent:true}});events.push(eid);for(const r of rows){const lid=append(db,eid,p.factoryId,r.targetId,r.delta,r,{itemId:r.rootId?null:r.sourceItemId,quantity:r.rootId?null:r.sourceQuantityUnits,root:r.rootId});if(r.covered)saveCoverage(db,r.baselineId,p.factoryId,{lines:[{lineId:lid,materialId:r.targetId,covered:r.covered,reason:body.coverageReason}]},operator);}}
 for(const eid of events)seal(db,eid);return {id:events[0],replayed:false};
 });}
export function referenceInventory(fid,db=getDb()){ready(db,id(fid));return activeBaselineMaterials(db,db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=? ORDER BY id').all(fid)).map(m=>{const net=balance(db,Number(fid),m.id);return {...m,referenceNet:decimalUnits(net),referenceAvailable:decimalUnits(net),referenceGap:decimalUnits(Math.max(0,-net))};});}
export function factoryHistory(fid,db=getDb()){ready(db,id(fid));return db.prepare(`SELECT e.*,o.order_no,outbound.order_no outbound_no FROM subcontract_reference_events e LEFT JOIN subcontract_reference_orders o ON o.id=e.order_id LEFT JOIN outbound_orders outbound ON outbound.id=e.source_outbound_order_id WHERE e.factory_id=? ORDER BY e.id DESC LIMIT 100`).all(fid).map(e=>({...e,source_json:undefined,lines:db.prepare('SELECT l.*,m.factory_code,m.model,m.specification FROM subcontract_reference_event_lines l JOIN subcontract_materials m ON m.id=l.material_id WHERE l.event_id=? ORDER BY l.id').all(e.id).map(l=>({...l,delta:decimalUnits(l.delta_units),before:decimalUnits(l.before_units),after:decimalUnits(l.after_units),source:JSON.parse(l.source_json)}))}));}

function linksReady(db,fid){ready(db,fid);if(!documentLinksAvailable(db))fail('出入库关联尚未独立升级，禁止回退旧寄料接口',409);}
function sourceTables(type){if(!['outbound','inbound'].includes(type))fail('请选择出库寄料或入库退料');return {orders:type+'_orders',items:type+'_items',parent:type+'_order_id',field:type==='outbound'?'linked_outbound_item_id':'linked_inbound_item_id'};}
function sourceOrder(db,type,oid){const t=sourceTables(type),o=db.prepare('SELECT * FROM '+t.orders+' WHERE id=?').get(id(oid));if(!o||o.status!=='confirmed')fail('只能关联已确认正式单据');if(type==='outbound'&&(o.correction_type||o.ref_inbound_order_id||o.ref_outbound_order_id))fail('更正或冲减单据不能直接当作普通寄退料');
 if(type==='outbound'&&o.outbound_type==='scrap')fail('报废单不能作为寄料');
 if(type==='outbound')for(const table of ['inbound_orders','outbound_orders'])if(db.prepare('SELECT 1 FROM '+table+' WHERE status=\'confirmed\' AND '+(type==='outbound'?'ref_outbound_order_id':'ref_inbound_order_id')+'=? LIMIT 1').get(o.id))fail('正式来源存在后续更正或冲减，须先核对，不能直接关联');return o;
}
function linkedUnits(db,type,itemId){const {field}=sourceTables(type);let n=BigInt(db.prepare('SELECT COALESCE(SUM(linked_quantity_units),0) n FROM subcontract_reference_event_lines WHERE '+field+'=?').get(itemId).n);
 if(type==='outbound')n+=BigInt(db.prepare('SELECT COALESCE(SUM(l.delta_units),0) n FROM subcontract_reference_event_lines l LEFT JOIN subcontract_reference_event_lines r ON r.id=l.root_line_id WHERE COALESCE(l.source_outbound_item_id,r.source_outbound_item_id)=?').get(itemId).n);return checked(n);
}
export function documentSources(query,db=getDb()){
 const fid=id(query.factoryId);linksReady(db,fid);
 const type=query.type,{orders,items,parent}=sourceTables(type),text=String(query.q||'').trim();
 const exact=db.prepare('SELECT id FROM '+orders+' WHERE order_no=? COLLATE NOCASE').get(text);
 function hasRemaining(orderId){
  return db.prepare('SELECT i.id,i.quantity,m.category FROM '+items+' i JOIN materials m ON m.id=i.material_id WHERE i.'+parent+'=?').all(orderId).some(item=>{
   if(type==='inbound'&&['pcba','mod'].includes(item.category))return false;
   try{return exactUnits(String(item.quantity))>linkedUnits(db,type,item.id);}catch{return false;}
  });
 }
 const view=o=>({id:o.id,orderNo:o.order_no,description:[o.inbound_type==='purchase'?'采购入':o.inbound_type,o.department,o.supplier_name,o.warehouse_remark].filter(Boolean).join(' | '),confirmedAt:o.confirmed_at});
 if(exact){
  const order=sourceOrder(db,type,exact.id);
  if(type==='outbound'&&!hasRemaining(order.id))fail('该正式单据已无可关联的原材料数量');
  return [view(order)];
 }
 if(/^(?:IN|OUT)\d{11}$/i.test(text))fail('未找到该正式单号');
 return db.prepare("SELECT id FROM "+orders+" WHERE status='confirmed' AND instr(upper(order_no),upper(?))>0 ORDER BY id DESC").all(text)
  .flatMap(row=>{try{const order=sourceOrder(db,type,row.id);return type==='inbound'||hasRemaining(order.id)?[view(order)]:[];}catch{return [];}}).slice(0,100);
}
// Coverage decisions refer to the current baseline and the exact official source.
// Only a proof for the complete source quantity is reusable for a new portion.
function returnCoverage(db,{fid,mid,sourceId,maximum,basis,occurredAt,confirmedAt}){
 if(!basis)return {mode:'not_included',automatic:true,reason:'该物料尚无库存基准'};
 const records=db.prepare('SELECT l.*,c.covered_units FROM subcontract_reference_event_lines l LEFT JOIN subcontract_reference_snapshot_coverage c ON c.event_line_id=l.id AND c.baseline_document_id=? WHERE l.linked_inbound_item_id=?').all(basis.id,sourceId);
 for(const r of records){if(r.factory_id!==fid||r.material_id!==mid||r.linked_quantity_units!==maximum)continue;const proof=JSON.parse(r.source_json||'{}');if(proof.coverageState==='pending')continue;
  if(Number(r.covered_units||0)+Number(proof.includedUnits||0)>=maximum&&(Number(r.covered_units||0)>0||proof.coverageBaselineId===basis.id))return {mode:'included',automatic:true,reason:'完整正式明细已有当前基准覆盖记录',proofLineId:r.id};
  if(proof.coverageBaselineId===basis.id&&proof.coverageMode==='not_included'&&!r.covered_units)return {mode:'not_included',automatic:true,reason:'沿用同一基准下完整正式明细的已核对记录',proofLineId:r.id};
 }
 const known=records.some(r=>{const p=JSON.parse(r.source_json||'{}');return Number(r.covered_units)>0||Number(p.includedUnits)>0||Number(p.coveredUnits)>0||Number(p.initialIncludedUnits)>0;});
 if(!known&&String(occurredAt||'').replace('T',' ')>basis.as_of&&String(confirmedAt||'').replace('T',' ')>basis.as_of)return {mode:'not_included',automatic:true,reason:'实际退料和正式入库均晚于当前基准'};
 return {mode:null,automatic:false,reason:'尚无法确定本次数量是否已包含于当前基准'};
}
// Acknowledgement of original archives only; this never changes candidate matching.
function documentCorrespondence(fid,source,match,context){
 const proof=match.targetId?hash({factoryId:fid,source:{id:source.material_id,code:source.material_code,name:source.material_name,model:source.mpn,spec:source.spec,package:source.package,brand:source.manufacturer,unit:source.unit},targetId:match.targetId,targetFingerprint:match.fingerprint}):null;
 const saved=context.memory.get(match.key),decision=JSON.parse(saved?.decision_json||'{}').external?.documentLinkConfirmation;
 return {proof,confirmed:!!proof&&saved?.external_material_id===match.targetId&&saved.external_fingerprint===match.fingerprint&&decision?.proof===proof};
}
export function documentLinkPreview(body,db=getDb(),resolver){const fid=id(body.factoryId);linksReady(db,fid);const type=body.type,t=sourceTables(type),o=sourceOrder(db,type,body.orderId),errors=[],rows=[],stocks=db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=?').all(fid),context=resolver.matchContext(db,fid,stocks),seen=new Map();
 // A formal document may contain material for several factories. Only the
 // explicitly selected rows belong to this association; its header is not scope.
 const sources=db.prepare('SELECT i.*,m.material_code,m.material_name,m.spec,m.package,m.mpn,m.manufacturer,m.category,m.unit FROM '+t.items+' i JOIN materials m ON m.id=i.material_id WHERE i.'+t.parent+'=? ORDER BY i.id').all(o.id);
 const ids=new Set(sources.map(s=>String(s.id)));for(const k of Object.keys(body.lines||{}))if(!ids.has(k))fail('提交了不属于该单据的明细');
 for(const s of sources){const choice=body.lines?.[s.id],selected=choice?.selected===true,baseBlocked=type==='inbound'&&['pcba','mod'].includes(s.category),raw={model:s.spec||s.mpn||'',specification:'',package:s.package,brand:s.manufacturer,unit:s.unit,bom_code:s.material_code,erpMaterialId:s.material_id},matched=resolver.dualMatch(raw,choice?.targetId?resolver.matchContext(db,fid,stocks,{includeAibot:true}):context,choice&&Object.hasOwn(choice,'targetId')?{targetId:choice.targetId}:undefined),m=matched.external;
  const correspondence=documentCorrespondence(fid,s,m,context);
  const sourceQuantity=Number(s.quantity).toLocaleString('en-US',{useGrouping:false,maximumFractionDigits:20});let maximum=0,sourceQuantityError='';try{maximum=exactUnits(sourceQuantity);}catch{sourceQuantityError='正式数量超出六位小数参考口径，保留原值且不自动关联';}const blocked=baseBlocked||!!sourceQuantityError,used=linkedUnits(db,type,s.id),remaining=maximum-used,mid=m.targetId,current=mid?balance(db,fid,mid):null;let quantity=0,delta=0,coverage=0,coverageMode=null,coverageAutomatic=false,coverageReason='',coverageBaselineId=null,coverageProofLineId=null;
  if(selected)try{if(body.issueId){
   if(type!=='outbound')fail('只有补料出库可以关联生产发料订单');
   if(issueDeleted(db,Number(body.issueId)))fail('生产发料订单已删除');
   let item=db.prepare('SELECT i.*,COALESCE(x.material_id,i.material_id) effective_material_id,m.factory_code FROM subcontract_production_issue_items i LEFT JOIN subcontract_production_issue_matches x ON x.item_id=i.id LEFT JOIN subcontract_materials m ON m.id=COALESCE(x.material_id,i.material_id) WHERE i.id=? AND i.issue_id=? AND i.factory_id=?').get(Number(choice.issueItemId)||0,Number(body.issueId),fid);
   if(!item)fail('请选择该生产订单的物料行');
   item={...item,...issueItemEdit(db,item.id,fid)};
   if(item.deleted)fail('该生产订单行已删除');
   if(item.erp_material_id&&item.erp_material_id!==s.material_id)fail('正式出库物料与生产订单物料不一致');
   if(item.effective_material_id&&item.effective_material_id!==m.targetId)fail('外协物料编码与生产订单不一致');
  }
  if(sourceQuantityError)fail(sourceQuantityError);if(baseBlocked)fail('成品或半成品不是原材料退回');if(!mid)fail('已勾选行尚未选择外协物料，可取消勾选');quantity=exactUnits(choice.quantity);if(!quantity||quantity>remaining)fail('本次数量超过剩余可关联数量或为零');
   const basis=db.prepare('SELECT d.* FROM subcontract_materials m JOIN subcontract_documents d ON d.id=m.last_document_id WHERE m.id=? AND m.factory_id=?').get(mid,fid);
   const known=db.prepare('SELECT l.source_json,c.covered_units FROM subcontract_reference_event_lines l LEFT JOIN subcontract_reference_event_lines root ON root.id=l.root_line_id LEFT JOIN subcontract_reference_snapshot_coverage c ON c.event_line_id=l.id WHERE l.'+t.field+'=?'+(type==='outbound'?' OR COALESCE(l.source_outbound_item_id,root.source_outbound_item_id)=?':'')).all(...(type==='outbound'?[s.id,s.id]:[s.id])).some(l=>{const proof=JSON.parse(l.source_json||'{}');return Number(l.covered_units)>0||Number(proof.includedUnits)>0||Number(proof.coveredUnits)>0||Number(proof.initialIncludedUnits)>0;});
   coverageBaselineId=basis?.id??null;
   if(type==='inbound'){
    const decision=returnCoverage(db,{fid,mid,sourceId:s.id,maximum,basis,occurredAt:body.occurredAt,confirmedAt:o.confirmed_at});coverageAutomatic=decision.automatic;coverageProofLineId=decision.proofLineId??null;coverageMode=decision.mode||choice.snapshotTreatment||body.snapshotTreatment;coverageReason=decision.automatic?decision.reason:'用户逐行选择：'+({included:'已包含',not_included:'未包含',pending:'暂不确定'}[coverageMode]||'');
    if(!['included','not_included','pending'].includes(coverageMode))fail('请选择基准覆盖：已包含 / 未包含 / 暂不确定');
    if(coverageMode==='included')coverage=quantity;
   }else if(basis&&(String(body.occurredAt||'').replace('T',' ')<=basis.as_of||String(o.confirmed_at||'').replace('T',' ')<=basis.as_of||known)){if(!['included','not_included'].includes(body.snapshotTreatment)||!String(body.coverageReason||'').trim())fail('必须核对本次寄退料是否已包含于现有基准并填写依据');if(body.snapshotTreatment==='included')coverage=quantity;}
   delta=coverageMode==='pending'?0:(type==='outbound'?1:-1)*(quantity-coverage);const next=(seen.get(mid)||0n)+BigInt(delta);checked(BigInt(current)+next);seen.set(mid,next);
  }catch(e){errors.push({row:s.id,message:e.message});}
  rows.push({sourceRemark:s.remark||o.warehouse_remark||'',correspondence,coverageMode,coverageAutomatic,coverageReason,coverageBaselineId,coverageProofLineId,pendingCoverage:coverageMode==='pending',sourceArchive:{model:s.mpn||'',specification:s.spec||'',package:s.package||''},sourceItemId:s.id,erpId:s.material_id,erpCode:s.material_code,description:[s.material_name,s.spec,s.package,s.manufacturer,s.unit].filter(Boolean).join(' | '),sourceQuantity,linkedQuantity:decimalUnits(used),remainingQuantity:sourceQuantityError?'—':decimalUnits(remaining),selected,blocked,blockedReason:sourceQuantityError||(baseBlocked?'成品或半成品不可作为原料退回':''),external:m,erp:matched.erp,quantity:choice?.quantity??'',quantityUnits:quantity,deltaUnits:delta,includedUnits:coverage,current:current==null?null:decimalUnits(current),projected:current==null?null:decimalUnits(BigInt(current)+(seen.get(mid)||0n)),raw});
 }
 for(const r of rows)if(r.external.targetId&&r.current!=null)r.projected=decimalUnits(BigInt(exactSigned(r.current))+(seen.get(r.external.targetId)||0n));
 if(!rows.some(r=>r.selected))errors.push({row:0,message:'请主动勾选实际属于本厂的明细，默认不关联整单'});
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(body.occurredAt||'')||!Number.isFinite(Date.parse(body.occurredAt)))errors.push({row:0,message:'请填写实际寄退料时间'});
 // Legacy payload field records acknowledgement of selected rows only. No master switch or whole-document ownership is inferred.
 const payload={factoryId:fid,type,orderId:o.id,...(body.issueId?{issueId:Number(body.issueId)}:{}),lines:body.lines||{},actualFactoryConfirmed:true,rawReturnConfirmed:type==='inbound'?true:body.rawReturnConfirmed===true,reason:body.reason||'',occurredAt:body.occurredAt||'',snapshotTreatment:body.snapshotTreatment||'',coverageReason:body.coverageReason||''};
 const token=hash({payload,o,rows,state:db.prepare('SELECT COALESCE(MAX(id),0) n FROM subcontract_reference_events').get().n});resolver.selectionInventory(db,fid,rows,mid=>balance(db,fid,mid));return {factoryId:fid,type,order:o,rows,errors,payload,token};
}
const exactSigned=v=>String(v).startsWith('-')?-exactUnits(String(v).slice(1)):exactUnits(v);
function linkEvent(db,p,operator,kind,source){return Number(db.prepare('INSERT INTO subcontract_reference_events(factory_id,kind,request_key,payload_hash,source_outbound_order_id,source_inbound_order_id,occurred_at,operator_id,reason,source_json) VALUES(?,?,?,?,?,?,?,?,?,?)').run(p.factoryId,kind,p.requestKey,hash(p.payload),p.type==='outbound'?p.orderId:null,p.type==='inbound'?p.orderId:null,p.occurredAt,operator,p.reason||'',JSON.stringify(source)).lastInsertRowid);}
function acknowledgeCorrespondence(row,operator,method){
 const proof={proof:row.correspondence.proof,operatorId:operator,method,basis:'用户确认当前公司与外协原始档案的对应关系，不代表工程替代审批'};
 row.external={...row.external,remember:true,evidence:{...row.external.evidence,verified:true,documentLinkConfirmation:proof}};
 return proof;
}
export function confirmDocumentCorrespondence(body,operator,db=getDb(),resolver){return tx(db,()=>{
 actor(db,operator);const p=documentLinkPreview(body,db,resolver),row=p.rows.find(r=>r.sourceItemId===id(body.sourceItemId));
 if(!row?.external.targetId||!row.correspondence.proof)fail('请先选择当前外协厂的物料');
 if(body.correspondenceProof!==row.correspondence.proof)fail('对应档案或所选物料已变化，请重新核对',409);
 if(!row.correspondence.confirmed){acknowledgeCorrespondence(row,operator,'row_confirmation');resolver.saveMatchMemory(db,{o:{factory_id:p.factoryId},rows:[{...row.raw,external:row.external,erp:{...row.erp,remember:row.erp.targetId===row.erpId}}]},operator);}
 return {confirmed:true,proof:row.correspondence.proof};
 });}
function writeDocumentLink(p,body,operator,db,resolver,payload=p.payload,sourceExtras={}){
 for(const r of p.rows.filter(r=>r.selected))acknowledgeCorrespondence(r,operator,r.correspondence.confirmed?'confirmed_mapping':'link_confirmation');
 const eid=linkEvent(db,{...p.payload,payload,requestKey:body.requestKey},operator,p.type==='outbound'?'shipment_link':'return_link',{order:p.order,actualFactoryConfirmed:true,rawReturnConfirmed:p.type==='inbound',reason:body.reason,...sourceExtras});
 for(const r of p.rows.filter(r=>r.selected)){append(db,eid,p.factoryId,r.external.targetId,r.deltaUnits,{issueId:p.payload.issueId??null,issueItemId:body.lines?.[r.sourceItemId]?.issueItemId??null,sourceItem:r.sourceItemId,raw:r.raw,external:r.external,correspondence:r.external.evidence.documentLinkConfirmation,physicalUnits:r.quantityUnits,includedUnits:r.includedUnits,coverageState:r.pendingCoverage?'pending':'resolved',coverageMode:r.coverageMode,coverageBaselineId:r.coverageBaselineId,coverageReason:r.coverageReason||body.coverageReason,coverageProofLineId:r.coverageProofLineId,sourceOrder:p.order,...sourceExtras},{linkedUnits:r.quantityUnits,outboundItem:p.type==='outbound'?r.sourceItemId:null,inboundItem:p.type==='inbound'?r.sourceItemId:null,quantity:exactUnits(r.sourceQuantity)});}
 seal(db,eid);resolver.saveMatchMemory?.(db,{o:{factory_id:p.factoryId},rows:p.rows.filter(r=>r.selected).map(r=>({...r.raw,external:{...r.external,remember:true},erp:r.erp.targetId===r.erpId?{...r.erp,remember:true}:{remember:false}}))},operator);return {id:eid,replayed:false,pendingCount:p.rows.filter(r=>r.selected&&r.pendingCoverage).length};
}
export function confirmDocumentLink(body,operator,db=getDb(),resolver){return tx(db,()=>{actor(db,operator);const p=documentLinkPreview(body,db,resolver),old=replay(db,body,p.payload);if(old)return old;if(p.errors.length)fail(p.errors.map(e=>'第'+e.row+'行：'+e.message).join('；'));if(body.token!==p.token)fail('来源、映射或参考余额已变化，请重新核对',409);return writeDocumentLink(p,body,operator,db,resolver);});}
export function documentLinkHistory(fid,db=getDb()){linksReady(db,id(fid));return db.prepare(`SELECT l.*,m.identity_key,e.kind,e.occurred_at,e.reason,o.order_no outbound_no,i.order_no inbound_no,m.factory_code,m.model,m.specification,(SELECT x.id FROM subcontract_reference_event_lines x WHERE x.reversal_of_line_id=l.id) reversal_id FROM subcontract_reference_event_lines l JOIN subcontract_reference_events e ON e.id=l.event_id JOIN subcontract_materials m ON m.id=l.material_id LEFT JOIN outbound_orders o ON o.id=e.source_outbound_order_id LEFT JOIN inbound_orders i ON i.id=e.source_inbound_order_id WHERE e.factory_id=? AND (l.linked_quantity_units IS NOT NULL OR l.source_outbound_item_id IS NOT NULL OR l.root_line_id IS NOT NULL) ORDER BY l.id DESC LIMIT 200`).all(fid).map(l=>({...l,linked_outbound_item_id:l.linked_outbound_item_id||l.source_outbound_item_id,quantity:decimalUnits(Math.abs(l.linked_quantity_units??(l.delta_units+db.prepare('SELECT COALESCE(SUM(delta_units),0) n FROM subcontract_reference_event_lines WHERE root_line_id=?').get(l.id).n))),delta:decimalUnits(l.delta_units),pendingCoverage:JSON.parse(l.source_json||'{}').coverageState==='pending',coverageMode:JSON.parse(l.source_json||'{}').coverageMode,resolutionOf:JSON.parse(l.source_json||'{}').resolutionOf,settledBy:db.prepare("SELECT id FROM subcontract_reference_event_lines WHERE json_extract(source_json,'$.resolutionOf')=? LIMIT 1").get(l.id)?.id??null,current:decimalUnits(balance(db,Number(fid),l.material_id))}));}
export function reverseDocumentLink(body,operator,db=getDb()){return tx(db,()=>reverseDocumentLinkRecord(body,operator,db));}
function reverseDocumentLinkRecord(body,operator,db){actor(db,operator);const fid=id(body.factoryId);linksReady(db,fid);const payload={factoryId:fid,lineId:id(body.lineId),reason:String(body.reason||'').trim(),coveredAcknowledged:body.coveredAcknowledged===true},old=replay(db,body,payload);if(old)return old;if(!payload.reason)fail('请填写撤销原因');
 const row=db.prepare('SELECT l.*,e.source_outbound_order_id,e.source_inbound_order_id FROM subcontract_reference_event_lines l JOIN subcontract_reference_events e ON e.id=l.event_id WHERE l.id=? AND l.factory_id=? AND (l.linked_quantity_units>0 OR l.source_outbound_item_id IS NOT NULL)').get(payload.lineId,fid);if(!row)fail('只能撤销本厂已生效关联');if(db.prepare('SELECT 1 FROM subcontract_reference_event_lines WHERE reversal_of_line_id=?').get(row.id))fail('该关联已经撤销',409);
 if(row.linked_quantity_units==null){row.linked_outbound_item_id=row.source_outbound_item_id;row.delta_units+=db.prepare('SELECT COALESCE(SUM(delta_units),0) n FROM subcontract_reference_event_lines WHERE root_line_id=?').get(row.id).n;row.linked_quantity_units=row.delta_units;}
 const materialRow=material(db,fid,row.material_id),covered=db.prepare('SELECT COALESCE(SUM(c.covered_units),0) n FROM subcontract_reference_snapshot_coverage c JOIN subcontract_reference_event_lines l ON l.id=c.event_line_id WHERE (l.id=? OR l.root_line_id=?) AND c.baseline_document_id=?').get(row.id,row.id,materialRow.last_document_id).n,initialIncluded=JSON.parse(row.source_json).includedUnits||0;
 if((covered||initialIncluded)&&!payload.coveredAcknowledged)fail('该关联已被基准包含，须确认只冲回未覆盖部分，已覆盖部分不自动改变基准');
 const delta=-row.delta_units+(row.delta_units<0?-covered:covered),type=row.linked_outbound_item_id?'outbound':'inbound',eid=linkEvent(db,{factoryId:fid,type,orderId:row.source_outbound_order_id||row.source_inbound_order_id,requestKey:body.requestKey,payload,reason:payload.reason,occurredAt:new Date().toISOString()},operator,'link_reversal',{reversalOf:row.id,coveredUnits:covered,initialIncludedUnits:initialIncluded,reason:payload.reason});
 append(db,eid,fid,row.material_id,delta,{reversalOf:row.id,coveredUnits:covered,initialIncludedUnits:initialIncluded,reason:payload.reason},{linkedUnits:-row.linked_quantity_units,outboundItem:row.linked_outbound_item_id,inboundItem:row.linked_inbound_item_id,reversalOf:row.id,quantity:row.source_quantity_units});seal(db,eid);return {id:eid,replayed:false};}

export function resolveDocumentLink(body,operator,db=getDb(),resolver){return tx(db,()=>{
 actor(db,operator);const fid=id(body.factoryId);linksReady(db,fid);const payload={factoryId:fid,lineId:id(body.lineId),treatment:body.treatment},old=replay(db,body,payload);if(old)return old;if(!['included','not_included'].includes(payload.treatment))fail('请选择已包含或未包含；暂不确定可以继续保留待核对');
 const row=db.prepare('SELECT l.*,e.source_inbound_order_id,e.occurred_at FROM subcontract_reference_event_lines l JOIN subcontract_reference_events e ON e.id=l.event_id WHERE l.id=? AND l.factory_id=? AND l.linked_inbound_item_id IS NOT NULL AND l.linked_quantity_units>0').get(payload.lineId,fid);if(!row||JSON.parse(row.source_json||'{}').coverageState!=='pending')fail('只能核对尚未生效的退料登记');if(db.prepare('SELECT 1 FROM subcontract_reference_event_lines WHERE reversal_of_line_id=?').get(row.id))fail('该待核对登记已处理',409);
 reverseDocumentLinkRecord({factoryId:fid,lineId:row.id,reason:'完成覆盖核对，由新关联承接原待核对登记',requestKey:hash(body.requestKey)+'-release'},operator,db);
 const request={factoryId:fid,type:'inbound',orderId:row.source_inbound_order_id,occurredAt:row.occurred_at,lines:{[row.linked_inbound_item_id]:{selected:true,targetId:row.material_id,quantity:decimalUnits(row.linked_quantity_units),snapshotTreatment:payload.treatment}},requestKey:body.requestKey};
 const p=documentLinkPreview(request,db,resolver);if(p.errors.length)fail(p.errors.map(e=>e.message).join('；'));if(p.rows.find(r=>r.selected)?.coverageMode!==payload.treatment)fail('已有可靠覆盖记录与本次选择不同，请刷新核对',409);
 return writeDocumentLink(p,request,operator,db,resolver,payload,{resolutionOf:row.id});
 });}
export function writeInitialIssue(db,fid,issueId,rows,operator,requestKey='production-issue-'+issueId){
 ready(db,fid);
 const changed=rows.filter(row=>row.external.targetId&&(row.issuedUnits||row.consumeUnits));
 if(!changed.length)return;
 const eid=event(db,{factoryId:fid,kind:'production_issue',requestKey,payload:{issueId},operator,source:{issueId}});
 for(const row of changed){
  append(db,eid,fid,row.external.targetId,row.issuedUnits-row.consumeUnits,{
   issueId,issueItemId:row.itemId,sourceRow:row.sourceRow,warehouse:row.external.material?.warehouse??null,
   erpMaterialId:row.erp.targetId??null,kind:row.consumeUnits?'stock_consumption':'initial_issue',
  });
 }
 seal(db,eid);
}


export function issueConsumptionState(db,issueId){
 return db.prepare(`SELECT id,json_extract(source_json,'$.issueAction') action FROM subcontract_reference_events
  WHERE kind='production_issue' AND status='confirmed' AND json_extract(source_json,'$.issueId')=?
  AND json_extract(source_json,'$.issueAction') IN ('consume','reverse') ORDER BY id DESC LIMIT 1`).get(issueId);
}

export function writeIssueConsumption(db,loadOrder,body,operator,reverse=false){
 return tx(db,()=>{
  const order=loadOrder();
  const rows=order.rows;
  ready(db,order.factory_id);actor(db,operator);
  const payload={issueId:order.id,action:reverse?'reverse':'consume',expected:body.expected??null};
  const old=replay(db,body,payload);if(old)return old;
  const state=issueConsumptionState(db,order.id);
  if((state?.id??null)!==payload.expected)fail('消耗状态已变化，请重新预览',409);
  if(reverse?state?.action!=='consume':state?.action==='consume')fail('订单消耗状态不允许此操作',409);
  const fid=order.factory_id, amounts=new Map();
  if(reverse){
   const lines=db.prepare('SELECT * FROM subcontract_reference_event_lines WHERE event_id=?').all(state.id);
   for(const line of lines){
    const current=materialLines(db,fid,line.material_id).find(item=>item.id===line.id);
    if(current.covered_units)fail('该消耗已被库存基准覆盖，请先核对基准后再处理撤销',409);
    amounts.set(line.material_id,-line.delta_units);
   }
  }else{
   for(const row of rows){
    if(!row.demand_units||row.consume_units||!row.matchedExternalId)continue;
    const mid=row.matchedExternalId;
    if(!row.external)fail(`第${row.source_row}行的外协物料无效，请重新匹配`);
    amounts.set(mid,checked(BigInt(amounts.get(mid)||0)+BigInt(row.demand_units)));
   }
   const unbooked=rows.filter(row=>row.demand_units&&row.unbookedIssueUnits);
   for(const row of unbooked){
    writeInitialIssue(db,fid,order.id,[{
     itemId:row.id,sourceRow:row.source_row,issuedUnits:row.unbookedIssueUnits,consumeUnits:0,
     external:{targetId:row.matchedExternalId,material:{warehouse:row.matchedWarehouse}},
     erp:{targetId:row.matchedErpId},
    }],operator,'production-issue-match-'+row.id);
   }
   for(const [mid,units] of amounts){
    const available=balance(db,fid,mid);
    if(available<units)fail(`外协物料 ${material(db,fid,mid).factory_code} 参考库存不足：当前 ${decimalUnits(available)}，需求 ${decimalUnits(units)}，整单未扣减`);
   }
  }
  const eid=event(db,{factoryId:fid,kind:'production_issue',requestKey:body.requestKey,payload,operator,
   source:{issueId:order.id,issueAction:payload.action,reverses:reverse?state.id:null}});
  for(const [mid,units] of amounts){
   const m=material(db,fid,mid);
   append(db,eid,fid,mid,reverse?units:-units,{issueId:order.id,issueAction:payload.action,warehouse:warehouseOf(m),
    items:rows.filter(row=>row.matchedExternalId===mid&&row.demand_units&&!row.consume_units).map(row=>({id:row.id,erpMaterialId:row.matchedErpId,units:row.demand_units}))});
  }
  seal(db,eid);
  return {id:eid,replayed:false};
 });
}
export function provisionDocumentCompanyStock(body,operator,db=getDb()){
 return tx(db,()=>{
  const fid=id(body.factoryId);linksReady(db,fid);actor(db,operator);
  const order=sourceOrder(db,'outbound',body.orderId);
  const m=db.prepare(`SELECT m.* FROM outbound_items i JOIN materials m ON m.id=i.material_id
    WHERE i.id=? AND i.outbound_order_id=? AND m.status=1`).get(id(body.sourceItemId),order.id);
  if(!m)fail('找不到该出库明细的有效公司物料');
  const factory=db.prepare('SELECT name FROM subcontract_factories WHERE id=?').get(fid);
  const warehouse=isDualWarehouseFactory(factory.name)?'customer':null;
  const identity=(warehouse?'warehouse:'+warehouse+':':'')+'erp:'+m.id;
  db.prepare(`INSERT INTO subcontract_materials(factory_id,identity_key,factory_code,model,specification,unit,material_id)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(factory_id,identity_key) DO NOTHING`).run(fid,identity,m.material_code,m.mpn||m.spec||'',m.spec||'',m.unit||'PCS',m.id);
  return db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=? AND identity_key=?').get(fid,identity);
 });
}

export function assignFormalWarehouseCode(body,operator,db=getDb()){
 return tx(db,()=>{
  const fid=id(body.factoryId);linksReady(db,fid);actor(db,operator);
  const row=material(db,fid,body.materialId),code=String(body.code||'').normalize('NFKC').trim();
  if(!/^(?:warehouse:customer:)?erp:\d+$/.test(row.identity_key)||!code||code.length>120)fail('请选择公司编码记账记录并填写正式编码');
  const collision=db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=? AND id<>?').all(fid,row.id)
   .some(item=>warehouseOf(item)===warehouseOf(row)&&item.factory_code.normalize('NFKC').trim().toUpperCase()===code.toUpperCase());
  if(collision)fail('正式编码在该仓已有库存身份，请先核对，不能自动合并',409);
  if(row.factory_code===code)return {id:row.id,replayed:true};
  db.prepare("UPDATE subcontract_materials SET factory_code=?,revision=revision+1,updated_at=datetime('now','localtime') WHERE id=?").run(code,row.id);
  db.prepare("INSERT INTO subcontract_audit_logs(factory_id,action,before_json,after_json,operator_id) VALUES(?,'assign_formal_code',?,?,?)")
   .run(fid,JSON.stringify(row),JSON.stringify({id:row.id,code}),operator);
  return {id:row.id,replayed:false};
 });
}
