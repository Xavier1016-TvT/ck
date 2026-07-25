import { config } from './config/index.js';
import { bootstrapDatabase } from './db/init.js';
import { createApp } from './app.js';

bootstrapDatabase();

const app = createApp();

app.listen(config.port, () => {
  console.log(`[server] SMT 库存系统后端已启动: http://localhost:${config.port}`);
  console.log(`[server] 健康检查: http://localhost:${config.port}/api/health`);
  console.log(`[server] 物料分类: http://localhost:${config.port}/api/meta/categories`);
});
