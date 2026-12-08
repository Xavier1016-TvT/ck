// Fully isolated browser test: every API request is fulfilled in memory; no database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
// Test-only instrumentation: render/mount counts without touching app production code.
const counts = { name: 'workspace-test-counts', enforce: 'pre', transform(code, id) {
  if (!id.replaceAll('\\', '/').endsWith('/src/workspace/WorkspaceRoutes.jsx')) return;
  return "import {useEffect as testEffect} from 'react';\n" + code.replace(
    'function WorkspaceRoutes({ location }) {',
    `function WorkspaceRoutes({ location }) {
      const key = location.pathname;
      const metrics = window.routeMetrics ||= {};
      const entry = metrics[key] ||= {renders:0,mounts:0,unmounts:0}; entry.renders++;
      testEffect(() => {entry.mounts++;return () => {entry.unmounts++;};}, []);`
  );
}};
const server = await createServer({ configFile: false, plugins: [counts, react()], root: fileURLToPath(new URL('../', import.meta.url)), server: { host: '127.0.0.1', port: 5189, strictPort: true } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({headless:true, ...(process.env.BROWSER_EXECUTABLE ? {executablePath:process.env.BROWSER_EXECUTABLE} : {})});
  const page = await browser.newPage({viewport:{width:1366,height:800}});
  const errors = [], reads = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  let role = 'admin';
  await page.addInitScript(() => localStorage.setItem('smt_inventory_token', 'isolated'));
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    assert.equal(request.method(), 'GET', 'performance test must not write business data');
    reads.push(path + url.search);
    const material = i => ({id:i,materialId:i,materialCode:`TEST-${i}`,name:`物料 ${i}`,spec:`STM32-LQFP-${i}`,package:'LQFP',quantity:100,availableQty:100,lockedQty:0,locationRemark:'A区',openBatchCount:1});
    let data = {list:[],total:0,page:1,pageSize:20};
    if (path === '/api/auth/me') data = {id:1,role,username:'test'};
    else if (path.includes('categories')) data = [];
    else if (path.endsWith('/filter-options')) data = {packages:['LQFP'],specs:['STM32'],locations:['A区'],subcategories:[],brands:[]};
    else if (path === '/api/materials/1') data = material(1);
    else if (path === '/api/materials' || path === '/api/inventory') data = {...data,list:Array.from({length:20},(_,i)=>material(i+1)),total:100};
    else if (path === '/api/workbench') data = {attention:{},activeOrders:{list:[]},recentActivity:[]};
    else if (path === '/api/materials/confusion/lookup') data = {groups:[]};
    await route.fulfill({json:{code:0,data}});
  });
  const base = server.resolvedUrls.local[0];
  const active = () => page.locator('.workspace-page:not([hidden])');
  await page.goto(base + 'tests/workspacePerformance.html');
  await active().getByText('TEST-1',{exact:true}).first().waitFor({timeout:15000}).catch(async e=>{
    console.error('requests', reads, 'DOM', await page.locator('body').innerText()); throw e;
  });
  const go = async path => {
    await page.evaluate(path => window.testNavigate(path), path);
    await page.waitForFunction(path => location.pathname === path && [...document.querySelectorAll('[role=tab][aria-selected=true]')].some(el=>el.id.endsWith('-tab-'+path)),path.split('?')[0]);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  };
  const search = active().getByPlaceholder('搜索编码 / 型号 / 规格 / 功能（如 LDO）');
  await search.fill('STM32'); await search.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.workspace-page:not([hidden]) .ant-spin-spinning'));
  // Native scroll is genuine page state, not a synthetic animation.
  await page.evaluate(() => window.scrollTo(0,300));
  const scrollBefore = await page.evaluate(() => scrollY);
  for (const path of ['/inbounds','/outbounds','/materials','/outbounds/new?materialId=1']) await go(path);
  await active().locator('.ant-input-number-input').first().fill('777');
  await go('/inventory');
  assert.equal(await search.inputValue(),'STM32');
  assert.equal(await page.evaluate(() => scrollY),scrollBefore,'scroll restored');
  const mountsBefore = await page.evaluate(() => structuredClone(window.routeMetrics));
  const readsBefore = reads.length;
  const timings = [], commits = [], renderDeltas = [];
  // Real AntD tab clicks, no navigation bridge for measured switching.
  for (let i=0;i<24;i++) {
    const target = ['/materials','/inbounds','/outbounds','/inventory'][i%4];
    const result = await page.evaluate(async target => {
      const before = structuredClone(window.routeMetrics), start = performance.now();
      window.workspaceCommits.length = 0;
      const el = [...document.querySelectorAll('[role=tab]')].find(el=>el.id.endsWith(`-tab-${target}`));
      if (!el) throw Error(`Missing tab ${target}: `+[...document.querySelectorAll('[role=tab]')].map(e=>e.id).join(','));
      el.click();
      await new Promise((resolve,reject) => {
        const check = () => {
          if (location.pathname === target && el.getAttribute('aria-selected') === 'true') resolve();
          else if (performance.now()-start>10000) reject(Error('Switch did not commit: '+target));
          else requestAnimationFrame(check);
        }; check();
      });
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      return {elapsed:performance.now()-start,commits:window.workspaceCommits.slice(),deltas:Object.fromEntries(Object.entries(window.routeMetrics).map(([key,value])=>[key,value.renders-(before[key]?.renders||0)])),active:document.querySelector('.workspace-page:not([hidden])')?.getAttribute('data-workspace-path')};
    },target);
    timings.push(result.elapsed); commits.push(result.commits); renderDeltas.push(result.deltas);
    assert.equal(new URL(page.url()).pathname,target);
  }
  assert.equal(reads.length,readsBefore,'clean switches must not request APIs');
  const apiRequestsDuringSwitch = reads.length-readsBefore;
  assert.ok(renderDeltas.every(delta=>Object.values(delta).every(count=>count===0)),
    'retained route trees must not render just because another tab activated');
  const mountsAfter = await page.evaluate(() => window.routeMetrics);
  for (const [key,value] of Object.entries(mountsBefore)) {
    assert.equal(mountsAfter[key].mounts,value.mounts,'no remount '+key);
    assert.equal(mountsAfter[key].unmounts,value.unmounts,'no unmount '+key);
  }
  await go('/outbounds/new');
  assert.equal(await active().locator('.ant-input-number-input').first().inputValue(),'777','unsaved input retained');
  const draftTab = page.getByRole('tab',{name:'新建出库单',exact:true});
  await draftTab.locator('..').getByRole('button',{name:/remove|关闭/}).click();
  await page.getByRole('button',{name:'继续编辑',exact:true}).click();
  assert.equal(await active().locator('.ant-input-number-input').first().inputValue(),'777','cancel close keeps draft');
  // Close a clean cached tab, then reopen. Verify real cleanup and fresh read.
  const materialReads = () => reads.filter(p=>p.startsWith('/api/materials?')).length;
  const beforeReopen = materialReads();
  const tab = page.getByRole('tab',{name:'物料档案',exact:true});
  await tab.locator('..').getByRole('button',{name:/remove|关闭/}).click();
  await page.waitForFunction(()=>window.routeMetrics['/materials'].unmounts===1);
  await go('/materials');
  await active().getByText('TEST-1',{exact:true}).first().waitFor();
  assert.equal(await page.evaluate(()=>window.routeMetrics['/materials'].mounts),2);
  assert.ok(materialReads()>beforeReopen,'reopen fetches fresh data');
  assert.deepEqual(errors,[]);
  timings.sort((a,b)=>a-b);
  const output = {switches:timings.length,medianMs:timings[12],p95Ms:timings[22],maxMs:timings.at(-1),meanRenderMs:commits.flat().reduce((s,c)=>s+c.duration,0)/timings.length,meanCommits:commits.flat().length/timings.length,renderDeltas,apiRequestsDuringSwitch,mountsBefore,mountsAfter,checks:['filter retained','scroll restored','draft retained','unsaved close cancel','no remount','no switch API calls','no unrelated hidden route renders','close unmount','reopen fresh read']};
  // A new viewer session cannot open admin-only pages; route guard remains live.
  role='viewer'; await page.goto(base+'tests/workspacePerformance.html');
  await page.waitForFunction(()=>typeof window.testNavigate==='function');
  await page.evaluate(()=>window.testNavigate('/materials'));
  await page.waitForURL('**/home');
  output.checks.push('viewer admin route rejected');
  const dest = process.env.WORKSPACE_PERF_OUTPUT;
  if (dest) fs.writeFileSync(dest,JSON.stringify(output,null,2));
  console.log(JSON.stringify(output,null,2));
} finally {await browser?.close();await server.close();}
