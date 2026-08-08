import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate } from '../middleware/auth.js';
import * as pendingStockService from '../services/pendingStockService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, pendingStockService.listPendingStock(req.query));
  } catch (err) {
    return next(err);
  }
});

export default router;
