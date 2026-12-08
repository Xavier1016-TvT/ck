import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as adjustService from '../services/adjustService.js';
import { listInventory } from '../services/stockQueryService.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, adjustService.listAdjusts(req.query));
  } catch (err) {
    return next(err);
  }
});

/** 表格导入盘点 —— 须在 /:id 之前 */
router.post('/import', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = adjustService.importAdjust(req.body || {}, req.user.id);
    return ok(res, data, '盘点导入成功');
  } catch (err) {
    return next(err);
  }
});

router.get('/material-candidates', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, listInventory(req.query, { all: req.query.all === '1' }));
  } catch (err) { return next(err); }
});

router.post('/material-snapshot', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const ids = req.body?.materialIds;
    if (!Array.isArray(ids) || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
      throw new AppError('请选择有效物料', 400);
    }
    const find = getDb().prepare(`SELECT m.id AS materialId, m.material_code AS materialCode,
      m.material_name AS materialName, m.spec, m.package, COALESCE(i.quantity,0) AS quantity
      FROM materials m LEFT JOIN inventory i ON i.material_id=m.id WHERE m.id=? AND m.status=1`);
    return ok(res, [...new Set(ids)].map(id => {
      const row = find.get(id);
      if (!row) throw new AppError(`物料 #${id} 不存在或已停用`, 400);
      return row;
    }));
  } catch (err) { return next(err); }
});

router.get('/:id', (req, res, next) => {
  try {
    return ok(res, adjustService.getAdjust(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, adjustService.createAdjust(req.body || {}, req.user.id), '创建成功');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, adjustService.updateAdjust(req.params.id, req.body || {}), '保存成功');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/confirm', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, adjustService.confirmAdjust(req.params.id, req.user.id), '调整确认成功');
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    adjustService.deleteAdjust(req.params.id);
    return ok(res, true, '已删除');
  } catch (err) {
    return next(err);
  }
});

export default router;
