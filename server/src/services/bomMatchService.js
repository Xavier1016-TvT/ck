import {matchMaterialLine,normText,briefMat} from './materialMatchCore.js';
import { findMaterialByCode } from './materialCorrectionService.js';
import { getDb } from '../db/index.js';
import { mergedTargetForCode } from './materialMergeService.js';
import { AppError } from '../utils/AppError.js';
import { isDnpBomLine } from '../constants/bomDnp.js';
import { resolveBomQuantity } from '../utils/bomDesignator.js';

/** 别名键：型号|品牌|封装|名称（空段保留占位） */
export function buildAliasKey({ bomName, bomSpec, bomBrand, bomPackage }) {
  return [normText(bomSpec), normText(bomBrand), normText(bomPackage), normText(bomName)].join('|');
}

function loadAllMaterials(db = getDb()) {
  return db
    .prepare(
      `SELECT id, material_code, material_name, spec, package, manufacturer
       FROM materials WHERE status = 1`
    )
    .all();
}

function findByCode(code, db = getDb()) {
  const c = String(code || '').trim();
  if (!c) return null;
  return db
    .prepare(
      `SELECT id, material_code, material_name, spec, package, manufacturer
       FROM materials WHERE status = 1 AND UPPER(material_code) = UPPER(?)`
    )
    .get(c) || mergedTargetForCode(db, c);
}

export function findAliasHits({ bomName, bomSpec, bomBrand, bomPackage }, db = getDb()) {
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

function matchOneLine(raw, allMats, idx, opts = {}) {
  return matchMaterialLine(raw, allMats, idx, { ...opts, findByCode, findAliasHits });
}

/** POST 预览匹配 */
export function previewBomMatch(body = {}, db = getDb()) {
  const items = body.items;
  if (!Array.isArray(items) || !items.length) {
    throw new AppError('BOM 明细不能为空', 400);
  }
  const allMats = loadAllMaterials(db);
  const lines = items.map((it, idx) => matchMaterialLine(it, allMats, idx, {
    findByCode: code => findByCode(code, db),
    findAliasHits: fields => findAliasHits(fields, db),
  }));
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
    .prepare('SELECT id, material_code FROM materials WHERE id = ? AND status = 1')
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
        .prepare('SELECT id, material_code FROM materials WHERE id = ? AND status = 1')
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
