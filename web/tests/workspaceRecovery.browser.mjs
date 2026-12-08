// Browser restart/recovery regression, with ALL APIs mocked. No ERP database.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const diagnostics={name:'test-draft-diagnostics',enforce:'pre',transform(code,id){
 if(id.replaceAll('\\','/').endsWith('/workspace/useLocalDraft.js'))return code.replace('const flush=()=>{',`const flush=()=>{(window.draftDiagnostics ||= {})[key]={...state.current,ready:latest.current.ready,enabled:latest.current.enabled,serialized:latest.current.serialized};`);
}};
const server=await createServer({configFile:false,plugins:[diagnostics,react()],root:fileURLToPath(new URL('../',import.meta.url)),server:{host:'127.0.0.1',port:5189,strictPort:true}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{})});
 const context=await browser.newContext({viewport:{width:1366,height:900}}),page=await context.newPage();
 page.setDefaultTimeout(15000);
 const errors=[],reads=[],writes=[],checks=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
 const material={id:1,materialId:1,materialCode:'TEST-M1',spec:'STM32',package:'LQFP',quantity:100,availableQty:100,lockedQty:0};
 const orders={inbounds:{11:{id:11,status:'draft',orderNo:'TEST-IN11',inboundType:'purchase',warehouseRemark:'server-v1',updatedAt:'1',items:[{...material,id:111,quantity:5}]}},outbounds:{},adjusts:{}};
 let nextId=100,role='admin';
 await context.addInitScript(()=>localStorage.setItem('smt_inventory_token','isolated'));
 await context.route(url=>url.pathname.startsWith('/api/'),async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method();
  let data={list:[],total:0,page:1,pageSize:20},body={};
  if(method==='GET')reads.push(path);else{writes.push(path);try{body=req.postDataJSON()||{};}catch{/* empty */}}
  if(path==='/api/auth/me')data={id:1,role,username:'isolated'};
  else if(path.includes('categories'))data=[];
  else if(path.endsWith('/filter-options'))data={packages:['LQFP'],specs:['STM32'],locations:[],subcategories:[],brands:[]};
  else if(path==='/api/materials/1')data=material;
  else if(path==='/api/materials'||path==='/api/inventory')data={...data,list:[material],total:1};
  else if(path==='/api/inventory/1/batches')data={list:[{id:1,remainingQty:100,inboundQty:100,lotNo:'TEST-LOT'}]};
  else if(path==='/api/workbench')data={attention:{},activeOrders:{list:[]},recentActivity:[]};
  else if(path==='/api/materials/confusion/lookup')data={groups:[]};
  else if(/^\/api\/(inbounds|outbounds|adjusts)(\/|$)/.test(path)){
   const [,,kind,id]=path.split('/');
   if(!id&&method==='POST'){const key=nextId++;data=orders[kind][key]={...body,id:key,status:'draft',orderNo:`TEST-${key}`,updatedAt:String(key),items:body.items.map((it,i)=>({...material,...it,id:i+1}))};}
   else if(id&&method==='PUT')data=orders[kind][id]={...orders[kind][id],...body,updatedAt:String(Date.now())};
   else if(id){data=orders[kind][id];if(!data){await route.fulfill({status:404,json:{code:404,message:'not found'}});return;}}
   else data={...data,list:Object.values(orders[kind]),total:Object.keys(orders[kind]).length};
  }
  await route.fulfill({json:{code:0,data}});
 });
 const base=server.resolvedUrls.local[0],fixture=base+'tests/workspaceRecovery.html';
 const active=()=>page.locator('.workspace-page:not([hidden])');
 const go=async path=>{
  await page.evaluate(path=>window.testNavigate(path),path);
  await page.waitForFunction(path=>document.querySelector('.workspace-page:not([hidden])')?.dataset.workspacePath===path.split('?')[0]&&[...document.querySelectorAll('[role=tab][aria-selected=true]')].some(el=>el.id.endsWith('-tab-'+path.split('?')[0])),path);
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await page.waitForLoadState('networkidle');
  await page.locator('.workspace-page:not([hidden]) [aria-busy=true]').waitFor({state:'hidden'});
 };
 const qty=()=>active().locator('.ant-input-number-input').first();
 const drafts=()=>page.evaluate(()=>Object.keys(localStorage).filter(key=>key.includes(':draft:')).map(key=>({key,value:JSON.parse(localStorage.getItem(key))})));
 const reload=async()=>{
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await page.goto(fixture);
  await page.waitForFunction(()=>typeof window.testNavigate==='function'&&document.querySelector('[role=tab][aria-selected=true]'));
 };
 await page.goto(fixture);await page.getByRole('tab',{name:'工作台',exact:true}).waitFor();
 await go('/inventory');await active().getByText('TEST-M1',{exact:true}).first().waitFor();
 const inventorySearch=()=>active().getByPlaceholder('搜索编码 / 型号 / 规格 / 功能（如 LDO）');
 await inventorySearch().fill('STM32');
 const searched=page.waitForResponse(response=>response.url().includes('/api/inventory?')&&response.url().includes('q=STM32'));
 await inventorySearch().press('Enter');await searched;
 const inventoryReadsBeforeLeaving=reads.filter(path=>path==='/api/inventory').length;
 await go('/inbounds/new?materialId=1');await qty().fill('333');
 await go('/outbounds/new?materialId=1');await qty().fill('777');
 await page.waitForFunction(()=>Object.keys(localStorage).filter(k=>k.includes(':draft:')).length===2);
 assert.equal(writes.length,0,'autosave never posts');
 const originalTabs=await page.getByRole('tab').allTextContents();
 await reload();
 await page.waitForURL('**/outbounds/new*');await qty().waitFor();
 await page.waitForFunction(()=>document.querySelector('.workspace-page:not([hidden]) .ant-input-number-input')?.value==='777');
 assert.deepEqual(await page.getByRole('tab').allTextContents(),originalTabs);
 const inventoryInitialReads=reads.filter(path=>path==='/api/inventory').length;
 assert.equal(inventoryInitialReads,inventoryReadsBeforeLeaving,'hidden restored inventory not mounted');
 await go('/inventory');await inventorySearch().waitFor();assert.equal(await inventorySearch().inputValue(),'STM32');
 await go('/inbounds/new');await page.waitForFunction(()=>document.querySelector('.workspace-page:not([hidden]) .ant-input-number-input')?.value==='333');
 checks.push('4 tabs and active tab recovered; independent inbound/outbound drafts recovered; hidden tabs lazy');
 // Freeze/pagehide flush immediately, even before the 500ms debounce expires.
 await qty().fill('334');
 await page.evaluate(()=>document.dispatchEvent(new Event('freeze')));
 assert.equal((await drafts()).find(d=>d.key.endsWith(':inbound')).value.value.rows[0].quantity,334);
 await reload();await qty().waitFor();await page.waitForFunction(()=>document.querySelector('.workspace-page:not([hidden]) .ant-input-number-input')?.value==='334');
 checks.push('freeze + reload preserves the newest keystroke');
 // Explicit close/discard clears just that tab. A new instance cannot inherit it.
 await page.getByRole('tab',{name:'新建入库单',exact:true}).locator('..').getByRole('button',{name:/remove|关闭/}).click();
 await page.getByRole('button',{name:'放弃并关闭',exact:true}).click();
 await page.getByRole('tab',{name:'新建入库单',exact:true}).waitFor({state:'detached'});
 assert.equal((await drafts()).filter(d=>d.key.endsWith(':inbound')).length,0);
 await go('/inbounds/new?materialId=1');assert.equal(await qty().inputValue(),'1');
 assert.equal((await drafts()).filter(d=>d.key.endsWith(':outbound')).length,1);
 checks.push('close clears only its own draft; reopen uses a fresh instance');
 // Successful formal save goes to a new detail page and removes the local draft.
 await qty().fill('12');await page.evaluate(()=>document.dispatchEvent(new Event('freeze')));
 await active().getByRole('button',{name:'保存草稿',exact:true}).click();
 await page.waitForURL(/\/inbounds\/100$/);
 assert.equal((await drafts()).filter(d=>d.key.endsWith(':inbound')).length,0);
 await reload();await page.waitForURL(/\/inbounds\/100$/).catch(async error=>{
  console.error('recovery state',await page.evaluate(()=>({path:location.pathname,tabs:[...document.querySelectorAll('[role=tab]')].map(e=>e.innerText),records:Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.startsWith('erp.workspace.')))})));throw error;
 });await qty().waitFor();
 await page.waitForFunction(()=>document.querySelector('.workspace-page:not([hidden]) .ant-input-number-input')?.value==='12');
 checks.push('formal save clears local draft; refresh reads saved server data');
 // Server content changed while away: neither overwrite nor submit silently.
 await go('/inbounds/11');await qty().fill('99');await page.evaluate(()=>document.dispatchEvent(new Event('freeze')));
 orders.inbounds[11].warehouseRemark='server-v2';orders.inbounds[11].updatedAt='2';
 await reload();await page.getByRole('button',{name:'使用服务器内容',exact:true}).waitFor();
 assert.equal(orders.inbounds[11].items[0].quantity,5);
 await page.getByRole('button',{name:'使用服务器内容',exact:true}).click();
 assert.equal(await qty().inputValue(),'5');
 await qty().fill('88');await page.evaluate(()=>document.dispatchEvent(new Event('freeze')));
 orders.inbounds[11].updatedAt='3';
 await reload();await page.getByRole('button',{name:'恢复本机草稿',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.workspace-page:not([hidden]) .ant-input-number-input')?.value==='88');
 assert.equal(orders.inbounds[11].items[0].quantity,5);
 checks.push('server-version conflict: both keep-server and recover-local choices verified, no automatic write');
 // Same-browser reopening creates a separate workspace/tab instance, copies drafts.
 const second=await context.newPage();
 await second.goto(fixture);await second.waitForURL('**/inbounds/11');
 await second.waitForFunction(()=>document.querySelector('.workspace-page:not([hidden]) .ant-input-number-input')?.value==='88');
 const a=await page.evaluate(()=>Object.entries(sessionStorage).find(([key])=>key.startsWith('erp.workspace.v2:'))?.[1]);
 const b=await second.evaluate(()=>Object.entries(sessionStorage).find(([key])=>key.startsWith('erp.workspace.v2:'))?.[1]);
 assert.notEqual(a,b,'separate browser windows must not overwrite drafts');await second.close();
 checks.push('reopen in another browser tab clones state with different tab-instance keys');
 // Nonexistent documents are removed after an authoritative 404, not network failure.
 await go('/outbounds/999');await reload();await page.waitForURL('**/home');
 await page.getByRole('tab',{name:'出库单 #999',exact:true}).waitFor({state:'detached'});
 checks.push('deleted document not restored');
 // Modal-based purchase and production editors also recover without submitting.
 await go('/purchases');await active().getByRole('button',{name:/新建采购单/}).click();
 await active().getByPlaceholder('或填写供应商名称').fill('隔离供应商');
 await active().getByPlaceholder('整单备注').fill('采购未保存备注');
 await reload();await active().getByPlaceholder('整单备注').waitFor();
 assert.equal(await active().getByPlaceholder('整单备注').inputValue(),'采购未保存备注');
 await page.getByRole('button',{name:/Cancel|取\s*消/}).click();
 await page.getByRole('button',{name:'放弃并关闭',exact:true}).click();
 await go('/production');await active().getByRole('button',{name:/新建生产订单/}).click();
 await active().getByLabel('客户/需求方').fill('生产未保存客户');
 await active().getByLabel('备注',{exact:true}).fill('生产未保存备注');
 await reload();await active().getByLabel('客户/需求方').waitFor();
 assert.equal(await active().getByLabel('客户/需求方').inputValue(),'生产未保存客户');
 assert.equal(await active().getByLabel('备注',{exact:true}).inputValue(),'生产未保存备注');
 await page.getByRole('button',{name:/Cancel|取\s*消/}).click();
 await page.getByRole('button',{name:'放弃并关闭',exact:true}).click();
 checks.push('purchase/production creation modals recover and explicitly discard without business writes');
 await go('/outbounds/new');await qty().click();await qty().press('ControlOrMeta+A');await qty().pressSequentially('779');await page.evaluate(()=>document.dispatchEvent(new Event('freeze')));
 const frozen=(await drafts()).filter(d=>d.key.endsWith(':outbound')).some(d=>d.value.value.rows[0].quantity===779);
 if(!frozen)console.error('freeze diagnostics',await page.evaluate(()=>({diagnostics:window.draftDiagnostics,values:[...document.querySelectorAll('.workspace-page:not([hidden]) input')].map(e=>e.value),busy:document.querySelector('.workspace-page:not([hidden]) [inert]')!==null})));
 assert.equal(frozen,true,'freeze must commit the most recent input before storage');
 const reloaded=page.waitForEvent('load');server.ws.send({type:'full-reload'});await reloaded;
 await page.waitForFunction(()=>document.querySelector('.workspace-page:not([hidden]) .ant-input-number-input')?.value==='779').catch(async error=>{
  console.error('full reload',await page.evaluate(()=>({path:location.pathname,text:document.body.innerText.slice(0,2200),local:Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.startsWith('erp.workspace.')))})));throw error;
 });
 checks.push('actual Vite full reload recovers tabs and draft in the real app entry');
 // Quota/disabled writes must leave UI usable and show a persistent warning.
 await qty().waitFor();
 await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key.startsWith('erp.workspace.'))throw new DOMException('quota','QuotaExceededError');return original.call(this,key,value);};});
 await qty().fill('778');
 await page.getByText(/浏览器本地暂存不可用/).waitFor();assert.equal(await qty().inputValue(),'778');
 checks.push('storage write failure displays warning without clearing editor');
 await page.screenshot({path:fileURLToPath(new URL('../../outputs/workspace-recovery-acceptance.png',import.meta.url))});
 role='viewer';await reload();await page.evaluate(()=>window.testNavigate('/materials'));await page.waitForURL('**/home');
 assert.equal(await page.getByRole('tab',{name:'物料档案',exact:true}).count(),0);
 checks.push('no unauthorized admin-page recovery');
 assert.deepEqual(errors,[]);
 fs.writeFileSync(fileURLToPath(new URL('../../outputs/workspace-recovery-results.json',import.meta.url)),JSON.stringify({checks,mockWrites:writes,productionWrites:0,errors},null,2));
 console.log(JSON.stringify({checks,mockWrites:writes,productionWrites:0,errors},null,2));
}finally{await browser?.close();await server.close();}
