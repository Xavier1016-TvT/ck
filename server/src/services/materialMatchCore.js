import {isDnpBomLine} from '../constants/bomDnp.js';
import {resolveBomQuantity} from '../utils/bomDesignator.js';
import {parseIdentity} from '../utils/subcontractBomIdentity.js';

// Legacy callers use matchMaterialLine unchanged. Candidate enumeration reuses that
// exact pipeline; the optional SI-key pass is for callers that perform a safety check.
function electricalKey(record) {
  const p=parseIdentity(record.identity || {model:record.spec,package:record.package,brand:record.manufacturer});
  if(p.kind==='led'&&p.properties.color)return `LED-COLOR:${p.properties.color}`;
  if(p.properties.capacitance)return `CAP:${p.properties.capacitance}`;
  if(p.properties.resistance)return `RES:${p.properties.resistance}`;
  return p.model || '';
}
export const prepareMatchMaterials=materials=>materials.map(m=>({...m,canonicalSpec:electricalKey(m)}));
export function collectMaterialCandidates(raw, materials, {findAliasHits, canonical = false, rawSearch = false} = {}) {
  const found=new Map();
  function enumerate(input, rows, aliases) {
    let remaining=rows;
    while(remaining.length){
      const ids=new Set(remaining.map(m=>m.id));
      const result=matchMaterialLine(input,remaining,0,{skipDnp:true,
        findByCode:code=>remaining.find(m=>String(m.material_code).toUpperCase()===String(code).trim().toUpperCase()),
        findAliasHits:fields=>(aliases?.(fields)||[]).filter(m=>ids.has(m.id))});
      if(!result.candidates.length)break;
      const hitIds=new Set(result.candidates.map(m=>m.id));
      for(const m of result.candidates)if(!found.has(m.id))found.set(m.id,{...m,matchReason:result.matchReason});
      remaining=remaining.filter(m=>!hitIds.has(m.id));
    }
  }
  enumerate(raw,materials,findAliasHits);
  if(canonical){
    const key=electricalKey(raw);
    if(key)enumerate({...raw,materialCode:'',materialName:'',spec:key},materials.map(m=>({...m,spec:m.canonicalSpec??electricalKey(m)})).filter(m=>m.spec),null);
  }
  if(rawSearch){
    // Discovery only: raw fields are searchable even when their semantic roles are unknown.
    // Legacy BOM/inbound callers never enable this pass; it cannot approve a match.
    const fields=[raw.identity?.model,raw.identity?.specification].filter(Boolean);
    for(const spec of fields)enumerate({...raw,spec,materialCode:''},materials,findAliasHits);
    const tokens=[...new Set(fields.flatMap(s=>String(s).match(/[A-Za-z][A-Za-z0-9._+-]*\d[A-Za-z0-9._+-]*/g)||[]).flatMap(t=>[t,...t.split(/[._+-]/)]).filter(t=>t.length>=5))];
    for(const m of materials){
      const archive=normText([m.material_code,m.material_name,m.spec,m.identity?.model,m.identity?.specification].join(' '));
      if(tokens.some(t=>archive.includes(normText(t)))&&!found.has(m.id))found.set(m.id,{...briefMat(m),matchReason:'原始档案包含型号检索词（仅候选，须核对）'});
    }
  }
  return [...found.values()];
}

export function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[（）()[\]【】]/g, '')
    .trim();
}

/** 电容型号里 10uf-25v / 10uf/25v / 10µF 25V 视为同一串 */
function normSpecKey(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[μµ]/g, 'u')
    .replace(/\s+/g, '')
    .replace(/[（）()[\]【】]/g, '')
    .replace(/[-_/\\|，,;；~～]/g, '')
    .trim();
}

function specValueLooseEqual(bomSpec, matSpec, matPkg = '') {
  const a = normSpecKey(bomSpec);
  const b = normSpecKey(matSpec);
  if (!a || !b) return false;
  if (a === b) return true;
  const combined = normSpecKey(`${matPkg || ''}${matSpec || ''}`);
  if (combined && a === combined) return true;
  if (b.length >= 5 && a.includes(b)) return true;
  if (combined.length >= 5 && (a.includes(combined) || combined.includes(a))) return true;
  return false;
}

export function briefMat(row) {
  return {
    id: row.id,
    materialCode: row.material_code,
    materialName: row.material_name,
    spec: row.spec,
    brand: row.manufacturer ?? null,
    package: row.package ?? null,
  };
}

/** Footprint（R_0402_1005Metric）与库封装（0402）宽松比较 */
function packageLooseEqual(bomPkg, matPkg) {
  const a = normText(bomPkg);
  const b = normText(matPkg);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.includes(b) || b.includes(a)) return true;
  const tokenRe = /(0201|0402|0603|0805|1206|1210|1812|2512|sot[\w.-]*|qfn[\w.-]*|sop[\w.-]*|soic[\w.-]*|tqfp[\w.-]*|bga[\w.-]*)/i;
  const ta = a.match(tokenRe)?.[1]?.toLowerCase();
  const tb = b.match(tokenRe)?.[1]?.toLowerCase();
  return Boolean(ta && tb && ta === tb);
}

function autoHit(base, m, matchReason) {
  return {
    ...base,
    status: 'auto',
    matchReason,
    candidates: [m],
    selectedMaterialId: m.id,
    selectedMaterialCode: m.materialCode,
  };
}

function multiHit(base, hits, matchReason) {
  return {
    ...base,
    status: 'multiple',
    matchReason,
    candidates: hits.slice(0, 20).map(briefMat),
    selectedMaterialId: null,
    selectedMaterialCode: null,
  };
}

/**
 * 单行匹配
 * 0 料号（含 Comment 里写的编码）→ 1 型号+品牌 → 2 型号+规格（含 Footprint 宽松）
 * → 3 型号唯一 → 4 别名 → 5 型号多个候选
 * @param {{ skipDnp?: boolean }} [opts] 出入库导入不识别 NC/不贴
 */
export function matchMaterialLine(raw, allMats, idx, opts = {}) {
  const lineNo = Number(raw.lineNo) || idx + 1;
  const bomName = raw.materialName != null ? String(raw.materialName).trim() : '';
  const bomSpec = raw.spec != null ? String(raw.spec).trim() : '';
  const bomBrand = raw.brand != null ? String(raw.brand).trim() : '';
  const bomPackage = raw.package != null ? String(raw.package).trim() : '';
  const materialCodeIn = raw.materialCode != null ? String(raw.materialCode).trim() : '';
  const quantityRaw = raw.quantityRaw ?? raw.qtyRaw ?? raw.quantity;
  const designator = raw.designator != null ? String(raw.designator).trim() : '';
  const remark = raw.remark != null ? String(raw.remark).trim() : '';
  const dnp = opts.skipDnp
    ? false
    : isDnpBomLine({
        ...raw,
        quantityRaw,
        spec: bomSpec,
        bomSpec,
        materialName: bomName,
        bomName,
        materialCode: materialCodeIn,
        remark,
      });

  const quantity = opts.skipDnp
    ? Number(raw.quantity)
    : resolveBomQuantity({
        designator,
        quantity: raw.quantity,
        dnp,
      });

  const base = {
    lineNo,
    bomName: bomName || null,
    bomSpec: bomSpec || null,
    bomBrand: bomBrand || null,
    bomPackage: bomPackage || null,
    materialCodeIn: materialCodeIn || null,
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : dnp ? 0 : null,
    designator: designator || null,
    remark: remark || null,
    dnp,
  };

  if (dnp) {
    return {
      ...base,
      status: 'nc',
      matchReason: '不贴（NC）',
      candidates: [],
      selectedMaterialId: null,
      selectedMaterialCode: null,
    };
  }

  if (!Number.isFinite(quantity) || quantity <= 0) {
    return {
      ...base,
      status: 'not_found',
      matchReason: '用量无效',
      candidates: [],
      selectedMaterialId: null,
      selectedMaterialCode: null,
    };
  }

  // 0. 料号精确（料号列；或 Comment/型号 实际写的是仓库编码如 PR0651）
  const codeTries = [materialCodeIn, bomSpec, bomName].filter(Boolean);
  for (const code of codeTries) {
    const hit = opts.findByCode ? opts.findByCode(code) : allMats.find(m => String(m.material_code).toUpperCase() === String(code).trim().toUpperCase());
    if (hit) {
      return autoHit(base, briefMat(hit), code === materialCodeIn ? '料号精确匹配' : '料号匹配（来自型号/名称列）');
    }
  }

  const specN = normText(bomSpec) || normText(bomName);
  const brandN = normText(bomBrand);
  const pkgN = normText(bomPackage);

  // 1. 型号 + 品牌（库内品牌多为空时，这一步通常跳过）
  if (specN && brandN) {
    const hits = allMats.filter(
      (m) => normText(m.spec) === specN && normText(m.manufacturer) === brandN
    );
    if (hits.length === 1) return autoHit(base, briefMat(hits[0]), '型号+品牌');
    if (hits.length > 1) return multiHit(base, hits, '型号+品牌（多个候选）');
  }

  // 2. 型号 + 规格（物料档案封装；精确）
  if (specN && pkgN) {
    const hits = allMats.filter(
      (m) => normText(m.spec) === specN && normText(m.package) === pkgN
    );
    if (hits.length === 1) return autoHit(base, briefMat(hits[0]), '型号+规格');
    if (hits.length > 1) return multiHit(base, hits, '型号+规格（多个候选）');

    // 2b. Footprint 宽松：R_0402_xxx ↔ 0402
    const loose = allMats.filter(
      (m) => normText(m.spec) === specN && packageLooseEqual(bomPackage, m.package)
    );
    if (loose.length === 1) return autoHit(base, briefMat(loose[0]), '型号+规格（Footprint宽松）');
    if (loose.length > 1) return multiHit(base, loose, '型号+规格（多个候选）');
  }

  // 2c. 型号宽松：BOM「0402 10uf-25v」↔ 档案型号「10uf/25v」
  const looseSpecHits = allMats.filter((m) =>
    specValueLooseEqual(bomSpec || bomName, m.spec, m.package)
  );
  if (looseSpecHits.length) {
    let hits = looseSpecHits;
    if (hits.length > 1) {
      const pkgHits = hits.filter((m) =>
        packageLooseEqual(bomPackage || bomSpec || bomName, m.package)
      );
      if (pkgHits.length) hits = pkgHits;
    }
    if (hits.length === 1) return autoHit(base, briefMat(hits[0]), '型号宽松匹配');
    if (hits.length > 1) return multiHit(base, hits, '型号相近（多个候选）');
  }

  // 3. 型号唯一（无品牌/规格对不上时，型号在库中仅 1 条则自动选）
  if (specN) {
    const bySpec = allMats.filter((m) => normText(m.spec) === specN);
    if (bySpec.length === 1) return autoHit(base, briefMat(bySpec[0]), '型号唯一匹配');
  }

  // 4. 别名
  const aliasHits = opts.findAliasHits?.({ bomName, bomSpec, bomBrand, bomPackage }) || [];
  if (aliasHits.length === 1) return autoHit(base, aliasHits[0], '别名匹配');
  if (aliasHits.length > 1) {
    return {
      ...base,
      status: 'multiple',
      matchReason: '别名匹配（多个候选）',
      candidates: aliasHits.slice(0, 20),
      selectedMaterialId: null,
      selectedMaterialCode: null,
    };
  }

  // 5. 型号多个：给候选让人选
  if (specN) {
    const bySpec = allMats.filter((m) => normText(m.spec) === specN);
    if (bySpec.length > 1) return multiHit(base, bySpec, '型号多个候选（请选规格）');
  }

  return {
    ...base,
    status: 'not_found',
    matchReason: '未找到匹配物料',
    candidates: [],
    selectedMaterialId: null,
    selectedMaterialCode: null,
  };
}
