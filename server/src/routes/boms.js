import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as bomService from '../services/bomService.js';

const router = Router();
router.use(authenticate);

router.get('/', (req, res, next) => {
  try {
    return ok(res, bomService.listBoms(req.query));
  } catch (err) {
    return next(err);
  }
});

/** POST /api/boms/match-preview —— 导入前物料匹配预览 */
router.post('/match-preview', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, bomService.previewBomMatch(req.body || {}));
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', (req, res, next) => {
  try {
    return ok(res, bomService.getBom(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, bomService.createBom(req.body || {}, req.user?.id), '创建成功');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/reimport', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(
      res,
      bomService.reimportBom(req.params.id, req.body || {}, req.user?.id),
      '已生成新版本'
    );
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, bomService.updateBomMeta(req.params.id, req.body || {}), '保存成功');
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, bomService.deleteBom(req.params.id), '已删除');
  } catch (err) {
    return next(err);
  }
});

export default router;
