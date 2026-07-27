import { Router } from 'express';
import healthRouter from './health.js';
import metaRouter from './meta.js';
import authRouter from './auth.js';
import materialsRouter from './materials.js';
import inboundsRouter from './inbounds.js';
import outboundsRouter from './outbounds.js';
import adjustsRouter from './adjusts.js';
import inventoryRouter from './inventory.js';
import stockTransactionsRouter from './stockTransactions.js';
import usersRouter from './users.js';

const router = Router();

router.use('/health', healthRouter);
router.use('/meta', metaRouter);
router.use('/auth', authRouter);
router.use('/materials', materialsRouter);
router.use('/users', usersRouter);
router.use('/inbounds', inboundsRouter);
router.use('/outbounds', outboundsRouter);
router.use('/adjusts', adjustsRouter);
router.use('/inventory', inventoryRouter);
router.use('/stock-transactions', stockTransactionsRouter);

export default router;
