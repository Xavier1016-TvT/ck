import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { clearBusinessData } from '../services/maintenanceService.js';
import {
  backupDatabaseFile,
  getDatabaseHealth,
} from '../services/dbHealthService.js';

const router = Router();

router.use(authenticate);
router.use(authorize('admin'));

/** 只读库体检（管理员；与 GET /api/health/db 同内容） */
router.get('/db-health', (_req, res, next) => {
  try {
    return ok(res, getDatabaseHealth());
  } catch (err) {
    return next(err);
  }
});

/** 完整 SQLite 文件备份（VACUUM INTO，带时间戳） */
router.post('/backup-db', (_req, res, next) => {
  try {
    return ok(res, backupDatabaseFile(), '数据库文件备份完成');
  } catch (err) {
    return next(err);
  }
});

/** 清空业务数据（保留物料档案、用户） */
router.post('/clear-business-data', (_req, res, next) => {
  try {
    return ok(res, clearBusinessData(), '业务数据已清空');
  } catch (err) {
    return next(err);
  }
});

export default router;
