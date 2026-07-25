import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate } from '../middleware/auth.js';
import * as authService from '../services/authService.js';

const router = Router();

/** POST /api/auth/login */
router.post('/login', (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    const data = authService.login(username, password);
    return ok(res, data, '登录成功');
  } catch (err) {
    return next(err);
  }
});

/** GET /api/auth/me */
router.get('/me', authenticate, (req, res, next) => {
  try {
    const user = authService.getUserById(req.user.id);
    return ok(res, user);
  } catch (err) {
    return next(err);
  }
});

export default router;
