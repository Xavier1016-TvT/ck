/**
 * 从完整 .db 备份恢复到生产库路径（默认 /mnt/data/inventory.db 或 DB_PATH）
 *
 * 警告：恢复前请停止仓库服务，避免 SQLite 正在写入时覆盖文件。
 *
 * 用法：
 *   node scripts/restore-db-file.js path/to/inventory_backup_....db
 *   npm run db:restore -- path/to/inventory_backup_....db
 *
 * 可选：
 *   DB_PATH=/mnt/data/inventory.db node scripts/restore-db-file.js ./backups/xxx.db
 *
 * 恢复前会自动把当前库复制为：
 *   inventory_backup_before_restore_YYYY-MM-DD_HH-mm-ss.db
 */
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import dotenv from 'dotenv';
import { restoreDatabaseFile } from '../src/services/dbBackupService.js';
import { config } from '../src/config/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function main() {
  const backupArg = process.argv[2];
  if (!backupArg) {
    console.error('用法: node scripts/restore-db-file.js <备份.db路径>');
    console.error('示例: node scripts/restore-db-file.js ./data/backups/inventory_backup_2026-07-28_02-00-00.db');
    process.exit(1);
  }

  const backupPath = path.resolve(backupArg);
  const target = config.dbPath;

  console.log('[restore]');
  console.log('IMPORTANT: 请确认仓库服务已停止，再继续恢复。');
  console.log(`backup: ${backupPath}`);
  console.log(`target: ${target}`);

  const result = restoreDatabaseFile(backupPath, target);
  console.log('[restore]');
  console.log(`time: ${new Date().toISOString()}`);
  console.log(`source: ${result.restoredFrom}`);
  console.log(`target: ${result.targetDbPath}`);
  console.log(`safety: ${result.safetyBackupPath || '(none)'}`);
  console.log(`size: ${result.sizeBytes}`);
  console.log('status: restore_success');
  console.log('下一步: 重新启动服务 (npm start / 云托管会自动拉起新实例)');
}

const runningDirectly =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (runningDirectly) {
  try {
    main();
  } catch (err) {
    console.error('[restore]');
    console.error(`time: ${new Date().toISOString()}`);
    console.error('status: failed');
    console.error(`error: ${err.message}`);
    process.exit(1);
  }
}
