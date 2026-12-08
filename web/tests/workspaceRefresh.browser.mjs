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
  let quantity = 100;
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
    else if (path === '/api/inventory/1/batches') data = { list: [{ id: 1, remainingQty: quantity, lotNo: 'TEST-BATCH', inboundQty: 100 }] };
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
    await page.waitForFunction((target) => location.pathname === target.split('?')[0] &&
      [...document.querySelectorAll('[role=tab][aria-selected=true]')].some(el => el.id.endsWith('-tab-' + target.split('?')[0])), path);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const api = (name, ...args) => page.evaluate(async ({ name, args }) => { const stock = await import('/src/api/stock.js'); return stock[name](...args); }, { name, args });
  const waitFor = async (condition, label) => {
    for (let i = 0; i < 100; i++) { if (await condition()) return; await new Promise((resolve) => setTimeout(resolve, 30)); }
    throw new Error(`Timed out: ${label}`);
  };
  const readCount = (path) => reads.filter((url) => url.split('?')[0] === path).length;
  await active().getByPlaceholder('搜索编码 / 型号 / 规格 / 功能（如 LDO）').fill('STM32');
  await active().getByPlaceholder('搜索编码 / 型号 / 规格 / 功能（如 LDO）').press('Enter');
  await waitFor(() => reads.some((url) => url.startsWith('/api/inventory?') && url.includes('q=STM32')), 'inventory search');
  await active().locator('th').filter({ hasText: /^库位$/ }).locator('.ant-table-filter-trigger').click();
  const filter = page.locator('.ant-table-filter-dropdown:visible');
  await filter.getByText('A区', { exact: true }).click();
  await filter.getByRole('button', { name: /OK|确\s*定/ }).click();
  await waitFor(() => reads.some((url) => url.startsWith('/api/inventory?') && new URL(url, base).searchParams.get('location') === 'A区'), 'inventory location filter');
  await go('/inbounds');
  await active().getByRole('heading', { name: '入库单', exact: true }).waitFor();
  await go('/outbounds');
  await active().getByRole('heading', { name: '出库单', exact: true }).waitFor();
  await go('/materials');
  await active().getByText('TEST-STM32', { exact: true }).first().waitFor();
  const inventoryReads = readCount('/api/inventory');
  // A/B/C/D: use the real editor buttons and real API client against an in-memory backend.
  for (const [resource, confirmText, expected] of [['inbounds', '确认入库', 101], ['outbounds', '确认出库', 100]]) {
    await go(`/${resource}/new?materialId=1`);
    await active().getByRole('button', { name: confirmText, exact: true }).click();
    await page.waitForURL(new RegExp(`/${resource}/\\d+$`));
    await active().getByRole('heading', { name: resource === 'inbounds' ? /^入库单详情/ : /^出库单详情/ }).waitFor();
    await active().getByRole('button', { name: /返\s*回/ }).click();
    await active().getByText('已确认', { exact: true }).first().waitFor();
    assert.equal(readCount('/api/inventory'), inventoryReads + (resource === 'outbounds' ? 1 : 0), 'hidden stock page must not fetch');
    await go('/inventory');
    await waitFor(async () => (await active().locator('td strong').allTextContents()).includes(String(expected)), 'fresh stock quantity');
    assert.equal(await active().getByPlaceholder('搜索编码 / 型号 / 规格 / 功能（如 LDO）').inputValue(), 'STM32');
    assert.equal(new URL(reads.filter((url) => url.startsWith('/api/inventory?')).at(-1), base).searchParams.get('location'), 'A区');
  }
  console.log('PASS A-D: editor create/confirm -> cached list and stock update; inventory search retained');
  // E: actual unsaved editor input survives stock mutations and tab switches.
  await go('/outbounds/new?materialId=1');
  await active().locator('.ant-input-number-input').first().fill('777');
  await go('/materials');
  const extra = await api('createInbound', { inboundType: 'purchase', items: [{ materialId: 1, quantity: 3 }] });
  await api('confirmInbound', extra.id);
  await go('/outbounds/new');
  assert.equal(await active().locator('.ant-input-number-input').first().inputValue(), '777');
  await waitFor(async () => (await active().innerText()).includes('674'), 'shortage recomputed without losing draft');
  console.log('PASS E: draft quantity retained and shortage updated after stock change');
  // A dirty saved editor defers document reload, and response races cannot overwrite new typing.
  const draft = await api('createInbound', { inboundType: 'purchase', warehouseRemark: 'original', items: [{ materialId: 1, quantity: 2 }] });
  await go(`/inbounds/${draft.id}`);
  await active().getByRole('heading', { name: '编辑入库单', exact: true }).waitFor();
  const location = active().locator('form input').last();
  await waitFor(async () => await location.inputValue() === 'original', 'load draft');
  await location.fill('unsaved-local');
  await go('/inventory');
  await api('updateInbound', draft.id, { warehouseRemark: 'remote' });
  await go(`/inbounds/${draft.id}`);
  assert.equal(await location.inputValue(), 'unsaved-local');
  await active().getByRole('button', { name: '保存草稿', exact: true }).click();
  await waitFor(() => orders.inbounds[draft.id].warehouseRemark === 'unsaved-local', 'save draft');
  await new Promise((resolve) => setTimeout(resolve, 150));
  delayInboundRead = 250;
  const beforeReload = readCount(`/api/inbounds/${draft.id}`);
  await api('updateInbound', draft.id, { warehouseRemark: 'remote-delayed' });
  await waitFor(() => readCount(`/api/inbounds/${draft.id}`) > beforeReload, 'saved guard cleared and refresh started');
  await location.fill('typed-during-request', { force: true });
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(await location.inputValue(), 'typed-during-request');
  console.log('PASS: dirty saved form deferred, saved guard clears, async response cannot overwrite new input');
  // F: related purchase/production lists refresh lazily; failures do not notify.
  await go('/purchases');
  await waitFor(() => readCount('/api/purchases') > 0, 'purchase list loaded');
  await go('/production');
  await waitFor(() => readCount('/api/work-orders') > 0, 'production list loaded');
  await go('/inventory');
  const beforeFailure = readCount('/api/inventory');
  await api('confirmInbound', 999).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(readCount('/api/inventory'), beforeFailure);
  const beforePurchase = readCount('/api/purchases');
  const beforeProduction = readCount('/api/work-orders');
  await page.evaluate(async () => {
    const { confirmPurchaseReceipt } = await import('/src/api/purchases.js');
    await confirmPurchaseReceipt(1, 1);
  });
  assert.equal(readCount('/api/purchases'), beforePurchase);
  assert.equal(readCount('/api/work-orders'), beforeProduction);
  await waitFor(() => readCount('/api/inventory') > beforeFailure, 'receipt invalidates stock');
  await go('/purchases');
  await waitFor(() => readCount('/api/purchases') > beforePurchase, 'receipt invalidates purchase list');
  await go('/production');
  await waitFor(() => readCount('/api/work-orders') > beforeProduction, 'receipt invalidates production list');
  const beforeShipment = readCount('/api/inventory');
  await page.evaluate(async () => {
    const { stockShipment } = await import('/src/api/workOrders.js');
    await stockShipment(1, 1);
  });
  assert.equal(readCount('/api/inventory'), beforeShipment);
  await go('/inventory');
  await waitFor(() => readCount('/api/inventory') > beforeShipment, 'production stock invalidates inventory');
  const unchanged = readCount('/api/inventory');
  await go('/materials');
  await go('/inventory');
  assert.equal(readCount('/api/inventory'), unchanged, 'switching clean tabs does not blindly refresh');
  console.log('PASS F: receipt/production updates invalidate related lists and stock; failed writes and clean tab switches do not refetch');
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('\n')}`);
} finally {
  await browser?.close();
  await server.close();
}
