import { Router } from 'express';
import { ok } from '../utils/response.js';
import { MATERIAL_CATEGORIES } from '../constants/categories.js';

const router = Router();

/** 前端下拉用：固定物料分类 */
router.get('/categories', (_req, res) => {
  return ok(res, MATERIAL_CATEGORIES);
});

export default router;
