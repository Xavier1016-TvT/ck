import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as supplierService from '../services/supplierService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, supplierService.listSuppliers(req.query));
  } catch (err) {
    return next(err);
  }
});

router.post('/', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, supplierService.createSupplier(req.body || {}), '已创建');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, supplierService.updateSupplier(req.params.id, req.body || {}), '已保存');
  } catch (err) {
    return next(err);
  }
});

export default router;
