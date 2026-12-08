import {issueDeleted,issueItemEdit,issueItemHasBusiness,requireEditableIssueItem} from './subcontractIssueItemEdits.js';
import {balance} from './subcontractReferenceService.js';
import {isDualWarehouseFactory} from '../../../web/src/utils/subcontractWarehouses.js';
import {productionIssueHeader} from '../../../web/src/utils/subcontractProductionIssueHeader.js';
import {createHash} from 'node:crypto';
import {getDb} from '../db/index.js';
import {AppError} from '../utils/AppError.js';
import {readSubcontractWorkbook} from '../../../web/src/utils/subcontractImport.js';
import {matchContext,dualMatch,saveRows,sourceKey} from './subcontractComparisonMatching.js';
import {exactUnits,writeInitialIssue,issueConsumptionState,writeIssueConsumption} from './subcontractReferenceService.js';
const sha=data=>createHash('sha256').update(data).digest('hex');
const fail=message=>{throw new AppError(message,400);};
const text=v=>String(v??'').trim();
export function issueAvailable(db=getDb()){return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='subcontract_production_issues'").get();}
function ready(db){if(!issueAvailable(db))throw new AppError('生产发料订单尚未独立升级',409);}
export function previewIssue(body,db=getDb()){
 ready(db);
 const factoryId=Number(body.factoryId);
 if(typeof body.fileBase64!=='string'||body.fileBase64.length>7000000)fail('文件无效或过大');
 const blob=Buffer.from(body.fileBase64,'base64'),fileSha=sha(blob);
 const sheet=readSubcontractWorkbook(blob).find(s=>s.name===body.sheetName);
 if(!sheet)fail('工作表不存在');
 if(Object.values(sheet.cells).some(cell=>cell.type==='e'||(cell.formula&&(cell.value==null||cell.type==='z'))))fail('工作表存在错误单元格或未计算的公式');
 let metadata;
 try{metadata=productionIssueHeader(sheet);}catch(error){fail(error.message);}
 const {header,columns:cols,orderName,productionQty}=metadata;
 if(metadata.standard){
  const factory=db.prepare('SELECT name FROM subcontract_factories WHERE id=?').get(factoryId);
  if(!factory||metadata.factoryName!==factory.name)fail('标准模板 C2 外协厂与当前选择不一致');
 }
 const orderNo='PI-'+fileSha.slice(0,20).toUpperCase();
 const stocks=db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=?').all(factoryId);
 const automatic=matchContext(db,factoryId,stocks),manual=matchContext(db,factoryId,stocks,{includeAibot:true});
 const rows=[],errors=[];
 for(let i=header+1;i<sheet.matrix.length;i++){
  const original=sheet.matrix[i];if(original.every(v=>!text(v)))continue;
  const [per,model,pack,demand,rawRemark,issued]=cols.map(c=>text(original[c]));
  const noteColumn=cols[4];
  const mergedNote=sheet.merges?.find(range=>range.s.c===noteColumn&&range.e.c===noteColumn&&range.s.r>header&&range.s.r<=i&&range.e.r>=i);
  const remark=rawRemark||(mergedNote?text(sheet.matrix[mergedNote.s.r]?.[noteColumn]):'');
  const sourceRow=i+1,choice=body.matches?.[sourceRow];
  const matchWarehouse=choice?.warehouse==='aibot'||manual.external.some(t=>t.id===Number(choice?.targetId)&&t.warehouse==='aibot')?'aibot':null;
  const matched=dualMatch({model,package:pack,matchWarehouse},choice?.targetId||matchWarehouse?manual:automatic,choice);
  const key=sourceKey({model,package:pack,matchWarehouse});
  const legacyPack=pack.replace(/^([RC](?:0201|0402|0603|0805|1206))-L$/i,'$1');
  if(legacyPack!==pack&&!Object.hasOwn(choice||{},'erpId')&&!matched.erp.targetId&&!automatic.suppressed?.has(key+':erp')){
   const prior=dualMatch({model,package:legacyPack,matchWarehouse},matchWarehouse?manual:automatic).erp;
   if(prior.status==='remembered'&&prior.targetId)matched.erp=prior;
  }
  if(!matched.external.targetId&&matched.erp.targetId&&!matchWarehouse&&
     !Object.hasOwn(choice||{},'targetId')&&!automatic.suppressed?.has(key+':external')){
   const companyId=matched.erp.targetId;
   const prior=automatic.external.find(item=>item.material_id===companyId&&
    (item.identity_key==='erp:'+companyId||item.identity_key==='warehouse:customer:erp:'+companyId));
   if(prior){
    const reused=dualMatch({model,package:pack},automatic,{targetId:prior.id}).external;
    matched.external={...reused,status:'remembered',remember:false,reason:'沿用已建立的公司编码记账身份'};
   }
  }
  const row={sourceRow,original,per,model,pack,demand,remark,issued,matchWarehouse,...matched};
  rows.push(row);
  try{
   if(!model)fail('型号为空');
   row.demandUnknown=metadata.standard&&!demand;
   if(row.demandUnknown&&remark==='库存')fail('备注为库存时必须填写总用量');
   row.demandUnits=exactUnits(row.demandUnknown?'0':demand);
   row.issuedUnits=exactUnits(issued||'0');
   row.consumeUnits=remark==='库存'?row.demandUnits:0;
   if(remark==='库存'&&row.issuedUnits)fail('库存消耗行发出数量须为空或零');
   if(choice?.useCompanyCode===true&&!row.external.targetId){
    const company=db.prepare('SELECT * FROM materials WHERE id=? AND status=1').get(row.erp.targetId??null);
    if(!company)fail('请先确认公司物料');
    const factory=db.prepare('SELECT name FROM subcontract_factories WHERE id=?').get(factoryId);
    if(!factory)fail('外协厂不存在');
    const warehouse=isDualWarehouseFactory(factory.name)?'customer':null;
    row.companyStock={identity:(warehouse?'warehouse:'+warehouse+':':'')+'erp:'+company.id,warehouse,
     id:company.id,code:company.material_code,model:company.mpn||company.spec||'',spec:company.spec||'',unit:company.unit||'PCS'};
   }
   row.pendingMatch=!row.external.targetId&&!row.companyStock;
  }catch(e){errors.push({row:sourceRow,message:e.message});}
 }
 if(!rows.length)fail('没有发料明细');
 const input={factoryId,orderNo,orderName,productionQty,fileSha,sheetName:sheet.name,filename:text(body.filename),rows};
 return {...input,errors,token:sha(JSON.stringify(input))};
}
export function saveIssue(body,operator,db=getDb()){
 ready(db);db.exec('BEGIN IMMEDIATE');
 try{
  const p=previewIssue(body,db);
  const existing=db.prepare('SELECT id FROM subcontract_production_issues WHERE factory_id=? AND (order_no=? OR file_sha=?)').get(p.factoryId,p.orderNo,p.fileSha);
  if(existing)fail('该生产单号或原始文件已登记');
  if(p.errors.length||p.token!==body.token)fail('请处理明细问题并重新预览');
  const id=Number(db.prepare(`INSERT INTO subcontract_production_issues(factory_id,order_no,production_qty,file_sha,filename,sheet_name,file_blob,operator_id)
    VALUES(?,?,?,?,?,?,?,?)`).run(p.factoryId,p.orderNo,p.productionQty,p.fileSha,p.filename,p.sheetName,Buffer.from(body.fileBase64,'base64'),operator).lastInsertRowid);
  const insert=db.prepare(`INSERT INTO subcontract_production_issue_items(issue_id,factory_id,source_row,raw_json,erp_material_id,material_id,warehouse,demand_units,issued_units,lock_units,consume_units)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const lines=p.rows.map(row=>{
   if(row.companyStock){
    const m=row.companyStock;
    db.prepare(`INSERT INTO subcontract_materials(factory_id,identity_key,factory_code,model,specification,unit,material_id)
     VALUES(?,?,?,?,?,?,?) ON CONFLICT(factory_id,identity_key) DO NOTHING`).run(p.factoryId,m.identity,m.code,m.model,m.spec,m.unit,m.id);
    const stock=db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=? AND identity_key=?').get(p.factoryId,m.identity);
    row.external={...row.external,targetId:stock.id,material:{warehouse:m.warehouse}};
   }
   const itemId=Number(insert.run(id,p.factoryId,row.sourceRow,JSON.stringify(row.original),row.erp.targetId??null,row.external.targetId??null,row.external.material?.warehouse??null,row.demandUnits,row.issuedUnits,0,row.consumeUnits).lastInsertRowid);
   return {...row,itemId};
  });
  // Persist only explicitly selected correspondences, with the existing archive fingerprints.
  saveRows(db,p.factoryId,p.rows.map(row=>({...row,package:row.pack})),operator);
  const logChoice=db.prepare("INSERT INTO subcontract_audit_logs(factory_id,action,after_json,operator_id) VALUES(?,'issue_match_preference',?,?)");
  for(const row of p.rows){
   const choice=body.matches?.[row.sourceRow];
   if(!choice)continue;
   for(const [domain,field] of [['external','targetId'],['erp','erpId']]){
    if(!Object.hasOwn(choice,field)||(domain==='external'&&row.companyStock))continue;
    if(choice[field]===null||row[domain].targetId)
     logChoice.run(p.factoryId,JSON.stringify({key:sourceKey({...row,package:row.pack}),domain,cleared:choice[field]===null}),operator);
   }
  }
  writeInitialIssue(db,p.factoryId,id,lines,operator);
  db.exec('COMMIT');return {id};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
export function listIssues(factoryId,db=getDb()){
 if(!issueAvailable(db))return {available:false,orders:[]};
 return {available:true,orders:db.prepare(`SELECT o.id,o.order_no,o.production_qty,o.filename,o.created_at,o.sheet_name,o.file_blob,
  (SELECT count(*) FROM subcontract_production_issue_items i WHERE i.issue_id=o.id) row_count
  FROM subcontract_production_issues o WHERE factory_id=? ORDER BY id DESC`).all(Number(factoryId)).filter(order=>!issueDeleted(db,order.id)).map(order=>({...withOrderName(order),consumption:issueConsumptionState(db,order.id)??null}))};
}
export function issueDetail(id,db=getDb()){
 ready(db);
 const order=db.prepare('SELECT id,factory_id,order_no,production_qty,filename,sheet_name,file_blob,created_at FROM subcontract_production_issues WHERE id=?').get(Number(id));
 if(!order||issueDeleted(db,order.id))fail('生产发料订单不存在或已删除');
 const rows=db.prepare(`SELECT i.*,COALESCE(x.material_id,i.material_id) effective_material_id,COALESCE(x.warehouse,i.warehouse) effective_warehouse,m.factory_code,e.material_code FROM subcontract_production_issue_items i
 LEFT JOIN subcontract_production_issue_matches x ON x.item_id=i.id LEFT JOIN subcontract_materials m ON m.id=COALESCE(x.material_id,i.material_id) LEFT JOIN materials e ON e.id=i.erp_material_id WHERE issue_id=? ORDER BY source_row`).all(order.id);
 const supplements=db.prepare(`SELECT l.id,l.linked_quantity_units,l.linked_outbound_item_id,l.material_id,l.source_json,e.created_at,o.order_no,
   EXISTS(SELECT 1 FROM subcontract_reference_event_lines rev WHERE rev.reversal_of_line_id=l.id) reversed
   FROM subcontract_reference_event_lines l JOIN subcontract_reference_events e ON e.id=l.event_id
   JOIN outbound_orders o ON o.id=e.source_outbound_order_id
   WHERE e.kind='shipment_link' AND e.status='confirmed' AND json_extract(l.source_json,'$.issueId')=? ORDER BY l.id`).all(order.id);
 const sheet=readSubcontractWorkbook(order.file_blob).find(s=>s.name===order.sheet_name);
 let headers=[];
 try{headers=sheet.matrix[productionIssueHeader(sheet).header];}catch{/* Older orders may lack a readable header. */}
 const visible=rows.flatMap(row=>{
  const edit=issueItemEdit(db,row.id,row.factory_id);
  if(edit.deleted)return [];
  const current={...row,...edit};
  const matchedErpId=Object.hasOwn(edit,'matched_erp_id')?edit.matched_erp_id:current.erp_material_id;
  const company=matchedErpId?db.prepare('SELECT m.material_code,m.spec,m.mpn,m.package,m.category,m.subcategory,m.status,i.quantity FROM materials m LEFT JOIN inventory i ON i.material_id=m.id WHERE m.id=?').get(matchedErpId):null;
  const matchedExternalId=Object.hasOwn(edit,'matched_external_id')?edit.matched_external_id:current.effective_material_id;
  const external=matchedExternalId?db.prepare('SELECT factory_code,model,specification,unit,last_document_id FROM subcontract_materials WHERE id=? AND factory_id=?').get(matchedExternalId,row.factory_id):null;
  if(external)external.reference=balance(db,row.factory_id,matchedExternalId)/1000000;
  return [{...current,material_code:company?.material_code,factory_code:external?.factory_code,company,external,matchedErpId,matchedExternalId,matchedWarehouse:Object.hasOwn(edit,'matched_warehouse')?edit.matched_warehouse:current.effective_warehouse,headers,hasBusiness:issueItemHasBusiness(db,row.id)}];
 });
 const detailRows=visible.map(row=>{
  const linked=supplements.filter(line=>JSON.parse(line.source_json).issueItemId===row.id);
  const issuedTotal=BigInt(row.issued_units)+linked.reduce((sum,line)=>line.reversed?sum:sum+BigInt(line.linked_quantity_units),0n);
  const stockExists=row.external&&(row.external.last_document_id!=null||db.prepare(
   'SELECT 1 FROM subcontract_reference_event_lines WHERE factory_id=? AND material_id=? LIMIT 1'
  ).get(row.factory_id,row.matchedExternalId));
  const baselineTime=row.external?.last_document_id
   ?db.prepare('SELECT as_of FROM subcontract_documents WHERE id=?').get(row.external.last_document_id)?.as_of:null;
  const canBookOnConsumption=row.external&&!row.hasBusiness&&!row.consume_units&&
   (!baselineTime||baselineTime.replace('T',' ')<order.created_at.replace('T',' '));
  return {...row,supplements:linked,unbookedIssueUnits:canBookOnConsumption?row.issued_units:0,
   matchStatus:row.external?'已匹配':'未匹配',
   bookingStatus:row.hasBusiness?'已记账':stockExists?'未记账':'无库存记录',
   demandStatus:issuedTotal>=BigInt(row.demand_units)?'已满足':'未满足',
  };
 });
 return {...withOrderName(order),consumption:issueConsumptionState(db,order.id)??null,rows:detailRows};
}

function withOrderName({file_blob,...order}){
 try{
  const sheet=readSubcontractWorkbook(file_blob).find(row=>row.name===order.sheet_name);
  return {...order,order_name:productionIssueHeader(sheet).orderName};
 }catch{return {...order,order_name:order.order_no};}
}

export function resolveIssueItem(issueId,itemId,body,operator,db=getDb()){
 ready(db);
 db.exec('BEGIN IMMEDIATE');
 try{
  const row=db.prepare('SELECT * FROM subcontract_production_issue_items WHERE id=? AND issue_id=?').get(Number(itemId),Number(issueId));
  if(issueDeleted(db,Number(issueId)))fail('订单已删除');
  const edit=row?issueItemEdit(db,row.id,row.factory_id):{};
  if(edit.deleted||edit.effective_material_id)fail('该行已编辑，请使用详情页匹配');
  if(!row||row.material_id||issueConsumptionState(db,Number(issueId))?.action==='consume')fail('仅可补配尚未匹配的订单行');
  if(db.prepare('SELECT 1 FROM subcontract_production_issue_matches WHERE item_id=?').get(row.id))fail('该行已经补配');
  let targetId=Number(body.targetId);
  if(body.useCompanyCode===true){
   const company=db.prepare('SELECT * FROM materials WHERE id=? AND status=1').get(Object.hasOwn(edit,'erp_material_id')?edit.erp_material_id:row.erp_material_id);
   if(!company)fail('该行没有已确认且启用的公司物料');
   const factory=db.prepare('SELECT name FROM subcontract_factories WHERE id=?').get(row.factory_id);
   const identity=(isDualWarehouseFactory(factory.name)?'warehouse:customer:':'')+'erp:'+company.id;
   db.prepare(`INSERT INTO subcontract_materials(factory_id,identity_key,factory_code,model,specification,unit,material_id)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(factory_id,identity_key) DO NOTHING`).run(row.factory_id,identity,company.material_code,company.mpn||company.spec||'',company.spec||'',company.unit||'PCS',company.id);
   targetId=db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=? AND identity_key=?').get(row.factory_id,identity).id;
  }
  const stocks=db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=?').all(row.factory_id);
  const target=matchContext(db,row.factory_id,stocks,{includeAibot:true}).external.find(m=>m.id===targetId);
  if(!target)fail('请选择当前外协厂的有效库存物料');
  db.prepare('INSERT INTO subcontract_production_issue_matches(item_id,factory_id,material_id,warehouse,operator_id) VALUES(?,?,?,?,?)').run(row.id,row.factory_id,target.id,target.warehouse,operator);
  writeInitialIssue(db,row.factory_id,row.issue_id,[{itemId:row.id,sourceRow:row.source_row,issuedUnits:row.issued_units,consumeUnits:row.consume_units,external:{targetId:target.id,material:target},erp:{targetId:Object.hasOwn(edit,'erp_material_id')?edit.erp_material_id:row.erp_material_id}}],operator,'production-issue-match-'+row.id);
  db.exec('COMMIT');return {id:row.id};
 }catch(error){db.exec('ROLLBACK');throw error;}
}

export function confirmIssueConsumption(id,body,operator,db=getDb()){
 return writeIssueConsumption(db,()=>issueDetail(id,db),body,operator,body.reverse===true);
}

export function editIssueItem(issueId,itemId,body,operator,db=getDb()){
 ready(db);db.exec('BEGIN IMMEDIATE');
 try{
  const order=issueDetail(issueId,db);
  if(order.consumption?.action==='consume'&&(itemId==null||body.deleted||Object.hasOwn(body,'demand')))fail('请先撤销整单消耗');
  let row=order.rows.find(r=>r.id===Number(itemId));
  if(itemId!=null&&!row)fail('订单行不存在');
  if(!row){
   const model=text(body.model);if(!model)fail('请填写型号');
   const sourceRow=db.prepare('SELECT COALESCE(MAX(source_row),0)+1 n FROM subcontract_production_issue_items WHERE issue_id=?').get(order.id).n;
   const raw=JSON.stringify([text(body.per),model,text(body.package),text(body.demand),'','']);
   const demand=exactUnits(text(body.demand)||'0');
   const result=db.prepare(`INSERT INTO subcontract_production_issue_items(issue_id,factory_id,source_row,raw_json,demand_units,issued_units,lock_units,consume_units) VALUES(?,?,?,?,?,0,0,0)`).run(order.id,order.factory_id,sourceRow,raw,demand);
   row={id:Number(result.lastInsertRowid),factory_id:order.factory_id,source_row:sourceRow,raw_json:raw};
  }
  const edit={...issueItemEdit(db,row.id,row.factory_id),itemId:row.id};
  if(Object.hasOwn(body,'demand')||(body.deleted&&row.matchedExternalId))requireEditableIssueItem(db,row);
  if(body.deleted)edit.deleted=true;
  if(Object.hasOwn(body,'erpId')){
   if(body.erpId!==null&&!db.prepare('SELECT 1 FROM materials WHERE id=? AND status=1').get(Number(body.erpId)))fail('请选择启用的公司物料');
   edit.matched_erp_id=body.erpId===null?null:Number(body.erpId);
   if(!row.hasBusiness&&order.consumption?.action!=='consume')edit.erp_material_id=edit.matched_erp_id;
  }
  if(body.useCompanyCode===true){
   const company=db.prepare('SELECT * FROM materials WHERE id=? AND status=1').get(row.matchedErpId??null);
   if(!company)fail('请先匹配启用的公司物料');
   const factory=db.prepare('SELECT name FROM subcontract_factories WHERE id=?').get(row.factory_id);
   const key=(isDualWarehouseFactory(factory.name)?'warehouse:customer:':'')+'erp:'+company.id;
   db.prepare(`INSERT INTO subcontract_materials(factory_id,identity_key,factory_code,model,specification,unit,material_id)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(factory_id,identity_key) DO NOTHING`).run(row.factory_id,key,company.material_code,company.mpn||company.spec||'',company.spec||'',company.unit||'PCS',company.id);
   body={...body,targetId:db.prepare('SELECT id FROM subcontract_materials WHERE factory_id=? AND identity_key=?').get(row.factory_id,key).id};
  }
  if(Object.hasOwn(body,'targetId')){
   const stocks=db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=?').all(row.factory_id);
   const selected=matchContext(db,row.factory_id,stocks,{includeAibot:true}).external.find(m=>m.id===Number(body.targetId));
   if(body.targetId!==null&&!selected)fail('请选择当前外协厂有效物料');
   edit.matched_external_id=selected?.id??null;
   edit.matched_warehouse=selected?.warehouse??null;
   if(!row.hasBusiness&&!row.issued_units&&!row.consume_units&&order.consumption?.action!=='consume'){
    edit.effective_material_id=edit.matched_external_id;
    edit.effective_warehouse=edit.matched_warehouse;
   }
  }
  if(Object.hasOwn(body,'demand')){
   if(row.consume_units||row.issued_units)fail('该行保留原发料需求');
   edit.demand_units=exactUnits(text(body.demand)||'0');
  }
  if(itemId==null)edit.manual=true;
  db.prepare("INSERT INTO subcontract_audit_logs(factory_id,action,after_json,operator_id) VALUES(?,'production_issue_item_edit',?,?)").run(row.factory_id,JSON.stringify(edit),operator);
  const result=issueDetail(issueId,db).rows.find(r=>r.id===row.id)??null;
  if(result&&(Object.hasOwn(body,'erpId')||Object.hasOwn(body,'targetId'))){
   const raw=JSON.parse(row.raw_json),headers=result.headers;
   const model=raw[result.manual?1:Math.max(0,headers.indexOf('型号'))];
   const pack=raw[result.manual?2:Math.max(0,headers.indexOf('封装'))];
   if(model){
    const source={model,package:pack,matchWarehouse:(result.matchedWarehouse||row.matchedWarehouse)==='aibot'?'aibot':null};
    const stocks=db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=?').all(row.factory_id);
    const context=matchContext(db,row.factory_id,stocks,{includeAibot:true});
    const choice={};
    if(Object.hasOwn(body,'erpId'))choice.erpId=body.erpId;
    if(Object.hasOwn(body,'targetId'))choice.targetId=body.targetId;
    const matched=dualMatch(source,context,choice);
    saveRows(db,row.factory_id,[{...source,...matched}],operator);
    for(const [field,domain] of [['erpId','erp'],['targetId','external']])if(Object.hasOwn(choice,field))
     db.prepare("INSERT INTO subcontract_audit_logs(factory_id,action,after_json,operator_id) VALUES(?,'issue_match_preference',?,?)")
      .run(row.factory_id,JSON.stringify({key:sourceKey(source),domain,cleared:choice[field]===null}),operator);
   }
  }
  db.exec('COMMIT');return result;
 }catch(error){db.exec('ROLLBACK');throw error;}
}

export function deleteIssue(id,operator,db=getDb()){
 ready(db);db.exec('BEGIN IMMEDIATE');
 try{
  const order=issueDetail(id,db);
  if(order.consumption?.action==='consume')fail('请先撤销整单消耗');
  db.prepare("INSERT INTO subcontract_audit_logs(factory_id,action,after_json,operator_id) VALUES(?,'production_issue_delete',?,?)")
   .run(order.factory_id,JSON.stringify({issueId:order.id,orderNo:order.order_no}),operator);
  db.exec('COMMIT');return {id:order.id};
 }catch(error){db.exec('ROLLBACK');throw error;}
}
