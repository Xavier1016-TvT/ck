# 独立外协仓库：参考订单与 BOM 备料

本轮仅交付源码和隔离测试。没有连接或迁移生产数据库。生产库仍是 `C:\韩\仓库\server\data\inventory.db`；代码工作区仍是 `C:\韩\软件\chatgpt\2026-09-05\https-github-com-xavier1016-tvt-ck\ck`。不得删除旧目录。

## 本轮文件清单

新增：

- `server/src/db/subcontractPlanningSchema.js`
- `server/src/services/subcontractPlanningService.js`
- `server/src/routes/subcontractPlanning.js`
- `server/scripts/migrate-subcontract-planning.mjs`
- `server/tests/subcontractPlanning.test.mjs`
- `web/src/pages/subcontract/SubcontractOrdersPage.jsx`
- `web/src/utils/subcontractBomImport.js`
- `web/tests/subcontractBomImport.test.mjs`
- `web/tests/subcontractPlanning.manual.mjs`
- `web/tests/subcontractPlanning.html`
- 本说明 `docs/subcontract-planning.md`

在已有改动上局部修改：

- `server/src/routes/subcontract.js`：挂载独立 planning 子路由。
- `server/tests/subcontract.test.mjs`：增加未迁移能力探测及只读角色权限回归。
- `web/src/layouts/AppLayout.jsx`：菜单入口。
- `web/src/workspace/WorkspaceRoutes.jsx`：页面路由。
- `web/src/workspace/Workspace.jsx`：页签标题。

隔离截图及最终测试输出保存在 `outputs/subcontract-planning/`。没有清理、重置或覆盖其他已有 Git 改动。

## 业务入口

菜单「外协仓库 → 参考订单与备料」，路由 `/subcontract/orders`。管理员和仓库角色可维护，其他登录角色只读。新结构未安装时只显示独立升级提示，正常启动不会创建结构。现有基准导入服务、Excel 读取工具和第一阶段迁移脚本未修改。

流程：选择工厂 → 新建参考订单 → 输入订单编号和整数套/块数量 → 上传 BOM → 选择工作表、表头、列映射 → 调整需求 → 预览并保存 → 展开需求行人工核对匹配 → 预览参考分配 → 明确确认。

工厂料号与 BOM 自身编码是不同字段；普通「料号」表头只推荐为 BOM 编码，不自动认为是工厂编码。型号、规格、封装、品牌、单位分别保存。单套用量最多六位小数，订单数量为 1 至 10 亿的整数；乘法使用 BigInt，超出上限拒绝，不四舍五入。0 用量需明确标为不贴，负数、空白、单位后缀、公式错误均拒绝。不贴行保存但需求为零。

原文件、SHA-256、工作表、表头、列映射、原行号、原单元格及人工调整均保存。调整不覆盖原始值。重新上传同一订单保存为需求新版本，释放旧分配；同厂订单编号不可重复建立。保存需求与确认占用是两个操作。

## 匹配边界

现有库存没有独立封装/品牌列，因此首次匹配需要人工核实库存物料的真实封装、品牌，填写依据并勾选「已核实同一物料，未使用替代料」。未指定值也不被当作任意匹配。若来源信息不全，请修改需求补全或保留待匹配。

型号、规格、单位、库存口径必须与档案相同；明确工厂料号存在时也必须相同。封装和品牌须与人工核实值相同；已有确认记录及同订单其他行不能对同一库存物料声明不同封装/品牌。确认映射不批准替代。另一工厂的物料不可匹配。

已确认且物料身份未变化的映射可复用。目标身份变化后不再自动使用旧映射。多个需求行指向同一库存物料时共同分享容量，逐来源行稳定分配，不能把同一份容量重复使用。未匹配行分配为零，其需求保留为待补料。

## 参考数量

需求 = 单套用量 × 订单数量。

可分配 = max(参考账面库存 − 其他订单有效占用 − 本订单前面行已使用容量, 0)。

本行分配 = min(需求, 可分配)；待补料 = 需求 − 本行分配。

分配不会更新 `subcontract_materials.quantity_units`，也不写正式库存、FIFO、采购、生产及出入库。待补料只保存需求缺口。取消分配释放参考占用并保留需求；取消订单保留全部历史，停止新分配。

预览不写数据。确认在 `BEGIN IMMEDIATE` 事务内重新校验需求版本、库存基准、库存容量、匹配及其他订单分配，旧预览返回 409。请求编号和内容摘要提供确认及需求保存防重。替换分配与释放旧占用在同一事务中完成。数据库还设置跨厂复合外键、非负/数量平衡检查、唯一有效批次和容量校验触发器。

## 新基准失效

每个分配批次保存本厂最新基准 document ID。有效占用视图只读取仍匹配最新基准、当前需求版本和进行中订单的确认批次。

新基准覆盖后整厂旧分配立即失效，包括表格中未报告而保持余额的物料。无须修改原基准导入事务，也不删除或覆盖分配历史。订单需求保留。重新分配须打开订单重新预览确认，不自动抢占库存。

## 独立结构

新增七张表：

- `subcontract_reference_orders`：订单、当前需求版本、并发版本；预留 priority 和 external_refs_json。
- `subcontract_bom_imports`：原文件、列映射、调整及请求防重信息。
- `subcontract_order_revisions`：不可改写的需求版本和订单数量。
- `subcontract_order_lines`：不可改写的需求行和原始来源。
- `subcontract_bom_mappings`：本厂人工确认映射、目标身份指纹和核实依据。
- `subcontract_allocation_runs`：分配版本、基准 ID、请求防重、取消/替换原因；预留 batch_key 和 priority_snapshot。
- `subcontract_allocation_lines`：不可改写的分配、缺口和匹配快照。

新增 `subcontract_valid_allocations` 有效占用视图、四个显式索引及保护/容量触发器。现有六张外协表结构不变，审计操作追加到已有 `subcontract_audit_logs`。新增表不用 AUTOINCREMENT。

## 已完成的隔离验证

命令：`node --test server/tests/subcontract.test.mjs server/tests/subcontractPlanning.test.mjs web/tests/subcontractImport.test.mjs web/tests/subcontractBomImport.test.mjs`。

16 项测试通过，包含原有 Excel/库存基准回归、新订单需求/精确小数、A/B/C 争用、重复行共享容量、请求防重、修改需求、取消及重新分配、整厂基准失效、跨厂隔离、型号/规格/封装/品牌/单位冲突、原数据追溯、数据库历史保护、失败事务回滚、原有业务数据摘要不变、独立迁移重复执行/拒绝不兼容结构/失败回滚，以及真实 HTTP 权限和竞争确认（200/409）。

前端构建及相关文件 oxlint 检查通过。构建存在项目原有的大包体积警告。

浏览器在新建的临时库实际完成：人工匹配、确认 A 订单占用 70，以及 B 订单需求 50、其他订单占用 70、可分配 30、待补料 20 的展示。自动化文件选择器失败，未完成浏览器中的上传保存闭环；xlsx/xls 解析、列映射、保存需求已由自动测试及 HTTP 测试验证。尚待人工实际 BOM 页面验收。

隔离页面启动：`node web/tests/subcontractPlanning.manual.mjs`。它自行新建临时数据库和样例，绝不读取生产库；访问 `http://127.0.0.1:5193/tests/subcontractPlanning.html`。两个样例 BOM 路径打印在控制台。结束使用 Ctrl+C。

## 数据库迁移计划（尚未执行）

独立脚本：`server/scripts/migrate-subcontract-planning.mjs`。不要运行第一阶段脚本来替代它，也不要把新脚本接到 ERP 启动流程。

脚本流程：只接受已存在的 DB_PATH → SQLite Backup API 一致性备份 → 验证备份完整性/外键 → BEGIN IMMEDIATE → 检查备份后源库未变化、第一阶段结构兼容 → 新增第二阶段结构 → 对照预期逐对象校验 → 比较全部原有表内容摘要和结构 → 再检查完整性/外键 → 提交。异常回滚并停止；不会运行全项目历史迁移或恢复备份。

备份命名：`<目标库>.before-subcontract-planning-<UTC时间戳>.db`。重复执行也先备份；兼容时保留已有数据，不兼容则拒绝。

当前仅在独立创建的测试库上执行过该脚本。下一步须先获得用户单独授权，对现有生产库制作新的 SQLite 一致性隔离副本，使用真实现有结构/数据验证新迁移及业务回归，提交报告后再等用户明确批准正式停机迁移。测试库通过不等于已获生产升级授权。

失败时事务回滚；正式升级成功后若需回退代码，保留新增表并停用新入口。已有业务数据后不自动删除新表或用旧备份覆盖整库。

## 尚未实现

寄料清单、人工寄料补录、确认到厂增加参考库存；批量选择订单/调整优先级/统一重新分配工作台；正式生产、采购、出入库联动；物料替代和自动单位换算。本轮只预留关联、优先级和批次字段。
