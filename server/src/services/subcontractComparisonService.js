import {getDb} from '../db/index.js';
import {AppError} from '../utils/AppError.js';
import * as planning from './subcontractPlanningService.js';
import * as reference from './subcontractReferenceService.js';
import {engine,hash,saveRows} from './subcontractComparisonMatching.js';
import {comparisonAvailable} from '../db/subcontractComparisonSchema.js';
import {planningAvailable} from '../db/subcontractPlanningSchema.js';
import {referenceAvailable} from '../db/subcontractReferenceSchema.js';
import {documentLinksAvailable} from '../db/subcontractDocumentLinksSchema.js';
export const comparisonMode=(db=getDb())=>process.env.SUBCONTRACT_MODE==='comparison'||comparisonAvailable(db);
export function capability(db=getDb()){return {enabled:comparisonMode(db)&&process.env.SUBCONTRACT_COMPARISON_READ_ONLY!=='1',available:comparisonAvailable(db)&&planningAvailable(db)&&referenceAvailable(db),documentLinksAvailable:documentLinksAvailable(db)};}
export function writable(db=getDb()){const c=capability(db);if(process.env.SUBCONTRACT_COMPARISON_READ_ONLY==='1'||!c.enabled||!c.available)throw new AppError('新库存对照台未启用、处于只读或尚未独立升级；不会回退旧流程',409);if(db.prepare('SELECT 1 FROM subcontract_valid_allocations LIMIT 1').get())throw new AppError('存在旧有效占用，禁止新旧口径混用；必须先单独核对',409);}
export function preview(body,db=getDb()){return planning.previewDemand(body,db,engine);}
export function save(body,operator,id=null,db=getDb()){writable(db);return planning.saveDemand(body,operator,id,db,engine);}
export function detail(id,db=getDb()){return planning.orderDetail(id,db,engine);}
export function candidates(query,db=getDb()){
 if(!['external','erp'].includes(query.domain))throw new AppError('无效档案范围',400);const fid=Number(query.factoryId),q=String(query.q||'').normalize('NFKC').trim().toUpperCase();if(!Number.isSafeInteger(fid)||fid<=0||q.length>100)throw new AppError('无效工厂或搜索内容',400);if(!q)return [];
 const stocks=db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=?').all(fid).map(r=>({...r,stock_basis:'库存单位'})),context=engine.matchContext(db,fid,stocks,{includeAibot:query.domain==='external'&&query.manualWarehouse==='1'}),found=context[query.domain].filter(t=>[t.code,t.name,t.model,t.specification,t.package,t.brand].some(v=>String(v||'').normalize('NFKC').toUpperCase().includes(q))).slice(0,40);
 const row={external:{candidates:query.domain==='external'?found:[]},erp:{candidates:query.domain==='erp'?found:[]}};engine.selectionInventory(db,fid,[row],id=>reference.balance(db,fid,id));return row[query.domain].candidates;
}
export function previewOrder(id,body,db=getDb()){return planning.previewAllocation(id,body,db,engine);}
export function confirmOrder(id,body,operator,db=getDb()){writable(db);return planning.confirmAllocation(id,body,operator,db,engine);}
const rememberAutomatic=rows=>{for(const row of rows)for(const domain of ['external','erp'])if(row[domain].status==='auto'){row[domain].remember=true;row[domain].evidence={...row[domain].evidence,verified:true,basis:'用户保存自动对应结果，未批准工程替代'};}};
export function saveOrderMappings(id,body,operator,db=getDb()){writable(db);const p=previewOrder(id,body,db);for(const row of p.rows)for(const domain of ['external','erp'])if(row[domain].status==='conflict'&&body.matches?.[row.id]?.[domain==='external'?'verified':'erpVerified'])throw new AppError('明确冲突不能确认对应',400);return planning.confirmMatches(id,body,operator,db,{...engine,saveMatchMemory:(database,plan,user)=>{rememberAutomatic(plan.rows);saveRows(database,plan.o.factory_id,plan.rows,user);}});}
export function cancelOrder(id,body,operator,db=getDb()){writable(db);if(!referenceAvailable(db))throw new AppError('禁止旧占用回退',409);return planning.cancel(id,{...body,kind:'order'},operator,db);}
export function saveMappings(body,operator,db=getDb()){
 writable(db);db.exec('BEGIN IMMEDIATE');try{
  const p=preview(body,db);if(p.errors.length)throw new AppError('BOM需求存在错误',400);
  if(p.token!==body.token)throw new AppError('BOM已变化，请重新预览',409);
  const request=body.mappingRequestKey;if(!/^[\w-]{16,100}$/.test(String(request||'')))throw new AppError('缺少映射保存防重编号',400);
  const digest=hash({input:p.token,matches:body.matches}),old=db.prepare("SELECT after_json FROM subcontract_audit_logs WHERE factory_id=? AND action='comparison_mapping_save' AND json_extract(after_json,'$.requestKey')=?").get(body.factoryId,request);
  if(old){if(JSON.parse(old.after_json).digest!==digest)throw new AppError('请求编号已用于不同内容',409);db.exec('COMMIT');return {replayed:true};}
  if(p.correspondenceToken!==body.correspondenceToken)throw new AppError('物料档案或核对结果已变化，请重新预览',409);
  rememberAutomatic(p.rows);
  const selected=p.rows.flatMap(r=>[r.external,r.erp]).filter(m=>m.remember);
  if(!selected.length)throw new AppError('没有已核对的对应关系',400);
  if(p.rows.some(r=>[r.external,r.erp].some(m=>m.status==='conflict'&&body.matches?.[r.source_row]?.[m===r.external?'verified':'erpVerified'])))throw new AppError('明确冲突不能确认对应',400);
  saveRows(db,Number(body.factoryId),p.rows,operator);
  db.prepare('INSERT INTO subcontract_audit_logs(factory_id,action,after_json,operator_id) VALUES(?,?,?,?)').run(body.factoryId,'comparison_mapping_save',JSON.stringify({requestKey:request,digest}),operator);
  db.exec('COMMIT');return {saved:selected.length};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
export function outboundSources(query,db=getDb()){return reference.outboundSources(query,db).filter(o=>{const named=db.prepare('SELECT id FROM subcontract_factories WHERE name=? COLLATE NOCASE').get(String(o.department||'').trim());return !named||named.id===Number(query.factoryId);});}
export function shipmentPreview(body,db=getDb()){const p=reference.shipmentPreview(body,db,engine),rows=p.rows.map(r=>({...r,erp:{targetId:r.erpId,candidates:[]}}));engine.selectionInventory(db,p.factoryId,rows,id=>reference.balance(db,p.factoryId,id));p.rows.forEach((r,i)=>{r.selectedReferenceCurrent=rows[i].selectedReferenceCurrent??null;r.companyAvailable=rows[i].companyAvailable;});return p;}
export function confirmShipment(body,operator,db=getDb()){writable(db);return reference.confirmShipment(body,operator,db,engine);}
export const documentSources=(query,db=getDb())=>reference.documentSources(query,db);
export const documentLinkPreview=(body,db=getDb())=>reference.documentLinkPreview(body,db,engine);
export function confirmDocumentLink(body,operator,db=getDb()){writable(db);return reference.confirmDocumentLink(body,operator,db,engine);}
export const documentLinkHistory=(fid,db=getDb())=>reference.documentLinkHistory(fid,db);
export function reverseDocumentLink(body,operator,db=getDb()){writable(db);return reference.reverseDocumentLink(body,operator,db);}
export function resolveDocumentLink(body,operator,db=getDb()){writable(db);return reference.resolveDocumentLink(body,operator,db,engine);}
export function confirmDocumentCorrespondence(body,operator,db=getDb()){writable(db);return reference.confirmDocumentCorrespondence(body,operator,db,engine);}
