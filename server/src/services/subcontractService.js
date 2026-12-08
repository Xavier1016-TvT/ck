import { isDualWarehouseFactory, normalizeWarehouse, warehouseOf } from '../../../web/src/utils/subcontractWarehouses.js';
import { activeBaselineMaterials } from '../utils/subcontractActiveBaseline.js';
import { readSubcontractWorkbook, subcontractImportMatrix } from '../../../web/src/utils/subcontractImport.js';
import { createHash } from 'node:crypto';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { subcontractAvailable } from '../db/subcontractSchema.js';
import {referenceAvailable} from '../db/subcontractReferenceSchema.js';
import {snapshotCoverage,saveCoverage,balance,decimalUnits} from './subcontractReferenceService.js';

const fail = (message, status=400) => { throw new AppError(message,status); };
const txt = (value,max=300) => { const s=String(value??'').trim(); if(s.length>max) fail(`内容不能超过 ${max} 字`); return s; };
const norm = value=>txt(value).normalize('NFKC').toUpperCase().replace(/\s+/g,' ');
const sha = value=>createHash('sha256').update(value).digest('hex');
const digest = value=>sha(JSON.stringify(value));
const id = value=>{ const n=Number(value); if(!Number.isSafeInteger(n)||n<=0) fail('无效编号'); return n; };
const scale = 1000000;
function ready(db) { if(!subcontractAvailable(db)) fail('外协仓库尚未升级，请使用独立升级脚本；正常启动不会迁移',409); }
function factory(db,value) { ready(db); const row=db.prepare('SELECT * FROM subcontract_factories WHERE id=?').get(id(value)); if(!row) fail('外协厂不存在',404); return row; }
function actor(db,value) { if(!db.prepare('SELECT id FROM users WHERE id=?').get(id(value))) fail('操作人不存在',403); }
function tx(db,fn) { db.exec('BEGIN IMMEDIATE'); try {const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;} }
function audit(db,factoryId,action,before,after,operator) { db.prepare('INSERT INTO subcontract_audit_logs(factory_id,action,before_json,after_json,operator_id) VALUES(?,?,?,?,?)').run(factoryId,action,before?JSON.stringify(before):null,JSON.stringify(after),operator); }
const factoryView=r=>({...r,templates:JSON.parse(r.templates_json),templates_json:undefined});
const itemView=r=>({...r,quantity:r.quantity_units/scale});
export function factories(db=getDb()) { return {available:!!subcontractAvailable(db),factories:subcontractAvailable(db)?db.prepare('SELECT * FROM subcontract_factories ORDER BY id').all().map(factoryView):[]}; }
export function saveFactory(body,operator,factoryId=null,db=getDb()) {
  ready(db);actor(db,operator);const name=txt(body.name,100),note=txt(body.note,1000);if(!name) fail('请填写外协厂名称');
  return tx(db,()=>{
    const old=factoryId?factory(db,factoryId):null;
    if(old && (body.revision==null||Number(body.revision)!==old.revision)) fail('外协厂资料已变化，请刷新后编辑',409);
    if(db.prepare('SELECT id FROM subcontract_factories WHERE name=? COLLATE NOCASE AND id!=?').get(name,old?.id||0)) fail('外协厂名称已存在',409);
    let fid=old?.id;
    if(old) db.prepare("UPDATE subcontract_factories SET name=?,note=?,revision=revision+1,updated_by=?,updated_at=datetime('now','localtime') WHERE id=?").run(name,note,operator,fid);
    else fid=Number(db.prepare('INSERT INTO subcontract_factories(name,note,created_by,updated_by) VALUES(?,?,?,?)').run(name,note,operator,operator).lastInsertRowid);
    const row=factory(db,fid);audit(db,fid,old?'factory_edit':'factory_create',old,row,operator);return factoryView(row);
  });
}
export function inventory(query={},db=getDb()) {
  const f=factory(db,query.factoryId);const keyword=txt(query.q);const like=`%${keyword}%`;
  return activeBaselineMaterials(db,db.prepare(`SELECT s.*,m.material_code AS erp_code,d.as_of AS baseline_date FROM subcontract_materials s
    LEFT JOIN materials m ON m.id=s.material_id LEFT JOIN subcontract_documents d ON d.id=s.last_document_id
    WHERE s.factory_id=? AND (s.factory_code LIKE ? OR s.model LIKE ? OR s.specification LIKE ? OR IFNULL(m.material_code,'') LIKE ?) ORDER BY s.factory_code,s.id`).all(id(query.factoryId),like,like,like,like)).map(r=>{const view={...itemView(r),warehouse:isDualWarehouseFactory(f.name)?warehouseOf(r):null};if(referenceAvailable(db)){const net=balance(db,r.factory_id,r.id);Object.assign(view,{referenceNet:decimalUnits(net),referenceAvailable:decimalUnits(net),referenceGap:decimalUnits(Math.max(0,-net))});}return view;});
}
export function documents(query={},db=getDb()) {
  factory(db,query.factoryId);
  return db.prepare(`SELECT d.id,d.factory_id,d.kind,d.as_of,d.filename,d.file_sha256,d.sheet_name,d.operator_id,d.created_at,u.display_name AS operator_name,
    (SELECT count(*) FROM subcontract_document_lines l WHERE l.document_id=d.id) AS line_count
    FROM subcontract_documents d LEFT JOIN users u ON u.id=d.operator_id WHERE d.factory_id=? ORDER BY d.id DESC`).all(id(query.factoryId));
}
function lines(db,where,value) {
  return db.prepare(`SELECT l.*,d.as_of,d.filename,d.sheet_name,d.created_at,d.operator_id,u.display_name AS operator_name,m.material_code AS current_erp_code
    FROM subcontract_document_lines l JOIN subcontract_documents d ON d.id=l.document_id
    LEFT JOIN users u ON u.id=d.operator_id LEFT JOIN subcontract_materials s ON s.id=l.material_id LEFT JOIN materials m ON m.id=s.material_id
    WHERE ${where} ORDER BY l.id DESC`).all(value).map(r=>({...r,before:r.before_units/scale,change:r.delta_units/scale,after:r.after_units/scale,reported:r.reported_units/scale,raw:JSON.parse(r.raw_json)}));
}
export function ledger(materialId,db=getDb()) {ready(db);if(!db.prepare('SELECT id FROM subcontract_materials WHERE id=?').get(id(materialId)))fail('外协物料不存在',404);return lines(db,'l.material_id=?',id(materialId));}
export function referenceLedger(materialId,db=getDb()) {
  ready(db);
  const mid=id(materialId);
  if(!referenceAvailable(db)) return [];
  const hasInbound=db.prepare("SELECT 1 FROM pragma_table_info('subcontract_reference_events') WHERE name='source_inbound_order_id'").get();
  const hasIssues=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='subcontract_production_issues'").get();
  return db.prepare(`SELECT l.*,e.kind,e.occurred_at,e.created_at,e.reason,e.operator_id,u.display_name AS operator_name,
    COALESCE(ob.order_no,${hasInbound?'ib.order_no,':''}${hasIssues?'pi.order_no,':''}o.order_no) AS order_no
    FROM subcontract_reference_event_lines l JOIN subcontract_reference_events e ON e.id=l.event_id
    LEFT JOIN users u ON u.id=e.operator_id
    LEFT JOIN subcontract_reference_orders o ON o.id=e.order_id
    LEFT JOIN outbound_orders ob ON ob.id=e.source_outbound_order_id
    ${hasInbound?'LEFT JOIN inbound_orders ib ON ib.id=e.source_inbound_order_id':''}
    ${hasIssues?"LEFT JOIN subcontract_production_issues pi ON pi.id=json_extract(e.source_json,'$.issueId') AND pi.factory_id=e.factory_id":''}
    WHERE l.material_id=? ORDER BY l.id DESC`).all(mid).map(r=>({
      ...r,change:r.delta_units/scale,before:r.before_units/scale,after:r.after_units/scale,source:JSON.parse(r.source_json)
    }));
}
export function document(documentId,db=getDb()) {
  ready(db);const row=db.prepare('SELECT * FROM subcontract_documents WHERE id=?').get(id(documentId));if(!row)fail('记录不存在',404);
  return {...row,file_blob:undefined,mapping:JSON.parse(row.mapping_json),original:JSON.parse(row.original_json),lines:lines(db,'l.document_id=?',row.id)};
}
export function sourceFile(documentId,db=getDb()) {ready(db);const row=db.prepare('SELECT filename,file_blob FROM subcontract_documents WHERE id=?').get(id(documentId));if(!row)fail('记录不存在',404);return row;}

// Six decimal places, integer arithmetic; zero is valid, blanks are never zero.
export function parseUnits(raw) {
  let s=String(raw??'').trim().replace(/，/g,',');
  if(!s)fail('数量为空');
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,6})?$/.test(s))fail('数量必须是非负数（最多6位小数），不支持单位后缀或公式错误');
  s=s.replaceAll(',','');const [whole,frac='']=s.split('.');const n=BigInt(whole)*1000000n+BigInt(frac.padEnd(6,'0'));
  if(n>9000000000000000n)fail('数量超出安全范围');return Number(n);
}
function prepared(db,body,replay=false) {
  const f=factory(db,body.factoryId);
  const asOf=txt(body.asOf,19).replace('T',' ');
  if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(asOf)||!Number.isFinite(Date.parse(asOf.replace(' ','T'))))fail('请填写有效的库存统计时间');
  const date=asOf.length===16?asOf+':00':asOf;
  const dual=isDualWarehouseFactory(f.name);
  const scopes=dual?(body.warehouseScope==='both'?['customer','aibot']:[normalizeWarehouse(body.warehouseScope)]):[];
  if(dual&&scopes.includes(null))fail('请选择本次完整覆盖的仓库');
  const newest=db.prepare(`SELECT MAX(d.as_of) latest FROM subcontract_documents d WHERE d.factory_id=?
    AND (?=0 OR EXISTS(SELECT 1 FROM json_each(d.original_json,'$.warehouses') w WHERE w.value IN (?,?)))`).get(f.id,Number(dual),scopes[0]??null,scopes[1]??null).latest;
  if(!replay&&newest && date<newest)fail('统计时间早于已确认基准，请核实表格；第一阶段不支持追补旧基准');
  const filename=txt(body.filename,250);if(!filename)fail('缺少来源文件名');
  if(typeof body.fileBase64!=='string'||body.fileBase64.length>7*1024*1024||!/^[A-Za-z0-9+/]*={0,2}$/.test(body.fileBase64))fail('来源文件无效或超过5MB');
  const blob=Buffer.from(body.fileBase64,'base64');if(!blob.length||blob.length>5*1024*1024)fail('来源文件为空或超过5MB');
  const fileSha=sha(blob);
  const matrix=body.matrix;
  if(!Array.isArray(matrix)||matrix.length>5001||!matrix.length||matrix.some(r=>!Array.isArray(r)||r.length>100||r.some(c=>c!==null&&!['string','number','boolean'].includes(typeof c)||String(c??'').length>2000)))fail('表格最多5000条明细、100列，单元格不能超过2000字');
  const headerRow=Number(body.headerRow);
  if(!Number.isInteger(headerRow)||headerRow<0||headerRow>=matrix.length)fail('表头行无效');
  const mapping={};const keys=['code','model','specification','unit','quantity','stockBasis',...(dual?['warehouse']:[])];const used=new Set();
  for(const key of keys){const v=body.mapping?.[key];if(v===null||v===undefined||v===''){mapping[key]=null;continue;}const index=Number(v);if(!Number.isInteger(index)||index<0||index>=matrix[headerRow].length||used.has(index))fail('字段映射越界或同一列被重复使用');used.add(index);mapping[key]=index;}
  if(['code','model','specification','quantity'].some(k=>mapping[k]===null||!txt(matrix[headerRow][mapping[k]])))fail('必须完整映射编码、型号、规格和数量列');
  if(dual&&scopes.length===2&&mapping.warehouse===null)fail('双仓完整表必须映射存储仓库列');
  const sheet=txt(body.sheetName,150);if(!sheet)fail('请选择工作表');
  if(body.mode!=='full-replacement')fail('仅支持完整库存表全量替换');
  let parsed;
  try {
    const source=readSubcontractWorkbook(blob).find(item=>item.name===sheet);
    if(!source)fail('来源文件找不到所选工作表');
    if(Object.values(source.cells).some(cell=>cell.type==='e'||(cell.formula&&(cell.value==null||cell.type==='z'))))
      fail('工作表存在错误单元格或未计算的公式');
    parsed=subcontractImportMatrix(source,mapping.quantity,headerRow);
  }catch(error){fail('无法完整解析来源文件：'+error.message);}
  if(digest(parsed)!==digest(matrix))fail('提交表格与完整来源文件不一致，请重新读取文件');
  for(const row of matrix.slice(0,headerRow)){
    if(txt(row[mapping.code])&&/^\d[\d,.]*$/.test(txt(row[mapping.quantity])))
      fail('所选表头之前疑似已有库存明细，请核对表头行');
  }
  const templateKey=digest(matrix[headerRow].map(v=>String(v??'').trim()));
  const defaultBasis=txt(body.stockBasis??'库存单位');
  const existing=db.prepare(`SELECT s.*,m.material_code erp_code,
    (SELECT l.raw_json FROM subcontract_document_lines l WHERE l.material_id=s.id ORDER BY l.id DESC LIMIT 1) last_raw
    FROM subcontract_materials s LEFT JOIN materials m ON m.id=s.material_id WHERE factory_id=?`).all(f.id);
  const byKey=new Map(existing.map(r=>[r.identity_key,r]));
  const existingCodes=new Map(existing.filter(r=>r.factory_code).map(r=>[(dual?warehouseOf(r)+':':'')+norm(r.factory_code),r]));const seen=new Map();const errors=[];const rows=[];
  let originalRowCount=0;
  for(let i=headerRow+1;i<matrix.length;i++){
    const raw=matrix[i];if(raw.every(v=>String(v??'').trim()===''))continue;
    originalRowCount++;
    try {
      const val=k=>mapping[k]===null?'':txt(raw[mapping[k]]);
      const code=val('code'),model=val('model'),specification=val('specification'),unit=val('unit')|| (mapping.unit===null?'PCS':'');
      const stockBasis=mapping.stockBasis===null?defaultBasis:val('stockBasis');
      if(!stockBasis)fail('库存口径为空，请人工核实');
      if(!code||!unit)fail('工厂编码和单位不能为空');
      let units;
      try { units=parseUnits(val('quantity')); }
      catch(e) { fail(`${e.message}；读取到的数量：${JSON.stringify(raw[mapping.quantity]??'')}`); }
      const warehouse=dual?(mapping.warehouse===null?scopes[0]:normalizeWarehouse(val('warehouse'))):null;
      if(dual&&!warehouse)fail('无法识别存储仓库，请核对源文件');
      if(dual&&!scopes.includes(warehouse))fail('该行仓库不在本次完整覆盖范围内');
      const identity=(dual?'warehouse:'+warehouse+':':'')+'code:'+norm(code);
      const signature=JSON.stringify([norm(model),norm(specification),norm(unit),norm(stockBasis)]);
      const previous=seen.get(identity);
      if(previous)fail(`与第 ${previous.sourceRow} 行工厂编码重复${previous.signature!==signature?'，且型号、规格、单位或库存口径冲突':''}，请在源文件纠正`);
      const old=existingCodes.get((dual?warehouse+':':'')+norm(code))||byKey.get(identity);
      const source={sourceRow:i+1,quantity:raw[mapping.quantity],units,raw:[...raw]};
      {
        const row={sourceRow:i+1,identity,warehouse,signature,code,model,specification,unit,stockBasis,units,materialId:old?.id||null,erpCode:old?.erp_code||null,oldSpecification:old?.specification,oldModel:old?.model,oldUnit:old?.unit,beforeUnits:old?.quantity_units||0,revision:old?.revision||0,sources:[source]};
        seen.set(identity,row);rows.push(row);
      }
    }catch(e){errors.push({row:i+1,message:e.message});}
  }
  if(!rows.length&&!errors.length)fail('没有可导入明细');
  if(dual&&scopes.some(w=>!rows.some(r=>r.warehouse===w)))errors.push({row:0,message:"覆盖范围内有仓库未解析出任何明细，请核对完整文件"});
  const present=new Set(rows.map(r=>r.materialId));
  const omittedRows=existing.filter(r=>(!dual||scopes.includes(warehouseOf(r)))&&!present.has(r.id));
  const omitted=omittedRows.map(r=>({...itemView(r),warehouse:warehouseOf(r)}));
  for(const row of rows)row.raw={stockBasis:row.stockBasis,warehouse:row.warehouse,sources:row.sources};
  const stats={originalRowCount,materialCount:rows.length,mergedRowCount:rows.reduce((n,r)=>n+r.sources.length-1,0),conflictCount:errors.length};
  const original={sheetName:sheet,headerRow,matrix,stockBasis:defaultBasis,...(dual?{warehouses:scopes}:{}),stats:{...stats}};
  const input={factoryId:f.id,asOf:date,filename,fileSha,original,mapping,rememberTemplate:body.rememberTemplate!==false};
  input.mode=body.mode;
  const zeros=omittedRows.map((r,i)=>({
    materialId:r.id,sourceRow:matrix.length+i+1,code:r.factory_code,model:r.model,specification:r.specification,
    unit:r.unit,units:0,beforeUnits:r.quantity_units,revision:r.revision,erpCode:r.erp_code,
    raw:{omitted:true,warehouse:warehouseOf(r),sources:[]},
  }));
  const coveragePlan=snapshotCoverage(db,f.id,[...rows,...zeros],{...body,fullSnapshotAsOf:date});
  if(coveragePlan?.lines.some(l=>zeros.some(r=>r.materialId===l.materialId)&&l.covered!=null&&l.quantity!==l.total))
    errors.push({row:0,message:'未报告物料存在未被快照包含的流水，无法安全归零，请先核对完整库存表'});
  Object.assign(stats,{added:rows.filter(r=>!r.materialId).length,updated:rows.filter(r=>r.materialId).length,zeroed:zeros.length});

  if(coveragePlan){input.coverage=body.coverage||{};errors.push(...coveragePlan.errors);stats.conflictCount=errors.length;
    const previous=newest;
    if(coveragePlan.lines.length&&previous&&date<=previous)errors.push({row:0,message:'存在参考流水时，新快照统计时间必须晚于既有基准，不能倒序覆盖'});
  }
  const payloadHash=digest(input);
  const duplicate=db.prepare('SELECT id FROM subcontract_documents WHERE factory_id=? AND as_of=? AND file_sha256=?').get(f.id,date,fileSha);
  if(duplicate)errors.push({row:0,message:`同一统计时间和来源文件已确认（记录 #${duplicate.id}），不能再次入账`});
  const sameFile=db.prepare('SELECT id,as_of FROM subcontract_documents WHERE factory_id=? AND file_sha256=? ORDER BY id DESC LIMIT 1').get(f.id,fileSha);
  const token=digest({input,factoryRevision:f.revision,rows,omitted,...(coveragePlan?{coveragePlan}:{})});
  return {f,blob,input,payloadHash,templateKey,rows,omitted,errors,token,sameFile,stats,coveragePlan,zeros};
}
export function preview(body,db=getDb()) {
  const p=prepared(db,body);
  return {token:p.token,warehouses:p.input.original.warehouses,stats:p.stats,errors:p.errors,omitted:p.omitted,sameFile:p.sameFile||null,rows:p.rows.map(r=>({...r,quantity:r.units/scale,before:r.beforeUnits/scale,change:(r.units-r.beforeUnits)/scale})),factoryRevision:p.f.revision,coverage:p.coveragePlan};
}
export function confirm(body,operator,db=getDb()) {
  ready(db);actor(db,operator);const key=txt(body.requestKey,100);if(!/^[A-Za-z0-9_-]{16,100}$/.test(key))fail('缺少有效请求编号');
  return tx(db,()=>{
    const old=db.prepare('SELECT id,payload_hash FROM subcontract_documents WHERE request_key=?').get(key);
    // Payload check before replay: the same request key must never refer to changed rows.
    const p=prepared(db,body,!!old);
    if(old){if(old.payload_hash!==p.payloadHash)fail('请求编号已用于其他内容',409);return {id:old.id,replayed:true};}
    if(body.confirmFullReplacement!==true)fail('请确认文件是该工厂完整库存表');
    if(p.errors.length)fail(p.errors.map(e=>`第${e.row}行：${e.message}`).join('；'));
    if(body.token!==p.token)fail('预览后库存或工厂资料已变化，请重新预览',409);
    const docId=Number(db.prepare(`INSERT INTO subcontract_documents(factory_id,kind,request_key,payload_hash,as_of,filename,file_sha256,file_blob,sheet_name,header_row,mapping_json,original_json,operator_id)
      VALUES(?,'baseline',?,?,?,?,?,?,?,?,?,?,?)`).run(p.f.id,key,p.payloadHash,p.input.asOf,p.input.filename,p.input.fileSha,p.blob,p.input.original.sheetName,p.input.original.headerRow,JSON.stringify(p.input.mapping),JSON.stringify(p.input.original),operator).lastInsertRowid);
    for(const row of [...p.rows,...p.zeros]){
      let mid=row.materialId;
      if(!mid){mid=Number(db.prepare('INSERT INTO subcontract_materials(factory_id,identity_key,factory_code,model,specification,unit) VALUES(?,?,?,?,?,?)').run(p.f.id,row.identity,row.code,row.model,row.specification,row.unit).lastInsertRowid);
        db.prepare("INSERT INTO subcontract_mappings(factory_id,source_kind,source_key,target_id,confirmed_by) VALUES(?,'baseline',?,?,?)").run(p.f.id,row.identity,mid,operator);
      }
      db.prepare(`INSERT INTO subcontract_document_lines(document_id,factory_id,material_id,source_row,raw_json,factory_code,model,specification,unit,erp_code_snapshot,reported_units,before_units,delta_units,after_units) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(docId,p.f.id,mid,row.sourceRow,JSON.stringify(row.raw),row.code,row.model,row.specification,row.unit,row.erpCode,row.units,row.beforeUnits,row.units-row.beforeUnits,row.units);
      const update=db.prepare("UPDATE subcontract_materials SET quantity_units=?,factory_code=?,model=?,specification=?,unit=?,revision=revision+1,last_document_id=?,updated_at=datetime('now','localtime') WHERE id=? AND factory_id=? AND revision=?").run(row.units,row.code,row.model,row.specification,row.unit,docId,mid,p.f.id,row.revision);
      if(update.changes!==1)fail('库存已变化，已回滚',409);
    }
    saveCoverage(db,docId,p.f.id,p.coveragePlan,operator);
    const templates=JSON.parse(p.f.templates_json);
    if(p.input.rememberTemplate)templates[p.templateKey]={mapping:p.input.mapping,headers:p.input.original.matrix[p.input.original.headerRow],sheetName:p.input.original.sheetName,headerRow:p.input.original.headerRow};
    // Bounded per-factory template memory, recent 20 layouts.
    const bounded=Object.fromEntries(Object.entries(templates).slice(-20));
    db.prepare("UPDATE subcontract_factories SET templates_json=?,revision=revision+1,updated_by=?,updated_at=datetime('now','localtime') WHERE id=?").run(JSON.stringify(bounded),operator,p.f.id);
    audit(db,p.f.id,'baseline_confirm',{revision:p.f.revision},{documentId:docId,rows:p.rows.length,omittedZeroed:p.omitted.length,templateSaved:p.input.rememberTemplate},operator);
    return {id:docId,replayed:false};
  });
}
