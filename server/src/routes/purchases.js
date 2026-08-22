import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as purchaseService from '../services/purchaseService.js';
import * as purchaseRequestService from '../services/purchaseRequestService.js';

const router = Router();
router.use(authenticate);

router.get('/requests', (req, res, next) => {
  try {
    return ok(res, purchaseRequestService.listRequests(req.query));
  } catch (err) {
    return next(err);
  }
});

router.get('/requests/:id', (req, res, next) => {
  try {
    return ok(res, purchaseRequestService.getRequest(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/requests/:id/close', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, purchaseRequestService.closeRequest(req.params.id), '已标记处理');
  } catch (err) {
    return next(err);
  }
});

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

router.post('/:id/receipts', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      purchaseService.createReceipt(req.params.id, req.body || {}, req.user?.id),
      '已登记到货'
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/receipts/:receiptId/confirm', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      purchaseService.confirmReceipt(req.params.id, req.params.receiptId, req.user?.id, req.body || {}),
      '已确认入库'
    );
  } catch (err) {
    return next(err);
  }
});

router.put('/:id/receipts/:receiptId', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      purchaseService.saveReceiptDraft(req.params.id, req.params.receiptId, req.body || {}),
      '已暂存'
    );
  } catch (err) {
    return next(err);
  }
});

export default router;
