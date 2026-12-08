import { archiveCorrectionHistory, previewArchiveCorrection, applyArchiveCorrection } from '../services/materialArchiveCorrectionService.js';
import { Router } from 'express';
import { getDb } from '../db/index.js';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as materialService from '../services/materialService.js';
import * as confusionService from '../services/confusionService.js';
import { correctionContext, previewCorrection, applyCorrection } from '../services/materialCorrectionService.js';
import { previewMaterialMerge, applyMaterialMerge } from '../services/materialMergeService.js';

const router = Router();

router.use(authenticate);
router.get('/:id/merge-history', (req, res, next) => {
  try {
    const db = getDb();
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='material_merges'").get()) return ok(res, []);
    const hasReversals = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='material_merge_reversals'").get();
    return ok(res, db.prepare(`SELECT x.source_id,x.target_id,x.operator_id,x.reason,x.created_at,
      ${hasReversals ? 'r.created_at' : 'NULL'} AS reversed_at,
      s.material_code AS source_code,t.material_code AS target_code
      FROM material_merges x JOIN materials s ON s.id=x.source_id JOIN materials t ON t.id=x.target_id
      ${hasReversals ? 'LEFT JOIN material_merge_reversals r ON r.source_id=x.source_id' : ''}
      WHERE x.source_id=? OR x.target_id=?`).all(Number(req.params.id),Number(req.params.id)));
  } catch (error) { return next(error); }
});
router.post('/merge-preview', authorize('admin'), (req, res, next) => {
  try { return ok(res, previewMaterialMerge(req.body?.source, req.body?.targetId)); } catch (error) { return next(error); }
});
router.post('/merge', authorize('admin'), (req, res, next) => {
  try { return ok(res, applyMaterialMerge(req.body?.source, req.body || {}, req.user.id)); } catch (error) { return next(error); }
});
router.get('/:id/correction', authorize('admin', 'warehouse'), (req, res, next) => {
  try { return ok(res, correctionContext(req.params.id)); } catch (e) { next(e); }
});
router.post('/:id/correction-preview', authorize('admin', 'warehouse'), (req, res, next) => {
  try { return ok(res, previewCorrection(req.params.id, req.body)); } catch (e) { next(e); }
});
router.post('/:id/correction', authorize('admin', 'warehouse'), (req, res, next) => {
  try { return ok(res, applyCorrection(req.params.id, req.body, req.user.id)); } catch (e) { next(e); }
});

router.get('/:id/archive-correction', authorize('admin'), (req, res, next) => {
  try { return ok(res, archiveCorrectionHistory(req.params.id)); } catch (e) { next(e); }
});
router.post('/:id/archive-correction-preview', authorize('admin'), (req, res, next) => {
  try { return ok(res, previewArchiveCorrection(req.params.id, req.body)); } catch (e) { next(e); }
});
router.post('/:id/archive-correction', authorize('admin'), (req, res, next) => {
  try { return ok(res, applyArchiveCorrection(req.params.id, req.body, req.user.id)); } catch (e) { next(e); }
});

/** GET /api/materials */
router.get('/', (req, res, next) => {
  try {
    const archive = req.user.role === 'admin' ? req.query.archive : undefined;
    const data = materialService.listMaterials({ ...req.query, archive });
    return ok(res, data);
  } catch (err) {
    return next(err);
  }
});

/** GET /api/materials/filter-options —— 表头筛选项 */
router.get('/filter-options', (req, res, next) => {
  try {
    return ok(res, materialService.listMaterialFilterOptions(req.query));
  } catch (err) {
    return next(err);
  }
});

/** POST /api/materials/import —— 必须在 /:id 之前 */
router.post('/import', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const items = req.body?.items;
    const data = materialService.importMaterials(items);
    return ok(res, data, '导入完成');
  } catch (err) {
    return next(err);
  }
});

/** POST /api/materials/suggest-code —— 按分类规则建议编码（不含属性） */
router.post('/suggest-code', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = materialService.suggestMaterialCode(req.body || {});
    return ok(res, data);
  } catch (err) {
    return next(err);
  }
});

/** POST /api/materials/check-code —— 编码是否已存在 */
router.post('/check-code', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = materialService.checkMaterialCode(req.body || {});
    return ok(res, data);
  } catch (err) {
    return next(err);
  }
});

/** POST /api/materials/check-similar —— 保存前查重/类似 */
router.post('/check-similar', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const body = req.body || {};
    const brand =
      body.brand !== undefined
        ? body.brand
        : body.manufacturer !== undefined
          ? body.manufacturer
          : null;
    const data = {
      material_code: String(body.materialCode || '').trim(),
      material_name: String(body.materialName || '').trim(),
      spec: body.spec != null ? String(body.spec).trim() : null,
      package: body.package != null ? String(body.package).trim() : null,
      manufacturer: brand != null && brand !== '' ? String(brand).trim() : null,
      brand: brand != null && brand !== '' ? String(brand).trim() : null,
      remark: body.remark != null ? String(body.remark).trim() : null,
      category: body.category,
    };
    const result = materialService.findDuplicateOrSimilar(data, {
      excludeId: body.excludeId || null,
    });
    return ok(res, result);
  } catch (err) {
    return next(err);
  }
});

/** POST /api/materials/confusion/lookup —— 出入库查已确认易混淆 */
router.post('/confusion/lookup', (req, res, next) => {
  try {
    const ids = req.body?.materialIds || req.body?.ids || [];
    return ok(res, confusionService.lookupConfirmedConfusion(ids));
  } catch (err) {
    return next(err);
  }
});

/** GET /api/materials/:id */
router.get('/:id', (req, res, next) => {
  try {
    const data = materialService.getMaterialById(req.params.id);
    return ok(res, data);
  } catch (err) {
    return next(err);
  }
});

/** GET /api/materials/:id/bom-refs —— 被哪些产品 BOM 引用 */
router.get('/:id/bom-refs', (req, res, next) => {
  try {
    const list = materialService.listMaterialBomRefs(req.params.id);
    return ok(res, { list });
  } catch (err) {
    return next(err);
  }
});

/** GET /api/materials/:id/confusion —— 档案：已确认 + 系统匹配候选 */
router.get('/:id/confusion', (req, res, next) => {
  try {
    return ok(res, confusionService.getConfusionBoard(req.params.id));
  } catch (err) {
    return next(err);
  }
});

/** POST /api/materials/:id/confusion —— 标记易混淆 / 忽略 */
router.post('/:id/confusion', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const relatedId = req.body?.relatedMaterialId ?? req.body?.relatedId;
    const status = req.body?.status === 'ignored' ? 'ignored' : 'confused';
    return ok(
      res,
      confusionService.upsertConfusion(req.params.id, relatedId, status, req.user?.id),
      status === 'ignored' ? '已忽略' : '已标记为易混淆'
    );
  } catch (err) {
    return next(err);
  }
});

/** DELETE /api/materials/:id/confusion/:relatedId —— 解除 / 取消忽略 */
router.delete('/:id/confusion/:relatedId', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      confusionService.removeConfusion(req.params.id, req.params.relatedId),
      '已解除'
    );
  } catch (err) {
    return next(err);
  }
});

/** PUT /api/materials/:id/knowledge —— 物料知识卡 */
router.put('/:id/knowledge', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = materialService.updateMaterialKnowledge(req.params.id, req.body || {});
    return ok(res, data, '知识卡已保存');
  } catch (err) {
    return next(err);
  }
});

/** POST /api/materials */
router.post('/', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = materialService.createMaterial(req.body || {});
    return ok(res, data, '创建成功');
  } catch (err) {
    return next(err);
  }
});

/** PUT /api/materials/:id */
router.put('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = materialService.updateMaterial(req.params.id, req.body || {});
    return ok(res, data, '保存成功');
  } catch (err) {
    return next(err);
  }
});

/** DELETE /api/materials/:id */
router.delete('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = materialService.deleteMaterial(req.params.id);
    return ok(res, data, '已删除');
  } catch (err) {
    return next(err);
  }
});

/** PATCH /api/materials/:id/status */
router.patch('/:id/status', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = materialService.updateMaterialStatus(req.params.id, req.body?.status);
    return ok(res, data, '状态已更新');
  } catch (err) {
    return next(err);
  }
});

export default router;
