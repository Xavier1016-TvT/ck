import {isDualWarehouseFactory,warehouseOf} from '../../../web/src/utils/subcontractWarehouses.js';
import { activeBaselineMaterials, customerBaselineMaterials } from '../utils/subcontractActiveBaseline.js';
import {createHash} from 'node:crypto';
import {matchMaterialLine} from './materialMatchCore.js';
import {previewBomMatch} from './bomMatchService.js';
import {loadLockMaps} from './lockService.js';
import {comparisonAvailable} from '../db/subcontractComparisonSchema.js';
import {referenceAvailable} from '../db/subcontractReferenceSchema.js';
import {AppError} from '../utils/AppError.js';
export const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const norm=v=>String(v??'').normalize('NFKC').toUpperCase().replace(/[μµ]/g,'U').replace(/\s+/g,'');
const textKey=v=>norm(v).replace(/[-/\\_]/g,'');
const unit=v=>/^(PCS?|个|只|颗)$/i.test(String(v))?'PCS':norm(v);
export const sourceKey=r=>'comparison:1:'+hash(['factory_code','bom_code','model','specification','package','brand','unit','stock_basis'].map(k=>norm(r[k])))+(r.matchWarehouse==='aibot'?':aibot':'');
const codeOf=r=>r.code||r.factory_code;
export const fingerprint=r=>hash([r.id,r.factory_id,codeOf(r),r.name,r.model,r.specification,r.package,r.brand,r.unit,r.status,r.correction_revision,r.stock_basis]);

// Retained for historical regression only; the shared matching path below does not call these checks.
// Small, explicit fact checks, not a model/category inference engine. Uninterpreted
// descriptions remain in the original archive and are never converted to MPNs.
function facts(raw){
 const values={},uncertain=[];const put=(k,v)=>{if(values[k]&&values[k]!==v)uncertain.push(k+'包含不同明确值');else values[k]=v;};
 const scale=(v,p)=>{const [a,b='']=v.split('.');return b.length<=p?String(BigInt(a+b)*10n**BigInt(p-b.length)):null;};
 const texts=[raw.model,raw.specification].filter(Boolean).map(String);
 for(const original of texts){
  // Explicit MPN fields are not electrical descriptions. Strip long mixed-code
  // tokens for fact reading only; never use their remainder as a model.
  let s=original.normalize('NFKC').replace(/[μµ]/g,'u').replace(/(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9]*\d[A-Za-z0-9]*(?:[._+-][A-Za-z0-9]+)*/g,t=>t.length>=6?' ':t);
  s=s.replace(/(?<![A-Za-z0-9])(\d+)\s*\/\s*(\d+)\s*W\b/gi,(_t,a,b)=>{const n=BigInt(a)*1000000n,d=BigInt(b);if(!d||n%d)uncertain.push('功率数值无法精确核对');else put('功率',String(n/d));return ' ';});
  for(const m of s.matchAll(/(?<![A-Za-z0-9])(\d+(?:\.\d+)?)\s*(pF|nF|uF|mF|kV|mV|V|mW|W|mOhm|kOhm|Ohm|mR|kΩ|MΩ|Ω|[kKRr])(?=$|[^A-Za-z0-9])/gi)){
   const u=m[2],lower=u.toLowerCase(),key=/f$/i.test(u)?'容量':/v$/i.test(u)?'耐压':/w$/i.test(u)?'功率':'阻值';
   const p=(u==='mR'||u==='mΩ'||u==='mOhm'?3:({pf:3,nf:6,uf:9,mf:12,kv:9,mv:3,v:6,mw:3,w:6,k:9,r:6,'kohm':9,'ohm':6,'kω':9,'ω':6}[lower])??(u==='MΩ'?12:6));
   const v=scale(m[1],p);if(v)put(key,v);
  }
  for(const m of s.matchAll(/(\d+(?:\.\d+)?)\s*%/g))put('精度',scale(m[1],6));
  for(const m of s.matchAll(/\b(X7R|X5R|C0G|NP0|Y5V)\b/gi))put('介质',m[1].toUpperCase().replace('NP0','C0G'));
 }
 const packageText=String(raw.package||'');const combined=packageText||texts.join(' ');
 const passive=combined.match(/(?<![A-Za-z0-9])(?:[RC]_?)?(0201|0402|0603|0805|1206|1210|1812|2010|2512|1225)(?:_(\d{4})Metric)?(?:_Short_?Pads)?(?![A-Za-z0-9])/i);
 if(passive){values['封装']=passive[1];if(passive[2]&&({'0201':'0603','0402':'1005','0603':'1608','0805':'2012','1206':'3216'}[passive[1]]!==passive[2]))uncertain.push('英制/公制封装尺寸矛盾');}
 if(/Metric/i.test(packageText)&&!passive?.[2])uncertain.push('公制封装待核对');
 const pins=combined.match(/(?:^|[^A-Za-z0-9])(?:QFN|DFN|TDFN|LQFP|TQFP|SOT|SOIC|SOP)[-_ ]?(\d+)(?!\d)/i)||combined.match(/(\d+)[-_ ]WQFN/i);
 if(pins)values['引脚数']=pins[1];
 const family=combined.match(/(?:^|[^A-Za-z0-9])(QFN|DFN|TDFN|LQFP|TQFP|SOT|SOIC|SOP)[-_ ]?\d/i);if(family)values['封装系列']=family[1].toUpperCase().replace(/^TDFN$/,'DFN');
 for(const m of packageText.matchAll(/(?:^|[_-])(EP|L|W|P)(\d+(?:\.\d+)?)(?=[_-]|$)/gi))put('封装尺寸'+m[1].toUpperCase(),scale(m[2],6));
 if(/^R_?\d/i.test(packageText)&&values['容量']||/^C_?\d/i.test(packageText)&&values['阻值'])uncertain.push('阻容封装前缀与明确数值矛盾');
 if(raw.brand)values['品牌']=norm(raw.brand);
 if(raw.unit)values['单位']=unit(raw.unit);
 return {values,uncertain};
}
export function checkCorrespondence(source,target){
 const a=facts(source),b=facts(target),conflicts=[...a.uncertain,...b.uncertain],missing=[];
 if(a.values['封装']&&b.values['封装系列']||b.values['封装']&&a.values['封装系列'])conflicts.push('片式尺寸封装与芯片引脚封装明确不同');
 if(a.values['容量']&&b.values['阻值']||a.values['阻值']&&b.values['容量'])conflicts.push('明确容量与阻值属于不同物料类型');
 if(source.stock_basis&&target.stock_basis&&norm(source.stock_basis)!==norm(target.stock_basis))conflicts.push('库存口径明确不同');
 for(const k of new Set([...Object.keys(a.values),...Object.keys(b.values)])){
  if(a.values[k]&&b.values[k]&&a.values[k]!==b.values[k])conflicts.push(`${k}明确不同：BOM ${a.values[k]} / 档案 ${b.values[k]}`);
  else if(!a.values[k]||!b.values[k])missing.push(k+'未完整提供');
 }
 // Compare only whole declared model fields. Category words and mixed prose are
 // not models. Unknown order/packaging suffixes are reviewable, never auto-equivalent.
 const mpn=v=>{const s=norm(v);return /^[A-Z][A-Z0-9._+-]*\d[A-Z0-9._+-]*$/.test(s)&&!facts({model:s}).values['容量']&&!facts({model:s}).values['阻值']&&!facts({model:s}).values['耐压']?s:'';};
 const identifiers=r=>[...new Set([r.model,r.specification,r.explicitModel].filter(Boolean).flatMap(s=>String(s).normalize('NFKC').match(/(?<![A-Za-z0-9.])[A-Za-z][A-Za-z0-9]*(?:[._+-][A-Za-z0-9]+)*\+?/g)||[]).map(norm).filter(s=>s.length>=6&&mpn(s)&&!Object.keys(facts({package:s}).values).length))];
 const left=identifiers(source),right=identifiers(target);
 if(left.length&&right.length&&!left.some(x=>right.includes(x))){if(left.some(x=>right.some(y=>x.startsWith(y)||y.startsWith(x))))missing.push('档案标识后缀不同，需核对原始资料');else conflicts.push(`明确器件标识不同：${left.join(' / ')}；档案 ${right.join(' / ')}`);}
 const equalDescription=[target.model,target.specification].some(t=>t&&[source.model,source.specification].some(s=>s&&textKey(s)===textKey(t)));
 const sameValue=['容量','阻值'].some(k=>a.values[k]&&a.values[k]===b.values[k]);
 const packageKnown=a.values['封装']&&a.values['封装']===b.values['封装']||a.values['引脚数']&&a.values['引脚数']===b.values['引脚数'];
 if(!equalDescription&&!sameValue)missing.push('原始描述需人工核对');
 if(!packageKnown)missing.push('封装需核对');
 const safe=!conflicts.length&&!missing.length&&equalDescription;
 return {conflicts:[...new Set(conflicts)],missing:[...new Set(missing)],safe,sourceFacts:a.values,targetFacts:b.values};
}
export function matchContext(db,factoryId,stocks,{includeAibot=false}={}){
 if(!comparisonAvailable(db))throw new AppError('库存对照台尚未独立升级；不会自动迁移',409);
 if(db.prepare('SELECT 1 FROM subcontract_valid_allocations LIMIT 1').get())throw new AppError('存在旧有效占用，禁止新旧流程混用',409);
 const dual=isDualWarehouseFactory(db.prepare("SELECT name FROM subcontract_factories WHERE id=?").get(factoryId)?.name);
 const active=activeBaselineMaterials(db,stocks);
 const customer=customerBaselineMaterials(db,factoryId,active);
 const external=(includeAibot?[...customer,...active.filter(row=>warehouseOf(row)==='aibot'&&!customer.includes(row))]:customer).map(s=>({...s,warehouse:dual?warehouseOf(s):null,code:s.factory_code,name:'',package:'',brand:'',stock_basis:s.stock_basis||'库存单位',rawArchive:s.last_raw?JSON.parse(s.last_raw):null}));
 const erp=db.prepare('SELECT * FROM materials WHERE status=1 ORDER BY id').all().map(s=>({id:s.id,code:s.material_code,name:s.material_name,model:s.mpn||'',explicitModel:s.mpn||'',specification:s.spec||'',package:s.package||'',brand:s.manufacturer||'',unit:s.unit,status:s.status,correction_revision:s.correction_revision||0}));
 const memory=new Map(db.prepare('SELECT * FROM subcontract_comparison_mappings WHERE factory_id=?').all(factoryId).map(m=>[m.source_key,m]));
 const aliasAvailable=db.prepare('PRAGMA table_info(material_aliases)').all().some(c=>c.name==='material_id');
 const suppressed=new Set();
 for(const record of db.prepare("SELECT after_json FROM subcontract_audit_logs WHERE factory_id=? AND action='issue_match_preference' ORDER BY id").all(factoryId)){
  const {key,domain,cleared}=JSON.parse(record.after_json);
  if(cleared)suppressed.add(key+':'+domain);else suppressed.delete(key+':'+domain);
 }
 return {db,factoryId,external,erp,memory,aliasAvailable,suppressed};
}
function capacitorValues(value){
 return [...String(value||'').normalize('NFKC').toLowerCase().replace(/[μµ]/g,'u').matchAll(/(\d+(?:\.\d+)?)\s*([pnu])f/g)].map(([,n,u])=>Number(n)*({p:1,n:1000,u:1000000}[u]));
}
function conflictingCapacitance(raw,target){
 const source=capacitorValues(raw.spec),candidate=capacitorValues([target.specification,target.model].join(' '));
 return source.length>0&&candidate.length>0&&!source.some(a=>candidate.some(b=>Math.abs(a-b)<=Math.max(a,b)*1e-10));
}
function conflictingResistance(raw,target){
 const read=value=>[...String(value||'').normalize('NFKC').toUpperCase()
  .matchAll(/(?:^|[^A-Z0-9.])(\d+(?:\.\d+)?)\s*(KΩ|MΩ|Ω|OHM|R|K|M)(?=$|[^A-Z0-9])/g)]
  .map(([,n,unit])=>Number(n)*(unit.startsWith('K')?1000:unit.startsWith('M')?1000000:1));
 const a=read(raw.spec),b=read(target.specification||target.model);
 return a.length===1&&b.length===1&&a[0]!==b[0];
}
function conflictingPackage(source,target){
 const size=value=>String(value||'').normalize('NFKC').toUpperCase().match(/(?:^|[^0-9])(01005|0201|0402|0603|0805|1206|1210|1812|2010|2512)(?![0-9])/g)?.map(v=>v.replace(/^[^0-9]/,''))||[];
 const a=size(source.package),b=size(target.package||target.model);
 return a.length===1&&b.length===1&&a[0]!==b[0];
}
function one(source,c,domain,choice){
 const external=domain==='external',targets=external&&source.matchWarehouse==='aibot'?c.external.filter(t=>t.warehouse==='aibot'):c[domain],key=sourceKey(source),idField=external?'targetId':'erpId';
 let memory=c.memory.get(key);
 if(!memory&&external&&source.erpMaterialId){const pairs=[...c.memory.values()].filter(m=>m.erp_material_id===source.erpMaterialId&&m.external_material_id);if(new Set(pairs.map(m=>m.external_material_id)).size===1){const company=c.erp.find(t=>t.id===source.erpMaterialId);if(company&&pairs[0].erp_fingerprint===fingerprint(company))memory=pairs[0];}}
 const raw={materialCode:external?(source.factory_code||source.bom_code):source.bom_code,materialName:'',spec:source.model||source.specification,package:source.package,brand:source.brand,quantity:1};
 const records=targets.map(t=>({id:t.id,material_code:t.code,material_name:t.name||t.model,spec:t.specification||t.model,package:t.package,manufacturer:t.brand}));
 const result=external?matchMaterialLine(raw,records,0,{skipDnp:true}):previewBomMatch({items:[raw]},c.db).lines[0];
 const rememberedId=memory?.[external?'external_material_id':'erp_material_id'],rememberedFp=memory?.[external?'external_fingerprint':'erp_fingerprint'];
 const explicit=choice&&Object.hasOwn(choice,idField),codeHit=String(result.matchReason||'').startsWith('料号');
 const id=explicit?choice[idField]:c.suppressed?.has(key+':'+domain)?null:codeHit?result.selectedMaterialId:(targets.some(t=>t.id===rememberedId)?rememberedId:result.selectedMaterialId);
 const selected=targets.find(t=>t.id===Number(id)&&(explicit||(!conflictingCapacitance(raw,t)&&!conflictingResistance(raw,t)&&!conflictingPackage(source,t)))),changed=!explicit&&!codeHit&&selected&&Number(rememberedId)===selected.id&&rememberedFp!==fingerprint(selected);
 const candidates=(result.candidates||[]).map(m=>targets.find(t=>t.id===m.id&&!conflictingCapacitance(raw,t)&&!conflictingResistance(raw,t)&&!conflictingPackage(source,t))).filter(Boolean);
 if(selected&&!candidates.some(t=>t.id===selected.id))candidates.unshift(selected);
 const staleSaved=explicit&&selected&&choice?.saved===true&&choice[external?'targetFingerprint':'erpFingerprint']!==fingerprint(selected);
 const base={key,mappingRevision:memory?.revision||0,candidates,targetId:null,selection:selected?{targetId:selected.id,code:selected.code,material:selected}:null,remember:false,status:source.dnp?'dnp':selected?(changed||staleSaved)?'review':explicit?'manual':rememberedId&&!codeHit?'remembered':'auto':candidates.length?'multiple':'unmatched',reason:explicit&&id==null?'已清空对应':!selected&&id?'自动对应被拦截或档案不在可用范围':source.dnp?'NC/DNP，不计需求':(changed||staleSaved)?'物料档案已变化，请改选确认':explicit?'手动对料':rememberedId&&!codeHit?'已确认对应':result.matchReason};
 if(source.dnp||!selected)return base;
 return {...base,targetId:(changed||staleSaved)?null:selected.id,code:selected.code,material:selected,fingerprint:fingerprint(selected),remember:explicit&&!changed&&!staleSaved,evidence:{sourceArchive:source,targetArchive:selected,basis:'按原匹配界面建立对应关系，不代表工程替代审批',verified:explicit},normalized:{kind:'',model:selected.model,extra:selected.specification,properties:{},brand:selected.brand,unit:selected.unit,stockBasis:selected.stock_basis||'库存单位'}};
}
export function dualMatch(source,c,choice){return {external:one(source,c,'external',choice),erp:one(source,c,'erp',choice),parsed:{raw:true}};}
export function selectionInventory(db,factoryId,rows,loadNet){
 const ids=[...new Set(rows.flatMap(r=>[r.erp.targetId||r.erp.selection?.targetId,...r.erp.candidates.map(c=>c.id)]).filter(Boolean))];const company=ids.length?loadLockMaps(ids,db):{book:{},locked:{},available:{}};
 const cached=new Map(),decimal=n=>{const neg=n<0n;if(neg)n=-n;return (neg?'-':'')+`${n/1000000n}.${String(n%1000000n).padStart(6,'0')}`.replace(/\.?0+$/,'');};
 const net=id=>{if(!cached.has(id)){const r=db.prepare('SELECT quantity_units FROM subcontract_materials WHERE factory_id=? AND id=?').get(factoryId,id);cached.set(id,r?BigInt(loadNet(id,r.quantity_units)):null);}return cached.get(id);};
 for(const row of rows){for(const t of row.external.candidates){const v=net(t.id);t.referenceCurrent=v===null?null:decimal(v);}for(const t of row.erp.candidates)t.companyAvailable=company.available[t.id]??0;
  const e=row.external.targetId||row.external.selection?.targetId,n=e?net(e):null;if(!row.external.targetId&&n!==null){row.selectedReferenceCurrent=decimal(n);row.selectedReferenceAvailable=decimal(n>0n?n:0n);}
  const mid=row.erp.targetId||row.erp.selection?.targetId;row.companyAvailable=mid?company.available[mid]??0:null;row.companyBook=mid?company.book[mid]??0:null;row.companyLocked=mid?company.locked[mid]??0:null;
 }
}
export function saveRows(db,factoryId,rows,operator){
 const decisionsByKey=new Map();for(const row of rows){const key=sourceKey(row),before=decisionsByKey.get(key)||{};for(const d of ['external','erp'])if(row[d].remember){if(before[d]&&before[d]!==row[d].targetId)throw new AppError('同一BOM身份选择了不同对应物料，请统一核对',409);before[d]=row[d].targetId;}decisionsByKey.set(key,before);}
 for(const row of rows){const ext=row.external,erp=row.erp;if(!ext.remember&&!erp.remember)continue;
  const key=sourceKey(row),old=db.prepare('SELECT * FROM subcontract_comparison_mappings WHERE factory_id=? AND source_key=?').get(factoryId,key),decisions=JSON.parse(old?.decision_json||'{}');
  if(ext.remember)decisions.external=ext.evidence;if(erp.remember)decisions.erp=erp.evidence;
  const externalId=ext.remember?ext.targetId:old?.external_material_id??null,erpId=erp.remember?erp.targetId:old?.erp_material_id??null;
  db.prepare(`INSERT INTO subcontract_comparison_mappings(factory_id,source_key,source_json,external_material_id,erp_material_id,external_fingerprint,erp_fingerprint,decision_json,confirmed_by) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(factory_id,source_key) DO UPDATE SET source_json=excluded.source_json,external_material_id=excluded.external_material_id,erp_material_id=excluded.erp_material_id,external_fingerprint=excluded.external_fingerprint,erp_fingerprint=excluded.erp_fingerprint,decision_json=excluded.decision_json,confirmed_by=excluded.confirmed_by,revision=subcontract_comparison_mappings.revision+1,updated_at=datetime('now','localtime')`).run(factoryId,key,JSON.stringify({model:row.model,specification:row.specification,package:row.package,brand:row.brand,unit:row.unit}),externalId,erpId,ext.remember?ext.fingerprint:old?.external_fingerprint??null,erp.remember?erp.fingerprint:old?.erp_fingerprint??null,JSON.stringify(decisions),operator);
  db.prepare('INSERT INTO subcontract_audit_logs(factory_id,action,before_json,after_json,operator_id) VALUES(?,?,?,?,?)').run(factoryId,'comparison_mapping_confirm',old?JSON.stringify(old):null,JSON.stringify({key,externalId,erpId,decisions}),operator);
 }
}
export const correspondenceToken=rows=>hash(rows.map(r=>[sourceKey(r),r.external.mappingRevision,r.external.fingerprint||null,r.external.status,r.erp.mappingRevision,r.erp.fingerprint||null,r.erp.status]));
export const engine={storeChoice(db,fid,row,choice){const stocks=db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=?').all(fid),c=matchContext(db,fid,stocks),matched=dualMatch(row,c,choice),saved={...choice,saved:true};if(Object.hasOwn(choice,'targetId'))saved.targetFingerprint=matched.external.fingerprint||null;if(Object.hasOwn(choice,'erpId'))saved.erpFingerprint=matched.erp.fingerprint||null;return saved;},matchContext,dualMatch,selectionInventory,sourceKey,correspondenceToken,
 validateOutbound(db,fid,outbound){const named=db.prepare('SELECT id,name FROM subcontract_factories WHERE name=? COLLATE NOCASE').get(String(outbound.department||'').trim());if(named&&named.id!==fid)throw new AppError('正式单据标注的外协厂为'+named.name+'，与当前工厂不同，禁止直接关联',409);},
 validateDraft(db,p,body){if(!referenceAvailable(db)||db.prepare('SELECT 1 FROM subcontract_valid_allocations LIMIT 1').get())throw new AppError('参考流水结构不完整或存在旧占用，禁止回退及混用',409);if(!body.matches||!Object.keys(body.matches).length)return;const stocks=db.prepare('SELECT * FROM subcontract_materials WHERE factory_id=?').all(p.f.id).map(r=>({...r,stock_basis:'库存单位'}));const c=matchContext(db,p.f.id,stocks),rows=p.rows.map(r=>({...r,...dualMatch(r,c,body.matches[r.source_row])}));if(body.correspondenceToken!==correspondenceToken(rows))throw new AppError('对应档案或核对状态已变化，请重新预览核对',409);},
 sourceFacts:r=>({model:r.model,specification:r.specification,package:r.package}),saveMatchMemory:(db,p,operator)=>saveRows(db,p.o.factory_id,p.rows,operator),allowUnmatched:true,bomQuantity:true,referenceOnly:true,historyOnly:true,parserVersion:'comparison-1'};
