import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as purchaseService from '../services/purchaseService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, purchaseService.listPurchases(req.query));
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', (req, res, next) => {
  try {
    return ok(res, purchaseService.getPurchase(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, purchaseService.createPurchase(req.body || {}, req.user?.id), '创建成功');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, purchaseService.updatePurchase(req.params.id, req.body || {}), '保存成功');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/status', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      purchaseService.setPurchaseStatus(req.params.id, req.body?.status),
      '状态已更新'
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/receive', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, purchaseService.receivePurchase(req.params.id, req.user?.id), '已收货入库');
  } catch (err) {
    return next(err);
  }
});

export default router;
