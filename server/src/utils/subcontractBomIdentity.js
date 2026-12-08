// Conservative identity parsing. Values use integer SI subunits, never floating-point equality.
import {createHash} from 'node:crypto';
export const normalizedText=v=>String(v??'').normalize('NFKC').replace(/[μµ]/g,'u').trim().toUpperCase().replace(/\s+/g,'');
export const normalizedUnit=v=>/^(PCS?|PIECES?|个|只|颗)$/i.test(String(v??'').trim())?'PCS':normalizedText(v);
export const explicitIncompatibility=v=>/(?:电气|封装|器件版本|芯片版本)(?:参数|特性)?(?:不同|不一致|不兼容|有差异)|不同(?:器件|芯片)版本|(?<!不|非|没)(?:代表|表示|属于|为|存在|有)(?:实际)?(?:电气|封装|器件版本|芯片版本)(?:参数)?差异/.test(String(v||''));
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function scaled(raw,power){const [a,b='']=String(raw).split('.');const n=BigInt((a||'0')+b);const e=power-b.length;if(e<0)return null;return String(n*10n**BigInt(e));}
function fraction(a,b){let n=BigInt(a),d=BigInt(b);if(!d)return null;let x=n,y=d;while(y){[x,y]=[y,x%y];}return `${n/x}/${d/x}`;}
const packagePattern=/(?<![A-Za-z0-9])(?:(?:SMD|[RC])_?)?(?:\d{4}Metric|(?:0201|0402|0603|0805|1206|1210|1812|2010|2512)(?:_\d{4}Metric|Imperial)?)(?![A-Za-z0-9])|(?<![A-Za-z0-9])(?:SOT|SOIC|SSOP|TSSOP|MSOP|SOP|LQFP|TQFP|QFP|QFN|DFN|BGA)[-_ ]?\d+(?:[-xX]\d+)*(?![A-Za-z0-9])/gi;
const metricPackages={'0603':'0201','1005':'0402','1608':'0603','2012':'0805','3216':'1206','3225':'1210','4532':'1812','5025':'2010','6432':'2512'};
function packageKey(p,issues){
 const token=p.toUpperCase().replace(/^(?:SMD|[RC])_?(?=\d)/,'');
 const pair=token.match(/^(\d{4})_(\d{4})METRIC$/);
 if(pair){if(metricPackages[pair[2]]!==pair[1])issues.push('英制与公制封装尺寸矛盾');return pair[1];}
 const metric=token.match(/^(\d{4})METRIC$/);if(metric)return metricPackages[metric[1]]||`METRIC:${metric[1]}`;
 return token.replace(/IMPERIAL$/,'').replace(/[-_ ]/g,'');
}
function orderingSuffix(model){
 const m=String(model).match(/^([A-Z][A-Z0-9._-]*\d[A-Z0-9._-]*)(\+(?:T)?)?$/);
 return m?{base:m[1],suffix:m[2]||''}:null;
}
const ledCategory=/发光二极管|发光管|LED灯|\bLED\b/i;
function ledColor(text){
 const s=String(text).normalize('NFKC').toUpperCase();
 return [['BLUE',/蓝色?|(?<![A-Z0-9])(?:LED[-_ ]?)?(?:BLUE|B)(?![A-Z0-9])/],['RED',/红色?|(?<![A-Z0-9])(?:LED[-_ ]?)?(?:RED|R)(?![A-Z0-9])/],['GREEN',/绿色?|(?<![A-Z0-9])(?:LED[-_ ]?)?(?:GREEN|G)(?![A-Z0-9])/],['WHITE',/白色?|(?<![A-Z0-9])(?:LED[-_ ]?)?WHITE(?![A-Z0-9])/]].filter(([,re])=>re.test(s)).map(([color])=>color);
}
export function parseIdentity(raw={}){
 const properties={},issues=[],recognized=[],uncertain=[];let packageKnown=false;
 const texts=[String(raw.model??''),String(raw.specification??'')];
 // Some factory sheets put an IC category/programming instruction in model and the MPN in specification.
 // Only move a single explicit MPN out of this narrowly identified category field; never discard the instruction.
 let modelField=raw.modelOrigin||'model';
 if(/^(?:IC|芯片|集成电路)(?:\s|$)/i.test(texts[0].trim())&&/^[A-Z][A-Z0-9._+-]*\d[A-Z0-9._+-]*$/i.test(texts[1].trim())){
  if(!/^(?:IC|芯片|集成电路)$/i.test(texts[0].trim()))uncertain.push(`外协用途/烧录要求需核实：${texts[0].trim()}`);
  texts[0]=texts[1];texts[1]='';modelField='specification';
 }
 const hint=String(raw.kindHint??'');let kind=/电容|capacitor|\bcap\b/i.test(texts.join(' ')+' '+hint)||/^C$/i.test(texts[0].trim())?'capacitor':/电阻|resistor|\bres\b/i.test(texts.join(' ')+' '+hint)||/^R$/i.test(texts[0].trim())?'resistor':/^(?:IC\b|MOS\b|芯片|集成电路)/i.test(String(raw.model??'').trim())||/\bsemiconductor\b/i.test(hint)?'semiconductor':'';
 const isLed=ledCategory.test(texts.join(' ')+' '+hint+' '+(raw.name||''))||/^LED(?:BLUE|RED|GREEN|WHITE|[BRG])$/i.test(normalizedText(texts[0]));
 if(isLed)kind='led';
 const assign=(key,value,token)=>{if(value==null)return;if(properties[key]&&properties[key]!==value)issues.push(`${key}存在多个不同值`);properties[key]=value;if(token)recognized.push(token);};
 if(isLed)for(const color of ledColor(texts.join(' ')))assign('color',color);
 const clean=text=>{
  let s=String(text).normalize('NFKC').replace(/[μµ]/g,'u').replace(/Ω/g,'Ω');
  s=s.replace(packagePattern,token=>{packageKnown=true;assign('package',packageKey(token,issues),token);return ' ';});
  if(isLed){
   s=s.replace(/发光二极管|发光管|LED灯|(?<![A-Za-z0-9])LED(?=[\s_-]|$)/gi,' ')
    .replace(/(?<![A-Za-z0-9])LED[-_ ]?(?:BLUE|RED|GREEN|WHITE|[BRG])(?![A-Za-z0-9])/gi,' ')
    .replace(/蓝色?|红色?|绿色?|白色?|(?<![A-Za-z0-9])(?:BLUE|RED|GREEN|WHITE)(?![A-Za-z0-9])/gi,' ');
   s=s.replace(/(?<![A-Za-z0-9])(\d+(?:\.\d+)?)\s*(mA|A)(?![A-Za-z0-9])/gi,(token,v,u)=>{assign('current',scaled(v,u.toLowerCase()==='ma'?3:6),token);return ' ';});
  }
  s=s.replace(/(?<![A-Za-z0-9])([0-9]+(?:\.[0-9]+)?)\s*(pF|nF|uF|mF|F)(?![A-Za-z0-9])/gi,(token,value,unit)=>{kind=kind||'capacitor';assign('capacitance',scaled(value,{pf:3,nf:6,uf:9,mf:12,f:15}[unit.toLowerCase()]),token);return ' ';});
  s=s.replace(/(?<![A-Za-z0-9])([0-9]*)([pnu])([0-9]+)(?:F)?(?![A-Za-z0-9])/gi,(token,a,u,b)=>{if(kind==='resistor')return token;kind=kind||'capacitor';assign('capacitance',scaled(`${a||'0'}.${b}`,{p:3,n:6,u:9}[u.toLowerCase()]),token);return ' ';});
  s=s.replace(/(?<![A-Za-z0-9])([0-9]+(?:\.[0-9]+)?)([pnu])(?![A-Za-z0-9])/gi,(token,v,u)=>{if(kind==='resistor')return token;kind=kind||'capacitor';assign('capacitance',scaled(v,{p:3,n:6,u:9}[u.toLowerCase()]),token);return ' ';});
  s=s.replace(/(?<![A-Za-z0-9])([0-9]+(?:\.[0-9]+)?)\s*(kV|mV|V)(?![A-Za-z0-9])/gi,(token,v,u)=>{assign('voltage',scaled(v,{kv:9,mv:3,v:6}[u.toLowerCase()]),token);return ' ';});
  s=s.replace(/(?<![A-Za-z0-9])([0-9]+)\s*\/\s*([0-9]+)\s*[wW](?![A-Za-z0-9])/g,(token,a,b)=>{assign('power',fraction(a,b),token);return ' ';});
  s=s.replace(/(?<![A-Za-z0-9])([0-9]+(?:\.[0-9]+)?)\s*[wW](?![A-Za-z0-9])/g,(token,v)=>{const p=scaled(v,9);assign('power',p?fraction(p,'1000000000'):null,token);return ' ';});
  s=s.replace(/([0-9]+(?:\.[0-9]+)?)\s*%/g,(token,v)=>{assign('tolerance',scaled(v,6),token);return ' ';});
  s=s.replace(/\b(X7R|X5R|C0G|NP0|Y5V)\b/gi,(token)=>{assign('dielectric',token.toUpperCase()==='NP0'?'C0G':token.toUpperCase(),token);return ' ';});
  s=s.replace(/(?<![A-Za-z0-9])([0-9]+(?:\.[0-9]+)?)\s*(megohms?|kohms?|ohms?|欧姆|欧)(?![A-Za-z0-9])/gi,(token,v,u)=>{if(kind==='capacitor')return token;kind=kind||'resistor';assign('resistance',scaled(v,/^meg/i.test(u)?12:/^k/i.test(u)?9:6),token);return ' ';});
  s=s.replace(/(?<![A-Za-z0-9])([0-9]*)([RrKkM])([0-9]+)(?![A-Za-z0-9])/g,(token,a,u,b)=>{if(kind==='capacitor')return token;kind=kind||'resistor';assign('resistance',scaled(`${a||'0'}.${b}`,/[Rr]/.test(u)?6:/[Kk]/.test(u)?9:12),token);return ' ';});
  s=s.replace(/(?<![A-Za-z0-9])([0-9]+(?:\.[0-9]+)?)\s*(mΩ|MΩ|kΩ|KΩ|Ω|[Rr]|[Kk]|M)(?![A-Za-z0-9])/g,(token,v,u)=>{if(kind==='capacitor')return token;kind=kind||'resistor';assign('resistance',scaled(v,u==='mΩ'?3:u==='M'||u==='MΩ'?12:/^[Kk]/.test(u)?9:6),token);return ' ';});
  const rest=s.replace(/贴片|电容器?|电阻器?|capacitor|resistor|\b(?:CAP|RES)\b/gi,' ').replace(/[\s,，;；/\\|()（）]+/g,'').toUpperCase();return /^[-_.:+±]*$/.test(rest)?'':rest;
 };
 const remaining=texts.map(clean);
 const note=String(raw.remark??(raw.source_json?JSON.parse(raw.source_json).fields?.remark:'')??'');
 let noteBrand='';const brandDeclaration=note.match(/(?:品牌|厂家|manufacturer|brand)\s*[:：=]\s*([^\s,，;；]+)/i);
 if(brandDeclaration)noteBrand=normalizedText(brandDeclaration[1]);
 if(note){
  const before={...properties},length=recognized.length,issueCount=issues.length,previousKind=kind;
  const withoutBrand=brandDeclaration?note.replace(brandDeclaration[0],''):note;
  const residue=clean(withoutBrand.replace(/耐压|额定电压|容量|阻值|精度|功率|封装|介质/g,''));
  if(recognized.length>length&&residue){for(const k of Object.keys(properties))delete properties[k];Object.assign(properties,before);recognized.length=length;issues.length=issueCount;kind=previousKind;uncertain.push('备注中的参数含义需人工核实');}
  if(/替代|代用|二选一/.test(note))issues.push('备注包含替代要求，不自动批准替代');
  if(explicitIncompatibility(note))issues.push('资料明确记载电气、封装或器件版本差异，不允许核对绕过');
  if(/品牌|厂家|manufacturer|brand/i.test(note)&&!brandDeclaration)uncertain.push('备注品牌要求需人工核实');
 }
 // Independent package/brand fields are interpreted as facts, never replacements for contradictory source facts.
 const pkg=String(raw.package??'');if(pkg){
  // ShortPads describes pad geometry, not a different component body. Keep raw Footprint intact.
  let bodyPkg=/^(?:(?:SMD|[RC])_?)?(?:0201|0402|0603|0805|1206|1210|1812|2010|2512)(?:_\d{4}Metric)?_Short_?Pads$/i.test(pkg)?pkg.replace(/_Short_?Pads$/i,''):pkg;
  if(isLed&&/^LED_?(?:0201|0402|0603|0805|1206)(?:_\d{4}Metric)?$/i.test(bodyPkg))bodyPkg=bodyPkg.replace(/^LED_?/i,'');
  const parsed=bodyPkg.match(packagePattern);if(parsed?.length){packageKnown=true;for(const p of parsed)assign('package',packageKey(p,issues),p);
  let suffix=bodyPkg.replace(packagePattern,'');
  // Named QFN/DFN dimensions are separate facts. A bare QFN-20 does not establish these dimensions.
  if(parsed.length===1&&/^(?:QFN|DFN)/i.test(parsed[0]))suffix=suffix.replace(/(?:^|[_-])(EP|L|W|P)(\d+(?:\.\d+)?)(?=[_-]|$)/gi,(token,label,value)=>{assign(({L:'bodyLength',W:'bodyWidth',P:'pitch',EP:'exposedPad'})[label.toUpperCase()],scaled(value,6),token);return '_';});
  if(suffix.replace(/[\s:_-]/g,''))uncertain.push('Footprint包含未识别的尺寸或后缀');
 }else if(!/^(SMD|DIP|贴片|直插)$/i.test(pkg.trim())){assign('package',normalizedText(pkg),pkg);if(/^[RC]?_?\d{4}$/i.test(pkg.trim()))packageKnown=true;}}
 if((/^R_?\d/i.test(pkg)&&kind==='capacitor')||(/^C_?\d/i.test(pkg)&&kind==='resistor'))issues.push('Footprint类别前缀与阻容类型矛盾');
 if(properties.capacitance&&properties.resistance)issues.push('阻容类型冲突');
 let model=(kind==='resistor'&&remaining[0]==='R')||(kind==='capacitor'&&remaining[0]==='C')?'':remaining[0],extra=remaining[1];
 let led;
 if(isLed){
  const mpn=s=>/[A-Z]/.test(s)&&/\d/.test(s)&&!/^\d+(?:MA|A|V)$/.test(s);
  const actual=remaining.find(mpn)||'';model=actual;if(actual===remaining[1]&&actual)modelField='specification';
  extra=remaining.filter(s=>s&&s!==actual).join(' ');
  led={generic:!actual,sourceLabel:String(raw.model||''),targetLabel:String(raw.raw_specification||raw.specification||raw.model||''),category:String(raw.name||raw.kindHint||raw.model||'')};
 }
 const brand=normalizedText(raw.brand);if(brand&&noteBrand&&brand!==noteBrand)issues.push('品牌列与备注品牌冲突');
 const pinText=pkg||properties.package||'',packagePins=pinText.match(/(\d+)[-_ ]+(?:WQFN|QFN|DFN)(?:[_-]|$)/i)?.[1]||pinText.match(/(?:UFQFPN|WQFN|QFN|TDFN|DFN|TDSON|TSON|LQFP|TQFP|QFP|BGA|SOIC|TSSOP|SSOP|SOP)[-_ ]?(\d+)/i)?.[1]||'';
 return {version:2,kind,model,extra,modelField,packageKnown,packagePins,...(led?{led}:{}),properties:Object.fromEntries(Object.entries(properties).sort(([a],[b])=>a.localeCompare(b))),brand:brand||noteBrand,unit:normalizedUnit(raw.unit),stockBasis:normalizedText(raw.stock_basis||'库存单位'),issues,uncertain,uncertainNote:uncertain.length?normalizedText(note)+'|'+normalizedText(pkg)+'|'+normalizedText(raw.model):'',recognized};
}
export function identityKey(raw){const p=parseIdentity(raw);return 'v2:'+digest({kind:p.kind,model:p.model,extra:p.extra,properties:p.properties,brand:p.brand,unit:p.unit,stockBasis:p.stockBasis,uncertainNote:p.uncertainNote});}
export function compareIdentity(source,target,profiles={}){
 const a=profiles.source||parseIdentity(source),b=profiles.target||parseIdentity(target),conflicts=[...a.issues,...b.issues],missing=[...a.uncertain,...b.uncertain];
 if(a.kind&&b.kind&&a.kind!==b.kind)conflicts.push('物料类别不同');
 const reviewDifferences=[];
 if(a.model&&b.model&&a.model!==b.model){
  const x=orderingSuffix(a.model),y=orderingSuffix(b.model);
  if(x&&y&&x.base===y.base&&(x.suffix||y.suffix)){
   const detail=`后缀待核对：${a.model} / ${b.model}（基础型号 ${x.base}；未认定订货或包装后缀等价）`;
   missing.push(detail);reviewDifferences.push({kind:'ordering_suffix',sourceModel:a.model,targetModel:b.model,baseModel:x.base,sourceSuffix:x.suffix,targetSuffix:y.suffix,detail});
  }else conflicts.push(`型号不同：BOM ${a.modelField}=${a.model}；候选 ${b.modelField}=${b.model}`);
 }
 else if((a.model&&!b.model)||(!a.model&&b.model))missing.push('型号信息不足');
 if(a.extra!==b.extra){if(a.extra&&b.extra)conflicts.push('规格附加参数不同');else missing.push('规格附加参数不完整');}
 if((a.led||b.led)&&(!a.model||!b.model)){
  const detail=`LED同一性待核对：${a.led?.sourceLabel||a.model} / ${b.led?.targetLabel||b.model}；类别和颜色不能代替实际型号、光电参数及封装核对`;
  missing.push(detail);reviewDifferences.push({kind:'led_identity',sourceModel:a.led?.sourceLabel||a.model,targetModel:b.led?.targetLabel||b.model,detail});
 }
 const label=k=>({package:'封装',color:'颜色',current:'电流',capacitance:'容量',resistance:'阻值',voltage:'耐压',power:'功率',tolerance:'精度',dielectric:'介质',bodyLength:'封装长度',bodyWidth:'封装宽度',pitch:'引脚间距',exposedPad:'裸露焊盘'}[k]||k)+`(${k})`;
 for(const k of new Set([...Object.keys(a.properties),...Object.keys(b.properties)])){
  if(a.properties[k]&&b.properties[k]&&a.properties[k]!==b.properties[k]){
   if(k==='package'&&(!a.packageKnown||!b.packageKnown))missing.push(`封装描述待核对：${a.properties[k]} / ${b.properties[k]}`);
   else conflicts.push(`${label(k)}不同`);
  }
  else if(!a.properties[k]||!b.properties[k])missing.push(`${label(k)}缺失`);
 }
 if(a.packagePins&&b.packagePins&&Number(a.packagePins)!==Number(b.packagePins))conflicts.push(`封装引脚数不同：${a.packagePins} / ${b.packagePins}`);
 const kind=a.kind||b.kind;
 for(const k of kind==='capacitor'?['capacitance','package','voltage']:kind==='resistor'?['resistance','package']:['package'])if(!a.properties[k]||!b.properties[k])missing.push(`${label(k)}缺失`);
 if(!kind&&!a.model)missing.push('缺少可确认的型号');
 if(a.brand&&b.brand&&a.brand!==b.brand)conflicts.push('品牌不同');else if(a.brand&&!b.brand)missing.push('品牌缺失');
 if(a.unit&&b.unit&&a.unit!==b.unit)conflicts.push('单位不同');else if(!a.unit||!b.unit)missing.push('单位缺失');
 if(a.stockBasis!==b.stockBasis)conflicts.push('库存口径不同');
 return {source:a,target:b,conflicts:[...new Set(conflicts)],missing:[...new Set(missing)],...(reviewDifferences.length?{reviewDifferences}:{}),safe:!conflicts.length&&!missing.length};
}
export function countBomDesignators(value){
 const refs=new Set();let invalid=false;
 for(const token of String(value??'').trim().split(/[,，;；、\s]+/).filter(Boolean)){
  const range=token.match(/^([A-Za-z]+)(\d+)[-~～]([A-Za-z]*)(\d+)$/);
  if(range){const [,prefix,start,endPrefix,end]=range,a=Number(start),b=Number(end);if((endPrefix&&prefix.toUpperCase()!==endPrefix.toUpperCase())||b<a||b-a>5000){invalid=true;continue;}for(let i=a;i<=b;i++)refs.add(prefix.toUpperCase()+i);}
  else if(/^[A-Za-z]+\d+$/.test(token))refs.add(token.toUpperCase());else invalid=true;
 }
 return {count:refs.size,valid:!invalid};
}
