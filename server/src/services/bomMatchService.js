import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[（）()[\]【】]/g, '')
    .trim();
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

function findAliasHits({ bomName, bomSpec, bomBrand, bomPackage }) {
  const db = getDb();
  const key = buildAliasKey({ bomName, bomSpec, bomBrand, bomPackage });
  const byKey = db
    .prepare(
      `SELECT a.*, m.material_name, m.spec, m.package, m.manufacturer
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
      `SELECT a.*, m.material_name, m.spec, m.package, m.manufacturer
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
 * 0 料号精确 → 1 型号+品牌 → 2 型号+封装 → 3 别名
 */
function matchOneLine(raw, allMats, idx) {
  const lineNo = Number(raw.lineNo) || idx + 1;
  const bomName = raw.materialName != null ? String(raw.materialName).trim() : '';
  const bomSpec = raw.spec != null ? String(raw.spec).trim() : '';
  const bomBrand = raw.brand != null ? String(raw.brand).trim() : '';
  const bomPackage = raw.package != null ? String(raw.package).trim() : '';
  const materialCodeIn = raw.materialCode != null ? String(raw.materialCode).trim() : '';
  const quantity = Number(raw.quantity);
  const designator = raw.designator != null ? String(raw.designator).trim() : '';
  const remark = raw.remark != null ? String(raw.remark).trim() : '';

  const base = {
    lineNo,
    bomName: bomName || null,
    bomSpec: bomSpec || null,
    bomBrand: bomBrand || null,
    bomPackage: bomPackage || null,
    materialCodeIn: materialCodeIn || null,
    quantity: Number.isFinite(quantity) ? quantity : null,
    designator: designator || null,
    remark: remark || null,
  };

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

  // 0. 料号精确
  if (materialCodeIn) {
    const hit = findByCode(materialCodeIn);
    if (hit) {
      const m = briefMat(hit);
      return {
        ...base,
        status: 'auto',
        matchReason: '料号精确匹配',
        candidates: [m],
        selectedMaterialId: m.id,
        selectedMaterialCode: m.materialCode,
      };
    }
  }

  const specN = normText(bomSpec);
  const brandN = normText(bomBrand);
  const pkgN = normText(bomPackage);

  // 1. 型号 + 品牌
  if (specN && brandN) {
    const hits = allMats.filter(
      (m) => normText(m.spec) === specN && normText(m.manufacturer) === brandN
    );
    if (hits.length === 1) {
      const m = briefMat(hits[0]);
      return {
        ...base,
        status: 'auto',
        matchReason: '型号+品牌',
        candidates: [m],
        selectedMaterialId: m.id,
        selectedMaterialCode: m.materialCode,
      };
    }
    if (hits.length > 1) {
      return {
        ...base,
        status: 'multiple',
        matchReason: '型号+品牌（多个候选）',
        candidates: hits.slice(0, 20).map(briefMat),
        selectedMaterialId: null,
        selectedMaterialCode: null,
      };
    }
  }

  // 2. 型号 + 封装
  if (specN && pkgN) {
    const hits = allMats.filter(
      (m) => normText(m.spec) === specN && normText(m.package) === pkgN
    );
    if (hits.length === 1) {
      const m = briefMat(hits[0]);
      return {
        ...base,
        status: 'auto',
        matchReason: '型号+封装',
        candidates: [m],
        selectedMaterialId: m.id,
        selectedMaterialCode: m.materialCode,
      };
    }
    if (hits.length > 1) {
      return {
        ...base,
        status: 'multiple',
        matchReason: '型号+封装（多个候选）',
        candidates: hits.slice(0, 20).map(briefMat),
        selectedMaterialId: null,
        selectedMaterialCode: null,
      };
    }
  }

  // 3. 别名
  const aliasHits = findAliasHits({ bomName, bomSpec, bomBrand, bomPackage });
  if (aliasHits.length === 1) {
    const m = aliasHits[0];
    return {
      ...base,
      status: 'auto',
      matchReason: '别名匹配',
      candidates: [m],
      selectedMaterialId: m.id,
      selectedMaterialCode: m.materialCode,
    };
  }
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
    const quantity = Number(it.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError(`第 ${idx + 1} 行用量必须大于 0`, 400);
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
      const mat = db
        .prepare('SELECT id, material_code FROM materials WHERE UPPER(material_code) = UPPER(?)')
        .get(materialCode);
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
      designator: it.designator ? String(it.designator).trim() : null,
      remark: it.remark ? String(it.remark).trim() : null,
      matchStatus,
      saveAlias: it.saveAlias !== false,
      bomName: it.bomName || it.materialName || null,
      bomSpec: it.bomSpec || it.spec || null,
      bomBrand: it.bomBrand || it.brand || null,
      bomPackage: it.bomPackage || it.package || null,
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
