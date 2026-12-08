import { getDb } from '../db/index.js';
import {
  ALERT_SEVERITY,
  ALERT_SEVERITY_LABEL,
  ALERT_TYPE,
  ALERT_TYPE_LABEL,
  ACTIVE_ORDERS_LIMIT,
  ACTIVITY_TYPE,
  ACTIVITY_TYPE_LABEL,
  ATTENTION_DOMAIN,
  ATTENTION_DOMAIN_LABEL,
  ATTENTION_PREVIEW_PER_DOMAIN,
  DUE_PROGRESS_MIN_RATE,
  DUE_SOON_DAYS,
  RECENT_ACTIVITY_FETCH_EACH,
  RECENT_ACTIVITY_LIMIT,
  STALE_PRODUCTION_DAYS,
  WO_TRACK_FILTER,
} from '../constants/workbench.js';
import { QTY_JOINS, cockpitStatusExpr, subStageExpr } from '../constants/production.js';
import * as lockService from './lockService.js';
import { purchaseQtyMap } from './purchaseService.js';
import { listPendingStock } from './pendingStockService.js';
import { listWorkOrderStats, listWorkOrders } from './workOrderService.js';

function localToday() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).slice(0, 10);
}

function daysBetween(fromDate, toDate) {
  if (!fromDate || !toDate) return null;
  const a = String(fromDate).slice(0, 10);
  const b = String(toDate).slice(0, 10);
  const t0 = Date.parse(`${a}T00:00:00`);
  const t1 = Date.parse(`${b}T00:00:00`);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return Math.floor((t1 - t0) / 86400000);
}

function makeItem(partial) {
  return {
    id: partial.id,
    domain: partial.domain,
    domainLabel: ATTENTION_DOMAIN_LABEL[partial.domain] || partial.domain,
    type: partial.type,
    typeLabel: ALERT_TYPE_LABEL[partial.type] || partial.type,
    severity: partial.severity,
    severityLabel: ALERT_SEVERITY_LABEL[partial.severity] || partial.severity,
    title: partial.title,
    reason: partial.reason,
    href: partial.href,
    workOrderId: partial.workOrderId || null,
    workOrderNo: partial.workOrderNo || null,
    purchaseOrderId: partial.purchaseOrderId || null,
    purchaseOrderNo: partial.purchaseOrderNo || null,
    materialId: partial.materialId || null,
    materialCode: partial.materialCode || null,
    materialName: partial.materialName || null,
    quantities: partial.quantities || null,
  };
}

function severityRank(s) {
  if (s === ALERT_SEVERITY.critical) return 0;
  if (s === ALERT_SEVERITY.warning) return 1;
  return 2;
}

function sortItems(list) {
  return [...list].sort(
    (a, b) => severityRank(a.severity) - severityRank(b.severity) || String(a.id).localeCompare(String(b.id))
  );
}

function packDomain(items) {
  const sorted = sortItems(items);
  return {
    count: sorted.length,
    preview: sorted.slice(0, ATTENTION_PREVIEW_PER_DOMAIN),
    items: sorted,
  };
}

function loadInProductionPrepLines() {
  const db = getDb();
  return db
    .prepare(
      `SELECT wo.id AS work_order_id, wo.order_no, wo.due_date, wo.plan_qty,
              IFNULL(wr.returned_qty, 0) AS returned_qty,
              pl.id AS prep_list_id,
              pi.id AS prep_item_id,
              pi.material_id, pi.material_code, pi.material_name, pi.spec,
              pi.bom_qty, pi.actual_qty, pi.plan_qty AS item_plan_qty
       FROM work_orders wo
       ${QTY_JOINS}
       JOIN work_order_prep_lists pl ON pl.work_order_id = wo.id
       JOIN work_order_prep_items pi ON pi.prep_list_id = pl.id
       WHERE ${cockpitStatusExpr()} = 'in_production'
       ORDER BY wo.id ASC, pi.sort_no ASC, pi.id ASC`
    )
    .all();
}

function isSkippedPrepLine(row) {
  const actual =
    row.actual_qty == null || row.actual_qty === ''
      ? row.item_plan_qty == null || row.item_plan_qty === ''
        ? null
        : Number(row.item_plan_qty)
      : Number(row.actual_qty);
  return actual != null && Number(actual) === 0;
}

/** 备料缺料分析：返回生产/采购/库存三域条目 */
function analyzePrepShortages() {
  const lines = loadInProductionPrepLines();
  const production = [];
  const purchase = [];
  const inventory = [];
  const byWo = {};
  const byMaterial = {};
  const purchaseCache = {};
  const pendingPoSeen = new Set();
  const issuedByWo = {};

  const materialIds = [...new Set(lines.map((r) => Number(r.material_id)).filter(Boolean))];
  const maps = lockService.loadLockMaps(materialIds);

  for (const row of lines) {
    if (isSkippedPrepLine(row)) continue;
    const workOrderId = Number(row.work_order_id);
    const materialId = row.material_id ? Number(row.material_id) : null;
    const bomQty = Number(row.bom_qty) || 0;

    if (!issuedByWo[workOrderId]) {
      issuedByWo[workOrderId] = lockService.issuedQtyMap(workOrderId);
    }
    if (!purchaseCache[workOrderId]) {
      purchaseCache[workOrderId] = purchaseQtyMap(workOrderId);
    }

    if (!byWo[workOrderId]) {
      byWo[workOrderId] = {
        workOrderId,
        orderNo: row.order_no,
        dueDate: row.due_date,
        planQty: Number(row.plan_qty) || 0,
        returnedQty: Number(row.returned_qty) || 0,
        uncoveredTotal: 0,
        unpurchasedGap: 0,
        inPoGap: 0,
        unlockGap: 0,
        hasPendingPo: false,
        unmatchedCount: 0,
      };
    }

    if (!materialId) {
      byWo[workOrderId].unmatchedCount += 1;
      byWo[workOrderId].uncoveredTotal += bomQty;
      continue;
    }

    const issued = issuedByWo[workOrderId][materialId] || 0;
    const remaining = Math.max(0, bomQty - issued);
    if (!(remaining > 0)) continue;

    const locked = maps.lockedByWo?.[materialId]?.[workOrderId] || 0;
    const availableForThis = Math.max(0, (maps.unfrozen?.[materialId] || 0) - Math.max(0, (maps.locked?.[materialId] || 0) - locked));
    const shortage = Math.max(0, remaining - availableForThis);
    const po = purchaseCache[workOrderId][materialId] || {};
    const orderedPo = Number(po.orderedQty) || 0;
    const pendingPo = Number(po.pendingQty) || 0;
    const uncovered = Math.max(0, shortage - pendingPo);
    const unlockNeed = Math.max(0, remaining - locked);

    if (pendingPo > 0) byWo[workOrderId].hasPendingPo = true;
    if (pendingPo <= 0 && unlockNeed > 0) {
      byWo[workOrderId].unlockGap += unlockNeed;
    }

    if (uncovered > 0) {
      byWo[workOrderId].uncoveredTotal += uncovered;
      if (orderedPo <= 0 && pendingPo <= 0) {
        byWo[workOrderId].unpurchasedGap += uncovered;
      } else {
        byWo[workOrderId].inPoGap += uncovered;
      }
    }

    if (!byMaterial[materialId]) {
      byMaterial[materialId] = {
        materialId,
        materialCode: row.material_code,
        materialName: row.material_name,
        remaining: 0,
        pendingPo: 0,
        workOrderIds: new Set(),
        workOrderNos: new Set(),
      };
    }
    byMaterial[materialId].remaining += remaining;
    const poKey = `${workOrderId}:${materialId}`;
    if (!pendingPoSeen.has(poKey)) {
      pendingPoSeen.add(poKey);
      byMaterial[materialId].pendingPo += pendingPo;
    }
    byMaterial[materialId].workOrderIds.add(workOrderId);
    byMaterial[materialId].workOrderNos.add(row.order_no);
  }

  for (const wo of Object.values(byWo)) {
    if (wo.unmatchedCount > 0) {
      production.push(
        makeItem({
          id: `wo_unmatched_${wo.workOrderId}`,
          domain: ATTENTION_DOMAIN.production,
          type: ALERT_TYPE.wo_material_shortage,
          severity: ALERT_SEVERITY.critical,
          title: `${wo.orderNo} 仍有未匹配物料`,
          reason: `${wo.unmatchedCount} 种物料尚未对应档案`,
          href: `/production/${wo.workOrderId}/prep`,
          workOrderId: wo.workOrderId,
          workOrderNo: wo.orderNo,
        })
      );
    }
    if (wo.unpurchasedGap > 0) {
      const qty = Math.ceil(wo.unpurchasedGap);
      production.push(
        makeItem({
          id: `wo_unpurchased_${wo.workOrderId}`,
          domain: ATTENTION_DOMAIN.production,
          type: ALERT_TYPE.wo_shortage_unpurchased,
          severity: ALERT_SEVERITY.critical,
          title: `${wo.orderNo} 缺料 ${qty}，尚未采购`,
          reason: `约 ${qty} 未被锁定且未开采购`,
          href: `/production/${wo.workOrderId}/prep`,
          workOrderId: wo.workOrderId,
          workOrderNo: wo.orderNo,
          quantities: { unpurchasedGap: wo.unpurchasedGap },
        })
      );
      purchase.push(
        makeItem({
          id: `wo_purchase_gap_${wo.workOrderId}`,
          domain: ATTENTION_DOMAIN.purchase,
          type: ALERT_TYPE.wo_purchase_gap,
          severity: ALERT_SEVERITY.critical,
          title: `${wo.orderNo} 仍有 ${qty} 未采购`,
          reason: '缺料尚未开采购单',
          href: `/production/${wo.workOrderId}/prep`,
          workOrderId: wo.workOrderId,
          workOrderNo: wo.orderNo,
          quantities: { unpurchasedGap: wo.unpurchasedGap },
        })
      );
    } else if (wo.inPoGap > 0) {
      const qty = Math.ceil(wo.inPoGap);
      production.push(
        makeItem({
          id: `wo_in_po_${wo.workOrderId}`,
          domain: ATTENTION_DOMAIN.production,
          type: ALERT_TYPE.wo_shortage_in_po,
          severity: ALERT_SEVERITY.warning,
          title: `${wo.orderNo} 当前仍缺 ${qty}`,
          reason: '部分缺口已在采购中，待到货或继续锁定',
          href: `/production/${wo.workOrderId}/prep`,
          workOrderId: wo.workOrderId,
          workOrderNo: wo.orderNo,
          quantities: { inPoGap: wo.inPoGap },
        })
      );
    }
    if (wo.unlockGap > 0 && !wo.hasPendingPo) {
      const qty = Math.ceil(wo.unlockGap);
      production.push(
        makeItem({
          id: `wo_unlock_${wo.workOrderId}`,
          domain: ATTENTION_DOMAIN.production,
          type: ALERT_TYPE.wo_po_arrived_unlocked,
          severity: ALERT_SEVERITY.warning,
          title: `${wo.orderNo} 采购已到，仍有 ${qty} 未锁定`,
          reason: '采购侧已到齐，请检查库存锁定/配料',
          href: `/production/${wo.workOrderId}/prep`,
          workOrderId: wo.workOrderId,
          workOrderNo: wo.orderNo,
          quantities: { unlockGap: wo.unlockGap },
        })
      );
    }
  }

  for (const mid of Object.keys(byMaterial).map(Number)) {
    const agg = byMaterial[mid];
    const book = maps.book[mid] || 0;
    const available = maps.available?.[mid] || 0;
    const uncovered = Math.max(0, agg.remaining - book - agg.pendingPo);
    const woCount = agg.workOrderIds.size;

    if (agg.remaining > book && uncovered > 0) {
      const woList = [...agg.workOrderNos].slice(0, 2).join('、');
      inventory.push(
        makeItem({
          id: `inv_shortage_${mid}`,
          domain: ATTENTION_DOMAIN.inventory,
          type: ALERT_TYPE.inventory_shortage,
          severity: ALERT_SEVERITY.warning,
          title: `${agg.materialCode} 库存不足以覆盖生产需求`,
          reason: `需求 ${agg.remaining}，账面 ${book}，采购未到货 ${agg.pendingPo}（${woList}${agg.workOrderNos.size > 2 ? ' 等' : ''}）`,
          href: `/inventory?q=${encodeURIComponent(agg.materialCode || '')}`,
          materialId: mid,
          materialCode: agg.materialCode,
          materialName: agg.materialName,
          quantities: { remaining: agg.remaining, bookQty: book, pendingPo: agg.pendingPo, uncovered },
        })
      );
      continue;
    }

    if (woCount >= 2 && available < agg.remaining) {
      inventory.push(
        makeItem({
          id: `multi_wo_${mid}`,
          domain: ATTENTION_DOMAIN.inventory,
          type: ALERT_TYPE.material_multi_wo,
          severity: ALERT_SEVERITY.info,
          title: `${agg.materialCode} 被 ${woCount} 个生产单需要`,
          reason: `合计剩余需求 ${agg.remaining}，当前可用 ${available}`,
          href: `/inventory?q=${encodeURIComponent(agg.materialCode || '')}`,
          materialId: mid,
          materialCode: agg.materialCode,
          materialName: agg.materialName,
          quantities: { workOrderCount: woCount, remaining: agg.remaining, available },
        })
      );
      continue;
    }

    if (agg.remaining > 0 && available <= 0 && book > 0) {
      inventory.push(
        makeItem({
          id: `inv_low_${mid}`,
          domain: ATTENTION_DOMAIN.inventory,
          type: ALERT_TYPE.inventory_low_available,
          severity: ALERT_SEVERITY.info,
          title: `${agg.materialCode} 可用库存不足`,
          reason: `账面 ${book} 已被其他单锁定，当前可用 ${available}`,
          href: `/inventory?q=${encodeURIComponent(agg.materialCode || '')}`,
          materialId: mid,
          materialCode: agg.materialCode,
          materialName: agg.materialName,
          quantities: { bookQty: book, available, remaining: agg.remaining },
        })
      );
    }
  }

  return { production, purchase, inventory, byWo };
}

function buildProductionAttention(today, byWo) {
  const items = [];
  const db = getDb();

  const staleRows = db
    .prepare(
      `SELECT wo.id, wo.order_no, ${subStageExpr()} AS sub_stage,
              (SELECT MAX(s.send_date) FROM work_order_factory_sends s WHERE s.work_order_id = wo.id) AS last_send_date,
              (SELECT MAX(sh.ship_date) FROM work_order_shipments sh WHERE sh.work_order_id = wo.id) AS last_ship_date
       FROM work_orders wo
       ${QTY_JOINS}
       WHERE ${cockpitStatusExpr()} = 'in_production'
         AND ${subStageExpr()} IN ('sent', 'at_factory', 'partial_return', 'all_returned')`
    )
    .all();

  for (const row of staleRows) {
    const lastActivity = [row.last_send_date, row.last_ship_date]
      .filter(Boolean)
      .map((d) => String(d).slice(0, 10))
      .sort()
      .pop();
    if (!lastActivity) continue;
    const idleDays = daysBetween(lastActivity, today);
    if (idleDays == null || idleDays < STALE_PRODUCTION_DAYS) continue;
    items.push(
      makeItem({
        id: `wo_stale_${row.id}`,
        domain: ATTENTION_DOMAIN.production,
        type: ALERT_TYPE.wo_stale,
        severity: ALERT_SEVERITY.warning,
        title: `${row.order_no} 长期无新进展`,
        reason: `已送厂后 ${idleDays} 天无新的寄送/贴回（参考阈值 ${STALE_PRODUCTION_DAYS} 天）`,
        href: `/production/${row.id}`,
        workOrderId: row.id,
        workOrderNo: row.order_no,
        quantities: { idleDays, threshold: STALE_PRODUCTION_DAYS },
      })
    );
  }

  for (const wo of Object.values(byWo || {})) {
    const due = wo.dueDate ? String(wo.dueDate).slice(0, 10) : null;
    if (!due) continue;
    const daysLeft = daysBetween(today, due);
    if (daysLeft == null || daysLeft > DUE_SOON_DAYS) continue;
    const plan = Number(wo.planQty) || 0;
    const returned = Number(wo.returnedQty) || 0;
    const rate = plan > 0 ? returned / plan : 1;
    if (rate + 1e-9 >= DUE_PROGRESS_MIN_RATE) continue;
    const pct = Math.round(rate * 100);
    items.push(
      makeItem({
        id: `wo_due_${wo.workOrderId}`,
        domain: ATTENTION_DOMAIN.production,
        type: ALERT_TYPE.wo_due_progress,
        severity: daysLeft < 0 ? ALERT_SEVERITY.critical : ALERT_SEVERITY.warning,
        title: `${wo.orderNo} 临近交期但进度不足`,
        reason:
          daysLeft < 0
            ? `已逾期 ${-daysLeft} 天，贴回 ${returned}/${plan}（${pct}%）`
            : `${daysLeft} 天后交期，贴回 ${returned}/${plan}（${pct}%）`,
        href: `/production/${wo.workOrderId}`,
        workOrderId: wo.workOrderId,
        workOrderNo: wo.orderNo,
        quantities: { daysLeft, planQty: plan, returnedQty: returned, rate },
      })
    );
  }

  return items;
}

function buildAbortedLockAlerts() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT wo.id, wo.order_no,
              COUNT(DISTINCT l.material_id) AS lock_kinds,
              IFNULL(SUM(l.qty), 0) AS lock_qty
       FROM work_orders wo
       JOIN wo_stock_locks l ON l.work_order_id = wo.id
       WHERE IFNULL(wo.flow_status, '') = 'aborted' AND l.qty > 0
       GROUP BY wo.id
       ORDER BY wo.id DESC`
    )
    .all();

  return rows.map((row) =>
    makeItem({
      id: `wo_aborted_lock_${row.id}`,
      domain: ATTENTION_DOMAIN.production,
      type: ALERT_TYPE.wo_aborted_locks,
      severity: ALERT_SEVERITY.critical,
      title: `${row.order_no} 已中止仍占用 ${row.lock_kinds} 项锁定`,
      reason: `合计锁定 ${Math.ceil(Number(row.lock_qty) || 0)}，请释放锁定`,
      href: `/production/${row.id}/prep`,
      workOrderId: row.id,
      workOrderNo: row.order_no,
      quantities: { lockKinds: row.lock_kinds, lockQty: row.lock_qty },
    })
  );
}

function buildPurchaseAttention(today) {
  const db = getDb();
  const items = [];

  const pendingRows = db
    .prepare(
      `SELECT po.id, po.order_no, wo.order_no AS work_order_no, wo.id AS work_order_id
       FROM purchase_orders po
       LEFT JOIN work_orders wo ON wo.id = po.work_order_id
       WHERE IFNULL(po.cancelled, 0) = 0 AND po.status = 'pending'
       ORDER BY po.id DESC
       LIMIT 50`
    )
    .all();
  for (const row of pendingRows) {
    items.push(
      makeItem({
        id: `po_pending_${row.id}`,
        domain: ATTENTION_DOMAIN.purchase,
        type: ALERT_TYPE.po_pending,
        severity: ALERT_SEVERITY.warning,
        title: `${row.order_no} 待下单`,
        reason: '采购单已建立但尚未确认进入采购流程',
        href: `/purchases/${row.id}`,
        purchaseOrderId: row.id,
        purchaseOrderNo: row.order_no,
        workOrderId: row.work_order_id || null,
        workOrderNo: row.work_order_no || null,
      })
    );
  }

  const orderingRows = db
    .prepare(
      `SELECT po.*, wo.order_no AS work_order_no
       FROM purchase_orders po
       LEFT JOIN work_orders wo ON wo.id = po.work_order_id
       WHERE IFNULL(po.cancelled, 0) = 0 AND po.status = 'ordering'
       ORDER BY po.id DESC`
    )
    .all();

  for (const row of orderingRows) {
    const lineRows = db
      .prepare(
        `SELECT quantity, IFNULL(received_qty, 0) AS received_qty
         FROM purchase_items WHERE purchase_order_id = ?`
      )
      .all(row.id);
    const ordered = lineRows.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
    const received = lineRows.reduce((s, it) => s + (Number(it.received_qty) || 0), 0);
    const pending = Math.max(0, ordered - received);
    const isPartial = received > 0 && pending > 0;
    const expectDate = row.expect_date ? String(row.expect_date).slice(0, 10) : null;
    const overdue = expectDate && expectDate < today && pending > 0;

    if (overdue) {
      const lateDays = daysBetween(expectDate, today);
      items.push(
        makeItem({
          id: `po_overdue_${row.id}`,
          domain: ATTENTION_DOMAIN.purchase,
          type: ALERT_TYPE.po_overdue,
          severity: ALERT_SEVERITY.critical,
          title: `${row.order_no} 已超过预计到货 ${lateDays ?? '?'} 天`,
          reason: `预计 ${expectDate}，仍有 ${pending} 未到（已到 ${received}/${ordered}）`,
          href: `/purchases/${row.id}`,
          purchaseOrderId: row.id,
          purchaseOrderNo: row.order_no,
          workOrderId: row.work_order_id || null,
          workOrderNo: row.work_order_no || null,
          quantities: { ordered, received, pending, lateDays },
        })
      );
    }

    if (isPartial) {
      items.push(
        makeItem({
          id: `po_partial_${row.id}`,
          domain: ATTENTION_DOMAIN.purchase,
          type: ALERT_TYPE.po_partial,
          severity: ALERT_SEVERITY.info,
          title: `${row.order_no} 部分到货`,
          reason: `已到货 ${received}，采购 ${ordered}，待到 ${pending}`,
          href: `/purchases/${row.id}`,
          purchaseOrderId: row.id,
          purchaseOrderNo: row.order_no,
          workOrderId: row.work_order_id || null,
          workOrderNo: row.work_order_no || null,
          quantities: { ordered, received, pending },
        })
      );
    }
  }

  return items;
}

function buildSummary() {
  const db = getDb();
  const stats = listWorkOrderStats();
  const poOrdering =
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM purchase_orders
         WHERE IFNULL(cancelled, 0) = 0 AND status = 'ordering'`
      )
      .get()?.c || 0;

  const pending = listPendingStock({ type: 'all' });
  const materialsWithStock =
    db.prepare(`SELECT COUNT(*) AS c FROM inventory WHERE IFNULL(quantity, 0) > 0`).get()?.c || 0;

  const todayInQty =
    db
      .prepare(
        `SELECT IFNULL(SUM(ii.quantity), 0) AS q
         FROM inbound_items ii
         JOIN inbound_orders io ON io.id = ii.inbound_order_id
         WHERE io.status = 'confirmed'
           AND date(io.confirmed_at) = date('now', 'localtime')`
      )
      .get()?.q || 0;

  const todayOutQty =
    db
      .prepare(
        `SELECT IFNULL(SUM(oi.quantity), 0) AS q
         FROM outbound_items oi
         JOIN outbound_orders oo ON oo.id = oi.outbound_order_id
         WHERE oo.status = 'confirmed'
           AND date(oo.confirmed_at) = date('now', 'localtime')`
      )
      .get()?.q || 0;

  return {
    woDraft: stats.counts?.draft || 0,
    woInProduction: stats.counts?.in_production || 0,
    poOrdering: Number(poOrdering) || 0,
    pendingPurchase: pending.purchaseCount || 0,
    pendingProduction: pending.productionCount || 0,
    materialsWithStock: Number(materialsWithStock) || 0,
    todayInQty: Number(todayInQty) || 0,
    todayOutQty: Number(todayOutQty) || 0,
  };
}

function activitySubject(row) {
  const code = row.material_code || '';
  const spec = row.spec || '';
  const name = row.product_name || '';
  if (code && spec) return `${code} · ${spec}`;
  if (spec) return spec;
  if (code) return code;
  if (name) return name;
  if (row.item_count > 1) return `${row.item_count} 种物料`;
  return row.order_no || '-';
}

/** 最近动态：确认入库/出库、生产贴回、采购到货确认（现有单据汇总） */
function buildRecentActivity() {
  const db = getDb();
  const limitEach = RECENT_ACTIVITY_FETCH_EACH;
  const events = [];

  // 确认出库
  const outbounds = db
    .prepare(
      `SELECT oo.id, oo.order_no, oo.confirmed_at, oo.work_order_id, wo.order_no AS wo_order_no,
              (SELECT COUNT(*) FROM outbound_items oi WHERE oi.outbound_order_id = oo.id) AS item_count,
              (SELECT IFNULL(SUM(oi.quantity), 0) FROM outbound_items oi WHERE oi.outbound_order_id = oo.id) AS total_qty,
              (SELECT m.material_code FROM outbound_items oi
                 JOIN materials m ON m.id = oi.material_id
                WHERE oi.outbound_order_id = oo.id ORDER BY oi.id LIMIT 1) AS material_code,
              (SELECT m.spec FROM outbound_items oi
                 JOIN materials m ON m.id = oi.material_id
                WHERE oi.outbound_order_id = oo.id ORDER BY oi.id LIMIT 1) AS spec
       FROM outbound_orders oo
       LEFT JOIN work_orders wo ON wo.id = oo.work_order_id
       WHERE oo.status = 'confirmed' AND oo.confirmed_at IS NOT NULL
       ORDER BY oo.confirmed_at DESC, oo.id DESC
       LIMIT ?`
    )
    .all(limitEach);

  for (const r of outbounds) {
    const ref = r.wo_order_no
      ? `生产单 ${r.wo_order_no}`
      : `出库单 ${r.order_no}`;
    events.push({
      id: `outbound-${r.id}`,
      at: r.confirmed_at,
      type: ACTIVITY_TYPE.outbound,
      typeLabel: ACTIVITY_TYPE_LABEL.outbound,
      direction: -1,
      quantity: Number(r.total_qty) || 0,
      subject: activitySubject(r),
      refLabel: ref,
      href: `/outbounds/${r.id}`,
    });
  }

  // 确认入库（排除采购到货生成的入库、排除生产贴回）
  const inbounds = db
    .prepare(
      `SELECT io.id, io.order_no, io.confirmed_at, io.warehouse_remark,
              io.purchase_receipt_id, io.purchase_order_id,
              (SELECT COUNT(*) FROM inbound_items ii WHERE ii.inbound_order_id = io.id) AS item_count,
              (SELECT IFNULL(SUM(ii.quantity), 0) FROM inbound_items ii WHERE ii.inbound_order_id = io.id) AS total_qty,
              (SELECT m.material_code FROM inbound_items ii
                 JOIN materials m ON m.id = ii.material_id
                WHERE ii.inbound_order_id = io.id ORDER BY ii.id LIMIT 1) AS material_code,
              (SELECT m.spec FROM inbound_items ii
                 JOIN materials m ON m.id = ii.material_id
                WHERE ii.inbound_order_id = io.id ORDER BY ii.id LIMIT 1) AS spec
       FROM inbound_orders io
       WHERE io.status = 'confirmed'
         AND io.confirmed_at IS NOT NULL
         AND IFNULL(io.purchase_receipt_id, 0) = 0
         AND IFNULL(io.warehouse_remark, '') NOT LIKE '生产贴回入库%'
       ORDER BY io.confirmed_at DESC, io.id DESC
       LIMIT ?`
    )
    .all(limitEach);

  for (const r of inbounds) {
    events.push({
      id: `inbound-${r.id}`,
      at: r.confirmed_at,
      type: ACTIVITY_TYPE.inbound,
      typeLabel: ACTIVITY_TYPE_LABEL.inbound,
      direction: 1,
      quantity: Number(r.total_qty) || 0,
      subject: activitySubject(r),
      refLabel: `入库单 ${r.order_no}`,
      href: `/inbounds/${r.id}`,
    });
  }

  // 生产贴回（入库备注约定 + 可解析生产单号）
  const returns = db
    .prepare(
      `SELECT io.id, io.order_no, io.confirmed_at, io.warehouse_remark,
              (SELECT IFNULL(SUM(ii.quantity), 0) FROM inbound_items ii WHERE ii.inbound_order_id = io.id) AS total_qty,
              (SELECT m.material_code FROM inbound_items ii
                 JOIN materials m ON m.id = ii.material_id
                WHERE ii.inbound_order_id = io.id ORDER BY ii.id LIMIT 1) AS material_code,
              (SELECT m.spec FROM inbound_items ii
                 JOIN materials m ON m.id = ii.material_id
                WHERE ii.inbound_order_id = io.id ORDER BY ii.id LIMIT 1) AS spec,
              (SELECT p.product_name FROM inbound_items ii
                 JOIN materials m ON m.id = ii.material_id
                 LEFT JOIN products p ON p.stock_material_id = m.id
                WHERE ii.inbound_order_id = io.id ORDER BY ii.id LIMIT 1) AS product_name
       FROM inbound_orders io
       WHERE io.status = 'confirmed'
         AND io.confirmed_at IS NOT NULL
         AND IFNULL(io.warehouse_remark, '') LIKE '生产贴回入库%'
       ORDER BY io.confirmed_at DESC, io.id DESC
       LIMIT ?`
    )
    .all(limitEach);

  for (const r of returns) {
    const woNo = String(r.warehouse_remark || '').replace(/^生产贴回入库\s*/, '').trim();
    const wo = woNo
      ? db.prepare('SELECT id, order_no FROM work_orders WHERE order_no = ?').get(woNo)
      : null;
    events.push({
      id: `prod-return-${r.id}`,
      at: r.confirmed_at,
      type: ACTIVITY_TYPE.production_return,
      typeLabel: ACTIVITY_TYPE_LABEL.production_return,
      direction: 1,
      quantity: Number(r.total_qty) || 0,
      subject: activitySubject({
        ...r,
        material_code: null,
        spec: r.product_name || r.spec,
      }),
      refLabel: wo ? `生产单 ${wo.order_no}` : `入库单 ${r.order_no}`,
      href: wo ? `/production/${wo.id}` : `/inbounds/${r.id}`,
    });
  }

  // 采购到货确认
  const receipts = db
    .prepare(
      `SELECT r.id, r.receipt_no, r.confirmed_at, r.purchase_order_id, r.inbound_order_id,
              po.order_no AS po_order_no, po.supplier_name,
              (SELECT COUNT(*) FROM purchase_receipt_items ri WHERE ri.receipt_id = r.id) AS item_count,
              (SELECT IFNULL(SUM(ri.quantity), 0) FROM purchase_receipt_items ri WHERE ri.receipt_id = r.id) AS total_qty,
              (SELECT m.material_code FROM purchase_receipt_items ri
                 JOIN materials m ON m.id = ri.material_id
                WHERE ri.receipt_id = r.id ORDER BY ri.id LIMIT 1) AS material_code,
              (SELECT m.spec FROM purchase_receipt_items ri
                 JOIN materials m ON m.id = ri.material_id
                WHERE ri.receipt_id = r.id ORDER BY ri.id LIMIT 1) AS spec
       FROM purchase_receipts r
       JOIN purchase_orders po ON po.id = r.purchase_order_id
       WHERE r.status IN ('confirmed', 'direct')
         AND r.confirmed_at IS NOT NULL
       ORDER BY r.confirmed_at DESC, r.id DESC
       LIMIT ?`
    )
    .all(limitEach);

  for (const r of receipts) {
    events.push({
      id: `po-receipt-${r.id}`,
      at: r.confirmed_at,
      type: ACTIVITY_TYPE.purchase_receipt,
      typeLabel: ACTIVITY_TYPE_LABEL.purchase_receipt,
      direction: 1,
      quantity: Number(r.total_qty) || 0,
      subject: activitySubject(r),
      refLabel: `采购入库 ${r.po_order_no}`,
      href: `/purchases/${r.purchase_order_id}`,
    });
  }

  events.sort((a, b) => {
    const ta = String(a.at || '');
    const tb = String(b.at || '');
    if (ta !== tb) return tb.localeCompare(ta);
    return String(b.id).localeCompare(String(a.id));
  });

  return events.slice(0, RECENT_ACTIVITY_LIMIT);
}

function slimWorkOrder(row) {
  return {
    id: row.id,
    orderNo: row.orderNo,
    productName: row.productName,
    productCode: row.productCode,
    customerProject: row.customerProject || null,
    composition: row.composition || '',
    planQty: row.planQty,
    prepSituation: row.prepSituation,
    prepSituationLabel: row.prepSituationLabel,
    sentQty: row.sentQty,
    returnedQty: row.returnedQty,
    pendingReturnQty: row.pendingReturnQty,
    dueDate: row.dueDate,
    cockpitStatus: row.cockpitStatus,
    cockpitStatusLabel: row.cockpitStatusLabel,
    href: `/production/${row.id}`,
  };
}

function sortOrdersByDue(list) {
  return [...list].sort((a, b) => {
    const da = a.dueDate ? String(a.dueDate).slice(0, 10) : '';
    const db = b.dueDate ? String(b.dueDate).slice(0, 10) : '';
    if (!da && db) return 1;
    if (da && !db) return -1;
    if (da !== db) return da.localeCompare(db);
    return (b.id || 0) - (a.id || 0);
  });
}

/** 生产订单跟踪：复用 listWorkOrders，不改状态逻辑 */
function buildActiveOrders(woFilter = WO_TRACK_FILTER.active) {
  const filter = WO_TRACK_FILTER[woFilter] ? woFilter : WO_TRACK_FILTER.active;
  const pageSize = ACTIVE_ORDERS_LIMIT;

  if (filter === WO_TRACK_FILTER.active) {
    const draft = listWorkOrders({
      status: 'draft',
      page: 1,
      pageSize,
      sort: 'due_date',
      order: 'asc',
    });
    const prod = listWorkOrders({
      status: 'in_production',
      page: 1,
      pageSize,
      sort: 'due_date',
      order: 'asc',
    });
    const merged = sortOrdersByDue([...(draft.list || []), ...(prod.list || [])]).slice(
      0,
      pageSize
    );
    return {
      filter,
      list: merged.map(slimWorkOrder),
      total: merged.length,
    };
  }

  if (filter === WO_TRACK_FILTER.all) {
    const data = listWorkOrders({
      page: 1,
      pageSize,
      sort: 'due_date',
      order: 'asc',
    });
    return {
      filter,
      list: (data.list || []).map(slimWorkOrder),
      total: data.total || 0,
    };
  }

  const data = listWorkOrders({
    status: filter,
    page: 1,
    pageSize,
    sort: 'due_date',
    order: 'asc',
  });
  return {
    filter,
    list: (data.list || []).map(slimWorkOrder),
    total: data.total || 0,
  };
}

export function getWorkbench(query = {}) {
  const today = localToday();
  const shortage = analyzePrepShortages();
  const production = sortItems([
    ...shortage.production,
    ...buildProductionAttention(today, shortage.byWo),
    ...buildAbortedLockAlerts(),
  ]);
  const purchase = sortItems([...shortage.purchase, ...buildPurchaseAttention(today)]);
  const inventory = sortItems(shortage.inventory);

  const attention = {
    production: packDomain(production),
    purchase: packDomain(purchase),
    inventory: packDomain(inventory),
  };
  const total =
    attention.production.count + attention.purchase.count + attention.inventory.count;

  const woFilter = String(query.woStatus || query.woFilter || WO_TRACK_FILTER.active).trim();

  return {
    config: {
      staleProductionDays: STALE_PRODUCTION_DAYS,
      dueSoonDays: DUE_SOON_DAYS,
      dueProgressMinRate: DUE_PROGRESS_MIN_RATE,
      recentActivityLimit: RECENT_ACTIVITY_LIMIT,
      activeOrdersLimit: ACTIVE_ORDERS_LIMIT,
    },
    recentActivity: buildRecentActivity(),
    activeOrders: buildActiveOrders(woFilter),
    attention,
    total,
    summary: buildSummary(),
  };
}
