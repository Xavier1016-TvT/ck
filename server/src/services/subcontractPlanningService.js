import { activeBaselineMaterials, customerBaselineMaterials } from '../utils/subcontractActiveBaseline.js';
import {resolveBomQuantity} from '../utils/bomDesignator.js';
import {createHash} from 'node:crypto';
import {getDb} from '../db/index.js';
import {AppError} from '../utils/AppError.js';
import {parseUnits} from './subcontractService.js';
import {planningAvailable} from '../db/subcontractPlanningSchema.js';
import {isDnpBomLine,isDnpToken} from '../constants/bomDnp.js';
import {countBomDesignators,parseIdentity,identityKey} from '../utils/subcontractBomIdentity.js';
import {matchContext,dualMatch,selectionInventory,persistErpMemories} from './subcontractBomMatchService.js';
import {referenceAvailable} from '../db/subcontractReferenceSchema.js';
import * as reference from './subcontractReferenceService.js';
const legacyEngine={matchContext,dualMatch,selectionInventory,persistErpMemories};

const fail=(message,status=400)=>{throw new AppError(message,status);};
const text=(v,max=300)=>{const s=String(v??'').trim();if(s.length>max)fail('文字超长');return s;};
const norm=v=>text(v).normalize('NFKC').toUpperCase().replace(/\s+/g,' ');
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const identifier=v=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<=0)fail('无效编号');return n;};
const unitsText=v=>{const n=BigInt(v);return `${n/1000000n}.${String(n%1000000n).padStart(6,'0')}`.replace(/\.?0+$/,'');};
const safe=n=>{if(n<0n||n>9000000000000000n)fail('数量超出六位小数安全范围');return Number(n);};
const requestKey=v=>{const s=text(v,100);if(!/^[\w-]{16,100}$/.test(s))fail('缺少有效请求编号');return s;};
function ready(db){if(!planningAvailable(db))fail('参考订单尚未升级；需要独立迁移，正常启动不会自动建表',409);}
function factory(db,value){ready(db);const row=db.prepare('SELECT * FROM subcontract_factories WHERE id=?').get(identifier(value));if(!row)fail('外协厂不存在',404);return row;}
function actor(db,value){if(!db.prepare('SELECT id FROM users WHERE id=?').get(identifier(value)))fail('操作人不存在',403);}
function transaction(db,fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
function audit(db,fid,action,before,after,operator){db.prepare('INSERT INTO subcontract_audit_logs(factory_id,action,before_json,after_json,operator_id) VALUES(?,?,?,?,?)').run(fid,action,before==null?null:JSON.stringify(before),JSON.stringify(after),operator);}
function order(db,value){ready(db);const row=db.prepare('SELECT * FROM subcontract_reference_orders WHERE id=?').get(identifier(value));if(!row)fail('参考订单不存在',404);return row;}
const baseline=(db,fid)=>db.prepare("SELECT MAX(id) id FROM subcontract_documents WHERE factory_id=? AND kind='baseline'").get(fid).id||null;
function release(db,oid,status,reason){db.prepare("UPDATE subcontract_allocation_runs SET status=?,reason=?,released_at=datetime('now','localtime') WHERE order_id=? AND status='confirmed'").run(status,reason,oid);}
function loadStock(db,fid){return customerBaselineMaterials(db,fid,activeBaselineMaterials(db,db.prepare(`SELECT s.*,(SELECT raw_json FROM subcontract_document_lines l WHERE l.material_id=s.id ORDER BY l.id DESC LIMIT 1) last_raw FROM subcontract_materials s WHERE factory_id=? ORDER BY s.id`).all(fid))).map(r=>({...r,stock_basis:JSON.parse(r.last_raw||'null')?.stockBasis||'库存单位'}));}
const fingerprint=r=>digest([r.id,r.factory_id,r.factory_code,r.model,r.specification,r.unit,r.stock_basis]);
const sourceKey=r=>digest([norm(r.factory_code),norm(r.bom_code),norm(r.model),norm(r.specification),norm(r.package),norm(r.brand),norm(r.unit),norm(r.stock_basis)]);

export function capability(db=getDb()){return {available:planningAvailable(db),referenceAvailable:referenceAvailable(db)};}
export function erpCandidates(query,db=getDb()){
 ready(db);const keyword=text(query,100);if(!keyword)return [];
 const like=`%${keyword}%`;
 return db.prepare(`SELECT id,material_code code,material_name name,mpn model,spec specification,package,manufacturer brand,unit FROM materials WHERE status=1 AND (material_code LIKE ? OR spec LIKE ? OR material_name LIKE ?) ORDER BY material_code LIMIT 40`).all(like,like,like);
}
export function demandInput(body,db,engine=legacyEngine){
 const f=factory(db,body.factoryId);const no=text(body.orderNo,100);if(!no)fail('请填写订单编号');
 const quantity=Number(body.orderQuantity);if(!Number.isSafeInteger(quantity)||quantity<=0||quantity>1000000000)fail('订单数量必须是1至10亿的整数套/块');
 const matrix=body.matrix;
 if(!Array.isArray(matrix)||!matrix.length||matrix.length>5001||matrix.some(r=>!Array.isArray(r)||r.length>100||r.some(c=>c!==null&&!['string','number','boolean'].includes(typeof c)||String(c??'').length>2000)))fail('BOM最多5000行、100列，单元格不超过2000字');
 const header=Number(body.headerRow);if(!Number.isInteger(header)||header<0||header>=matrix.length)fail('表头行无效');
 const fields=['factory_code','bom_code','model','specification','package','brand','unit','designator','remark','total','per','dnp'];const mapping={},used=new Set();
 for(const field of fields){const raw=body.mapping?.[field];if(raw==null||raw===''){mapping[field]=null;continue;}const col=Number(raw);if(!Number.isInteger(col)||col<0||col>=matrix[header].length||used.has(col))fail('列映射重复或越界');used.add(col);mapping[field]=col;}
 const defaults={unit:text(body.defaults?.unit??'PCS'),stock_basis:text(body.defaults?.stock_basis??'库存单位')};
 if(!defaults.stock_basis)fail('请明确库存口径');
 const overrides=body.overrides||{};if(typeof overrides!=='object'||Array.isArray(overrides))fail('需求调整无效');
 const rows=[],errors=[];
 for(let i=header+1;i<matrix.length;i++){
  const raw=matrix[i];if(raw.every(c=>String(c??'').trim()===''))continue;
  try{
   const edit=overrides[String(i+1)]||{};const val=k=>text(Object.hasOwn(edit,k)?edit[k]:mapping[k]===null?'':raw[mapping[k]],k==='remark'?2000:300);
   const row={source_row:i+1};for(const field of fields.filter(k=>!['per','dnp'].includes(k)))row[field]=val(field);
   row.unit=row.unit||(mapping.unit===null?defaults.unit:'');row.stock_basis=defaults.stock_basis;
   const dnpToken=val('dnp'),flagHeader=mapping.dnp===null?'':String(matrix[header][mapping.dnp]);
   const fitted=/fitted|populate|是否贴装|装配/i.test(flagHeader);
   const flagDnp=fitted?/^(false|no|0|否)$/i.test(dnpToken):/^(true|yes|1|是)$/i.test(dnpToken);
   row.dnp=edit.dnp===true||flagDnp||/^(DNP|NC|不贴|不装|否)$/i.test(dnpToken)||isDnpToken(row.specification)||isDnpBomLine({materialCode:row.factory_code||row.bom_code,spec:row.model,remark:row.remark,quantityRaw:val('per'),fitted:dnpToken})?1:0;
   const refs=countBomDesignators(row.designator),warnings=[];let per=val('per');
   if(engine.bomQuantity&&!row.dnp){const q=resolveBomQuantity({designator:row.designator,quantity:Number(per),dnp:false});per=/e-/i.test(String(q))?q.toFixed(20).replace(/0+$/,''):String(q);}
   if(!row.dnp&&!per&&refs.valid&&refs.count){per=String(refs.count);warnings.push('单用量缺失，按位号数量推导，请核对');}
   if(!row.dnp&&!per)fail('缺少单用量或可解析位号；总用量只用于核对');
   row.per_units=row.dnp?0:parseUnits(per);
   if(!row.dnp&&(!row.model&&!row.specification&&!row.factory_code&&!row.bom_code))fail('缺少物料身份信息');
   if(!row.dnp&&(!row.unit||row.per_units===0))fail('单位不能为空，单套用量必须大于零；不贴请明确标记');
   row.demand_units=safe(BigInt(row.per_units)*BigInt(quantity));
   if(!row.dnp&&row.designator&&(!refs.valid||BigInt(refs.count)*1000000n!==BigInt(row.per_units)))warnings.push('位号数量与单用量不一致或范围无法确认，以明确单用量计算');
   if(row.total&&!row.dnp){try{if(parseUnits(row.total)!==row.demand_units)warnings.push('原总用量与本订单需求不同，仅作核对，不改变需求');}catch{warnings.push('原总用量无法严格解析，仅保留核对');}}
   row.source={sourceRow:i+1,raw:[...raw],originalQuantity:mapping.per===null?null:raw[mapping.per],adjustment:edit,fields:{designator:row.designator,remark:row.remark,total:row.total},warnings,normalized:engine.sourceFacts?engine.sourceFacts(row):parseIdentity(row),parserVersion:engine.parserVersion||2};rows.push(row);
  }catch(e){errors.push({row:i+1,message:e.message});}
 }
 if(!rows.length&&!errors.length)fail('没有BOM明细');
 const filename=text(body.filename,250),sheetName=text(body.sheetName,150);
 if(!filename||!sheetName)fail('缺少来源文件或工作表');
 if(typeof body.fileBase64!=='string'||body.fileBase64.length>7*1024*1024||!/^[A-Za-z0-9+/]*={0,2}$/.test(body.fileBase64))fail('来源文件无效');
 const blob=Buffer.from(body.fileBase64,'base64');if(!blob.length||blob.length>5*1024*1024)fail('来源文件为空或超过5MB');
 const original={matrix,overrides,defaults};
 const payload={factoryId:f.id,orderNo:no,orderQuantity:quantity,filename,sheetName,headerRow:header,mapping,original,fileSha:createHash('sha256').update(blob).digest('hex'),rows};
 return {f,no,quantity,mapping,rows,errors,blob,payload,hash:digest(payload)};
}
export function previewDemand(body,db=getDb(),engine=legacyEngine){
 const p=demandInput(body,db,engine),stocks=loadStock(db,p.f.id),byId=new Map(stocks.map(r=>[r.id,r])),context=engine.matchContext(db,p.f.id,stocks);
 let excludeOrder=0;if(body.id!=null){const existing=order(db,body.id);if(existing.factory_id!==p.f.id)fail('订单不属于当前工厂');excludeOrder=existing.id;}
 const occupied=new Map(db.prepare('SELECT target_id,SUM(allocated_units) units FROM subcontract_valid_allocations WHERE factory_id=? AND order_id!=? GROUP BY target_id').all(p.f.id,excludeOrder).map(r=>[r.target_id,BigInt(r.units)]));
 const rows=p.rows.map(r=>({...r,...engine.dualMatch(r,context,body.matches?.[r.source_row],sourceKey(r)),per:unitsText(r.per_units),demand:unitsText(r.demand_units)}));
 const used=new Map();
 for(const r of rows){const target=byId.get(r.external.targetId),remaining=target?BigInt(target.quantity_units)-(occupied.get(target.id)||0n)-(used.get(target.id)||0n):0n,free=remaining>0n?remaining:0n,demand=BigInt(r.demand_units),allocated=r.dnp?0n:demand<free?demand:free;r.referenceAvailable=target?unitsText(free):null;r.allocated=unitsText(allocated);r.shortage=unitsText(demand-allocated);if(target)used.set(target.id,(used.get(target.id)||0n)+allocated);}
 for(const r of rows)for(const domain of ['external','erp'])if(r[domain].invalid)p.errors.push({row:r.source_row,message:r[domain].reason});
 const ref=referenceAvailable(db)?reference.referencePreview(db,p.f.id,rows,excludeOrder||null):null;
 engine.selectionInventory(db,p.f.id,rows,(mid,book)=>ref?reference.balance(db,p.f.id,mid):BigInt(book)-(occupied.get(mid)||0n));
 return {errors:p.errors,rows,token:p.hash,reference:ref,ledgerMode:!!ref,...(engine.correspondenceToken?{correspondenceToken:engine.correspondenceToken(rows)}:{})};
}
export function saveDemand(body,operator,orderId=null,db=getDb(),engine=legacyEngine){
 ready(db);actor(db,operator);const key=requestKey(body.requestKey);
 return transaction(db,()=>{
  const p=demandInput(body,db,engine);if(engine.validateDraft)engine.validateDraft(db,p,body);if(p.errors.length)fail(p.errors.map(e=>`第${e.row}行：${e.message}`).join('；'));
  const payloadHash=digest({hash:p.hash,orderId:orderId?identifier(orderId):null,...(body.matches?{matches:body.matches}:{})});
  const replay=db.prepare('SELECT * FROM subcontract_bom_imports WHERE request_key=?').get(key);
  if(replay){if(replay.payload_hash!==payloadHash)fail('请求编号已用于其他内容',409);return {id:replay.order_id,replayed:true};}
  if(body.token!==p.hash)fail('BOM内容已变化，请重新预览',409);
  let old=orderId?order(db,orderId):null;
  if(old&&(old.factory_id!==p.f.id||old.status!=='open'||Number(body.revision)!==old.revision))fail('订单已变化、取消或不属于当前工厂',409);
  if(db.prepare('SELECT id FROM subcontract_reference_orders WHERE factory_id=? AND order_key=? AND id!=?').get(p.f.id,norm(p.no),old?.id||0))fail('本厂订单编号已存在，请打开原订单修改需求',409);
  let oid=old?.id;
  if(!old){oid=Number(db.prepare('INSERT INTO subcontract_reference_orders(factory_id,order_no,order_key,created_by,updated_by) VALUES(?,?,?,?,?)').run(p.f.id,p.no,norm(p.no),operator,operator).lastInsertRowid);old=order(db,oid);}
  const importId=Number(db.prepare('INSERT INTO subcontract_bom_imports(factory_id,order_id,request_key,payload_hash,filename,file_sha256,file_blob,sheet_name,header_row,mapping_json,original_json,operator_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(p.f.id,oid,key,payloadHash,p.payload.filename,p.payload.fileSha,p.blob,p.payload.sheetName,p.payload.headerRow,JSON.stringify(p.mapping),JSON.stringify(p.payload.original),operator).lastInsertRowid);
  const version=old.current_revision+1;
  const vid=Number(db.prepare('INSERT INTO subcontract_order_revisions(factory_id,order_id,revision_no,import_id,order_quantity,content_hash,operator_id) VALUES(?,?,?,?,?,?,?)').run(p.f.id,oid,version,importId,p.quantity,p.hash,operator).lastInsertRowid);
  const insert=db.prepare('INSERT INTO subcontract_order_lines(factory_id,order_id,revision_id,source_row,factory_code,bom_code,model,specification,package,brand,unit,stock_basis,per_units,demand_units,dnp,source_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  for(const r of p.rows){if(engine.storeChoice&&body.matches?.[r.source_row])r.source.comparisonChoice=engine.storeChoice(db,p.f.id,r,body.matches[r.source_row]);insert.run(p.f.id,oid,vid,r.source_row,r.factory_code,r.bom_code,r.model,r.specification,r.package,r.brand,r.unit,r.stock_basis,r.per_units,r.demand_units,r.dnp,JSON.stringify(r.source));}
  release(db,oid,'superseded','需求已修改');
  db.prepare("UPDATE subcontract_reference_orders SET order_no=?,order_key=?,current_revision=?,revision=revision+1,updated_by=?,updated_at=datetime('now','localtime') WHERE id=?").run(p.no,norm(p.no),version,operator,oid);
  audit(db,p.f.id,'reference_demand_save',{orderId:oid,version:old.current_revision},{orderId:oid,version},operator);
  if(body.matches&&Object.keys(body.matches).length){
   const matches=Object.fromEntries(db.prepare('SELECT id,source_row FROM subcontract_order_lines WHERE revision_id=?').all(vid).filter(r=>body.matches[r.source_row]).map(r=>[r.id,body.matches[r.source_row]]));
   const checked=plan(db,oid,{matches},engine);if(checked.errors.length)fail(checked.errors.map(e=>`第${e.row}行：${e.message}`).join('；'));
   saveMatchMemory(db,checked,operator,engine);
  }
  return {id:oid,replayed:false};
 });
}
function currentRevision(db,o){return db.prepare('SELECT * FROM subcontract_order_revisions WHERE order_id=? AND revision_no=?').get(o.id,o.current_revision);}
export function listOrders(fid,db=getDb()){
 factory(db,fid);const current=baseline(db,identifier(fid));
 const result=db.prepare(`SELECT o.*,v.order_quantity,(SELECT r.id FROM subcontract_allocation_runs r WHERE r.order_id=o.id AND r.status='confirmed') active_run_id,
 (SELECT r.baseline_document_id FROM subcontract_allocation_runs r WHERE r.order_id=o.id AND r.status='confirmed') allocated_baseline
 FROM subcontract_reference_orders o LEFT JOIN subcontract_order_revisions v ON v.order_id=o.id AND v.revision_no=o.current_revision WHERE o.factory_id=? ORDER BY o.priority DESC,o.id DESC`).all(identifier(fid)).map(r=>({...r,allocation_state:r.active_run_id?(r.allocated_baseline===current?'已分配':'基准变更已失效'):'未分配'}));
 return referenceAvailable(db)?result.map(r=>({...r,allocation_state:r.status==='cancelled'?'已取消':db.prepare("SELECT 1 FROM subcontract_reference_events WHERE order_id=? AND revision_id=(SELECT id FROM subcontract_order_revisions WHERE order_id=? AND revision_no=?) AND kind='order_confirm'").get(r.id,r.id,r.current_revision)?'已确认扣减':'需求待确认'})):result;
}
export function orderDetail(oid,db=getDb(),engine=legacyEngine){
 const o=order(db,oid),v=currentRevision(db,o);const imp=v?db.prepare('SELECT * FROM subcontract_bom_imports WHERE id=?').get(v.import_id):null;
 return {...o,ledgerMode:referenceAvailable(db),referenceHistory:referenceAvailable(db)?reference.orderHistory(db,o.id):[],currentBaseline:baseline(db,o.factory_id),demandRevision:v,matching:!engine.historyOnly&&o.status==='open'&&v&&baseline(db,o.factory_id)?previewAllocation(o.id,{},db,engine):null,lines:v?db.prepare('SELECT * FROM subcontract_order_lines WHERE revision_id=? ORDER BY source_row').all(v.id).map(r=>({...r,per:unitsText(r.per_units),demand:unitsText(r.demand_units),source:JSON.parse(r.source_json)})):[],
  source:imp?{filename:imp.filename,fileBase64:Buffer.from(imp.file_blob).toString('base64'),sheetName:imp.sheet_name,headerRow:imp.header_row,mapping:JSON.parse(imp.mapping_json),...JSON.parse(imp.original_json)}:null,
  revisions:db.prepare('SELECT * FROM subcontract_order_revisions WHERE order_id=? ORDER BY revision_no DESC').all(o.id).map(rev=>({...rev,lines:db.prepare('SELECT * FROM subcontract_order_lines WHERE revision_id=? ORDER BY source_row').all(rev.id).map(l=>({...l,per:unitsText(l.per_units),demand:unitsText(l.demand_units),source:JSON.parse(l.source_json)}))})),
  history:db.prepare('SELECT * FROM subcontract_allocation_runs WHERE order_id=? ORDER BY id DESC').all(o.id).map(r=>({...r,effective:r.status==='confirmed'&&o.status==='open'&&r.revision_id===v?.id&&r.baseline_document_id===baseline(db,o.factory_id),lines:db.prepare('SELECT * FROM subcontract_allocation_lines WHERE run_id=? ORDER BY id').all(r.id).map(l=>({...l,book:unitsText(l.book_units),other:unitsText(l.other_units),allocated:unitsText(l.allocated_units),shortage:unitsText(l.shortage_units),match:JSON.parse(l.match_json)}))}))};
}
function plan(db,oid,body,engine=legacyEngine){
 const o=order(db,oid);if(o.status!=='open')fail('已取消订单不能分配');
 const v=currentRevision(db,o);if(!v)fail('请先保存需求');
 const bid=baseline(db,o.factory_id);if(!bid)fail('请先确认本厂库存基准');
 const stock=loadStock(db,o.factory_id),byId=new Map(stock.map(r=>[r.id,r]));
 const totals=db.prepare('SELECT target_id,SUM(allocated_units) units FROM subcontract_valid_allocations WHERE factory_id=? AND order_id!=? GROUP BY target_id').all(o.factory_id,o.id);
 const occupied=new Map(totals.map(r=>[r.target_id,BigInt(r.units)])),within=new Map(),verifiedWithin=new Map(),errors=[],rows=[];
 const context=engine.matchContext(db,o.factory_id,stock);
 const input=body.matches||{};if(typeof input!=='object'||Array.isArray(input))fail('匹配内容无效');
 for(const r of db.prepare('SELECT * FROM subcontract_order_lines WHERE revision_id=? ORDER BY source_row').all(v.id)){
  const savedChoice=engine.allowUnmatched?JSON.parse(r.source_json||'{}').comparisonChoice:undefined;
  const dual=engine.dualMatch(r,context,input[String(r.id)]??savedChoice,sourceKey(r));
  let target=byId.get(dual.external.targetId)||null;const evidence=dual.external.evidence||null;
  if(dual.external.invalid)errors.push({row:r.source_row,message:dual.external.reason});
  if(dual.erp.invalid)errors.push({row:r.source_row,message:'ERP：'+dual.erp.reason});
  if(target&&evidence){const n=dual.external.normalized,sameRun=verifiedWithin.get(target.id),attributes=digest([n.kind,n.model,n.extra,n.properties,n.brand,n.unit,n.stockBasis]);if(sameRun&&sameRun!==attributes){errors.push({row:r.source_row,message:'同一库存物料的封装或品牌在本订单中冲突，不允许替代'});target=null;}else verifiedWithin.set(target.id,attributes);}
  const status={auto:'自动匹配',manual:'人工核实',remembered:'已确认映射',dnp:'不贴',multiple:'多个候选',review:'待核实',conflict:'属性冲突',unmatched:'待匹配'}[dual.external.status];
  const book=BigInt(target?.quantity_units||0),other=occupied.get(target?.id)||0n,prior=within.get(target?.id)||0n;
  const free=book>other+prior?book-other-prior:0n;let allocated=target?(BigInt(r.demand_units)<free?BigInt(r.demand_units):free):0n;
  if(r.dnp)allocated=0n;
  if(target)within.set(target.id,prior+allocated);
  rows.push({...r,source_key:engine.sourceKey?engine.sourceKey(r):identityKey(r),status,external:dual.external,erp:dual.erp,parsed:dual.parsed,targetId:target?.id||null,targetFingerprint:target?fingerprint(target):null,evidence,remember:!!target&&dual.external.remember,book_units:Number(book),other_units:safe(other),allocated_units:safe(allocated),shortage_units:r.demand_units-Number(allocated),book:unitsText(book),other:unitsText(other),available:unitsText(free),per:unitsText(r.per_units),demand:unitsText(r.demand_units),allocated:unitsText(allocated),shortage:unitsText(BigInt(r.demand_units)-allocated),candidates:dual.external.candidates});
 }
 // Company stock is informational: changing it must never change or reserve external capacity.
 const ref=referenceAvailable(db)?reference.referencePreview(db,o.factory_id,rows,o.id):null;
 const token=digest({order:o,revision:v,baseline:bid,stock:stock.map(s=>[s.id,s.revision,s.quantity_units,fingerprint(s)]),totals,rows,...(ref?{reference:ref}: {})});
 engine.selectionInventory(db,o.factory_id,rows,(mid,book)=>ref?reference.balance(db,o.factory_id,mid):BigInt(book)-(occupied.get(mid)||0n));
 return {o,v,bid,rows,errors,token,reference:ref};
}
export function previewAllocation(oid,body,db=getDb(),engine=legacyEngine){const p=plan(db,oid,body,engine);const errors=[...p.errors];if(p.reference&&!engine.allowUnmatched)for(const row of p.rows)if(!row.dnp&&!row.external?.targetId)errors.push({row:row.source_row,message:'外协物料待匹配、歧义或冲突，禁止确认订单'});return {token:p.token,errors,baseline:p.bid,orderRevision:p.o.revision,rows:p.rows,reference:p.reference,ledgerMode:!!p.reference};}
function saveMatchMemory(db,p,operator,engine=legacyEngine){
 if(engine.saveMatchMemory)return engine.saveMatchMemory(db,p,operator,engine);
 for(const r of p.rows)if(r.targetId&&r.evidence&&r.remember){
  const previous=db.prepare('SELECT * FROM subcontract_bom_mappings WHERE factory_id=? AND source_key=?').get(p.o.factory_id,r.source_key);
  db.prepare(`INSERT INTO subcontract_bom_mappings(factory_id,source_key,source_json,target_id,target_fingerprint,evidence_json,confirmed_by) VALUES(?,?,?,?,?,?,?)
   ON CONFLICT(factory_id,source_key) DO UPDATE SET target_id=excluded.target_id,target_fingerprint=excluded.target_fingerprint,evidence_json=excluded.evidence_json,confirmed_by=excluded.confirmed_by,revision=subcontract_bom_mappings.revision+1,updated_at=datetime('now','localtime')`).run(p.o.factory_id,r.source_key,JSON.stringify({factory_code:r.factory_code,bom_code:r.bom_code,model:r.model,specification:r.specification,package:r.package,brand:r.brand,unit:r.unit,stock_basis:r.stock_basis,normalized:r.parsed,source:JSON.parse(r.source_json),orderId:p.o.id}),r.targetId,r.targetFingerprint,JSON.stringify(r.evidence),operator);
  audit(db,p.o.factory_id,'reference_mapping_confirm',previous,{sourceKey:r.source_key,targetId:r.targetId,evidence:r.evidence},operator);
 }
 persistErpMemories(db,p.o,p.rows,operator);
}
export function confirmMatches(oid,body,operator,db=getDb(),engine=legacyEngine){
 ready(db);actor(db,operator);const key=requestKey(body.requestKey),payloadHash=digest({orderId:identifier(oid),token:body.token,matches:body.matches||{}});
 return transaction(db,()=>{
  const o=order(db,oid),previous=db.prepare("SELECT after_json FROM subcontract_audit_logs WHERE factory_id=? AND action='reference_matches_confirm' AND json_extract(after_json,'$.requestKey')=?").get(o.factory_id,key);
  if(previous){const saved=JSON.parse(previous.after_json);if(saved.payloadHash!==payloadHash)fail('请求编号已用于其他内容',409);return {id:o.id,replayed:true};}
  const p=plan(db,oid,body,engine);if(p.errors.length)fail(p.errors.map(e=>`第${e.row}行：${e.message}`).join('；'));
  if(body.token!==p.token)fail('预览后需求、物料或映射已变化，请重新预览',409);
  saveMatchMemory(db,p,operator,engine);
  db.prepare('UPDATE subcontract_reference_orders SET revision=revision+1,updated_by=? WHERE id=?').run(operator,o.id);
  audit(db,o.factory_id,'reference_matches_confirm',null,{orderId:o.id,requestKey:key,payloadHash},operator);
  return {id:o.id,replayed:false};
 });
}
export function confirmAllocation(oid,body,operator,db=getDb(),engine=legacyEngine){
 ready(db);actor(db,operator);const key=requestKey(body.requestKey),hash=digest({orderId:identifier(oid),token:body.token,matches:body.matches||{}});
 return transaction(db,()=>{
  if(referenceAvailable(db)){
   const replay=db.prepare('SELECT id,payload_hash FROM subcontract_reference_events WHERE request_key=?').get(key);
   if(replay){if(replay.payload_hash!==hash)fail('请求编号已用于其他内容',409);return {id:replay.id,replayed:true};}
   const p=plan(db,oid,body,engine);if(p.errors.length)fail(p.errors.map(e=>`第${e.row}行：${e.message}`).join('；'));if(p.token!==body.token)fail('预览后需求、参考库存或其他业务已变化，请重新核对',409);
   const result=reference.confirmOrder(db,p,body,operator,{allowUnmatched:engine.allowUnmatched===true});saveMatchMemory(db,p,operator,engine);
   db.prepare("UPDATE subcontract_reference_orders SET revision=revision+1,updated_by=?,updated_at=datetime('now','localtime') WHERE id=?").run(operator,p.o.id);
   audit(db,p.o.factory_id,'reference_order_confirm',null,{orderId:p.o.id,eventId:result.id},operator);return result;
  }
  if(engine.referenceOnly)fail('新对照台禁止回退旧占用模式',409);
  const replay=db.prepare('SELECT * FROM subcontract_allocation_runs WHERE request_key=?').get(key);
  if(replay){if(replay.payload_hash!==hash)fail('请求编号已用于其他内容',409);return {id:replay.id,replayed:true};}
  const p=plan(db,oid,body,engine);if(p.errors.length)fail(p.errors.map(e=>`第${e.row}行：${e.message}`).join('；'));
  if(p.token!==body.token)fail('预览后需求、库存、映射或其他订单分配已变化，请重新预览',409);
  release(db,p.o.id,'superseded','重新分配');
  const run=Number(db.prepare("INSERT INTO subcontract_allocation_runs(factory_id,order_id,revision_id,baseline_document_id,request_key,payload_hash,status,priority_snapshot,operator_id) VALUES(?,?,?,?,?,?,'building',?,?)").run(p.o.factory_id,p.o.id,p.v.id,p.bid,key,hash,p.o.priority,operator).lastInsertRowid);
  const insert=db.prepare('INSERT INTO subcontract_allocation_lines(factory_id,order_id,revision_id,run_id,order_line_id,target_id,demand_units,allocated_units,shortage_units,book_units,other_units,match_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  for(const r of p.rows){
   insert.run(p.o.factory_id,p.o.id,p.v.id,run,r.id,r.targetId,r.demand_units,r.allocated_units,r.shortage_units,r.book_units,r.other_units,JSON.stringify({status:r.status,evidence:r.evidence,sourceKey:r.source_key,targetFingerprint:r.targetFingerprint,external:r.external,erp:r.erp,company:{book:r.companyBook,locked:r.companyLocked,available:r.companyAvailable},parserVersion:2}));
  }
  saveMatchMemory(db,p,operator,engine);
  db.prepare("UPDATE subcontract_allocation_runs SET status='confirmed' WHERE id=?").run(run);
  db.prepare("UPDATE subcontract_reference_orders SET revision=revision+1,updated_by=?,updated_at=datetime('now','localtime') WHERE id=?").run(operator,p.o.id);
  audit(db,p.o.factory_id,'reference_allocation_confirm',null,{orderId:p.o.id,runId:run,baseline:p.bid},operator);
  return {id:run,replayed:false};
 });
}
export function cancel(oid,body,operator,db=getDb()){
 ready(db);actor(db,operator);
 return transaction(db,()=>{
  const o=order(db,oid);if(Number(body.revision)!==o.revision)fail('订单已变化，请刷新',409);
  if(!['allocation','order'].includes(body.kind))fail('请选择取消分配或取消订单');
  if(referenceAvailable(db))reference.cancelOrder(db,o,body,operator);
  release(db,o.id,'released',body.kind==='order'?'订单取消':'人工取消分配');
  db.prepare("UPDATE subcontract_reference_orders SET status=?,revision=revision+1,updated_by=?,updated_at=datetime('now','localtime') WHERE id=?").run(body.kind==='order'?'cancelled':o.status,operator,o.id);
  audit(db,o.factory_id,'reference_cancel',o,{kind:body.kind},operator);return {id:o.id};
 });
}
