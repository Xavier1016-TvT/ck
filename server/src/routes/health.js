import { Router } from 'express';
import { ok } from '../utils/response.js';
import { getDb } from '../db/index.js';
import { getDatabaseHealth } from '../services/dbHealthService.js';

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

/** 只读：路径 / 文件信息 / 核心表数量 / integrity_check（不改业务数据） */
router.get('/db', (_req, res, next) => {
  try {
    const data = getDatabaseHealth();
    const httpOk = data.integrityCheck === 'ok' && data.file?.exists;
    if (!httpOk) {
      return res.status(503).json({
        code: 503,
        message: '数据库健康检查未通过',
        data,
      });
    }
    return ok(res, data);
  } catch (err) {
    return next(err);
  }
});

export default router;
