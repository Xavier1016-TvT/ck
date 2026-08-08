import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as kitService from '../services/kitService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, kitService.listKits(req.query));
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', (req, res, next) => {
  try {
    return ok(res, kitService.getKit(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/issue', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, kitService.issueKit(req.params.id, req.user?.id), '已发料扣库');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/cancel', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, kitService.cancelKit(req.params.id), '已取消');
  } catch (err) {
    return next(err);
  }
});

export default router;
