/** 工作台「需要关注」配置（集中，勿散落页面） */

export const STALE_PRODUCTION_DAYS = 14;
export const DUE_SOON_DAYS = 7;
export const DUE_PROGRESS_MIN_RATE = 0.3;
export const ATTENTION_PREVIEW_PER_DOMAIN = 3;

/** 最近动态条数（日常有价值事件，不强行凑数） */
export const RECENT_ACTIVITY_LIMIT = 15;
export const RECENT_ACTIVITY_FETCH_EACH = 12;

/** 生产订单跟踪默认条数 */
export const ACTIVE_ORDERS_LIMIT = 30;

export const WO_TRACK_FILTER = {
  active: 'active', // 未下单 + 生产中
  draft: 'draft',
  in_production: 'in_production',
  closed: 'closed',
  aborted: 'aborted',
  all: 'all',
};

export const ACTIVITY_TYPE = {
  inbound: 'inbound',
  outbound: 'outbound',
  production_return: 'production_return',
  purchase_receipt: 'purchase_receipt',
};

export const ACTIVITY_TYPE_LABEL = {
  inbound: '入库',
  outbound: '出库',
  production_return: '生产贴回',
  purchase_receipt: '采购到货',
};

export const ATTENTION_DOMAIN = {
  production: 'production',
  purchase: 'purchase',
  inventory: 'inventory',
};

export const ATTENTION_DOMAIN_LABEL = {
  production: '生产',
  purchase: '采购',
  inventory: '库存',
};

export const ALERT_SEVERITY = {
  critical: 'critical',
  warning: 'warning',
  info: 'info',
};

export const ALERT_SEVERITY_LABEL = {
  critical: '严重',
  warning: '注意',
  info: '提醒',
};

export const ALERT_TYPE = {
  wo_material_shortage: 'wo_material_shortage',
  wo_shortage_unpurchased: 'wo_shortage_unpurchased',
  wo_shortage_in_po: 'wo_shortage_in_po',
  wo_stale: 'wo_stale',
  wo_due_progress: 'wo_due_progress',
  wo_aborted_locks: 'wo_aborted_locks',
  wo_po_arrived_unlocked: 'wo_po_arrived_unlocked',
  po_pending: 'po_pending',
  po_overdue: 'po_overdue',
  po_partial: 'po_partial',
  wo_purchase_gap: 'wo_purchase_gap',
  inventory_shortage: 'inventory_shortage',
  material_multi_wo: 'material_multi_wo',
  inventory_low_available: 'inventory_low_available',
};

export const ALERT_TYPE_LABEL = {
  wo_material_shortage: '生产单缺料',
  wo_shortage_unpurchased: '缺料尚未采购',
  wo_shortage_in_po: '缺料采购中',
  wo_stale: '生产长期无进展',
  wo_due_progress: '临近交期进度不足',
  wo_aborted_locks: '已中止仍占用锁定',
  wo_po_arrived_unlocked: '采购已到未锁定',
  po_pending: '采购单待下单',
  po_overdue: '采购超过预计交期',
  po_partial: '采购部分到货',
  wo_purchase_gap: '生产单采购仍有缺口',
  inventory_shortage: '库存不足以覆盖生产需求',
  material_multi_wo: '物料被多个生产单需要',
  inventory_low_available: '可用库存不足',
};
