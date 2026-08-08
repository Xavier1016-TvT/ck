import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as userService from '../services/userService.js';

const router = Router();

router.use(authenticate);
router.use(authorize('admin'));

router.get('/', (req, res, next) => {
  try {
    return ok(res, userService.listUsers(req.query));
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', (req, res, next) => {
  try {
    return ok(res, userService.getUser(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/', (req, res, next) => {
  try {
    return ok(res, userService.createUser(req.body || {}), '创建成功');
  } catch (err) {
    return next(err);
  }
});

router.post('/purge-non-admin', (req, res, next) => {
  try {
    return ok(res, userService.deleteNonAdminUsers(req.user.id), '已删除非管理员用户');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', (req, res, next) => {
  try {
    return ok(res, userService.updateUser(req.params.id, req.body || {}, req.user.id), '保存成功');
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/reset-password', (req, res, next) => {
  try {
    userService.resetPassword(req.params.id, req.body || {});
    return ok(res, true, '密码已重置');
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', (req, res, next) => {
  try {
    userService.deleteUser(req.params.id, req.user.id);
    return ok(res, true, '用户已删除');
  } catch (err) {
    return next(err);
  }
});

export default router;
