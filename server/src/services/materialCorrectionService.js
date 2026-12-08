import { createHash } from 'node:crypto';
import { getDb } from '../db/index.js';
import { correctionAvailable, historySources } from '../db/materialCorrectionSchema.js';
import { MATERIAL_CATEGORIES, PACK_OPTIONS_BY_SUB, isValidCategory, isValidSubcategory, packOptionsFor, resolveMaterialCodePrefix } from '../constants/categories.js';
import { nextSerialFromCodes } from '../utils/codeSerial.js';
import { AppError } from '../utils/AppError.js';

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const packOf = (m) => /^.+-([XDT])\d+$/i.exec(m.material_code)?.[1]?.toUpperCase() || null;
function required(db) { if (!correctionAvailable(db)) throw new AppError('分类/编码纠正尚未升级，请先执行独立升级脚本', 409); }
function material(db, id) {
  const row = db.prepare('SELECT * FROM materials WHERE id=?').get(Number(id));
  if (!row) throw new AppError('物料不存在', 404);
  return row;
}
export function correctionContext(id, db = getDb()) {
  const m = material(db, id);
  if (!correctionAvailable(db)) return { available: false };
  const links = {};
  for (const table of historySources) {
    if (db.prepare(`PRAGMA table_info(${table})`).all().length) links[table] = db.prepare(`SELECT count(*) n FROM ${table} WHERE material_id=?`).get(m.id).n;
  }
  return { available: true, material: m, pack: packOf(m), categories: MATERIAL_CATEGORIES, packaging: PACK_OPTIONS_BY_SUB,
    quantity: db.prepare('SELECT quantity FROM inventory WHERE material_id=?').get(m.id)?.quantity || 0, links,
    codes: db.prepare('SELECT code FROM material_code_registry WHERE material_id=? ORDER BY created_at,code').all(m.id),
    history: db.prepare('SELECT c.*,u.display_name AS operator_name FROM material_corrections c LEFT JOIN users u ON u.id=c.operator_id WHERE c.material_id=? ORDER BY c.id DESC').all(m.id) };
}
export function previewCorrection(id, body, db = getDb()) {
  required(db);
  const old = material(db, id);
  if (body.revision == null || !Number.isInteger(Number(body.revision)) || Number(body.revision) !== old.correction_revision) throw new AppError('物料已被修改，请重新打开并预览', 409);
  const category = String(body.category || '');
  const subcategory = String(body.subcategory || '');
  if (!isValidCategory(category) || !subcategory || !isValidSubcategory(category, subcategory)) throw new AppError('分类与小分类不匹配', 400);
  const choices = packOptionsFor(category, subcategory);
  const pack = body.pack || null;
  if ((choices && !choices.some((o) => o.value === pack)) || (!choices && pack)) throw new AppError('请选择该分类已定义的包装形式', 400);
  const prefix = resolveMaterialCodePrefix(category, subcategory, pack);
  const used = db.prepare('SELECT code FROM material_code_registry').all().map((r) => r.code);
  if (prefix === 'A1') used.push(...db.prepare('SELECT product_code FROM products').all().map((r) => r.product_code));
  const suggested = prefix + String(nextSerialFromCodes(used, prefix)).padStart(4, '0');
  const code = String(body.materialCode || suggested).trim().toUpperCase();
  const serial = code.startsWith(prefix) ? code.slice(prefix.length) : '';
  if (!/^\d{4,}$/.test(serial) || !Number.isSafeInteger(Number(serial)) || Number(serial) <= 0 || serial !== String(Number(serial)).padStart(4, '0')) throw new AppError('编码不符合最终分类、包装及流水规则', 400);
  const owner = db.prepare('SELECT material_id FROM material_code_registry WHERE code=? COLLATE NOCASE').get(code);
  if (owner && owner.material_id !== old.id) throw new AppError('目标编码已被当前或历史物料永久占用', 409);
  if (prefix === 'A1' && code !== old.material_code && db.prepare('SELECT id FROM products WHERE product_code=? COLLATE NOCASE').get(code)) throw new AppError('编码与现有产品编码冲突', 409);
  const after = { ...old, category, subcategory, material_code: code, correction_revision: old.correction_revision + 1 };
  if (after.category === old.category && after.subcategory === old.subcategory && after.material_code === old.material_code) throw new AppError('没有需要纠正的分类或编码', 400);
  const similar = db.prepare(`SELECT id,material_code,spec,package,manufacturer FROM materials WHERE id!=? AND category=? AND subcategory=? AND UPPER(TRIM(IFNULL(spec,'')))=UPPER(TRIM(?))`).all(old.id, category, subcategory, old.spec || '');
  const result = { before: old, after, packBefore: packOf(old), packAfter: pack, suggestedCode: suggested, similar };
  return { ...result, token: digest(result) };
}
export function applyCorrection(id, body, operatorId, db = getDb()) {
  required(db);
  if (!Number.isInteger(Number(operatorId)) || !db.prepare('SELECT id FROM users WHERE id=?').get(Number(operatorId))) throw new AppError('无有效操作人', 403);
  const reason = String(body.reason || '').trim();
  if (!reason) throw new AppError('请填写纠正原因', 400);
  db.exec('BEGIN IMMEDIATE');
  try {
    const preview = previewCorrection(id, body, db);
    if (preview.token !== body.token) throw new AppError('预览已变化，请重新核对后确认', 409);
    if (preview.similar.length && !body.acknowledgeSimilar) throw new AppError('存在疑似重复物料，请先核查确认；系统不会合并', 409);
    db.prepare('INSERT INTO material_corrections(material_id,before_revision,after_revision,before_json,after_json,reason,operator_id) VALUES(?,?,?,?,?,?,?)')
      .run(Number(id), preview.before.correction_revision, preview.after.correction_revision, JSON.stringify(preview.before), JSON.stringify(preview.after), reason, Number(operatorId));
    const result = db.prepare(`UPDATE materials SET material_code=?,category=?,subcategory=?,correction_revision=?,updated_at=datetime('now','localtime') WHERE id=? AND correction_revision=?`)
      .run(preview.after.material_code, preview.after.category, preview.after.subcategory, preview.after.correction_revision, Number(id), preview.before.correction_revision);
    if (result.changes !== 1) throw new AppError('物料已变化，请重新预览', 409);
    db.exec('COMMIT');
    return { id: Number(id), materialCode: preview.after.material_code, revision: preview.after.correction_revision };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function historicalCode(db, source, id, current) {
  if (!correctionAvailable(db) || id == null) return current;
  return db.prepare('SELECT code FROM material_code_snapshots WHERE source_type=? AND source_id=?').get(source, id)?.code || current;
}
export function currentCode(db, materialId, fallback) {
  return materialId ? db.prepare('SELECT material_code FROM materials WHERE id=?').get(materialId)?.material_code || fallback : fallback;
}
export function findMaterialByCode(db, code) {
  const direct = db.prepare('SELECT * FROM materials WHERE material_code=? COLLATE NOCASE').get(String(code).trim());
  if (direct || !correctionAvailable(db)) return direct?.status === 1 ? direct : undefined;
  return db.prepare('SELECT m.* FROM material_code_registry r JOIN materials m ON m.id=r.material_id WHERE r.code=? COLLATE NOCASE AND m.status=1').get(String(code).trim());
}
