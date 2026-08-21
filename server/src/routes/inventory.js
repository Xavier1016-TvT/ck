import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { listInventory, listInventoryFilterOptions } from '../services/stockQueryService.js';
import { convertMaterialStock, listBatchesByMaterial } from '../services/inventoryService.js';
import * as lockService from '../services/lockService.js';
import { AppError } from '../utils/AppError.js';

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
    return ok(res, { list, materialId });
  } catch (err) {
    return next(err);
  }
});

export default router;
