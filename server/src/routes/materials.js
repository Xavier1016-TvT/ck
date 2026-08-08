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

/** GET /api/materials/:id */
router.get('/:id', (req, res, next) => {
  try {
    const data = materialService.getMaterialById(req.params.id);
    return ok(res, data);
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
