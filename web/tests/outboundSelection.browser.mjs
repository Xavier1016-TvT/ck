// Isolated UI regression: all /api requests are mocked; no ERP backend or database is used.
// PLAYWRIGHT_MODULE may point to an existing Playwright installation (no added app dependency).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const server = await createServer({ configFile: false, plugins: [react()], root: fileURLToPath(new URL('../', import.meta.url)), server: { host: '127.0.0.1', port: 5189, strictPort: true } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message); });
  await page.addInitScript(() => localStorage.setItem('smt_inventory_token', 'isolated-test'));
  let quantity = 5000;
  let nextId = 1;
  const orders = { inbounds: {}, outbounds: {}, adjusts: {} };
  const reads = [];
  let delayInboundRead = 0;
  const material = () => ({ id: 1, materialId: 1, materialCode: 'TEST-STM32', spec: 'STM32', package: 'LQFP', quantity, availableQty: quantity, lockedQty: 0, locationRemark: 'A区', openBatchCount: 1 });
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (path === '/api/inbounds/999/confirm') {
      await route.fulfill({ status: 409, json: { code: 409, message: 'simulated failure' } });
      return;
    }
    let payload = {};
    try { payload = request.postDataJSON() || {}; } catch { /* empty POST */ }
    let data = { list: [], total: 0, page: 1, pageSize: 20 };
    if (method === 'GET') reads.push(path + url.search);
    if (path === '/api/auth/me') data = { id: 1, role: 'admin', username: 'test' };
    else if (path === '/api/meta/categories' || path === '/api/categories') data = [];
    else if (path.endsWith('/filter-options')) data = { packages: ['LQFP'], specs: ['STM32'], locations: ['A区'], subcategories: [], brands: [] };
    else if (path === '/api/materials/1') data = material();
    else if (path === '/api/materials') data = { ...data, list: [material()], total: 1 };
    else if (path === '/api/inventory') data = { ...data, list: [material()], total: 1 };
    else if (path === '/api/inventory/1/batches') data = { list: [{ id: 1, remainingQty: 3000, lotNo: 'BATCH-A', inboundBrand: 'A', inboundRemark: '备注A', inboundSupplier: 'S1' }, { id: 2, remainingQty: 2000, lotNo: 'BATCH-B', inboundBrand: 'B', inboundRemark: '备注B', inboundSupplier: 'S2' }] };
    else if (/^\/api\/(inbounds|outbounds|adjusts)(\/|$)/.test(path)) {
      const [, , resource, id, action] = path.split('/');
      const collection = orders[resource];
      if (!id && method === 'POST') {
        const newId = nextId++;
        data = collection[newId] = { ...payload, id: newId, orderNo: `TEST-${resource}-${newId}`, status: 'draft', createdAt: '2026-09-19', items: (payload.items || []).map((item, index) => ({ ...material(), ...item, id: index + 1 })) };
      } else if (action === 'confirm') {
        const order = collection[id];
        if (order.status === 'draft') quantity += (resource === 'outbounds' ? -1 : 1) * order.items.reduce((sum, item) => sum + Number(item.quantity), 0);
        order.status = 'confirmed'; order.confirmedAt = '2026-09-19 12:00:00'; data = order;
      } else if (id && method === 'PUT') {
        data = collection[id] = { ...collection[id], ...payload };
      } else if (id) {
        data = structuredClone(collection[id]);
        if (resource === 'inbounds' && delayInboundRead) await new Promise((resolve) => setTimeout(resolve, delayInboundRead));
      } else data = { ...data, list: Object.values(collection).map((order) => ({ ...material(), ...order, itemCount: order.items.length })), total: Object.keys(collection).length };
    } else if (path === '/api/materials/confusion/lookup') data = { groups: [] };
    else if (path === '/api/workbench') data = { attention: {}, activeOrders: { list: [] }, recentActivity: [] };
    await route.fulfill({ json: { code: 0, data } });
  });
  const base = server.resolvedUrls.local[0];
  await page.goto(`${base}tests/workspaceRefresh.html`);
  const active = () => page.locator('.workspace-page:not([hidden])');
  const go = async (path) => {
    await page.evaluate((target) => window.testNavigate(target), path);
    await page.waitForFunction((target) => location.pathname === target.split('?')[0] && document.querySelector('.workspace-page:not([hidden])'), path);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const waitFor = async (condition, label) => {
    for (let i = 0; i < 100; i++) { if (await condition()) return; await new Promise((resolve) => setTimeout(resolve, 30)); }
    throw new Error(`Timed out: ${label}`);
  };
  await go('/outbounds/new?materialId=1');
  await active().getByRole('button', { name: '确认出库', exact: true }).waitFor();
  const choose = async (label, option) => {
    await active().getByRole('combobox', { name: label, exact: true }).click();
    await page.locator('.ant-select-dropdown:visible').getByText(option, { exact: true }).click();
  };
  await active().getByRole('spinbutton').fill('5000');
  assert.equal(await active().getByText('不足：3000', { exact: true }).count(), 0);
  assert.equal(await active().getByRole('combobox', { name: '选择品牌', exact: true }).count(), 0);
  await choose('出库策略', '指定条件出库');
  await choose('指定类型', '品牌');
  await choose('选择品牌', 'B');
  await active().getByText('符合指定条件：2000', { exact: true }).waitFor();
  await active().getByText('不足：3000', { exact: true }).waitFor();
  await active().getByRole('button', { name: '保存草稿', exact: true }).click();
  await page.waitForURL(/\/outbounds\/\d+$/);
  const saved = Object.values(orders.outbounds)[0];
  assert.equal(saved.items[0].selectionMode, 'restricted');
  assert.equal(saved.items[0].selectionBrand, 'B');
  await active().getByText('符合指定条件：2000', { exact: true }).waitFor();
  await go('/inventory');
  await go(`/outbounds/${saved.id}`);
  await active().getByText('符合指定条件：2000', { exact: true }).waitFor();
  await active().getByRole('button', { name: '返回FIFO自动出库', exact: true }).click();
  assert.equal(await active().getByText('不足：3000', { exact: true }).count(), 0);
  await choose('出库策略', '指定条件出库');
  await choose('指定类型', '批次');
  await choose('选择批次', 'BATCH-B（剩 2000）');
  await active().getByText('符合指定条件：2000', { exact: true }).waitFor();
  await active().getByRole('button', { name: '保存草稿', exact: true }).click();
  await waitFor(() => orders.outbounds[saved.id].items[0].batchId === 2, 'batch selection saved');
  await active().getByRole('button', { name: '返回FIFO自动出库', exact: true }).click();
  await active().getByRole('button', { name: '保存草稿', exact: true }).click();
  await waitFor(() => orders.outbounds[saved.id].items[0].selectionMode === 'fifo', 'normal selection saved');
  assert.equal(orders.outbounds[saved.id].items[0].batchId, null);
  assert.equal(orders.outbounds[saved.id].items[0].selectionBrand, null);
  assert.deepEqual(errors, []);
  console.log('PASS: default FIFO, brand shortage, batch selection, saved policy, workspace retention, reset to FIFO');
} finally { if (browser) await browser.close(); await server.close(); }
