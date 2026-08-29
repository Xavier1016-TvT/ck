import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as workOrderService from '../services/workOrderService.js';
import * as purchaseService from '../services/purchaseService.js';
import * as kitService from '../services/kitService.js';
import * as prepListService from '../services/prepListService.js';
import * as lockService from '../services/lockService.js';
import * as purchaseRequestService from '../services/purchaseRequestService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, workOrderService.listWorkOrders(req.query));
  } catch (err) {
    return next(err);
  }
});

router.get('/stats', (req, res, next) => {
  try {
    return ok(res, workOrderService.listWorkOrderStats());
  } catch (err) {
    return next(err);
  }
});

router.get('/prep-lists', (req, res, next) => {
  try {
    return ok(res, prepListService.listPrepLists(req.query));
  } catch (err) {
    return next(err);
  }
});

router.post('/batch-return', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, workOrderService.batchAddShipments(req.body || {}, req.user?.id), '贴回已登记');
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

router.get('/:id/locks', (req, res, next) => {
  try {
    return ok(res, lockService.snapshotLockLines(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/lock-logs', (req, res, next) => {
  try {
    return ok(res, lockService.listLockLogs(req.params.id, req.query));
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/purchase-requests', (req, res, next) => {
  try {
    return ok(res, purchaseRequestService.listByWorkOrder(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/purchase-request-preview', (req, res, next) => {
  try {
    return ok(res, purchaseRequestService.previewForWorkOrder(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/purchase-requests', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = purchaseRequestService.createForWorkOrder(
      req.params.id,
      req.body || {},
      req.user?.id
    );
    return ok(res, data, '已提交采购需求');
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/purchase-progress', (req, res, next) => {
  try {
    return ok(res, purchaseService.purchaseProgress(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/purchase-arrived', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      purchaseService.setPurchaseArrived(req.params.id, req.body || {}),
      '已更新到货确认'
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/locks', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = lockService.saveLocks(req.params.id, req.body || {}, req.user?.id);
    return ok(res, data, '锁定已更新');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/locks/from-stock', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    lockService.lockFromStock(req.params.id, req.user?.id);
    return ok(res, workOrderService.getWorkOrder(req.params.id), '已从可用库存锁定');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/locks/adjust', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    lockService.adjustLock(req.params.id, req.body || {}, req.user?.id);
    return ok(res, workOrderService.getWorkOrder(req.params.id), '锁定已更新');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/locks/transfer', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    lockService.transferLock(req.params.id, req.body || {}, req.user?.id);
    return ok(res, workOrderService.getWorkOrder(req.params.id), '已调拨锁定');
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
    return ok(res, workOrderService.startProduction(req.params.id), '已开始生产');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/confirm-prep', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, workOrderService.confirmPrep(req.params.id), '已确认备料（未扣库存）');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/send-factory', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      workOrderService.sendToFactory(req.params.id, req.body || {}),
      '已送厂'
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/prep-list', (req, res, next) => {
  try {
    return ok(res, prepListService.getPrepList(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/prep-list', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, prepListService.generatePrepList(req.params.id, req.user?.id), '备料表已生成');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id/prep-list', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, prepListService.updatePrepList(req.params.id, req.body || {}), '备料表已保存');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/prep-list/recalc', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, prepListService.recalcPrepList(req.params.id), '已按 BOM 刷新需求');
  } catch (err) {
    return next(err);
  }
});

/** 从单板最新 BOM 重建物料快照，并同步备料需求 */
router.post('/:id/resync-bom', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = prepListService.resyncFromLatestBom(req.params.id);
    return ok(res, data, '已从最新 BOM 同步到本生产单');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/prep-list/print', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, prepListService.markPrepListPrinted(req.params.id), '已记录打印');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/prep-list/confirm-send', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      prepListService.confirmPrepSend(req.params.id, req.body || {}, req.user?.id),
      '已确认寄送并出库'
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/items', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, workOrderService.addWorkOrderItem(req.params.id, req.body || {}), '单板已添加');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/produce', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      workOrderService.addProduceQty(req.params.id, req.body || {}, req.user?.id),
      '生产记录已保存'
    );
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/complete-production', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, workOrderService.completeProduction(req.params.id), '已全部贴回');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/deliveries', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      workOrderService.addDelivery(req.params.id, req.body || {}, req.user?.id),
      '出货批次已登记'
    );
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

router.post('/:id/abort', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, workOrderService.abortWorkOrder(req.params.id), '已中止');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/purchase-from-shortage', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    purchaseService.createFromShortage();
    return ok(res, null);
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
