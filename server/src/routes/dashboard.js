import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate } from '../middleware/auth.js';
import * as dashboardService from '../services/dashboardService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, dashboardService.getDashboardSummary());
  } catch (err) {
    return next(err);
  }
});

export default router;
