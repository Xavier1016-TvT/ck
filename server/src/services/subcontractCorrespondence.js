// Correspondence checks consume explicit facts, never treat parser residue as an MPN.
// Raw archives remain intact for search, display, review evidence and fingerprints.
import {parseIdentity,compareIdentity,normalizedText} from '../utils/subcontractBomIdentity.js';

export function correspondenceProfile(raw){
 const tokenPattern=/(?<![A-Za-z0-9.])[A-Za-z][A-Za-z0-9]*(?:[._+-][A-Za-z0-9]+)*\+?/g;
 const isModel=t=>{
  if(t.length<5||!/[A-Z]/.test(t)||!/[0-9]/.test(t))return false;
  const p=parseIdentity({model:t});
  const entireFact=p.recognized.some(f=>normalizedText(f)===normalizedText(t));
  return !entireFact && !/^(?:SMD|QFN|DFN|TDFN|SOT|SOP|SOIC|LQFP|TQFP|LED)[-_]?\d/i.test(t);
 };
 const texts=[String(raw.model||''),String(raw.specification||'')];
 const models=[...new Set(texts.flatMap(s=>[...s.matchAll(tokenPattern)].map(m=>m[0].toUpperCase())).filter(isModel))];
 // Do not read an MPN's embedded digits/suffix as a resistance, voltage or rating.
 const strip=s=>String(s||'').replace(tokenPattern,t=>isModel(t.toUpperCase())?' ':t);
 const parsed=parseIdentity({...raw,model:strip(raw.model),specification:strip(raw.specification)});
 // Explicit passive footprint grammar: R/C + four-digit body code. No arbitrary
 // letter stripping, substring matching, or Metric/Imperial conversion is involved.
 const bodyCode=String(raw.package||'').trim().match(/^[RC]_?(\d{4})$/i);
 if(bodyCode&&parsed.properties.package)parsed.properties.package=bodyCode[1];
 const residual=[parsed.model,parsed.extra].filter(Boolean);
 const uncertain=[...parsed.uncertain];
 if(models.length>1)uncertain.push('档案含多个可能型号，请核对原始描述');
 if(residual.length)uncertain.push('型号/规格含类别、用途或混合描述，请核对原始档案');
 return {...parsed,explicitModels:models,model:models.length===1?models[0]:'',modelField:raw.modelOrigin||'原始档案明确型号',extra:'',uncertain};
}

export function compareCorrespondence(source,target){
 const a=correspondenceProfile(source),b=correspondenceProfile(target),result=compareIdentity(source,target,{source:a,target:b});
 if(a.explicitModels.length&&b.explicitModels.length&&(a.explicitModels.length>1||b.explicitModels.length>1)&&!a.explicitModels.some(x=>b.explicitModels.some(y=>x===y||x.replace(/\+(?:T)?$/,'')===y.replace(/\+(?:T)?$/,'')))){
  result.conflicts.push(`明确型号列表不相符：${a.explicitModels.join(' / ')}；候选 ${b.explicitModels.join(' / ')}`);result.safe=false;
 }
 return result;
}

export function reviewEvidence(checked,evidence){
 const reason=String(evidence.reason||'').trim();
 if(!checked.missing.length)return '';
 // Keep one concise source of evidence; store the actual per-field differences separately.
 // A checkbox or generic acknowledgement alone is not evidence.
 if(reason.length<6||/^(?:已核对同一物料|同一物料|确认|已核实|测试)+[。！!]?$/u.test(reason)||!/(?:档案|资料|图纸|标签|手册|规格书|订货说明|实物|厂家|原厂|核对.*(?:参数|精度|尺寸|封装|型号|品牌|烧录))/.test(reason))return '请填写简短的核对依据（如已查阅的档案、标签或图纸及核对结论）';
 return '';
}
