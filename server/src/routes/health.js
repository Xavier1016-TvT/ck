import { Router } from 'express';
import { ok } from '../utils/response.js';
import { getDb } from '../db/index.js';

const router = Router();

router.get('/', (_req, res) => {
  try {
    getDb().prepare('SELECT 1 AS ok').get();
    return ok(res, {
      status: 'up',
      time: new Date().toISOString(),
      database: 'ok',
    });
  } catch (err) {
    return res.status(500).json({
      code: 500,
      message: '数据库不可用',
      data: { status: 'down', error: err.message },
    });
  }
});

export default router;
