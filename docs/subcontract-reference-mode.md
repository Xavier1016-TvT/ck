# 独立外协参考库存新模式（开发及隔离验证，未升级生产）

## 账务与操作

参考净额 = 各物料当前基准 + 未被该基准覆盖的带符号流水。参考可用=max(净额,0)，预计缺口=max(-净额,0)。全部增减使用六位小数整数运算，参考净额可负，不把负数叫实物库存。

查看及匹配选择只读；保存需求草稿不改余额；确认订单在IMMEDIATE事务中重新核对需求、物料、基准、全部参考事件后，按完整需求扣减。无须生产单、备料单或等待完成。ERP可用量仍调用原软锁定只读查询。

同一外协物料的BOM行合并计算一次总需求和预计余额，展开只展示原始型号/规格/Footprint、单用量和该行需求。完整外协/ERP描述与当前净额、参考可用、确认后余额及缺口并列展示。已确认订单不能再次确认同一版本；修改先保存草稿，确认时调整差额。取消及修改只冲回未被快照覆盖的部分；已覆盖实际消耗不自动加回。事件通过previous_event_id和流水basis来源保留调整链路。

## 新结构与保护

仅新增三张表：subcontract_reference_events、subcontract_reference_event_lines、subcontract_reference_snapshot_coverage。

请求键、订单状态版本、同一需求版本确认、旧分配来源、首次出库明细关联及快照覆盖关系有唯一约束。事件只能building→confirmed一次，确认后不能追加明细；流水、覆盖及已确认事件不可改写或删除。工厂/物料/订单/正式来源均保留外键和保护触发器。

旧有效占用存在时，迁移和新模式计算均停止，不自动转换、不与新流水重复相减。当前方案没有自动转换工具；若正式升级前出现有效占用，须先列清单单独审批转换。

## 寄料

复用普通已确认正式出库单查询，登记时核对外协厂、实际寄料时间、源物料、实际寄料数量。时间不默认当前时间，避免把旧寄料误当新寄料。草稿、报废、特殊冲减或有后续更正/退回的来源拒绝直接关联。

首次来源明细全局唯一，不能换工厂或换请求键重复增加；部分寄料后通过同一根关联记录追加差额，累计不超过来源明细数量。原始出库单及公司库存均不写入。早于/等于该物料快照统计时间的寄料须明确核对“已包含/未包含”及依据；已包含的记录保留历史但不再加库存。

## 新基准

沿用原Excel基准导入流程，增加历史业务覆盖核对。未决定时不能确认；覆盖量不能减少已核实事实或超过原流水。原扣减与其冲回须一起核对，不能制造第二次加库存。新基准对每个物料独立衔接；缺行保留原基准和流水，明确数量0才是零基准。存在相关流水时禁止倒序统计时间覆盖。每份快照保存自己的绝对覆盖事实，不累加历次覆盖量。

## 文件清单

新增：
- server/src/db/subcontractReferenceSchema.js
- server/src/services/subcontractReferenceService.js
- server/scripts/migrate-subcontract-reference.mjs
- server/scripts/verify-subcontract-reference.mjs
- server/tests/subcontractReference.test.mjs
- server/tests/subcontractReferenceApi.test.mjs
- web/src/pages/subcontract/SubcontractShipmentDialog.jsx
- 本文档

原地修改，保留原功能与现有改动：
- server/src/services/subcontractPlanningService.js
- server/src/services/subcontractService.js
- server/src/services/subcontractBomMatchService.js
- server/src/routes/subcontractPlanning.js
- web/src/pages/subcontract/SubcontractOrdersPage.jsx
- web/src/pages/subcontract/SubcontractPage.jsx
- web/src/utils/subcontractReferenceRows.js
- web/tests/subcontractReferenceRows.test.mjs
- web/tests/subcontractPlanning.manual.mjs

## 验证

42项相关测试通过，包含新旧模式、负净额、完整需求、差额与取消、跨快照消耗、重复请求、并发旧预览、寄料重复/跨厂/累计超量、历史来源覆盖、部分覆盖、遗漏与零值、历史保护、故障回滚和旧有效占用拒绝迁移。正常ERP启动不安装新表。

一致性副本由只读生产连接经SQLite Backup API取得；迁移只对新目录中的isolated.db执行。首次和重复迁移、提交前故障回滚通过；迁移前后原有68张表的定义及数据摘要一致，integrity_check正常、foreign_key_check为空。副本业务回归还检查正式业务表、原两厂基准和已取消订单需求不变。

真实来源回归使用已有已取消订单#1第3行：10nF-50V、C0402，当前解析为0402；复制该来源两次合计需求60。真实档案存在普通规格和10%精度候选，因此首次属于实际歧义，未放宽严格规则。隔离核对后复用外协0001010123、ERP PC0084映射；原始58行及其来源保持不变。

隔离页面验证：两行各70合并为140；当前100、确认后-40、缺口40；确认后自动刷新参考可用0；登记寄料60后净额20，公司库存0不变。截图位于outputs/subcontract-reference-ui-20261027。

前端构建、oxlint、git diff --check通过；构建仍有既有的大包体积提示。浏览器未操作系统文件选择器，新快照覆盖流程由真实请求/服务隔离测试覆盖，并保留页面人工验收步骤。

最终一致性副本与日志目录：outputs/subcontract-reference-verification-2026-10-27T03-37-43-133Z。results.json明确记录原始58行需求未变、原有68表迁移前后摘要一致、3张新增表、重复执行与故障回滚成功、生产写入false。isolated.db是业务回归副本，rollback-test.db是故障回滚验证副本；SQLite备份路径保存在各migration.log/repeat.log/rollback.log内。所有副本与备份保留。

已验证迁移脚本SHA256：53DD92A631FCA2C7F4D45CA86DE3BF9880DA35639EB48386E477E47221626259。之后若脚本改变，必须重新隔离验证，不能把本次结果用于未验证版本。

## 生产升级前的独立审批

本轮没有生产结构/业务写入。生产升级需要另行批准，并重新确认停机和所有写入进程、重新列出订单/有效占用，使用Backup API创建并验证专用备份。发现有效旧占用或任何校验异常则停止。

独立脚本只有DB_PATH指向已有数据库才运行；生产路径还要求显式--allow-production。本文不执行也不授权该命令。脚本先备份验证，再在事务内新增结构、核对全部原有结构和数据；失败回滚事务，不自动恢复或覆盖数据库文件。正常ERP启动不执行迁移。

生产未升级前页面会提示新模式待升级，“确认订单”和“关联寄料”不启用。上线后先核对真实BOM和来源时间，再按需保存、确认或关联；不能把隔离测试记录导入生产。
