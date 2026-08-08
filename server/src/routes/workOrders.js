import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as workOrderService from '../services/workOrderService.js';
import * as purchaseService from '../services/purchaseService.js';
import * as kitService from '../services/kitService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, workOrderService.listWorkOrders(req.query));
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', (req, res, next) => {
  try {
    return ok(res, workOrderService.getWorkOrder(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, workOrderService.createWorkOrder(req.body || {}, req.user?.id), '创建成功');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, workOrderService.updateWorkOrder(req.params.id, req.body || {}), '保存成功');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id/milestones', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      workOrderService.updateMilestones(req.params.id, req.body || {}),
      '节点已更新'
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/start-production', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, workOrderService.startProduction(req.params.id), '已进入生产中');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/shipments', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      workOrderService.addShipment(req.params.id, req.body || {}, req.user?.id),
      '贴回已登记'
    );
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/:id/shipments/:shipmentId/stock',
  authorize('admin', 'warehouse'),
  (req, res, next) => {
    try {
      return ok(
        res,
        workOrderService.stockShipment(req.params.id, req.params.shipmentId, req.user?.id),
        '成品已入库'
      );
    } catch (err) {
      return next(err);
    }
  }
);

router.post('/:id/close', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, workOrderService.closeWorkOrder(req.params.id, req.body || {}), '已结单');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/purchase-from-shortage', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      purchaseService.createFromShortage(req.params.id, req.body || {}, req.user?.id),
      '已生成采购单'
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/kit', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      kitService.createKitFromWorkOrder(req.params.id, req.body || {}, req.user?.id),
      '已生成配料单'
    );
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, workOrderService.deleteWorkOrder(req.params.id), '已删除');
  } catch (err) {
    return next(err);
  }
});

export default router;
