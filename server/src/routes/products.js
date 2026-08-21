import { Router } from 'express';
import { ok } from '../utils/response.js';
import { authenticate, authorize } from '../middleware/auth.js';
import * as productService from '../services/productService.js';

const router = Router();
router.use(authenticate);

/** POST /api/products/suggest-code —— PCBA 编码 A10001… */
router.post('/suggest-code', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, productService.suggestProductCode(req.body || {}));
  } catch (err) {
    return next(err);
  }
});

/** POST /api/products/suggest-pcb —— 按产品名称匹配 PCB 空板 */
router.post('/suggest-pcb', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, productService.suggestPcbMaterial(req.body || {}));
  } catch (err) {
    return next(err);
  }
});

/** POST /api/products/suggest-pcb —— 按产品名称匹配 PCB 空板 */
router.post('/suggest-pcb', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, productService.suggestPcbMaterial(req.body || {}));
  } catch (err) {
    return next(err);
  }
});

router.get('/', (req, res, next) => {
  try {
    return ok(res, productService.listProducts(req.query));
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', (req, res, next) => {
  try {
    return ok(res, productService.getProduct(req.params.id));
  } catch (err) {
    return next(err);
  }
});

router.post('/', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, productService.createProduct(req.body || {}), '创建成功');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, productService.updateProduct(req.params.id, req.body || {}), '保存成功');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id/components', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, productService.setProductComponents(req.params.id, req.body || {}), '单板清单已保存');
  } catch (err) {
    return next(err);
  }
});

router.put('/:id/knowledge', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, productService.updateKnowledge(req.params.id, req.body || {}), '知识卡已保存');
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', authorize('admin', 'warehouse'), (req, res, next) => {
  try {
    return ok(res, productService.deleteProduct(req.params.id), '已删除');
  } catch (err) {
    return next(err);
  }
});

export default router;
