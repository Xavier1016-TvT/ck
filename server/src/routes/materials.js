import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as materialService from '../services/materialService.js';

const router = Router();

router.use(authenticate);

/** GET /api/materials */
router.get('/', (req, res, next) => {
  try {
    const data = materialService.listMaterials(req.query);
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
