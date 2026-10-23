import { findMaterialByCode } from './materialCorrectionService.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { isDnpBomLine } from '../constants/bomDnp.js';
import { resolveBomQuantity } from '../utils/bomDesignator.js';

function normText(s) {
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

function briefMat(row) {
  return {
    id: row.id,
    materialCode: row.material_code,
    materialName: row.material_name,
    spec: row.spec,
    brand: row.manufacturer ?? null,
    package: row.package ?? null,
  };
}

/** 别名键：型号|品牌|封装|名称（空段保留占位） */
export function buildAliasKey({ bomName, bomSpec, bomBrand, bomPackage }) {
  return [normText(bomSpec), normText(bomBrand), normText(bomPackage), normText(bomName)].join('|');
}

function loadAllMaterials() {
  return getDb()
    .prepare(
      `SELECT id, material_code, material_name, spec, package, manufacturer
       FROM materials WHERE status = 1`
    )
    .all();
}

function findByCode(code) {
  const c = String(code || '').trim();
  if (!c) return null;
  return getDb()
    .prepare(
      `SELECT id, material_code, material_name, spec, package, manufacturer
       FROM materials WHERE status = 1 AND UPPER(material_code) = UPPER(?)`
    )
    .get(c);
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

function findAliasHits({ bomName, bomSpec, bomBrand, bomPackage }) {
  const db = getDb();
  const key = buildAliasKey({ bomName, bomSpec, bomBrand, bomPackage });
  const byKey = db
    .prepare(
      `SELECT a.*, m.material_code AS material_code, m.material_name, m.spec, m.package, m.manufacturer
       FROM material_aliases a
       JOIN materials m ON m.id = a.material_id
       WHERE a.alias_key = ? AND m.status = 1`
    )
    .get(key);
  if (byKey) {
    return [
      briefMat({
        id: byKey.material_id,
        material_code: byKey.material_code,
        material_name: byKey.material_name,
        spec: byKey.spec,
        package: byKey.package,
        manufacturer: byKey.manufacturer,
      }),
    ];
  }

  const specN = normText(bomSpec);
  const nameN = normText(bomName);
  if (!specN && !nameN) return [];

  const rows = db
    .prepare(
      `SELECT a.*, m.material_code AS material_code, m.material_name, m.spec, m.package, m.manufacturer
       FROM material_aliases a
       JOIN materials m ON m.id = a.material_id
       WHERE m.status = 1
         AND (
           (? != '' AND LOWER(REPLACE(IFNULL(a.bom_spec,''),' ','')) = ?)
           OR (? != '' AND LOWER(REPLACE(IFNULL(a.bom_name,''),' ','')) = ?)
         )`
    )
    .all(specN, specN, nameN, nameN);

  const map = new Map();
  for (const r of rows) {
    map.set(r.material_id, briefMat({
      id: r.material_id,
      material_code: r.material_code,
      material_name: r.material_name,
      spec: r.spec,
      package: r.package,
      manufacturer: r.manufacturer,
    }));
  }
  return [...map.values()];
}

/**
 * 单行匹配
 * 0 料号（含 Comment 里写的编码）→ 1 型号+品牌 → 2 型号+规格（含 Footprint 宽松）
 * → 3 型号唯一 → 4 别名 → 5 型号多个候选
 * @param {{ skipDnp?: boolean }} [opts] 出入库导入不识别 NC/不贴
 */
function matchOneLine(raw, allMats, idx, opts = {}) {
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
    const hit = findByCode(code);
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
  const aliasHits = findAliasHits({ bomName, bomSpec, bomBrand, bomPackage });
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

/** POST 预览匹配 */
export function previewBomMatch(body = {}) {
  const items = body.items;
  if (!Array.isArray(items) || !items.length) {
    throw new AppError('BOM 明细不能为空', 400);
  }
  const allMats = loadAllMaterials();
  const lines = items.map((it, idx) => matchOneLine(it, allMats, idx));
  const summary = {
    total: lines.length,
    auto: lines.filter((l) => l.status === 'auto').length,
    multiple: lines.filter((l) => l.status === 'multiple').length,
    notFound: lines.filter((l) => l.status === 'not_found').length,
    nc: lines.filter((l) => l.status === 'nc' || l.dnp).length,
  };
  return { lines, summary };
}

/**
 * 出入库导入匹配预览（复用 BOM 对料规则，不识别 NC）
 * 保留行上的供应商/送货单号/部门等业务字段
 */
export function previewStockMatch(body = {}) {
  const items = body.items;
  if (!Array.isArray(items) || !items.length) {
    throw new AppError('导入明细不能为空', 400);
  }
  const allMats = loadAllMaterials();
  const lines = items.map((it, idx) => {
    const matched = matchOneLine(
      {
        lineNo: it.lineNo || idx + 1,
        materialCode: it.materialCode || it.material_code || '',
        materialName: it.materialName || '',
        spec: it.spec || it.model || '',
        brand: it.brand || '',
        package: it.package || '',
        quantity: it.quantity,
        remark: it.remark || '',
      },
      allMats,
      idx,
      { skipDnp: true }
    );
    const supplierName =
      (it.supplierName != null ? String(it.supplierName).trim() : '') ||
      (it.supplier != null ? String(it.supplier).trim() : '') ||
      null;
    const expressNo =
      (it.expressNo != null ? String(it.expressNo).trim() : '') ||
      (it.deliveryNoteNo != null ? String(it.deliveryNoteNo).trim() : '') ||
      null;
    const department =
      (it.department != null ? String(it.department).trim() : '') ||
      (it.recipient != null ? String(it.recipient).trim() : '') ||
      null;
    const locationRemark =
      (it.locationRemark != null ? String(it.locationRemark).trim() : '') ||
      (it.location != null ? String(it.location).trim() : '') ||
      null;
    const brandIn =
      (it.brand != null ? String(it.brand).trim() : '') || matched.bomBrand || null;

    return {
      ...matched,
      supplierName,
      expressNo,
      department,
      locationRemark,
      brandIn,
    };
  });

  const summary = {
    total: lines.length,
    auto: lines.filter((l) => l.status === 'auto').length,
    multiple: lines.filter((l) => l.status === 'multiple').length,
    notFound: lines.filter((l) => l.status === 'not_found').length,
  };
  return { lines, summary };
}

/** 保存 / 更新别名 */
export function upsertMaterialAlias({
  bomName,
  bomSpec,
  bomBrand,
  bomPackage,
  materialId,
  materialCode,
}) {
  const mid = Number(materialId);
  if (!mid) throw new AppError('物料 ID 无效', 400);
  const mat = getDb()
    .prepare('SELECT id, material_code FROM materials WHERE id = ?')
    .get(mid);
  if (!mat) throw new AppError('物料不存在', 400);

  const aliasKey = buildAliasKey({ bomName, bomSpec, bomBrand, bomPackage });
  if (!aliasKey || aliasKey === '|||') {
    return null;
  }

  const db = getDb();
  const existing = db.prepare('SELECT id, hit_count FROM material_aliases WHERE alias_key = ?').get(aliasKey);
  if (existing) {
    db.prepare(
      `UPDATE material_aliases SET
         bom_name = ?, bom_spec = ?, bom_brand = ?, bom_package = ?,
         material_id = ?, material_code = ?,
         hit_count = hit_count + 1,
         updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      bomName || null,
      bomSpec || null,
      bomBrand || null,
      bomPackage || null,
      mat.id,
      materialCode || mat.material_code,
      existing.id
    );
    return { id: existing.id, aliasKey, updated: true };
  }

  const result = db
    .prepare(
      `INSERT INTO material_aliases (
         alias_key, bom_name, bom_spec, bom_brand, bom_package,
         material_id, material_code, hit_count
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(
      aliasKey,
      bomName || null,
      bomSpec || null,
      bomBrand || null,
      bomPackage || null,
      mat.id,
      materialCode || mat.material_code
    );
  return { id: Number(result.lastInsertRowid), aliasKey, updated: false };
}

/** 确认后的明细 → 写入 BOM 用 */
export function finalizeMatchedItems(rawItems) {
  if (!Array.isArray(rawItems) || !rawItems.length) {
    throw new AppError('BOM 明细不能为空', 400);
  }
  const db = getDb();
  return rawItems.map((it, idx) => {
    const dnp = isDnpBomLine(it) || it.status === 'nc';
    if (dnp) {
      return {
        lineNo: Number(it.lineNo) || idx + 1,
        materialId: null,
        materialCode: 'NC',
        quantity: Number(it.quantity) > 0 ? Number(it.quantity) : 1,
        designator: it.designator ? String(it.designator).trim() : null,
        remark: it.remark ? String(it.remark).trim() : '不贴',
        matchStatus: 'matched',
        dnp: 1,
        saveAlias: false,
      };
    }
    const designator = it.designator ? String(it.designator).trim() : null;
    const quantity = resolveBomQuantity({
      designator,
      quantity: it.quantity,
      dnp: false,
    });
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError(`第 ${idx + 1} 行用量必须大于 0（有位号时按位号个数）`, 400);
    }
    let materialId = it.materialId != null ? Number(it.materialId) : null;
    let materialCode = String(it.materialCode || it.selectedMaterialCode || '').trim();
    let matchStatus = 'unmatched';

    if (materialId) {
      const mat = db
        .prepare('SELECT id, material_code FROM materials WHERE id = ?')
        .get(materialId);
      if (!mat) throw new AppError(`第 ${idx + 1} 行所选物料不存在`, 400);
      materialId = mat.id;
      materialCode = mat.material_code;
      matchStatus = 'matched';
    } else if (materialCode) {
      const mat = findMaterialByCode(db, materialCode);
      if (mat) {
        materialId = mat.id;
        materialCode = mat.material_code;
        matchStatus = 'matched';
      }
    }

    if (!materialCode) {
      throw new AppError(`第 ${idx + 1} 行尚未选择或创建物料编码`, 400);
    }

    return {
      lineNo: Number(it.lineNo) || idx + 1,
      materialId,
      materialCode,
      quantity,
      designator,
      remark: it.remark ? String(it.remark).trim() : null,
      matchStatus,
      saveAlias: it.saveAlias !== false,
      bomName: it.bomName || it.materialName || null,
      bomSpec: it.bomSpec || it.spec || null,
      bomBrand: it.bomBrand || it.brand || null,
      bomPackage: it.bomPackage || it.package || null,
      dnp: 0,
    };
  });
}

export function saveAliasesForItems(items) {
  for (const it of items) {
    if (!it.saveAlias || !it.materialId) continue;
    if (!it.bomSpec && !it.bomName) continue;
    upsertMaterialAlias({
      bomName: it.bomName,
      bomSpec: it.bomSpec,
      bomBrand: it.bomBrand,
      bomPackage: it.bomPackage,
      materialId: it.materialId,
      materialCode: it.materialCode,
    });
  }
}
