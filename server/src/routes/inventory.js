import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { listInventory, listInventoryFilterOptions } from '../services/stockQueryService.js';
import { convertMaterialStock, listBatchesByMaterial } from '../services/inventoryService.js';
import { listUpdatableBatches, updateBatchLocations } from '../services/locationUpdateService.js';
import * as lockService from '../services/lockService.js';
import { AppError } from '../utils/AppError.js';
import { batchFreezeHistory, changeBatchFreeze } from '../services/batchFreezeService.js';
import { batchFreezeAvailable } from '../db/batchFreezeSchema.js';
import { getDb } from '../db/index.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, listInventory(req.query));
  } catch (err) {
    return next(err);
  }
});

/** 库存表头筛选项 */
router.get('/filter-options', (req, res, next) => {
  try {
    return ok(res, listInventoryFilterOptions());
  } catch (err) {
    return next(err);
  }
});

/** 库位更新：在库批次列表 */
router.get('/location-update/batches', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, listUpdatableBatches(req.query));
  } catch (err) {
    return next(err);
  }
});

/** 库位更新：批量改 inbound_items.location_remark */
router.post('/location-update', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = updateBatchLocations(req.body || {});
    return ok(res, data, `已更新 ${data.updated} 条库位`);
  } catch (err) {
    return next(err);
  }
});

/** 物料转换：错误编码库存转到正确编码 */
router.post('/convert', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    const data = convertMaterialStock({
      ...(req.body || {}),
      operatorId: req.user.id,
    });
    return ok(res, data, '转换成功');
  } catch (err) {
    return next(err);
  }
});

/** 某物料的锁定明细（预留，非扣账） */
router.get('/:materialId/locks', (req, res, next) => {
  try {
    const materialId = Number(req.params.materialId);
    if (!materialId) throw new AppError('物料无效', 400);
    return ok(res, lockService.listLocksByMaterial(materialId));
  } catch (err) {
    return next(err);
  }
});

/** 某物料的批次明细 */
router.get('/:materialId/batches', (req, res, next) => {
  try {
    const materialId = Number(req.params.materialId);
    if (!materialId) throw new AppError('物料无效', 400);
    const includeClosed = String(req.query.includeClosed || '') === '1';
    const list = listBatchesByMaterial(materialId, { includeClosed });
    return ok(res, { list, materialId, freezeAvailable: batchFreezeAvailable(getDb()) });
  } catch (err) {
    return next(err);
  }
});

router.get('/batches/:batchId/freeze', (req, res, next) => {
  try {
    return ok(res, batchFreezeHistory(Number(req.params.batchId)));
  } catch (err) { return next(err); }
});

router.post('/batches/:batchId/freeze', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, changeBatchFreeze(Number(req.params.batchId), req.body || {}, req.user.id));
  } catch (err) { return next(err); }
});

export default router;
