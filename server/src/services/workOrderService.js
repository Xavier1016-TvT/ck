import { currentCode } from './materialCorrectionService.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { PRODUCT_KIND } from '../constants/products.js';
import { nextWorkOrderNo } from './sequenceService.js';
import * as inboundService from './inboundService.js';
import * as outboundService from './outboundService.js';
import * as lockService from './lockService.js';
import { isDnpSnapshotRow } from '../constants/bomDnp.js';
import {
  COCKPIT_STATUS_LABEL,
  ITEM_STATUS_LABEL,
  PREP_LINE_STATUS_LABEL,
  PREP_STATUS_LABEL,
  QTY_JOINS,
  SMT_FACTORIES,
  SUB_STAGE_LABEL,
  cockpitStatusExpr,
  itemStatus,
  normalizeCockpitStatus,
  orderSelectFields,
  prepStatusFromReady,
  subStageExpr,
} from '../constants/production.js';

const PCB_SNAPSHOT_REMARK = '产品关联PCB空板';

function parseSmtFactory(value) {
  if (value === undefined) return undefined;
  const v = value == null ? '' : String(value).trim();
  if (!v) return null;
  if (!SMT_FACTORIES.includes(v)) {
    throw new AppError('外协厂请选择：重庆基地 / 睿思凯 / 浙江立为', 400);
  }
  return v;
}

const STATUS_LABEL = {
  draft: '未下单',
  preparing: '备料中',
  in_production: '生产中',
  partial_shipped: '已贴回',
  closed: '已结单',
};

function qtyProgress(row) {
  const planQty = Number(row.plan_qty) || 0;
  const returnedQty = Number(row.returned_qty) || 0;
  const shippedQty = Number(row.shipped_qty) || 0;
  const sentQty = Number(row.sent_qty) || 0;
  const prepQty = Number(row.prep_qty) || 0;
  const cockpitStatus = row.cockpit_status || 'draft';
  const subStage = row.sub_stage || null;
  const prepStatus = prepStatusFromReady(row.material_ready);
  const prepReady = row.material_ready === '料齐';
  const pendingReturnQty = Math.max(0, planQty - returnedQty);
  return {
    planQty,
    returnedQty,
    shippedQty,
    sentQty,
    prepQty,
    pendingReturnQty,
    abortQty: cockpitStatus === 'aborted' ? pendingReturnQty : 0,
    pendingShipQty: Math.max(0, returnedQty - shippedQty),
    returnRate: planQty > 0 ? returnedQty / planQty : 0,
    shipRate: returnedQty > 0 ? shippedQty / returnedQty : 0,
    overReturned: returnedQty > planQty,
    overShipped: shippedQty > returnedQty,
    prepStatus,
    prepStatusLabel: PREP_STATUS_LABEL[prepStatus] || prepStatus,
    prepSituation: prepReady ? 'ready' : 'preparing',
    prepSituationLabel: prepReady ? '齐料' : '备料中',
    reachedPlanReturn: planQty > 0 && returnedQty >= planQty,
    cockpitStatus,
    cockpitStatusLabel: COCKPIT_STATUS_LABEL[cockpitStatus] || cockpitStatus,
    subStage,
    subStageLabel: subStage ? SUB_STAGE_LABEL[subStage] || subStage : null,
  };
}

function localToday() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
}

function dueAlertFor(dueDate, today = localToday()) {
  const due = String(dueDate || '').slice(0, 10);
  if (!due) return { level: 'none', days: null, label: '无交期' };
  const a = Date.parse(`${today}T00:00:00`);
  const b = Date.parse(`${due}T00:00:00`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { level: 'none', days: null, label: '无交期' };
  const days = Math.round((b - a) / 86400000);
  if (days < 0) return { level: 'overdue', days, label: `已逾期 ${-days} 天` };
  if (days === 0) return { level: 'due_3', days, label: '今天到期' };
  if (days <= 3) return { level: 'due_3', days, label: `${days}天后到期` };
  if (days <= 7) return { level: 'due_7', days, label: `${days}天后到期` };
  return { level: 'normal', days, label: '正常' };
}

function loadItems(workOrderId, orderMaterialReady) {
  return getDb()
    .prepare(
      `SELECT i.*, IFNULL(rs.qty, 0) AS returned_from_ship,
              a.product_code AS assembly_code, a.product_name AS assembly_name,
              a.stock_material_id AS assembly_stock_material_id,
              b.bom_name, b.version AS bom_version
       FROM work_order_items i
       LEFT JOIN products a ON a.id = i.assembly_id
       LEFT JOIN boms b ON b.id = i.bom_id
       LEFT JOIN (
         SELECT work_order_item_id, IFNULL(SUM(quantity), 0) AS qty
         FROM work_order_shipments
         WHERE work_order_id = ? AND work_order_item_id IS NOT NULL
         GROUP BY work_order_item_id
       ) rs ON rs.work_order_item_id = i.id
       WHERE i.work_order_id = ?
       ORDER BY i.sort_no ASC, i.id ASC`
    )
    .all(Number(workOrderId), Number(workOrderId))
    .map((it) => {
      const returnedQty = Number(it.returned_from_ship) || Number(it.returned_qty) || 0;
      const prepStatus = it.prep_status || prepStatusFromReady(orderMaterialReady);
      const status = itemStatus(it.plan_qty, returnedQty, prepStatus);
      return {
        id: it.id,
        name: it.assembly_name || it.name,
        planQty: Number(it.plan_qty),
        prepQty: Number(it.prep_qty) || 0,
        prepStatus,
        prepStatusLabel: PREP_STATUS_LABEL[prepStatus] || prepStatus,
        sentQty: Number(it.sent_qty) || 0,
        returnedQty,
        pendingReturnQty: Math.max(0, Number(it.plan_qty) - returnedQty),
        status,
        statusLabel: ITEM_STATUS_LABEL[status],
        remark: it.remark || null,
        sortNo: it.sort_no,
        assemblyId: it.assembly_id || null,
        assemblyCode: it.assembly_code || null,
        stockMaterialId: it.assembly_stock_material_id || null,
        bomId: it.bom_id || null,
        bomName: it.bom_name || null,
        bomVersion: it.bom_version || null,
      };
    });
}

function mapItemRow(it) {
  const returnedQty = Number(it.returned_from_ship) || Number(it.returned_qty) || 0;
  return {
    id: it.id,
    workOrderId: Number(it.work_order_id),
    name: it.assembly_name || it.name,
    planQty: Number(it.plan_qty),
    returnedQty,
    pendingReturnQty: Math.max(0, Number(it.plan_qty) - returnedQty),
    assemblyId: it.assembly_id || null,
    assemblyCode: it.assembly_code || null,
  };
}

function loadItemsMap(workOrderIds) {
  const ids = [...new Set((workOrderIds || []).map(Number).filter(Boolean))];
  if (!ids.length) return {};
  const placeholders = ids.map(() => '?').join(',');
  const rows = getDb()
    .prepare(
      `SELECT i.*, IFNULL(rs.qty, 0) AS returned_from_ship,
              a.product_code AS assembly_code, a.product_name AS assembly_name
       FROM work_order_items i
       LEFT JOIN products a ON a.id = i.assembly_id
       LEFT JOIN (
         SELECT work_order_item_id, IFNULL(SUM(quantity), 0) AS qty
         FROM work_order_shipments
         WHERE work_order_id IN (${placeholders}) AND work_order_item_id IS NOT NULL
         GROUP BY work_order_item_id
       ) rs ON rs.work_order_item_id = i.id
       WHERE i.work_order_id IN (${placeholders})
       ORDER BY i.work_order_id ASC, i.sort_no ASC, i.id ASC`
    )
    .all(...ids, ...ids);
  const map = {};
  for (const it of rows) {
    const woId = Number(it.work_order_id);
    if (!map[woId]) map[woId] = [];
    map[woId].push(mapItemRow(it));
  }
  return map;
}

function loadDeliveries(workOrderId) {
  return getDb()
    .prepare(
      `SELECT d.*, u.display_name AS operator_name
       FROM work_order_deliveries d
       LEFT JOIN users u ON u.id = d.created_by
       WHERE d.work_order_id = ?
       ORDER BY d.ship_date ASC, d.batch_no ASC, d.id ASC`
    )
    .all(Number(workOrderId))
    .map((d) => ({
      id: d.id,
      batchNo: d.batch_no,
      shipDate: d.ship_date,
      quantity: Number(d.quantity),
      remark: d.remark || null,
      operatorName: d.operator_name || null,
      createdAt: d.created_at,
    }));
}

function loadShipments(workOrderId) {
  return getDb()
    .prepare(
      `SELECT s.*, i.name AS item_name, u.display_name AS operator_name
       FROM work_order_shipments s
       LEFT JOIN work_order_items i ON i.id = s.work_order_item_id
       LEFT JOIN users u ON u.id = s.operator_id
       WHERE s.work_order_id = ?
       ORDER BY s.ship_date ASC, s.id ASC`
    )
    .all(Number(workOrderId));
}

function isReturnedEnough(planQty, returnedQty) {
  return Number(returnedQty) >= Number(planQty);
}

function buildActions(row, items = [], extra = {}) {
  const flow = row.cockpit_status || 'draft';
  const plan = Number(row.plan_qty) || 0;
  const returned = Number(row.returned_qty) || 0;
  const shipped = Number(row.shipped_qty) || 0;
  const pendingReturn = Math.max(0, plan - returned);
  const pendingShip = Math.max(0, returned - shipped);
  const itemPending = items.some((it) => Number(it.pendingReturnQty) > 0);
  const prepDone = !!extra.prepDone;
  const sent = !!extra.shipFactory;
  const shortageCount = Number(extra.shortageCount) || 0;
  const lineCount = Number(extra.lineCount) || 0;
  return {
    canStart: flow === 'draft',
    canAddItem: flow === 'draft' || flow === 'in_production',
    canConfirmPrep: flow !== 'closed' && flow !== 'aborted' && !prepDone && lineCount > 0 && shortageCount === 0,
    canSendFactory: flow === 'in_production' && prepDone && !sent,
    canReturn: flow === 'in_production' && (pendingReturn > 0 || itemPending),
    canDeliver: flow === 'in_production' && pendingShip > 0,
    canClose: flow === 'in_production' && isReturnedEnough(plan, returned),
    canAbort: flow === 'draft' || flow === 'in_production',
  };
}

function loadPrepListSummary(workOrderId) {
  const db = getDb();
  const list = db
    .prepare('SELECT * FROM work_order_prep_lists WHERE work_order_id = ?')
    .get(Number(workOrderId));
  if (!list) return null;
  const agg = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN IFNULL(kit_checked, pick_checked)=1 THEN 1 ELSE 0 END) AS kit_checked,
              SUM(CASE WHEN IFNULL(stock_checked, 0)=1 THEN 1 ELSE 0 END) AS stock_checked,
              SUM(CASE WHEN IFNULL(kit_checked, pick_checked)=0 AND IFNULL(stock_checked, 0)=0 THEN 1 ELSE 0 END) AS skipped
       FROM work_order_prep_items WHERE prep_list_id = ?`
    )
    .get(list.id);
  const labels = { pending: '待备料', preparing: '备料中', done: '已完成' };
  return {
    id: list.id,
    status: list.status,
    statusLabel: labels[list.status] || list.status,
    total: Number(agg?.total) || 0,
    kitCheckedCount: Number(agg?.kit_checked) || 0,
    stockCheckedCount: Number(agg?.stock_checked) || 0,
    skipCount: Number(agg?.skipped) || 0,
    checkedCount: Number(agg?.kit_checked) || 0,
    confirmedAt: list.confirmed_at || null,
    needReconfirm: !!list.need_reconfirm,
  };
}

function mapFactorySendItem(row) {
  return {
    id: row.id,
    materialId: row.material_id || null,
    materialCode: row.material_code,
    currentMaterialCode: currentCode(getDb(), row.material_id, row.material_code),
    materialName: row.material_name || null,
    spec: row.spec || null,
    package: row.package || null,
    sortNo: row.sort_no,
    bomQty: Number(row.bom_qty) || 0,
    factoryStock: Number(row.factory_stock) || 0,
    suggestedQty: Number(row.suggested_qty) || 0,
    planQty: Number(row.plan_qty) || 0,
    actualQty: Number(row.actual_qty) || 0,
    brand: row.brand || null,
    remark: row.remark || null,
  };
}

function loadFactorySends(workOrderId) {
  const db = getDb();
  const exists = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='work_order_factory_sends'`)
    .get();
  if (!exists) return [];
  const headers = db
    .prepare(
      `SELECT s.*, u.display_name AS created_by_name, o.order_no AS outbound_order_no, o.wo_issue_kind
       FROM work_order_factory_sends s
       LEFT JOIN users u ON u.id = s.created_by
       LEFT JOIN outbound_orders o ON o.id = s.outbound_order_id
       WHERE s.work_order_id = ?
       ORDER BY s.send_date ASC, s.id ASC`
    )
    .all(Number(workOrderId));
  const loadItems = db.prepare(
    `SELECT * FROM work_order_factory_send_items WHERE send_id = ? ORDER BY sort_no ASC, id ASC`
  );
  return headers.map((h) => ({
    id: h.id,
    sendDate: h.send_date,
    smtFactory: h.smt_factory || null,
    expressNo: h.express_no || null,
    remark: h.remark || null,
    createdAt: h.created_at,
    createdByName: h.created_by_name || null,
    outboundOrderId: h.outbound_order_id || null,
    outboundOrderNo: h.outbound_order_no || null,
    issueKind: h.wo_issue_kind || null,
    issueKindLabel: h.wo_issue_kind
      ? outboundService.WO_ISSUE_KIND_LABEL[h.wo_issue_kind] || h.wo_issue_kind
      : null,
    items: loadItems.all(h.id).map((row) => {
      const mapped = mapFactorySendItem(row);
      const srcTable = db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='table' AND name='work_order_factory_send_item_sources'`
        )
        .get();
      if (srcTable) {
        mapped.sources = db
          .prepare(
            `SELECT assembly_id AS assemblyId, assembly_name AS assemblyName, bom_qty AS bomQty
             FROM work_order_factory_send_item_sources WHERE send_item_id = ? ORDER BY id`
          )
          .all(row.id)
          .map((s) => ({
            assemblyId: s.assemblyId || null,
            assemblyName: s.assemblyName || null,
            bomQty: Number(s.bomQty) || 0,
          }));
      } else {
        mapped.sources = [];
      }
      return mapped;
    }),
  }));
}

function ensureMilestones(workOrderId) {
  const db = getDb();
  const row = db
    .prepare('SELECT id FROM work_order_milestones WHERE work_order_id = ?')
    .get(Number(workOrderId));
  if (!row) {
    db.prepare('INSERT INTO work_order_milestones (work_order_id) VALUES (?)').run(
      Number(workOrderId)
    );
  }
}

function mapMilestones(m) {
  if (!m) return null;
  return {
    prepDone: !!m.prep_done,
    prepAt: m.prep_at,
    prepRemark: m.prep_remark,
    shipFactory: !!m.ship_factory,
    shipAt: m.ship_at,
    shipExpressNo: m.ship_express_no,
    shipRemark: m.ship_remark,
    factoryRecv: !!m.factory_recv,
    factoryRecvAt: m.factory_recv_at,
    factoryRecvRemark: m.factory_recv_remark,
    factoryReady: !!m.factory_ready,
    factoryReadyAt: m.factory_ready_at,
    factoryReadyRemark: m.factory_ready_remark,
  };
}

function loadSnapshot(workOrderId) {
  return getDb()
    .prepare(
      `SELECT * FROM work_order_bom_snapshot WHERE work_order_id = ? ORDER BY line_no, id`
    )
    .all(Number(workOrderId))
    .filter((row) => !isDnpSnapshotRow(row));
}

function loadKittedQtyMap(workOrderId) {
  const rows = getDb()
    .prepare(
      `SELECT ki.material_id, IFNULL(SUM(ki.quantity), 0) AS qty
       FROM kit_items ki
       JOIN kit_orders k ON k.id = ki.kit_order_id
       WHERE k.work_order_id = ? AND k.status = 'issued'
       GROUP BY ki.material_id`
    )
    .all(Number(workOrderId));
  return Object.fromEntries(rows.map((r) => [Number(r.material_id), Number(r.qty) || 0]));
}

function linePrepStatus(requiredQty, availableForThis, issuedQty, unmatched) {
  if (unmatched) return 'shortage';
  const remainingNeed = Math.max(0, (Number(requiredQty) || 0) - (Number(issuedQty) || 0));
  if (remainingNeed <= 0) return 'ready';
  if (remainingNeed > (Number(availableForThis) || 0) + 1e-9) return 'shortage';
  if ((Number(issuedQty) || 0) > 0) return 'partial';
  return 'ready';
}

export function computeMatch(workOrderId) {
  ensurePcbSnapshotLine(workOrderId);
  const snap = loadSnapshot(workOrderId);
  const kittedMap = loadKittedQtyMap(workOrderId);
  const grouped = new Map();
  for (const it of snap) {
    const key = it.material_id
      ? `id:${it.material_id}`
      : `code:${String(it.material_code || '').toUpperCase()}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        id: it.id,
        lineNo: it.line_no,
        materialId: it.material_id,
        materialCode: it.material_code,
        currentMaterialCode: currentCode(getDb(), it.material_id, it.material_code),
        materialName: it.material_name,
        spec: it.spec,
        package: it.package,
        qtyPer: Number(it.qty_per) || 0,
        requiredQty: 0,
        designator: it.designator,
        remark: it.remark,
        sources: [],
      });
    }
    const g = grouped.get(key);
    const req = Number(it.required_qty) || 0;
    g.requiredQty += req;
    g.sources.push({
      assemblyId: it.assembly_id || null,
      bomQty: req,
      snapshotId: it.id,
    });
  }
  const summary = { total: 0, pending: 0, ready: 0, partial: 0, shortage: 0 };
  const materialIds = [...grouped.values()].map((g) => g.materialId).filter(Boolean);
  const lockMaps = lockService.loadLockMaps(materialIds);
  const issuedMap = lockService.issuedQtyMap(workOrderId);
  const lines = [...grouped.values()].map((g) => {
    const required = g.requiredQty;
    const kittedQty = g.materialId ? kittedMap[Number(g.materialId)] || 0 : 0;
    const mid = g.materialId ? Number(g.materialId) : null;
    const unmatched = !mid;
    const book = mid ? lockMaps.book[mid] || 0 : 0;
    const locked = mid ? lockMaps.lockedByWo[mid]?.[Number(workOrderId)] || 0 : 0;
    const lockedTotal = mid ? lockMaps.locked[mid] || 0 : 0;
    const lockedByOthers = Math.max(0, lockedTotal - locked);
    const available = mid ? lockMaps.available[mid] || 0 : 0;
    const issuedQty = mid ? issuedMap[mid] || 0 : 0;
    const remainingNeed = Math.max(0, required - issuedQty);
    const availableForThis = Math.max(0, (lockMaps.unfrozen?.[mid] || 0) - lockedByOthers);
    const shortageQty = unmatched ? remainingNeed : Math.max(0, remainingNeed - availableForThis);
    const prepStatus = linePrepStatus(required, availableForThis, issuedQty, unmatched);
    summary.total += 1;
    summary[prepStatus] += 1;
    return {
      id: g.id,
      lineNo: g.lineNo,
      materialId: g.materialId,
      materialCode: g.materialCode,
      materialName: g.materialName,
      spec: g.spec,
      package: g.package,
      qtyPer: g.qtyPer,
      requiredQty: required,
      stockQty: book,
      bookQty: book,
      kittedQty,
      availableQty: available,
      availableForThis,
      lockedQty: locked,
      lockedByOthersQty: lockedByOthers,
      issuedQty,
      remainingNeed,
      canSendQty: unmatched ? 0 : Math.min(remainingNeed, book),
      shortageQty,
      prepStatus,
      prepStatusLabel: PREP_LINE_STATUS_LABEL[prepStatus] || prepStatus,
      designator: g.designator,
      unmatched,
      isPcb: g.remark === PCB_SNAPSHOT_REMARK || String(g.designator || '').toUpperCase() === 'PCB',
      sources: g.sources,
    };
  });
  const materialReady =
    lines.length === 0 ? '未知' : summary.shortage > 0 ? '备料中' : '料齐';
  return {
    materialReady,
    shortageCount: summary.shortage,
    lines,
    prepSummary: summary,
  };
}

function mapOrder(row, extra = {}) {
  if (!row) return null;
  return {
    id: row.id,
    orderNo: row.order_no,
    customerProject: row.customer_project,
    productId: row.product_id,
    productCode: row.product_code,
    productName: row.product_name,
    productKind: row.product_kind || 'assembly',
    orderMode: row.product_kind === 'project' ? 'project' : 'assembly',
    pcbMaterialId: row.pcb_material_id,
    stockMaterialId: row.stock_material_id,
    materialId: row.stock_material_id,
    bomId: row.bom_id,
    bomName: row.bom_name,
    bomVersion: row.bom_version,
    planQty: row.plan_qty,
    dueDate: row.due_date,
    smtFactory: row.smt_factory || null,
    productionStartedAt: row.production_started_at || null,
    productionCompletedAt: row.production_completed_at || null,
    closedAt: row.closed_at || null,
    status: row.status,
    statusLabel: STATUS_LABEL[row.status] || row.status,
    materialReady: row.material_ready,
    stopShip: !!row.stop_ship,
    stopShipReason: row.stop_ship_reason,
    remark: row.remark,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    dueAlert: dueAlertFor(row.due_date),
    ...qtyProgress(row),
    ...extra,
    composition: extra.composition || '',
  };
}

function loadCompositionMap(ids) {
  const list = [...new Set((ids || []).map(Number).filter(Boolean))];
  if (!list.length) return {};
  const placeholders = list.map(() => '?').join(',');
  const rows = getDb()
    .prepare(
      `SELECT i.work_order_id, IFNULL(a.product_name, i.name) AS name
       FROM work_order_items i
       LEFT JOIN products a ON a.id = i.assembly_id
       WHERE i.work_order_id IN (${placeholders})
       ORDER BY i.sort_no, i.id`
    )
    .all(...list);
  const map = {};
  for (const r of rows) {
    if (!map[r.work_order_id]) map[r.work_order_id] = [];
    if (r.name && !map[r.work_order_id].includes(r.name)) map[r.work_order_id].push(r.name);
  }
  return map;
}

function compositionLabel(productName, names) {
  const uniq = (names || []).filter(Boolean);
  if (!uniq.length) return '';
  if (uniq.length === 1 && uniq[0] === productName) return '';
  return uniq.join('、');
}

function getOrderRow(id) {
  return getDb()
    .prepare(
      `SELECT ${orderSelectFields()}
       FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       LEFT JOIN boms b ON b.id = wo.bom_id
       ${QTY_JOINS}
       WHERE wo.id = ?`
    )
    .get(Number(id));
}

export function listWorkOrders(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = ['1=1'];
  const params = [];
  const cockpit = normalizeCockpitStatus(query.status || query.cockpitStatus);
  if (cockpit) {
    where.push(`${cockpitStatusExpr()} = ?`);
    params.push(cockpit);
  } else if (query.rawStatus) {
    where.push('wo.status = ?');
    params.push(query.rawStatus);
  }
  const factory = parseSmtFactory(query.smtFactory);
  if (factory) {
    where.push('wo.smt_factory = ?');
    params.push(factory);
  }
  if (query.pendingReturn) {
    where.push(`(
      wo.plan_qty > IFNULL(wr.returned_qty, 0)
      OR EXISTS (
        SELECT 1
        FROM work_order_items i
        LEFT JOIN (
          SELECT work_order_item_id, IFNULL(SUM(quantity), 0) AS qty
          FROM work_order_shipments
          WHERE work_order_item_id IS NOT NULL
          GROUP BY work_order_item_id
        ) s ON s.work_order_item_id = i.id
        WHERE i.work_order_id = wo.id
          AND i.plan_qty > IFNULL(s.qty, IFNULL(i.returned_qty, 0))
      )
    )`);
  }
  const q = String(query.q || '').trim();
  if (q) {
    where.push(
      `(wo.order_no LIKE ? OR IFNULL(wo.customer_project,'') LIKE ? OR p.product_code LIKE ? OR p.product_name LIKE ?)`
    );
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const sortKey = String(query.sort || 'created_at').toLowerCase();
  const orderDir = String(query.order || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  let orderSql = `ORDER BY wo.created_at ${orderDir}, wo.id ${orderDir}`;
  if (sortKey === 'due_date' || sortKey === 'duedate') {
    orderSql =
      orderDir === 'ASC'
        ? `ORDER BY (wo.due_date IS NULL OR wo.due_date = ''), wo.due_date ASC, wo.id ASC`
        : `ORDER BY (wo.due_date IS NULL OR wo.due_date = ''), wo.due_date DESC, wo.id DESC`;
  } else if (sortKey === 'updated_at' || sortKey === 'updatedat') {
    orderSql = `ORDER BY wo.updated_at ${orderDir}, wo.id ${orderDir}`;
  }

  const db = getDb();
  const fromSql = `FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       LEFT JOIN boms b ON b.id = wo.bom_id
       ${QTY_JOINS}`;
  const total = db.prepare(`SELECT COUNT(*) AS cnt ${fromSql} ${whereSql}`).get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT ${orderSelectFields()}
       ${fromSql}
       ${whereSql}
       ${orderSql}
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);
  const compositionMap = loadCompositionMap(rows.map((r) => r.id));
  const includeItems = query.includeItems || query.pendingReturn;
  const itemsMap = includeItems ? loadItemsMap(rows.map((r) => r.id)) : {};
  return {
    list: rows.map((r) =>
      mapOrder(r, {
        composition: compositionLabel(r.product_name, compositionMap[r.id] || []),
        items: includeItems ? itemsMap[r.id] || [] : undefined,
      })
    ),
    total,
    page,
    pageSize,
  };
}

export function listWorkOrderStats() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT ${cockpitStatusExpr()} AS cockpit_status,
              COUNT(*) AS c,
              IFNULL(SUM(wo.plan_qty), 0) AS plan_qty
       FROM work_orders wo
       ${QTY_JOINS}
       GROUP BY cockpit_status`
    )
    .all();
  const counts = { draft: 0, in_production: 0, closed: 0, aborted: 0 };
  const planQty = { draft: 0, in_production: 0, closed: 0, aborted: 0 };
  for (const r of rows) {
    if (counts[r.cockpit_status] != null) {
      counts[r.cockpit_status] = Number(r.c) || 0;
      planQty[r.cockpit_status] = Number(r.plan_qty) || 0;
    }
  }

  const pending = db
    .prepare(
      `SELECT
         IFNULL(SUM(max(0, wo.plan_qty - IFNULL(wr.returned_qty, 0))), 0) AS pending_return
       FROM work_orders wo
       ${QTY_JOINS}
       WHERE ${cockpitStatusExpr()} IN ('draft', 'in_production')`
    )
    .get();

  const todayReturnedQty =
    db
      .prepare(
        `SELECT IFNULL(SUM(quantity), 0) AS q
         FROM work_order_shipments
         WHERE date(ship_date) = date('now', 'localtime')`
      )
      .get()?.q || 0;

  const inRows = db
    .prepare(
      `SELECT ${orderSelectFields()}
       FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       LEFT JOIN boms b ON b.id = wo.bom_id
       ${QTY_JOINS}
       WHERE ${cockpitStatusExpr()} = 'in_production'
       ORDER BY (wo.due_date IS NULL OR wo.due_date = ''), wo.due_date ASC, wo.id ASC
       LIMIT 100`
    )
    .all();
  const today = localToday();
  const inProduction = inRows.map((r) => {
    const mapped = mapOrder(r);
    return { ...mapped, dueAlert: dueAlertFor(mapped.dueDate, today) };
  });
  const dueAlerts = inProduction
    .filter((x) => x.dueAlert.level === 'overdue' || x.dueAlert.level === 'due_3' || x.dueAlert.level === 'due_7')
    .sort((a, b) => (a.dueAlert.days ?? 99) - (b.dueAlert.days ?? 99));

  return {
    counts,
    planQty,
    total: Object.values(counts).reduce((s, n) => s + n, 0),
    today: {
      returnedQty: Number(todayReturnedQty) || 0,
      pendingReturnQty: Number(pending?.pending_return) || 0,
    },
    inProduction,
    dueAlerts,
  };
}

export function getWorkOrder(id) {
  const row = getOrderRow(id);
  if (!row) throw new AppError('生产单不存在', 404);
  ensureMilestones(id);
  const milestones = getDb()
    .prepare('SELECT * FROM work_order_milestones WHERE work_order_id = ?')
    .get(Number(id));
  const match = computeMatch(id);
  getDb()
    .prepare(
      `UPDATE work_orders SET material_ready = ?, updated_at=datetime('now','localtime') WHERE id=?`
    )
    .run(match.materialReady, Number(id));
  row.material_ready = match.materialReady;
  const fresh = getOrderRow(id) || row;

  const items = loadItems(id, match.materialReady);
  const shipments = loadShipments(id);
  const mappedMilestones = mapMilestones(milestones);
  const compositionMap = loadCompositionMap([id]);
  return mapOrder(fresh, {
    composition: compositionLabel(fresh.product_name, compositionMap[Number(id)] || []),
    milestones: mappedMilestones,
    match,
    snapshot: match.lines,
    prepSummary: match.prepSummary,
    prepList: loadPrepListSummary(id),
    factorySends: loadFactorySends(id),
    materialOutbounds: outboundService.listConfirmedProductionIssues(id),
    items,
    deliveries: loadDeliveries(id),
    actions: buildActions(fresh, items, {
      prepDone: mappedMilestones?.prepDone,
      shipFactory: mappedMilestones?.shipFactory,
      shortageCount: match.shortageCount,
      lineCount: match.lines.length,
    }),
    shipments: shipments.map((s) => ({
      id: s.id,
      itemId: s.work_order_item_id || null,
      itemName: s.item_name || null,
      shipDate: s.ship_date,
      quantity: Number(s.quantity),
      expressNo: s.express_no,
      remark: s.remark,
      outboundOrderId: s.outbound_order_id,
      stocked: !!s.stocked,
      operatorName: s.operator_name,
      createdAt: s.created_at,
    })),
  });
}

function latestBomId(assemblyId) {
  return (
    getDb()
      .prepare(
        `SELECT id FROM boms WHERE product_id = ? AND status='active' ORDER BY id DESC LIMIT 1`
      )
      .get(Number(assemblyId))?.id || null
  );
}

function assertAssemblyReady(assembly, { needPcb = true } = {}) {
  if (!assembly || assembly.status !== 1) throw new AppError('单板或半成品无效或已停用', 400);
  if ((assembly.kind || PRODUCT_KIND.assembly) === PRODUCT_KIND.project) {
    throw new AppError(`${assembly.product_name} 是项目，不能当作单板或半成品生产`, 400);
  }
  if (needPcb) {
    const pcb = assembly.material_id
      ? getDb().prepare('SELECT id, category FROM materials WHERE id = ?').get(assembly.material_id)
      : null;
    if (!pcb || String(pcb.category || '').toLowerCase() !== 'pcb') {
      throw new AppError(
        `${assembly.product_name} 尚未关联 PCB 空板，请先在单板档案关联空板`,
        400
      );
    }
  }
}

function insertSnapshotLines(db, { workOrderId, bomId, planQty, assemblyId, workOrderItemId, lineNoStart = 1 }) {
  const items = db
    .prepare(
      `SELECT bi.*, m.material_name, m.spec, m.package
       FROM bom_items bi
       LEFT JOIN materials m ON m.id = bi.material_id
       WHERE bi.bom_id = ?
       ORDER BY bi.line_no, bi.id`
    )
    .all(Number(bomId));
  if (!items.length) throw new AppError('BOM 无明细，无法建单', 400);
  const insert = db.prepare(
    `INSERT INTO work_order_bom_snapshot (
      work_order_id, line_no, material_id, material_code, material_name, spec, package,
      qty_per, required_qty, designator, remark, assembly_id, source_bom_id, work_order_item_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let lineNo = lineNoStart;
  for (const it of items) {
    if (Number(it.dnp) === 1 || isDnpSnapshotRow(it)) continue;
    const qtyPer = Number(it.quantity);
    if (!(qtyPer > 0)) continue;
    insert.run(
      Number(workOrderId),
      lineNo++,
      it.material_id,
      it.material_code,
      it.material_name || null,
      it.spec || null,
      it.package || null,
      qtyPer,
      qtyPer * Number(planQty),
      it.designator,
      it.remark,
      assemblyId || null,
      Number(bomId),
      workOrderItemId || null
    );
  }
  return lineNo;
}

function insertPcbSnapshotLine(db, { workOrderId, assembly, planQty, workOrderItemId }) {
  if (!assembly?.material_id) return;
  const exists = db
    .prepare(
      `SELECT id FROM work_order_bom_snapshot
       WHERE work_order_id = ? AND material_id = ? AND assembly_id = ?`
    )
    .get(Number(workOrderId), assembly.material_id, assembly.id);
  if (exists) return;
  const mat = db.prepare('SELECT * FROM materials WHERE id = ?').get(assembly.material_id);
  if (!mat || String(mat.category || '').toLowerCase() !== 'pcb') return;
  const maxLine =
    db
      .prepare(
        `SELECT IFNULL(MAX(line_no), 0) AS n FROM work_order_bom_snapshot WHERE work_order_id = ?`
      )
      .get(Number(workOrderId))?.n || 0;
  db.prepare(
    `INSERT INTO work_order_bom_snapshot (
      work_order_id, line_no, material_id, material_code, material_name, spec, package,
      qty_per, required_qty, designator, remark, assembly_id, source_bom_id, work_order_item_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    Number(workOrderId),
    maxLine + 1,
    mat.id,
    mat.material_code,
    mat.material_name || null,
    mat.spec || null,
    mat.package || null,
    1,
    Number(planQty),
    'PCB',
    PCB_SNAPSHOT_REMARK,
    assembly.id,
    null,
    workOrderItemId || null
  );
}

/**
 * 用单板当前最新 active BOM 重建生产单物料快照。
 * 不改已寄送数量；备料表需另调 syncPrepListFromBom。
 * 已结单 / 已中止 / 备料已确认寄送 时禁止。
 */
export function rebuildBomSnapshotFromLatest(workOrderId) {
  const current = getOrderRow(workOrderId);
  if (!current) throw new AppError('生产单不存在', 404);
  const flow = current.cockpit_status || 'draft';
  if (flow === 'closed' || flow === 'aborted') {
    throw new AppError(flow === 'aborted' ? '已中止，不能同步 BOM' : '已结单，不能同步 BOM', 400);
  }

  const db = getDb();
  const prep = db
    .prepare('SELECT id, status FROM work_order_prep_lists WHERE work_order_id = ?')
    .get(Number(workOrderId));
  if (prep?.status === 'done') {
    throw new AppError('已确认寄送，不能整单从最新 BOM 重建。请新开生产单，或仅对未寄物料人工调整。', 400);
  }

  const items = db
    .prepare(
      `SELECT * FROM work_order_items WHERE work_order_id = ? ORDER BY sort_no ASC, id ASC`
    )
    .all(Number(workOrderId));

  db.exec('BEGIN');
  try {
    if (prep?.id) {
      const srcTable = db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='table' AND name='work_order_prep_item_sources'`
        )
        .get();
      if (srcTable) {
        db.prepare(
          `DELETE FROM work_order_prep_item_sources
           WHERE prep_item_id IN (SELECT id FROM work_order_prep_items WHERE prep_list_id = ?)`
        ).run(prep.id);
      }
    }

    db.prepare('DELETE FROM work_order_bom_snapshot WHERE work_order_id = ?').run(Number(workOrderId));

    let lineNo = 1;
    let headerBomId = null;

    if (items.length) {
      for (const it of items) {
        const assemblyId = it.assembly_id;
        if (!assemblyId) continue;
        const assembly = db.prepare('SELECT * FROM products WHERE id = ?').get(assemblyId);
        if (!assembly) throw new AppError(`单板不存在：${it.name || assemblyId}`, 400);
        const bomId = latestBomId(assemblyId);
        if (!bomId) {
          throw new AppError(`${assembly.product_name} 没有可用的最新 BOM，请先导入并绑定单板`, 400);
        }
        db.prepare(
          `UPDATE work_order_items SET bom_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
        ).run(bomId, it.id);
        lineNo = insertSnapshotLines(db, {
          workOrderId,
          bomId,
          planQty: it.plan_qty,
          assemblyId: assembly.id,
          workOrderItemId: it.id,
          lineNoStart: lineNo,
        });
        insertPcbSnapshotLine(db, {
          workOrderId,
          assembly,
          planQty: it.plan_qty,
          workOrderItemId: it.id,
        });
        if (!headerBomId) headerBomId = bomId;
      }
    } else {
      const productId = current.product_id;
      const assembly = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      assertAssemblyReady(assembly);
      const bomId = latestBomId(productId);
      if (!bomId) throw new AppError('没有可用的最新 BOM，请先导入并绑定单板', 400);
      lineNo = insertSnapshotLines(db, {
        workOrderId,
        bomId,
        planQty: current.plan_qty,
        assemblyId: assembly.id,
        workOrderItemId: null,
        lineNoStart: 1,
      });
      insertPcbSnapshotLine(db, {
        workOrderId,
        assembly,
        planQty: current.plan_qty,
        workOrderItemId: null,
      });
      headerBomId = bomId;
    }

    if (headerBomId) {
      db.prepare(
        `UPDATE work_orders SET bom_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(headerBomId, Number(workOrderId));
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getWorkOrder(workOrderId);
}

function ensurePcbSnapshotLine(workOrderId) {
  const db = getDb();
  const wo = db
    .prepare(
      `SELECT wo.plan_qty, wo.status, wo.product_id, p.kind, p.material_id AS pcb_material_id
       FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       WHERE wo.id = ?`
    )
    .get(Number(workOrderId));
  if (!wo || wo.status === 'closed') return;

  const items = db
    .prepare(
      `SELECT i.id, i.plan_qty, i.assembly_id, a.*
       FROM work_order_items i
       LEFT JOIN products a ON a.id = i.assembly_id
       WHERE i.work_order_id = ? AND i.assembly_id IS NOT NULL`
    )
    .all(Number(workOrderId));
  if (items.length) {
    for (const it of items) {
      insertPcbSnapshotLine(db, {
        workOrderId,
        assembly: { id: it.assembly_id, material_id: it.material_id },
        planQty: it.plan_qty,
        workOrderItemId: it.id,
      });
    }
    return;
  }

  if (!wo.pcb_material_id) return;
  insertPcbSnapshotLine(db, {
    workOrderId,
    assembly: { id: wo.product_id, material_id: wo.pcb_material_id },
    planQty: wo.plan_qty,
    workOrderItemId: null,
  });
}

function insertItemRow(db, { workOrderId, assembly, planQty, bomId, sortNo, remark }) {
  const result = db
    .prepare(
      `INSERT INTO work_order_items (work_order_id, name, plan_qty, remark, sort_no, assembly_id, bom_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      Number(workOrderId),
      assembly.product_name,
      Number(planQty),
      remark || null,
      sortNo,
      assembly.id,
      bomId
    );
  return Number(result.lastInsertRowid);
}

export function createWorkOrder(body, userId) {
  const productId = Number(body.productId);
  const planQty = Number(body.planQty);
  if (!productId) throw new AppError('请选择项目或单板', 400);
  if (!Number.isFinite(planQty) || planQty <= 0) throw new AppError('计划数量必须大于 0', 400);
  const smtFactory = parseSmtFactory(body.smtFactory) ?? null;

  const db = getDb();
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product || product.status !== 1) throw new AppError('产品无效或已停用', 400);
  const kind = product.kind || PRODUCT_KIND.assembly;
  const isProject = kind === PRODUCT_KIND.project;

  let lines = [];
  let headerBomId = null;
  if (isProject) {
    const rawItems = Array.isArray(body.items) ? body.items : [];
    const source =
      rawItems.length > 0
        ? rawItems
        : db
            .prepare(
              `SELECT assembly_id, qty_per FROM product_components WHERE project_id = ? ORDER BY sort_no, id`
            )
            .all(productId)
            .map((c) => ({
              assemblyId: c.assembly_id,
              planQty: planQty * (Number(c.qty_per) || 1),
            }));
    if (!source.length) throw new AppError('请先在项目档案维护单板清单，或在本单勾选要生产的单板', 400);
    for (const it of source) {
      const assemblyId = Number(it.assemblyId);
      const qty = Number(it.planQty);
      if (!assemblyId) throw new AppError('请选择单板', 400);
      if (!Number.isFinite(qty) || qty <= 0) throw new AppError('单板数量必须大于 0', 400);
      const assembly = db.prepare('SELECT * FROM products WHERE id = ?').get(assemblyId);
      assertAssemblyReady(assembly);
      let bomId = it.bomId != null && it.bomId !== '' ? Number(it.bomId) : latestBomId(assemblyId);
      if (!bomId) throw new AppError(`${assembly.product_name} 没有可用 BOM`, 400);
      const bom = db.prepare('SELECT * FROM boms WHERE id = ?').get(bomId);
      if (!bom || Number(bom.product_id) !== assemblyId) {
        throw new AppError(`${assembly.product_name} 的 BOM 无效`, 400);
      }
      lines.push({ assembly, planQty: qty, bomId });
    }
  } else {
    assertAssemblyReady(product);
    headerBomId = body.bomId != null && body.bomId !== '' ? Number(body.bomId) : latestBomId(productId);
    if (!headerBomId) throw new AppError('请关联 BOM（单板下暂无可用 BOM）', 400);
    const bom = db.prepare('SELECT * FROM boms WHERE id = ?').get(headerBomId);
    if (!bom) throw new AppError('BOM 不存在', 400);
    lines.push({ assembly: product, planQty, bomId: headerBomId });
  }

  db.exec('BEGIN');
  try {
    const orderNo = nextWorkOrderNo();
    const result = db
      .prepare(
        `INSERT INTO work_orders (
          order_no, customer_project, product_id, bom_id, plan_qty, due_date, smt_factory,
          flow_status, status, remark, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', 'draft', ?, ?)`
      )
      .run(
        orderNo,
        body.customerProject ? String(body.customerProject).trim() : null,
        productId,
        headerBomId,
        planQty,
        body.dueDate || null,
        smtFactory,
        body.remark ? String(body.remark).trim() : null,
        userId || null
      );
    const id = Number(result.lastInsertRowid);
    let lineNo = 1;
    lines.forEach((line, idx) => {
      const itemId = insertItemRow(db, {
        workOrderId: id,
        assembly: line.assembly,
        planQty: line.planQty,
        bomId: line.bomId,
        sortNo: idx + 1,
      });
      lineNo = insertSnapshotLines(db, {
        workOrderId: id,
        bomId: line.bomId,
        planQty: line.planQty,
        assemblyId: line.assembly.id,
        workOrderItemId: itemId,
        lineNoStart: lineNo,
      });
      insertPcbSnapshotLine(db, {
        workOrderId: id,
        assembly: line.assembly,
        planQty: line.planQty,
        workOrderItemId: itemId,
      });
    });
    db.prepare('INSERT INTO work_order_milestones (work_order_id) VALUES (?)').run(id);
    const match = computeMatch(id);
    db.prepare('UPDATE work_orders SET material_ready = ? WHERE id = ?').run(
      match.materialReady,
      id
    );
    db.exec('COMMIT');
    return getWorkOrder(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateWorkOrder(id, body) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.status === 'closed' || current.flow_status === 'closed') {
    throw new AppError('已结单不可编辑', 400);
  }
  if (current.flow_status === 'aborted') throw new AppError('已中止不可编辑', 400);

  const smtFactory =
    body.smtFactory !== undefined ? parseSmtFactory(body.smtFactory) : current.smt_factory;
  db.prepare(
    `UPDATE work_orders SET
      customer_project = ?,
      due_date = ?,
      smt_factory = ?,
      remark = ?,
      updated_at = datetime('now','localtime')
     WHERE id = ?`
  ).run(
    body.customerProject !== undefined
      ? body.customerProject
        ? String(body.customerProject).trim()
        : null
      : current.customer_project,
    body.dueDate !== undefined ? body.dueDate || null : current.due_date,
    body.smtFactory !== undefined ? smtFactory : current.smt_factory,
    body.remark !== undefined
      ? body.remark
        ? String(body.remark).trim()
        : null
      : current.remark,
    Number(id)
  );
  return getWorkOrder(id);
}

export function updateMilestones(id, body = {}) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.status === 'closed' || current.flow_status === 'closed') throw new AppError('已结单', 400);
  if (current.flow_status === 'aborted') throw new AppError('已中止', 400);
  ensureMilestones(id);
  const m = db
    .prepare('SELECT * FROM work_order_milestones WHERE work_order_id = ?')
    .get(Number(id));

  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const next = {
    prep_done: body.prepDone != null ? (body.prepDone ? 1 : 0) : m.prep_done,
    prep_at: body.prepDone ? body.prepAt || m.prep_at || now : body.prepDone === false ? null : m.prep_at,
    prep_remark: body.prepRemark !== undefined ? body.prepRemark : m.prep_remark,
    ship_factory: body.shipFactory != null ? (body.shipFactory ? 1 : 0) : m.ship_factory,
    ship_at: body.shipFactory
      ? body.shipAt || m.ship_at || now
      : body.shipFactory === false
        ? null
        : m.ship_at,
    ship_express_no:
      body.shipExpressNo !== undefined ? body.shipExpressNo : m.ship_express_no,
    ship_remark: body.shipRemark !== undefined ? body.shipRemark : m.ship_remark,
    factory_recv: body.factoryRecv != null ? (body.factoryRecv ? 1 : 0) : m.factory_recv,
    factory_recv_at: body.factoryRecv
      ? body.factoryRecvAt || m.factory_recv_at || now
      : body.factoryRecv === false
        ? null
        : m.factory_recv_at,
    factory_recv_remark:
      body.factoryRecvRemark !== undefined ? body.factoryRecvRemark : m.factory_recv_remark,
    factory_ready: body.factoryReady != null ? (body.factoryReady ? 1 : 0) : m.factory_ready,
    factory_ready_at: body.factoryReady
      ? body.factoryReadyAt || m.factory_ready_at || now
      : body.factoryReady === false
        ? null
        : m.factory_ready_at,
    factory_ready_remark:
      body.factoryReadyRemark !== undefined
        ? body.factoryReadyRemark
        : m.factory_ready_remark,
  };

  db.prepare(
    `UPDATE work_order_milestones SET
      prep_done=?, prep_at=?, prep_remark=?,
      ship_factory=?, ship_at=?, ship_express_no=?, ship_remark=?,
      factory_recv=?, factory_recv_at=?, factory_recv_remark=?,
      factory_ready=?, factory_ready_at=?, factory_ready_remark=?,
      updated_at=datetime('now','localtime')
     WHERE work_order_id=?`
  ).run(
    next.prep_done,
    next.prep_at,
    next.prep_remark,
    next.ship_factory,
    next.ship_at,
    next.ship_express_no,
    next.ship_remark,
    next.factory_recv,
    next.factory_recv_at,
    next.factory_recv_remark,
    next.factory_ready,
    next.factory_ready_at,
    next.factory_ready_remark,
    Number(id)
  );

  // 有备料动作时进入 preparing（库内状态，一级状态仍以 flow_status 为准）
  if (next.prep_done && current.status === 'draft') {
    db.prepare(
      `UPDATE work_orders SET status='preparing', updated_at=datetime('now','localtime') WHERE id=?`
    ).run(Number(id));
  }
  if (next.prep_done && Number(current.prep_qty) === 0) {
    db.prepare(
      `UPDATE work_orders SET prep_qty = plan_qty, updated_at=datetime('now','localtime') WHERE id=?`
    ).run(Number(id));
  }
  if (next.ship_factory && Number(current.sent_qty) === 0) {
    db.prepare(
      `UPDATE work_orders SET sent_qty = plan_qty, updated_at=datetime('now','localtime') WHERE id=?`
    ).run(Number(id));
  }

  return getWorkOrder(id);
}

export function startProduction(id) {
  const db = getDb();
  const current = getOrderRow(id);
  if (!current) throw new AppError('生产单不存在', 404);
  const flow = current.cockpit_status || 'draft';
  if (flow === 'closed') throw new AppError('已结单', 400);
  if (flow === 'aborted') throw new AppError('已中止', 400);
  if (flow === 'in_production') throw new AppError('已在生产中', 400);
  if (flow !== 'draft') throw new AppError('仅未下单可开始生产', 400);
  db.prepare(
    `UPDATE work_orders SET
       status='in_production',
       flow_status='in_production',
       production_started_at=IFNULL(production_started_at, datetime('now','localtime')),
       updated_at=datetime('now','localtime')
     WHERE id=?`
  ).run(Number(id));
  return getWorkOrder(id);
}

/** 确认备料：只记账，不扣库存。缺料时不能确认。 */
export function confirmPrep(id) {
  const current = getOrderRow(id);
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.cockpit_status === 'closed' || current.cockpit_status === 'aborted') {
    throw new AppError(current.cockpit_status === 'aborted' ? '已中止' : '已结单', 400);
  }
  ensureMilestones(id);
  const m = getDb()
    .prepare('SELECT prep_done FROM work_order_milestones WHERE work_order_id = ?')
    .get(Number(id));
  if (m?.prep_done) throw new AppError('已确认备料', 400);
  const match = computeMatch(id);
  if (!match.lines.length) throw new AppError('没有备料明细，请确认产品已关联 BOM', 400);
  const shortages = match.lines.filter((l) => l.prepStatus === 'shortage');
  if (shortages.length) {
    const tip = shortages
      .slice(0, 3)
      .map((l) => `${l.spec || l.materialName || l.materialCode} 缺 ${l.shortageQty}`)
      .join('；');
    throw new AppError(`还有缺料，不能确认备料。${tip}`, 400);
  }
  return updateMilestones(id, { prepDone: true });
}

/** 送外协厂：不扣库存 */
export function sendToFactory(id, body = {}) {
  const current = getOrderRow(id);
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.cockpit_status !== 'in_production') throw new AppError('仅生产中可送厂', 400);
  ensureMilestones(id);
  const m = getDb()
    .prepare('SELECT prep_done, ship_factory FROM work_order_milestones WHERE work_order_id = ?')
    .get(Number(id));
  if (!m?.prep_done) throw new AppError('请先确认备料，再送厂', 400);
  if (m?.ship_factory) throw new AppError('已送厂', 400);
  const expressNo = String(body.expressNo || '').trim();
  if (!expressNo) throw new AppError('请填写快递单号，方便事后追溯', 400);
  return updateMilestones(id, {
    shipFactory: true,
    shipExpressNo: expressNo,
  });
}

export function addWorkOrderItem(id, body = {}) {
  const current = getOrderRow(id);
  if (!current) throw new AppError('生产单不存在', 404);
  const flow = current.cockpit_status || 'draft';
  if (flow === 'closed' || flow === 'aborted') throw new AppError(flow === 'aborted' ? '已中止' : '已结单不可新增单板', 400);
  const assemblyId = Number(body.assemblyId);
  if (!assemblyId) throw new AppError('请选择单板', 400);
  const planQty = Number(body.planQty);
  if (!Number.isFinite(planQty) || planQty <= 0) throw new AppError('需求数量必须大于 0', 400);
  const db = getDb();
  const assembly = db.prepare('SELECT * FROM products WHERE id = ?').get(assemblyId);
  assertAssemblyReady(assembly);
  const exists = db
    .prepare('SELECT id FROM work_order_items WHERE work_order_id = ? AND assembly_id = ?')
    .get(Number(id), assemblyId);
  if (exists) throw new AppError('该单板已在本单中', 400);
  let bomId = body.bomId != null && body.bomId !== '' ? Number(body.bomId) : latestBomId(assemblyId);
  if (!bomId) throw new AppError(`${assembly.product_name} 没有可用 BOM`, 400);

  const list = db.prepare('SELECT status FROM work_order_prep_lists WHERE work_order_id = ?').get(Number(id));
  if (list?.status === 'done') throw new AppError('已确认送厂，不能再增加单板', 400);

  const maxSort =
    db.prepare(`SELECT IFNULL(MAX(sort_no), 0) AS n FROM work_order_items WHERE work_order_id = ?`).get(
      Number(id)
    )?.n || 0;
  db.exec('BEGIN');
  try {
    const itemId = insertItemRow(db, {
      workOrderId: id,
      assembly,
      planQty,
      bomId,
      sortNo: maxSort + 1,
      remark: body.remark ? String(body.remark).trim() : null,
    });
    const maxLine =
      db.prepare(`SELECT IFNULL(MAX(line_no), 0) AS n FROM work_order_bom_snapshot WHERE work_order_id = ?`).get(
        Number(id)
      )?.n || 0;
    insertSnapshotLines(db, {
      workOrderId: id,
      bomId,
      planQty,
      assemblyId: assembly.id,
      workOrderItemId: itemId,
      lineNoStart: maxLine + 1,
    });
    insertPcbSnapshotLine(db, {
      workOrderId: id,
      assembly,
      planQty,
      workOrderItemId: itemId,
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getWorkOrder(id);
}

export function addProduceQty() {
  throw new AppError('外包生产不记录内部产量，请登记贴回', 400);
}

export function completeProduction() {
  throw new AppError('已改为按贴回/出货自动判断阶段，无需手动生产完成', 400);
}

export function addDelivery(id, body = {}, userId) {
  const current = getOrderRow(id);
  if (!current) throw new AppError('生产单不存在', 404);
  const flow = current.cockpit_status || 'draft';
  if (flow === 'closed') throw new AppError('已结单', 400);
  if (flow !== 'in_production') throw new AppError('仅生产中可新增出货批次', 400);
  const quantity = Number(body.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) throw new AppError('出货数量必须大于 0', 400);
  const returned = Number(current.returned_qty) || 0;
  const shipped = Number(current.shipped_qty) || 0;
  const pending = Math.max(0, returned - shipped);
  if (quantity > pending) {
    throw new AppError(`出货不能超过已贴回数量。当前已贴回 ${returned}，已出货 ${shipped}，最多还可出 ${pending}`, 400);
  }
  const shipDate = body.shipDate || new Date().toISOString().slice(0, 10);
  const db = getDb();
  const batchNo =
    (db
      .prepare(`SELECT IFNULL(MAX(batch_no), 0) AS n FROM work_order_deliveries WHERE work_order_id = ?`)
      .get(Number(id))?.n || 0) + 1;
  db.prepare(
    `INSERT INTO work_order_deliveries
      (work_order_id, batch_no, ship_date, quantity, remark, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    Number(id),
    batchNo,
    shipDate,
    quantity,
    body.remark ? String(body.remark).trim() : null,
    userId || null
  );
  return getWorkOrder(id);
}

function insertShipmentRow(db, { workOrderId, itemId, quantity, shipDate, expressNo, remark, userId }) {
  db.prepare(
    `INSERT INTO work_order_shipments (
      work_order_id, work_order_item_id, ship_date, quantity, express_no, remark, operator_id, stocked
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
  ).run(
    Number(workOrderId),
    itemId || null,
    shipDate,
    quantity,
    expressNo || null,
    remark || null,
    userId || null
  );
  if (itemId) {
    const summed =
      db
        .prepare(
          `SELECT IFNULL(SUM(quantity), 0) AS q
           FROM work_order_shipments WHERE work_order_item_id = ?`
        )
        .get(Number(itemId))?.q || 0;
    db.prepare(
      `UPDATE work_order_items SET returned_qty = ?, updated_at=datetime('now','localtime') WHERE id = ?`
    ).run(summed, Number(itemId));
  }
  db.prepare(
    `UPDATE work_orders SET status='partial_shipped', updated_at=datetime('now','localtime') WHERE id=?`
  ).run(Number(workOrderId));
}

export function addShipment(id, body, userId) {
  const current = getOrderRow(id);
  if (!current) throw new AppError('生产单不存在', 404);
  const flow = current.cockpit_status || 'draft';
  if (flow === 'closed') throw new AppError('已结单', 400);
  if (flow !== 'in_production') throw new AppError('仅生产中可登记贴回', 400);
  const quantity = Number(body.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) throw new AppError('贴回数量必须大于 0', 400);
  const shipDate = body.shipDate || new Date().toISOString().slice(0, 10);
  const items = loadItems(id, current.material_ready);
  const itemId = body.itemId != null && body.itemId !== '' ? Number(body.itemId) : null;
  if (items.length && !itemId) throw new AppError('请选择单板', 400);
  let remaining = Math.max(0, Number(current.plan_qty) - (Number(current.returned_qty) || 0));
  if (itemId) {
    const item = items.find((it) => it.id === itemId);
    if (!item) throw new AppError('单板明细不存在', 404);
    remaining = item.pendingReturnQty;
  }
  if (quantity > remaining) throw new AppError(`贴回不能超过待贴回数量 ${remaining}`, 400);

  const db = getDb();
  insertShipmentRow(db, {
    workOrderId: id,
    itemId,
    quantity,
    shipDate,
    expressNo: body.expressNo ? String(body.expressNo).trim() : null,
    remark: body.remark ? String(body.remark).trim() : null,
    userId,
  });
  return getWorkOrder(id);
}

export function closeWorkOrder(id) {
  const current = getOrderRow(id);
  if (!current) throw new AppError('生产单不存在', 404);
  const flow = current.cockpit_status || 'draft';
  if (flow === 'closed') throw new AppError('已结单', 400);
  if (flow !== 'in_production') throw new AppError('仅生产中可结单', 400);
  const plan = Number(current.plan_qty);
  const returned = Number(current.returned_qty) || 0;
  if (returned < plan) throw new AppError('已贴回未达需求数量，不能结单', 400);
  getDb()
    .prepare(
      `UPDATE work_orders SET
         status='closed',
         flow_status='closed',
         closed_at=IFNULL(closed_at, datetime('now','localtime')),
         updated_at=datetime('now','localtime')
       WHERE id=?`
    )
    .run(Number(id));
  lockService.releaseAllForWorkOrder(id, null, '结单释放剩余锁定');
  return getWorkOrder(id);
}

export function abortWorkOrder(id) {
  const current = getOrderRow(id);
  if (!current) throw new AppError('生产单不存在', 404);
  const flow = current.cockpit_status || 'draft';
  if (flow === 'closed') throw new AppError('已结单，不能中止', 400);
  if (flow === 'aborted') throw new AppError('已中止', 400);
  if (flow !== 'draft' && flow !== 'in_production') throw new AppError('当前状态不能中止', 400);
  getDb()
    .prepare(
      `UPDATE work_orders SET
         flow_status='aborted',
         updated_at=datetime('now','localtime')
       WHERE id=?`
    )
    .run(Number(id));
  lockService.releaseAllForWorkOrder(id, null, '中止释放剩余锁定');
  return getWorkOrder(id);
}

export function batchAddShipments(body = {}, userId) {
  const lines = Array.isArray(body.items) ? body.items : [];
  const shipDate = body.shipDate || localToday();
  if (!lines.length) throw new AppError('请填写至少一笔贴回数量', 400);
  const db = getDb();
  const prepared = [];
  for (const line of lines) {
    const workOrderId = Number(line.workOrderId);
    const quantity = Number(line.quantity);
    const itemId = line.itemId != null && line.itemId !== '' ? Number(line.itemId) : null;
    if (!workOrderId || !Number.isFinite(quantity) || quantity <= 0) continue;
    const current = getOrderRow(workOrderId);
    if (!current) throw new AppError('生产单不存在', 404);
    const flow = current.cockpit_status || 'draft';
    if (flow === 'draft') throw new AppError(`${current.order_no} 未下单，不能登记贴回`, 400);
    if (flow !== 'in_production') throw new AppError(`${current.order_no} 当前不能登记贴回`, 400);
    const items = loadItems(workOrderId, current.material_ready);
    if (items.length && !itemId) {
      throw new AppError(`${current.order_no} 请按单板填写贴回数量`, 400);
    }
    let remaining = Math.max(0, Number(current.plan_qty) - (Number(current.returned_qty) || 0));
    let itemName = null;
    if (itemId) {
      const item = items.find((it) => it.id === itemId);
      if (!item) throw new AppError(`${current.order_no} 单板明细不存在`, 404);
      remaining = item.pendingReturnQty;
      itemName = item.name;
    }
    if (quantity > remaining) {
      throw new AppError(
        `${current.order_no}${itemName ? ` ${itemName}` : ''} 贴回不能超过待贴回 ${remaining}`,
        400
      );
    }
    prepared.push({ workOrderId, itemId, quantity, orderNo: current.order_no });
  }
  if (!prepared.length) throw new AppError('请填写至少一笔贴回数量', 400);

  db.exec('BEGIN');
  try {
    for (const row of prepared) {
      insertShipmentRow(db, {
        workOrderId: row.workOrderId,
        itemId: row.itemId,
        quantity: row.quantity,
        shipDate,
        userId,
      });
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const woIds = [...new Set(prepared.map((row) => row.workOrderId))];
  return {
    list: woIds.map((id) => {
      const wo = getWorkOrder(id);
      return {
        workOrderId: wo.id,
        orderNo: wo.orderNo,
        productName: wo.productName,
        planQty: wo.planQty,
        returnedQty: wo.returnedQty,
        pendingReturnQty: wo.pendingReturnQty,
        reachedPlanReturn: wo.reachedPlanReturn,
        canClose: !!wo.actions?.canClose,
      };
    }),
  };
}

/** 将贴回未入库成品转入库（需产品已关联物料） */
export function stockShipment(workOrderId, shipmentId, userId) {
  const db = getDb();
  const wo = getOrderRow(workOrderId);
  if (!wo) throw new AppError('生产单不存在', 404);
  const ship = db
    .prepare('SELECT * FROM work_order_shipments WHERE id = ? AND work_order_id = ?')
    .get(Number(shipmentId), Number(workOrderId));
  if (!ship) throw new AppError('贴回记录不存在', 404);
  if (ship.stocked) throw new AppError('该批次已入库', 400);

  let stockMaterialId = wo.stock_material_id;
  if (ship.work_order_item_id) {
    const item = db
      .prepare(
        `SELECT i.assembly_id, a.stock_material_id, a.product_name
         FROM work_order_items i
         LEFT JOIN products a ON a.id = i.assembly_id
         WHERE i.id = ? AND i.work_order_id = ?`
      )
      .get(Number(ship.work_order_item_id), Number(workOrderId));
    if (item?.stock_material_id) stockMaterialId = item.stock_material_id;
    else if (item?.assembly_id && !item.stock_material_id) {
      throw new AppError(`${item.product_name || '该单板'} 尚未生成成品 PCBA 库存编码，无法入库`, 400);
    }
  }
  if (!stockMaterialId) {
    throw new AppError(
      '单板尚未生成成品 PCBA 库存编码，无法入库。请打开单板档案保存一次',
      400
    );
  }

  const inbound = inboundService.createInbound(
    {
      inboundType: 'other',
      warehouseRemark: `生产贴回入库 ${wo.order_no}`,
      items: [
        {
          materialId: stockMaterialId,
          quantity: ship.quantity,
          lotNo: `${wo.order_no}-${ship.id}`,
          remark: ship.remark || '生产待入库转正',
        },
      ],
    },
    userId
  );
  inboundService.confirmInbound(inbound.id, userId);
  db.prepare('UPDATE work_order_shipments SET stocked = 1 WHERE id = ?').run(Number(shipmentId));
  return getWorkOrder(workOrderId);
}

export function deleteWorkOrder(id) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.status !== 'draft') throw new AppError('仅未下单可删除', 400);
  const kit = db.prepare('SELECT id FROM kit_orders WHERE work_order_id=? LIMIT 1').get(Number(id));
  if (kit) throw new AppError('已有配料单，不能删除', 400);
  db.prepare('DELETE FROM work_orders WHERE id = ?').run(Number(id));
  return { id: Number(id) };
}
