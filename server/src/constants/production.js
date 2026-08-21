/** 生产一级状态。库内 work_orders.status 仍保留原五态，避免配料/贴回链路中断。 */

export const COCKPIT_STATUS = {
  draft: 'draft',
  in_production: 'in_production',
  closed: 'closed',
  aborted: 'aborted',
};

export const COCKPIT_STATUS_LABEL = {
  draft: '未下单',
  in_production: '生产中',
  closed: '已结单',
  aborted: '已中止',
};

export const COCKPIT_STATUS_ALIAS = {
  shipped: 'in_production',
  awaiting_ship: 'in_production',
};

export function normalizeCockpitStatus(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  const mapped = COCKPIT_STATUS_ALIAS[s] || s;
  return COCKPIT_STATUS_LABEL[mapped] ? mapped : '';
}

export const SMT_FACTORIES = ['重庆基地', '睿思凯', '浙江立为'];

/** 生产中订单的当前阶段（卡在哪） */
export const SUB_STAGE = {
  wait_prep: 'wait_prep',
  prepping: 'prepping',
  prepped: 'prepped',
  sent: 'sent',
  at_factory: 'at_factory',
  partial_return: 'partial_return',
  all_returned: 'all_returned',
};

export const SUB_STAGE_LABEL = {
  wait_prep: '待备料',
  prepping: '备料中',
  prepped: '已备料/待送厂',
  sent: '已送厂',
  at_factory: '生产中',
  partial_return: '部分贴回',
  all_returned: '已全部贴回',
};

export const SUB_STAGE_ORDER = [
  'wait_prep',
  'prepping',
  'prepped',
  'sent',
  'at_factory',
  'partial_return',
  'all_returned',
];

export const PREP_STATUS_LABEL = {
  wait_prep: '待备料',
  prepping: '备料中',
  prepped: '已备料',
};

export const PREP_LINE_STATUS = {
  pending: 'pending',
  ready: 'ready',
  partial: 'partial',
  shortage: 'shortage',
};

export const PREP_LINE_STATUS_LABEL = {
  pending: '待备料',
  ready: '已备料',
  partial: '部分备料',
  shortage: '缺料',
};

export const ITEM_STATUS_LABEL = {
  wait_prep: '待备料',
  prepping: '备料中',
  prepped: '已备料',
  partial_return: '部分贴回',
  all_returned: '已贴回',
};

export function itemStatus(planQty, returnedQty, prepStatus) {
  const plan = Number(planQty) || 0;
  const returned = Number(returnedQty) || 0;
  if (plan > 0 && returned >= plan) return 'all_returned';
  if (returned > 0) return 'partial_return';
  if (prepStatus === 'prepped') return 'prepped';
  if (prepStatus === 'prepping') return 'prepping';
  return 'wait_prep';
}

export function prepStatusFromReady(materialReady) {
  if (materialReady === '料齐') return 'prepped';
  if (materialReady === '备料中') return 'prepping';
  return 'wait_prep';
}

/** 一级状态：未下单 / 生产中 / 已结单 / 已中止。旧 awaiting_ship 并入生产中。 */
export function cockpitStatusExpr() {
  return `CASE
    WHEN wo.status = 'closed' OR IFNULL(wo.flow_status, '') = 'closed' THEN 'closed'
    WHEN IFNULL(wo.flow_status, '') = 'aborted' THEN 'aborted'
    WHEN IFNULL(wo.flow_status, '') IN ('in_production', 'awaiting_ship') THEN 'in_production'
    WHEN IFNULL(wo.flow_status, '') = 'draft' THEN 'draft'
    WHEN wo.status IN ('preparing', 'in_production', 'partial_shipped') THEN 'in_production'
    ELSE 'draft'
  END`;
}

/** 生产中当前阶段，由备料/送厂节点与贴回数量推导（出货归成品，不在生产阶段里） */
export function subStageExpr() {
  return `CASE
    WHEN (${cockpitStatusExpr()}) != 'in_production' THEN NULL
    WHEN IFNULL(wr.returned_qty, 0) >= wo.plan_qty AND wo.plan_qty > 0 THEN 'all_returned'
    WHEN IFNULL(wr.returned_qty, 0) > 0 THEN 'partial_return'
    WHEN IFNULL(wm.factory_ready, 0) = 1 OR IFNULL(wm.factory_recv, 0) = 1 THEN 'at_factory'
    WHEN IFNULL(wm.ship_factory, 0) = 1 OR IFNULL(wo.sent_qty, 0) > 0 THEN 'sent'
    WHEN IFNULL(wm.prep_done, 0) = 1 THEN 'prepped'
    WHEN wo.status = 'preparing' OR IFNULL(k.kit_count, 0) > 0 THEN 'prepping'
    ELSE 'wait_prep'
  END`;
}

export function orderSelectFields() {
  return `wo.*, p.product_code, p.product_name, p.kind AS product_kind,
          p.material_id AS pcb_material_id, p.stock_material_id,
          b.bom_name, b.version AS bom_version,
          IFNULL(wr.returned_qty, 0) AS returned_qty,
          IFNULL(wd.shipped_qty, 0) AS shipped_qty,
          IFNULL(wm.prep_done, 0) AS milestone_prep_done,
          ${cockpitStatusExpr()} AS cockpit_status,
          ${subStageExpr()} AS sub_stage`;
}

export const QTY_JOINS = `
LEFT JOIN (
  SELECT work_order_id, IFNULL(SUM(quantity), 0) AS returned_qty
  FROM work_order_shipments
  GROUP BY work_order_id
) wr ON wr.work_order_id = wo.id
LEFT JOIN (
  SELECT work_order_id, IFNULL(SUM(quantity), 0) AS shipped_qty
  FROM work_order_deliveries
  GROUP BY work_order_id
) wd ON wd.work_order_id = wo.id
LEFT JOIN work_order_milestones wm ON wm.work_order_id = wo.id
LEFT JOIN (
  SELECT work_order_id, COUNT(*) AS kit_count
  FROM kit_orders
  WHERE status != 'cancelled'
  GROUP BY work_order_id
) k ON k.work_order_id = wo.id
`;
