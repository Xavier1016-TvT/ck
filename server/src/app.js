import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import apiRouter from './routes/index.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '20mb' }));
  app.use(morgan('dev'));

  const uploadsDir = path.resolve(__dirname, '../uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  app.use('/uploads', express.static(uploadsDir));

  app.use('/api', apiRouter);

  // 生产：托管前端构建产物（web/dist），同一端口访问页面与 API
  const webDist = path.resolve(__dirname, '../../web/dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(webDist, 'index.html'), (err) => {
        if (err) next(err);
      });
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        name: 'SMT Inventory API',
        version: '1.0.0',
        docs: '/api/health',
        hint: '前端未构建：请在 web 目录执行 npm run build',
      });
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
