import { Router } from 'express';
import healthRouter from './health.js';
import metaRouter from './meta.js';
import authRouter from './auth.js';
import materialsRouter from './materials.js';

const router = Router();

router.use('/health', healthRouter);
router.use('/meta', metaRouter);
router.use('/auth', authRouter);
router.use('/materials', materialsRouter);

// 后续模块在此挂载：
// router.use('/inbounds', inboundsRouter);
// router.use('/outbounds', outboundsRouter);
// router.use('/adjusts', adjustsRouter);
// router.use('/inventory', inventoryRouter);
// router.use('/stock-transactions', transactionsRouter);
// router.use('/users', usersRouter);

export default router;
