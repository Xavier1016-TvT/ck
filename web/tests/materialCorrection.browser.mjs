// Uses a fresh copy of an explicitly supplied backup. Never connects to the running ERP.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
assert.ok(process.env.MATERIAL_CORRECTION_TEST_BACKUP, '必须提供隔离备份路径');
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'material-ui-')), 'test.db');
fs.copyFileSync(process.env.MATERIAL_CORRECTION_TEST_BACKUP, process.env.DB_PATH);
process.env.DB_OPEN_EXISTING_ONLY = '1';
process.env.JWT_SECRET = 'isolated-material-correction-test';
const { initDatabase, closeDatabase } = await import('../../server/src/db/index.js');
const { installMaterialCorrection } = await import('../../server/src/db/materialCorrectionSchema.js');
const { signToken } = await import('../../server/src/middleware/auth.js');
const { createApp } = await import('../../server/src/app.js');
const db = initDatabase();
const fingerprint = () => {
  const hash = createHash('sha256');
  for (const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('materials','sqlite_sequence') AND name NOT LIKE 'material_code_%' AND name!='material_corrections' ORDER BY name").all()) hash.update(name).update(JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()));
  return hash.digest('hex');
};
const before = fingerprint();
db.exec('BEGIN'); installMaterialCorrection(db); db.exec('COMMIT');
const material = db.prepare("SELECT * FROM materials WHERE category='semiconductor' AND subcategory='IC' ORDER BY id LIMIT 1").get();
const user = db.prepare("SELECT * FROM users WHERE role='admin' LIMIT 1").get();
const manual = process.argv.includes('--manual');
const api = await new Promise((resolve) => { const s = createApp().listen(0, '127.0.0.1', () => resolve(s)); });
const manualSession = { name: 'isolated-manual-session', configureServer(vite) {
  vite.middlewares.use('/__material_test_session', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ token: signToken(user), materialId: material.id }));
  });
} };
const server = await createServer({ configFile: false, plugins: [react(), ...(manual ? [manualSession] : [])], root: fileURLToPath(new URL('../', import.meta.url)), server: { host: '127.0.0.1', port: 5191, strictPort: true, proxy: { '/api': `http://127.0.0.1:${api.address().port}` } } });
let browser;
try {
  await server.listen();
  if (manual) {
    console.log(`隔离验收数据库：${process.env.DB_PATH}`);
    console.log('手动打开：http://127.0.0.1:5191/tests/materialCorrection.html?manual=1');
    console.log('仅使用备份副本；结束请按 Ctrl+C。完整系统入口为同端口 /materials。');
    await new Promise((resolve) => process.once('SIGINT', resolve));
    console.log(fingerprint() === before ? '原有业务表未改变' : '测试副本业务表有变化，请检查是否进行了额外业务操作');
  } else {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) });
  const page = await browser.newPage({viewport: {width: 1500, height: 1100}});
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript((token) => localStorage.setItem('smt_inventory_token', token), signToken(user));
  await page.goto(`http://127.0.0.1:5191/tests/materialCorrection.html?id=${material.id}`);
  await page.getByRole('button', {name: '分类/编码纠正', exact: true}).click();
  const dialog = page.getByRole('dialog').filter({has: page.getByText('目标编码', {exact:true})});
  await dialog.getByLabel('纠正原因').fill('隔离界面验收：纠正编码');
  await page.evaluate(() => window.setTestActive(false));
  await dialog.waitFor({state:'hidden'});
  await page.evaluate(() => window.setTestActive(true));
  await dialog.waitFor({state:'visible'});
  assert.equal(await dialog.getByLabel('纠正原因').inputValue(), '隔离界面验收：纠正编码');
  await dialog.getByRole('button', {name:'建议未使用编码'}).click();
  await dialog.getByRole('button', {name:'确认纠正'}).waitFor();
  const ack = dialog.getByRole('checkbox'); if (await ack.count()) await ack.check();
  const response = page.waitForResponse((r) => r.url().endsWith(`/api/materials/${material.id}/correction`) && r.request().method()==='POST');
  await dialog.getByRole('button', {name:'确认纠正'}).click();
  assert.equal((await response).status(), 200);
  await dialog.waitFor({state:'hidden'});
  const current = db.prepare('SELECT * FROM materials WHERE id=?').get(material.id);
  assert.notEqual(current.material_code, material.material_code);
  assert.equal(current.package, material.package);
  assert.equal(fingerprint(), before, 'UI操作不得修改原有业务表');
  assert.deepEqual(errors, []);
  console.log('PASS: real archive entry, preview, save, tab draft retention and business table isolation');
  }
} finally {
  await browser?.close(); await server.close(); await new Promise((resolve) => api.close(resolve)); closeDatabase();
}
