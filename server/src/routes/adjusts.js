import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as adjustService from '../services/adjustService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, adjustService.listAdjusts(req.query));
  } catch (err) {
    return next(err);
  }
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
