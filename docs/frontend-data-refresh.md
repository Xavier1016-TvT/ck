# 多页签业务数据刷新

## 根因与修复

Workspace 保留隐藏页签的页面实例。原列表主要在首次挂载时请求数据，保存或确认通常只更新操作所在页面，因此回到已打开的列表仍显示旧响应。

新增会话内的数据版本通知，不增加依赖或数据库结构。API 请求确认成功后，按业务资源标记数据失效；页面通过 `useDataRefresh` 订阅资源。隐藏页面暂不请求，重新可见时合并处理期间的变化。没有数据变化的页签切换不触发请求。

刷新只调用数据加载函数，不重建页面，不重跑新单初始化，不清空搜索、筛选或草稿。列表保留当前查询参数和分页；入出库列表保留展开状态并重取展开明细。库存批次和流水抽屉也接入通知。

编辑页读取 Workspace 的未保存检查，存在草稿时延后刷新；异步读取结束后再次检查，避免覆盖请求期间的新输入。出库草稿的库存参考更新单独处理，只合并当前库存、品牌/备注对应余额，保留物料、数量及备注，重新显示缺料标记。盘点草稿的账面数不会因其他页签库存变化被覆盖。

## 通知范围

- 入库、出库、盘点：新建/保存/删除更新相应单据列表和对应详情；补录/冲减同时通知返回数据或请求中明确关联的原单。确认及导入还通知库存、物料档案库存展示、库存流水、备料/生产相关展示、工作台和看板。
- 采购：保存、状态变化、到货登记、到货确认通知采购、生产进度和待入库展示；到货相关操作也标记库存展示失效。采购需求页面保护尚未提交的采购输入。
- 生产：保存、贴回、状态及备料操作通知生产、配料、采购进度和待入库展示；库存确认、寄送、锁定调整、关闭/终止等相关操作另外通知库存及入出库列表。
- 库位修改、物料转换：通知库存、批次及流水等库存相关展示。
- 物料档案修改：通知档案列表、库存列表及搜索展示。
- 查询、匹配预览、相似性检查和失败请求不发送变更通知。

这里的“通知”只表示重新读取现有接口，不新增任何库存计算或业务动作。备料页的通知刷新仅执行读取，不调用原页面首次打开时的自动生成回退逻辑。

## 本轮文件

机制：
- `web/src/workspace/dataInvalidation.js`（新增）
- `web/src/workspace/useDataRefresh.js`（新增）
- `web/src/api/client.js`

库存、单据及物料：
- `web/src/pages/stock/InventoryPage.jsx`
- `web/src/pages/stock/InboundListPage.jsx`
- `web/src/pages/stock/InboundEditPage.jsx`
- `web/src/pages/stock/OutboundListPage.jsx`
- `web/src/pages/stock/OutboundEditPage.jsx`
- `web/src/pages/stock/AdjustListPage.jsx`
- `web/src/pages/stock/AdjustEditPage.jsx`
- `web/src/pages/stock/StockTxnPage.jsx`
- `web/src/pages/stock/PendingStockPage.jsx`
- `web/src/pages/stock/MaterialConvertPage.jsx`（只刷新源物料余额，不改转换草稿）
- `web/src/pages/materials/MaterialListPage.jsx`
- `web/src/pages/materials/MaterialArchiveModal.jsx`

采购、生产及关联展示：
- `web/src/pages/purchases/PurchaseListPage.jsx`
- `web/src/pages/purchases/PurchaseDetailPage.jsx`
- `web/src/pages/purchases/PurchaseRequestPage.jsx`
- `web/src/pages/production/WorkOrderListPage.jsx`
- `web/src/pages/production/WorkOrderDetailPage.jsx`
- `web/src/pages/production/PrepListPage.jsx`
- `web/src/pages/production/BatchReturnPage.jsx`
- `web/src/pages/kits/KitListPage.jsx`
- `web/src/pages/HomePage.jsx`
- `web/src/pages/dashboard/DashboardPage.jsx`
- `web/src/components/GlobalSearch.jsx`

验证及说明：
- `web/tests/dataInvalidation.test.mjs`
- `web/tests/workspaceRefresh.browser.mjs`
- `web/tests/workspaceRefresh.html`
- `web/tests/workspaceRefresh.fixture.jsx`
- `docs/frontend-data-refresh.md`

此前库存属性展示任务已有的 `server/src/services/stockQueryService.js` 改动原样保留，本轮没有修改后端、正式数据库、库存算法或权限规则。

## 验证方式

在项目根目录：

```powershell
node --test web/tests/dataInvalidation.test.mjs
npm --prefix web run lint
npm --prefix web run build
```

浏览器回归使用已有 Playwright 安装，不添加应用依赖。指定安装位置和可用浏览器后运行：

```powershell
$env:PLAYWRIGHT_MODULE='已有 Playwright 模块完整路径'
$env:BROWSER_EXECUTABLE='本机浏览器可执行文件完整路径'
node web/tests/workspaceRefresh.browser.mjs
```

测试启动独立的 5189 前端服务，使用真实 Workspace、路由、列表和编辑组件；全部业务接口由内存模拟响应接管，不连接正式后端或数据库，结束时关闭测试服务和测试浏览器。

覆盖：入出库新建确认后返回列表、库存数量更新、搜索和库位筛选保留、隐藏列表延迟刷新、出库草稿保留及缺料更新、已保存单据未保存输入保护、保存后解除延后刷新、慢响应期间新输入保护、采购/生产通知、失败操作不通知、无变化切页不重复查询。

## 边界

- 通知范围是当前浏览器页面中的内部 Workspace 页签。其他电脑、另一个浏览器窗口、后台脚本直接改库不会主动发送此会话的通知；这类外部变化尚未实现推送。
- 未保存的编辑内容优先保留，相关详情暂缓刷新，保存后再处理；关闭并重开也会重新加载。
- 请求失败保留失效标记，下次返回页签再尝试；页面已有查询/刷新按钮也可使用。
- 未新增定时轮询、整页刷新、后端迁移或自动库存修复。
