import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate } from '../middleware/auth.js';
import * as workbenchService from '../services/workbenchService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, workbenchService.getWorkbench(req.query || {}));
  } catch (err) {
    return next(err);
  }
});

export default router;
