import {createHash} from 'node:crypto';
import {identityKey,normalizedText,parseIdentity,explicitIncompatibility} from '../utils/subcontractBomIdentity.js';
import {loadLockMaps} from './lockService.js';
import {collectMaterialCandidates,prepareMatchMaterials} from './materialMatchCore.js';
import {findAliasHits} from './bomMatchService.js';
import {compareCorrespondence,reviewEvidence} from './subcontractCorrespondence.js';
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const packageFacts=value=>{const p=parseIdentity({package:value});return digest({properties:p.properties,issues:p.issues,unknown:p.uncertain.length?normalizedText(value):''});};
export const externalFingerprint=r=>digest([r.id,r.factory_id,r.factory_code,r.model,r.specification,r.unit,r.stock_basis]);
const erpFingerprint=r=>digest([r.id,r.code,r.model,r.specification,r.package,r.brand,r.unit,r.status,r.correction_revision]);
// Factory model is often a category/name; preserve it as supplementary information,
// while using the specification field as the actual model just like the ERP adapter.
const externalIdentity=t=>t.specification&&/^(?:MOS(?:管)?(?:\s|$)|接插件|连接器|晶振|电感)/i.test(t.model||'')?{...t,model:t.specification,modelOrigin:'specification',specification:t.model}:t;
export function matchContext(db,factoryId,external){
 const columns=db.prepare('PRAGMA table_info(materials)').all().map(r=>r.name);
 const erp=columns.includes('spec')&&columns.includes('unit')?db.prepare('SELECT * FROM materials WHERE status=1 ORDER BY id').all().map(r=>({id:r.id,code:r.material_code,name:r.material_name,rawMaterialRemark:r.remark||'',model:r.mpn||r.spec||'',modelOrigin:r.mpn?'mpn':'spec',specification:r.mpn?r.spec||'':'',raw_model:r.mpn||r.spec||'',raw_specification:r.spec||'',package:r.package||'',brand:r.manufacturer||'',unit:r.unit,kindHint:r.material_name+' '+r.category,stock_basis:'库存单位',status:r.status,correction_revision:r.correction_revision||0})):[];
 const erpMemory=new Map();
 // All orders in this factory, including cancelled orders. Memory is not limited to the current BOM/order.
 for(const row of db.prepare("SELECT id,external_refs_json FROM subcontract_reference_orders WHERE factory_id=? AND external_refs_json!='{}' ORDER BY id").all(factoryId)){
  const entries=JSON.parse(row.external_refs_json||'{}').bomMatchMemoryV2?.entries||{};
  for(const [key,value] of Object.entries(entries))if(!erpMemory.has(key)||(erpMemory.get(key).sequence||0)<(value.sequence||0))erpMemory.set(key,value);
 }
 const storedMappings=db.prepare('SELECT * FROM subcontract_bom_mappings WHERE factory_id=? ORDER BY id').all(factoryId);
 const extMemory=new Map(storedMappings.map(r=>[r.source_key,{targetId:r.target_id,fingerprint:r.target_fingerprint,...JSON.parse(r.evidence_json)}]));
 // Adapt old signatures in memory only; never rewrite confirmed legacy mappings.
 for(const r of storedMappings)if(!r.source_key.startsWith('v2:')){
  const source=JSON.parse(r.source_json);if(!source.model&&!source.specification)continue;
  const key=identityKey(source),existing=extMemory.get(key),value={...extMemory.get(r.source_key),legacy:true};
  if(!existing)extMemory.set(key,value);else if(existing.legacy&&existing.targetId!==value.targetId)extMemory.set(key,{...existing,conflict:true});
 }
 const known=new Map();
 for(const m of extMemory.values())if(m.fingerprint===externalFingerprint(external.find(r=>r.id===m.targetId)||{})){
  if(!known.has(m.targetId))known.set(m.targetId,[]);known.get(m.targetId).push(m);
 }
 const enriched=external.map(row=>{
  const facts=(known.get(row.id)||[]).filter(m=>m.verified===true&&m.reason);
  const packageRecords=facts.filter(m=>m.targetPackage),packages=[...new Set(packageRecords.map(m=>packageFacts(m.targetPackage)))],brands=[...new Set(facts.map(m=>normalizedText(m.targetBrand)).filter(Boolean))];
  return {...row,package:packages.length===1?packageRecords[0].targetPackage:'',brand:brands.length===1?brands[0]:'',factConflict:packages.length>1||brands.length>1};
 });
 const aliasColumns=db.prepare('PRAGMA table_info(material_aliases)').all().map(r=>r.name),aliasCache=new Map();
 const aliases=fields=>{const key=JSON.stringify(fields);if(!aliasCache.has(key))aliasCache.set(key,aliasColumns.includes('material_id')&&aliasColumns.includes('bom_spec')?findAliasHits(fields,db):[]);return aliasCache.get(key);};
 const searchRecord=t=>({id:t.id,material_code:t.code||t.factory_code,material_name:t.name||t.model,spec:t.raw_specification||t.specification||t.model,package:t.package||parseIdentity(t).properties.package||'',manufacturer:t.brand||'',identity:t});
 return {external:enriched,erp,erpMemory,extMemory,known,aliases,externalSearch:prepareMatchMaterials(enriched.map(r=>({...searchRecord(r),identity:externalIdentity(r)}))),erpSearch:prepareMatchMaterials(erp.map(searchRecord)),externalProfiles:new Map(enriched.map(r=>[r.id,parseIdentity(externalIdentity(r))])),erpProfiles:new Map(erp.map(r=>[r.id,parseIdentity(r)]))};
}
function resolved(source,target,domain,evidence={}){
 const targetInput=domain==='external'?{...target,package:evidence.targetPackage||target.package||'',brand:evidence.targetBrand||target.brand||''}:target;
 const result=compareCorrespondence(source,domain==='external'?externalIdentity(targetInput):targetInput);
 if(explicitIncompatibility(target.rawMaterialRemark))result.conflicts.push('候选档案备注明确记载不兼容：'+target.rawMaterialRemark);
 if(target.factConflict)result.conflicts.push('既有封装或品牌核实记录冲突');
 if(domain==='external'&&source.factory_code&&normalizedText(source.factory_code)!==normalizedText(target.factory_code))result.conflicts.push('明确工厂料号不同');
 return {...result,safe:!result.conflicts.length&&!result.missing.length};
}
function matchOne(inputSource,context,domain,choice,legacyKey){
 const source=domain==='erp'?{...inputSource,stock_basis:'库存单位'}:inputSource;
 const key=identityKey(source),targets=domain==='external'?context.external:context.erp;
 const memory=domain==='external'?(context.extMemory.get(key)||context.extMemory.get(legacyKey)):context.erpMemory.get(key);
 const fp=domain==='external'?externalFingerprint:erpFingerprint;
 const materialView=(target,profile)=>({id:target.id,code:target.code||target.factory_code,name:target.name||'',model:target.raw_model??target.model,specification:target.raw_specification??target.specification,package:target.package||profile.properties.package||'',brand:target.brand||'',unit:target.unit});
 const sourceProfile=parseIdentity(source),profiles=domain==='external'?context.externalProfiles:context.erpProfiles;
 const hits=collectMaterialCandidates({materialCode:domain==='external'?source.factory_code:source.bom_code,materialName:source.model,spec:source.model||source.specification,package:source.package,brand:source.brand,quantity:1,identity:source},domain==='external'?context.externalSearch:context.erpSearch,{findAliasHits:domain==='erp'?context.aliases:null,canonical:true,rawSearch:true});
 const exactCode=domain==='external'?source.factory_code:source.bom_code;
 const exact=targets.find(t=>exactCode&&normalizedText(t.code||t.factory_code)===normalizedText(exactCode));
 if(exact)hits.splice(0,hits.length,{id:exact.id,matchReason:'料号精确定位（正确档案范围）'});
 if(memory?.targetId&&!hits.some(h=>h.id===memory.targetId)&&targets.some(t=>t.id===memory.targetId))hits.unshift({id:memory.targetId,matchReason:'已确认历史对应关系'});
 const described=hits.map(hit=>{const target=targets.find(t=>t.id===hit.id);return {target,matchReason:hit.matchReason,comparison:resolved(source,target,domain,{}, {source:sourceProfile,target:profiles.get(target.id)})};});
 const candidates=described.map(({target,comparison,matchReason})=>({searchReason:matchReason,id:target.id,code:target.code||target.factory_code,name:target.name||target.kindHint||'',model:target.raw_model??target.model,specification:target.raw_specification??target.specification,package:target.package||comparison.target.properties.package||'',brand:target.brand||'',unit:target.unit,classification:comparison.conflicts.length?'conflict':comparison.safe?'complete':'incomplete',comparison:{source:comparison.source.properties,target:comparison.target.properties,sourceModel:{field:comparison.source.modelField,value:comparison.source.model},targetModel:{field:comparison.target.modelField,value:comparison.target.model},conflicts:comparison.conflicts,missing:comparison.missing},reason:[...comparison.conflicts,...comparison.missing].join('；')||'关键属性一致'})).sort((a,b)=>({complete:0,incomplete:1,conflict:2}[a.classification]-{complete:0,incomplete:1,conflict:2}[b.classification])).slice(0,30);
 const pending=(status,reason,selection=null)=>({status,reason,targetId:null,code:null,candidates,key,remember:false,...(selection?{selection}: {})});
 if(source.dnp)return pending('dnp','不贴行，不参与需求和分配');
 const manual=choice!==undefined&&choice!==null;
 if(!manual&&memory?.conflict)return pending('multiple','既有映射规范化后存在冲突，请人工核实');
 const id=manual?(domain==='external'?choice.targetId:choice.erpId):memory?.targetId;
 if(manual&&!id)return pending('unmatched','人工保留为待匹配');
 if(id){
  const target=targets.find(t=>t.id===Number(id));if(!target)return {...pending('review','已选物料不存在、停用或不属于当前工厂'),invalid:manual};
  const selection={targetId:target.id,code:target.code||target.factory_code,material:materialView(target,profiles.get(target.id)||parseIdentity(target))};
  if(!manual&&memory.fingerprint!==fp(target))return pending('review','已记忆目标档案已变化，请重新核实',selection);
  const evidence=manual?(domain==='external'?{targetPackage:choice.targetPackage,targetBrand:choice.targetBrand,verified:choice.verified,reason:choice.reason}:{verified:choice.erpVerified,reason:choice.erpReason}):memory;
  if(String(evidence.reason||'').length>1000||String(evidence.targetPackage||'').length>300||String(evidence.targetBrand||'').length>300)return {...pending('review','核实依据或属性内容过长'),invalid:manual};
  const attested=evidence.verified===true&&String(evidence.reason||'').trim();
  const checked=resolved(source,target,domain,attested?evidence:{});
  if(explicitIncompatibility(evidence.reason))checked.conflicts.push('核实依据明确记载电气、封装或器件版本差异，禁止确认');
  if(domain==='external'&&attested&&evidence.targetPackage&&parseIdentity({...target,package:evidence.targetPackage}).issues.length)checked.conflicts.push('封装核实值与原档案冲突');
  if(domain==='external')for(const known of context.known.get(target.id)||[]){
   if((known.targetPackage&&evidence.targetPackage&&packageFacts(known.targetPackage)!==packageFacts(evidence.targetPackage))||(known.targetBrand&&evidence.targetBrand&&normalizedText(known.targetBrand)!==normalizedText(evidence.targetBrand)))checked.conflicts.push('封装或品牌与已有核实记录冲突');
  }
  if(checked.conflicts.length)return {...pending('conflict',checked.conflicts.join('；')+'；不允许替代',selection),invalid:manual};
  if(checked.missing.length&&!attested)return {...pending('review','已选择，待核对：'+checked.missing.join('；'),selection),invalid:manual};
  const differenceError=reviewEvidence(checked,evidence);
  if(differenceError)return {...pending('review','已选择，待核对：'+differenceError,selection),invalid:manual};
  const reason=String(evidence.reason||'关键属性一致').trim();
  return {status:manual?'manual':'remembered',reason,targetId:target.id,code:target.code||target.factory_code,material:materialView(target,checked.target),key,fingerprint:fp(target),evidence:{...evidence,reason,correspondenceVersion:1,reviewedMissing:checked.missing,...(checked.reviewDifferences?.length?{reviewedDifferences:checked.reviewDifferences}:{}),sourceArchive:{model:source.model,specification:source.specification,package:source.package,brand:source.brand},targetArchive:materialView(target,checked.target),sourceFacts:checked.source,targetFacts:checked.target},candidates,remember:manual&&(domain==='external'?choice.remember!==false:choice.rememberErp!==false),normalized:checked.target};
 }
 const viable=described.filter(r=>!r.comparison.conflicts.length),complete=viable.filter(r=>r.comparison.safe);
 // A different, unspecified manufacturer part number is a related search result, not an exact generic-spec candidate.
 const ambiguous=viable.filter(r=>{
  if(r.comparison.safe)return false;
  const {source:a,target:b}=r.comparison;
  const relatedMpnOnly=!a.model&&b.model&&a.properties.voltage&&!b.properties.voltage&&r.comparison.missing.every(v=>/^(型号信息不足|规格附加参数不完整|耐压\(voltage\)缺失)$/.test(v));
  if(relatedMpnOnly)return false;
  // Discovery hits with no positive identity evidence are not substantive alternatives.
  // A same-value capacitor lacking voltage IS ambiguous; a connector whose MPN
  // happened to contain that value is only a search hit, never an auto approval.
  const sameValue=['capacitance','resistance'].some(k=>a.properties[k]&&a.properties[k]===b.properties[k]);
  const sameModel=a.explicitModels?.some(x=>b.explicitModels?.some(y=>x===y||x.replace(/\+(?:T)?$/,'')===y.replace(/\+(?:T)?$/,'')));
  const sameLed=a.kind==='led'&&b.kind==='led'&&a.properties.color&&a.properties.color===b.properties.color;
  return sameValue||sameModel||sameLed;
 });
 const identified=domain==='erp'&&source.bom_code?complete.filter(r=>normalizedText(r.target.code)===normalizedText(source.bom_code)):[];
 const automatic=identified.length===1?identified:complete;
 if(automatic.length===1&&(identified.length===1||!ambiguous.length)){const {target,comparison}=automatic[0];return {status:'auto',reason:identified.length===1?'料号精确匹配，关键属性一致':'唯一完整一致候选，关键属性一致',targetId:target.id,code:target.code||target.factory_code,material:materialView(target,comparison.target),key,fingerprint:fp(target),evidence:{targetPackage:comparison.target.properties.package||'',targetBrand:target.brand||'',verified:false,reason:'唯一候选，关键属性一致'},candidates,remember:false,normalized:comparison.target};}
 if(viable.length>1)return pending('multiple','存在多个可能物料，请核实封装、品牌及关键参数');
 if(viable.length===1){const {target,comparison}=viable[0];return pending('review','已选择，待核对：'+comparison.missing.join('；'),{targetId:target.id,code:target.code||target.factory_code,material:materialView(target,comparison.target)});}
 if(described.length){const {target,comparison}=described[0];return pending('conflict','已找到候选，但存在明确冲突：'+comparison.conflicts.join('；'),{targetId:target.id,code:target.code||target.factory_code,material:materialView(target,comparison.target)});}
 return pending('unmatched','未找到可安全确认的物料');
}
export function dualMatch(source,context,choice,legacyKey){
 const extChoice=choice&&Object.hasOwn(choice,'targetId')?choice:undefined;
 const erpChoice=choice&&Object.hasOwn(choice,'erpId')?choice:undefined;
 return {external:matchOne(source,context,'external',extChoice,legacyKey),erp:matchOne(source,context,'erp',erpChoice),parsed:parseIdentity(source)};
}
export function companyInventory(db,ids){
 const has=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wo_stock_locks'").get();
 if(!has||!ids.length)return {book:{},locked:{},available:{}};
 return loadLockMaps(ids,db);
}
// A provisional selection can be inspected but is never passed to allocation/grouping.
export function selectionInventory(db,factoryId,rows,loadNet){
 const company=companyInventory(db,[...new Set(rows.flatMap(r=>[r.erp?.targetId||r.erp?.selection?.targetId,...(r.erp?.candidates||[]).map(c=>c.id)]).filter(Boolean))]);
 const nets=new Map();
 const decimal=n=>{const sign=n<0n?'-':'';if(n<0n)n=-n;return sign+`${n/1000000n}.${String(n%1000000n).padStart(6,'0')}`.replace(/\.?0+$/,'');};
 const netFor=id=>{if(!nets.has(id)){const target=db.prepare('SELECT quantity_units FROM subcontract_materials WHERE factory_id=? AND id=?').get(factoryId,id);nets.set(id,target?BigInt(loadNet?loadNet(id,target.quantity_units):target.quantity_units):null);}return nets.get(id);};
 for(const row of rows){
  for(const candidate of row.external?.candidates||[]){const net=netFor(candidate.id);candidate.referenceCurrent=net===null?null:decimal(net);}
  for(const candidate of row.erp?.candidates||[])candidate.companyAvailable=company.available[candidate.id]??null;
  const eid=row.erp?.targetId||row.erp?.selection?.targetId;
  row.companyBook=company.book[eid]??null;row.companyLocked=company.locked[eid]??null;row.companyAvailable=company.available[eid]??null;
  const mid=!row.external?.targetId&&row.external?.selection?.targetId;
  if(mid){const net=netFor(mid);
   row.selectedReferenceCurrent=net===null?null:decimal(net);row.selectedReferenceAvailable=net===null?null:decimal(net>0n?net:0n);
  }
 }
}
export function persistErpMemories(db,order,rows,operator){
 const memories=rows.filter(r=>r.erp?.targetId&&r.erp.remember);if(!memories.length)return;
 const refs=JSON.parse(order.external_refs_json||'{}'),entries={...refs.bomMatchMemoryV2?.entries};
 for(const row of memories){
  const m=row.erp;const entry={targetId:m.targetId,fingerprint:m.fingerprint,...m.evidence,confirmedBy:operator,confirmedAt:new Date().toISOString()};
  const audit=db.prepare('INSERT INTO subcontract_audit_logs(factory_id,action,before_json,after_json,operator_id) VALUES(?,?,?,?,?)').run(order.factory_id,'reference_erp_mapping_confirm',null,JSON.stringify({orderId:order.id,key:m.key,...entry}),operator);
  entries[m.key]={...entry,sequence:Number(audit.lastInsertRowid)};
 }
 refs.bomMatchMemoryV2={version:2,entries};
 db.prepare('UPDATE subcontract_reference_orders SET external_refs_json=? WHERE id=?').run(JSON.stringify(refs),order.id);
}
