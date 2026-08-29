import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { findDuplicateOrSimilar } from './materialService.js';

function pairIds(a, b) {
  const x = Number(a);
  const y = Number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x <= 0 || y <= 0) {
    throw new AppError('物料无效', 400);
  }
  if (x === y) throw new AppError('不能和自己建立易混淆关系', 400);
  return x < y ? { lo: x, hi: y } : { lo: y, hi: x };
}

function otherId(row, materialId) {
  const mid = Number(materialId);
  return Number(row.material_id) === mid ? Number(row.related_material_id) : Number(row.material_id);
}

function mapBrief(row) {
  if (!row) return null;
  return {
    id: row.id,
    materialCode: row.material_code,
    materialName: row.material_name,
    spec: row.spec,
    package: row.package,
    brand: row.manufacturer ?? null,
    category: row.category,
    subcategory: row.subcategory,
    status: row.status,
  };
}

function loadMaterial(id) {
  return getDb()
    .prepare(
      `SELECT id, material_code, material_name, spec, package, manufacturer,
              category, subcategory, remark, status
       FROM materials WHERE id = ?`
    )
    .get(Number(id));
}

function relationsOf(materialId) {
  return getDb()
    .prepare(
      `SELECT * FROM material_confusion_relations
       WHERE material_id = ? OR related_material_id = ?`
    )
    .all(Number(materialId), Number(materialId));
}

function hydrateOthers(materialId, rows) {
  const db = getDb();
  const stmt = db.prepare(
    `SELECT id, material_code, material_name, spec, package, manufacturer,
            category, subcategory, status
     FROM materials WHERE id = ?`
  );
  return rows
    .map((rel) => {
      const oid = otherId(rel, materialId);
      const mat = stmt.get(oid);
      if (!mat) return null;
      return {
        ...mapBrief(mat),
        relationId: rel.id,
        relationStatus: rel.status,
        createdAt: rel.created_at,
      };
    })
    .filter(Boolean);
}

/**
 * 档案页：已确认 / 已忽略 / 系统匹配候选（候选不含已确认和已忽略）
 */
export function getConfusionBoard(materialId) {
  const current = loadMaterial(materialId);
  if (!current) throw new AppError('物料不存在', 404);

  const rels = relationsOf(materialId);
  const confirmedRels = rels.filter((r) => r.status === 'confused');
  const ignoredRels = rels.filter((r) => r.status === 'ignored');
  const confirmed = hydrateOthers(materialId, confirmedRels);
  const ignored = hydrateOthers(materialId, ignoredRels);
  const taken = new Set([...confirmed, ...ignored].map((m) => Number(m.id)));

  const hit = findDuplicateOrSimilar(
    {
      material_code: current.material_code,
      material_name: current.material_name,
      spec: current.spec,
      package: current.package,
      manufacturer: current.manufacturer,
      brand: current.manufacturer,
      remark: current.remark,
    },
    { excludeId: current.id }
  );
  const seen = new Set();
  const candidates = [];
  for (const h of [...(hit.duplicates || []), ...(hit.similar || [])]) {
    if (!h?.id || taken.has(Number(h.id)) || seen.has(h.id)) continue;
    seen.add(h.id);
    candidates.push(h);
  }

  return {
    current: mapBrief(current),
    confirmed,
    ignored,
    candidates: candidates.slice(0, 20),
  };
}

export function upsertConfusion(materialId, relatedMaterialId, status, userId) {
  const st = status === 'ignored' ? 'ignored' : 'confused';
  const related = loadMaterial(relatedMaterialId);
  if (!related) throw new AppError('对方物料不存在', 400);
  if (Number(relatedMaterialId) === Number(materialId)) {
    throw new AppError('不能和自己建立易混淆关系', 400);
  }
  const { lo, hi } = pairIds(materialId, relatedMaterialId);
  const db = getDb();
  const existing = db
    .prepare(
      `SELECT id FROM material_confusion_relations WHERE material_id = ? AND related_material_id = ?`
    )
    .get(lo, hi);
  if (existing) {
    db.prepare(
      `UPDATE material_confusion_relations SET status = ?, created_by = ?, created_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(st, userId || null, existing.id);
  } else {
    db.prepare(
      `INSERT INTO material_confusion_relations (material_id, related_material_id, status, created_by)
       VALUES (?, ?, ?, ?)`
    ).run(lo, hi, st, userId || null);
  }
  return getConfusionBoard(materialId);
}

export function removeConfusion(materialId, relatedMaterialId) {
  loadMaterial(materialId);
  const { lo, hi } = pairIds(materialId, relatedMaterialId);
  getDb()
    .prepare(
      `DELETE FROM material_confusion_relations WHERE material_id = ? AND related_material_id = ?`
    )
    .run(lo, hi);
  return getConfusionBoard(materialId);
}

/**
 * 出入库/盘点：只返回已人工确认的易混淆关系
 */
export function lookupConfirmedConfusion(materialIds = []) {
  const ids = [...new Set((materialIds || []).map((x) => Number(x)).filter((n) => n > 0))];
  if (!ids.length) return { groups: [] };

  const groups = [];
  for (const id of ids.slice(0, 40)) {
    const current = loadMaterial(id);
    if (!current) continue;
    const confirmed = hydrateOthers(
      id,
      relationsOf(id).filter((r) => r.status === 'confused')
    ).filter((m) => Number(m.status) === 1);
    if (!confirmed.length) continue;
    groups.push({
      current: mapBrief(current),
      similar: confirmed.map((m) => ({
        ...m,
        matchReason: '已确认易混淆',
      })),
    });
  }
  return { groups };
}
