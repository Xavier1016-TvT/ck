import { config } from './config/index.js';
import { bootstrapDatabase } from './db/init.js';
import { createApp } from './app.js';
import { startDailyDbBackupScheduler } from './jobs/dailyDbBackup.js';
import { relinkProductBoardMaterials } from './services/productService.js';

bootstrapDatabase();
if (!config.existingDatabaseOnly) try {
  const n = relinkProductBoardMaterials();
  if (n) console.log(`[db] 已按名称补关联 PCB 空板: ${n} 个产品`);
} catch (err) {
  console.warn('[db] 补关联 PCB 跳过:', err?.message || err);
}

const app = createApp();

app.listen(config.port, '0.0.0.0', () => {
  console.log(`[server] SMT 库存系统已启动: http://0.0.0.0:${config.port}`);
  console.log(`[server] 健康检查: http://localhost:${config.port}/api/health`);
  console.log(`[server] 数据库: ${config.dbPath}`);
  if (!config.existingDatabaseOnly) startDailyDbBackupScheduler();
});
