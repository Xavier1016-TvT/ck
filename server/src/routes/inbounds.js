import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as inboundService from '../services/inboundService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, inboundService.listInbounds(req.query));
  } catch (err) {
    return next(err);
  }
});

/** 表格导入入库 —— 须在 /:id 之前 */
router.post('/import', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = inboundService.importInbound(req.body || {}, req.user.id);
    return ok(res, data, '入库导入成功');
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', (req, res, next) => {
  try {
    return ok(res, inboundService.getInbound(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, inboundService.createInbound(req.body || {}, req.user.id), '创建成功');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, inboundService.updateInbound(req.params.id, req.body || {}), '保存成功');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/confirm', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, inboundService.confirmInbound(req.params.id, req.user.id), '入库确认成功');
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    inboundService.deleteInbound(req.params.id);
    return ok(res, true, '已删除');
  } catch (err) {
    return next(err);
  }
});

export default router;
