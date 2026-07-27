import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate } from '../middleware/auth.js';
import { listInventory } from '../services/stockQueryService.js';
import { listBatchesByMaterial } from '../services/inventoryService.js';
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
