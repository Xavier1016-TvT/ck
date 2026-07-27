import { config } from './config/index.js';
import { bootstrapDatabase } from './db/init.js';
import { createApp } from './app.js';

bootstrapDatabase();

const app = createApp();

app.listen(config.port, '0.0.0.0', () => {
  console.log(`[server] SMT 库存系统已启动: http://0.0.0.0:${config.port}`);
  console.log(`[server] 健康检查: http://localhost:${config.port}/api/health`);
});
