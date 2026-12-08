import { currentCode } from './materialCorrectionService.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { computeMatch, startProduction, updateMilestones, rebuildBomSnapshotFromLatest } from './workOrderService.js';
import * as outboundService from './outboundService.js';
import * as lockService from './lockService.js';
import * as purchaseService from './purchaseService.js';
import * as purchaseRequestService from './purchaseRequestService.js';
import { isDnpSnapshotRow } from '../constants/bomDnp.js';

const STATUS_LABEL = {
  pending: '待备料',
  preparing: '备料中',
  done: '已寄送',
};

function suggestedSendQty(bomQty, view) {
  const remaining = Math.max(0, (Number(bomQty) || 0) - (Number(view.issuedQty) || 0));
  return Math.max(0, Math.min(remaining, Number(view.availableForThis) || 0));
}

function qtyChanged(a, b) {
  return Math.abs((Number(a) || 0) - (Number(b) || 0)) > 1e-9;
}

function parseDemandChanges(list) {
  if (!list?.demand_change_summary) return [];
  try {
    const v = JSON.parse(list.demand_change_summary);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function mapItem(row, sources = [], stockView = {}) {
  const bomQty = Number(row.bom_qty) || 0;
  const book = Number(stockView.bookQty) || 0;
  const issued = Number(stockView.issuedQty) || 0;
  const locked = Number(stockView.lockedQty) || 0;
  const available = Number(stockView.availableQty) || 0;
  const lockedByOthers = Number(stockView.lockedByOthersQty) || 0;
  const remainingQty = Math.max(0, bomQty - issued);
  const actualQty =
    row.actual_qty == null || row.actual_qty === ''
      ? row.plan_qty == null || row.plan_qty === ''
        ? null
        : Number(row.plan_qty)
      : Number(row.actual_qty);
  const skip = actualQty != null && Number(actualQty) === 0;
  const canSendQty = row.material_id ? suggestedSendQty(bomQty, stockView) : 0;
  const availableForThis = Number(stockView.availableForThis) || 0;
  const needPurchase =
    !row.material_id ||
    remainingQty > availableForThis;
  return {
    id: row.id,
    snapshotId: row.snapshot_id || null,
    materialId: row.material_id || null,
    materialCode: row.material_code,
    currentMaterialCode: currentCode(getDb(), row.material_id, row.material_code),
    materialName: row.material_name || null,
    spec: row.spec || null,
    package: row.package || null,
    sortNo: row.sort_no,
    bomQty,
    stockQty: book,
    bookQty: book,
    availableQty: available,
    availableForThis,
    lockedQty: locked,
    lockedByOthersQty: lockedByOthers,
    issuedQty: issued,
    remainingQty,
    shortageQty: row.material_id ? Math.max(0, remainingQty - availableForThis) : remainingQty,
    canSendQty,
    orderedQty: Number(stockView.orderedQty) || 0,
    receivedQty: Number(stockView.receivedQty) || 0,
    pendingQty: Number(stockView.pendingQty) || 0,
    needPurchase: !!needPurchase,
    suggestedPurchaseQty: Math.ceil(bomQty * 1.1),
    actualQty,
    brand: row.brand || null,
    remark: row.remark || null,
    kitChecked: !!(row.kit_checked ?? row.pick_checked),
    stockChecked: !!row.stock_checked,
    pickChecked: !!(row.kit_checked ?? row.pick_checked),
    unmatched: !row.material_id,
    skip,
    sources,
    batchId: row.batch_id ? Number(row.batch_id) : null,
  };
}

function mapList(row, items = []) {
  return {
    id: row.id,
    workOrderId: row.work_order_id,
    status: row.status,
    statusLabel: STATUS_LABEL[row.status] || row.status,
    printedAt: row.printed_at || null,
    confirmedAt: row.confirmed_at || null,
    confirmedBy: row.confirmed_by || null,
    remark: row.remark || null,
    needReconfirm: !!row.need_reconfirm,
    demandChanges: parseDemandChanges(row),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    total: items.length,
    sendableCount: items.filter((it) => !it.unmatched && Number(it.canSendQty) > 0).length,
    kitCheckedCount: items.filter((it) => !it.unmatched && Number(it.canSendQty) > 0 && it.kitChecked).length,
    stockCheckedCount: items.filter((it) => it.stockChecked).length,
    skipCount: items.filter((it) => it.unmatched || !(Number(it.canSendQty) > 0)).length,
    checkedCount: items.filter((it) => it.kitChecked).length,
    items,
  };
}

function getListRow(workOrderId) {
  return getDb()
    .prepare('SELECT * FROM work_order_prep_lists WHERE work_order_id = ?')
    .get(Number(workOrderId));
}

function latestSendExpress(workOrderId) {
  const db = getDb();
  const table = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='work_order_factory_sends'`)
    .get();
  if (!table) return null;
  const cols = db.prepare(`PRAGMA table_info(work_order_factory_sends)`).all().map((c) => c.name);
  if (!cols.includes('express_no')) {
    const m = db
      .prepare('SELECT ship_express_no FROM work_order_milestones WHERE work_order_id = ?')
      .get(Number(workOrderId));
    return m?.ship_express_no || null;
  }
  const send = db
    .prepare(
      `SELECT express_no FROM work_order_factory_sends
       WHERE work_order_id = ? AND IFNULL(express_no,'') != ''
       ORDER BY id DESC LIMIT 1`
    )
    .get(Number(workOrderId));
  if (send?.express_no) return send.express_no;
  const m = db
    .prepare('SELECT ship_express_no FROM work_order_milestones WHERE work_order_id = ?')
    .get(Number(workOrderId));
  return m?.ship_express_no || null;
}

function loadWarehouseStockMap(materialIds) {
  const ids = [...new Set((materialIds || []).filter(Boolean).map(Number))];
  if (!ids.length) return {};
  const placeholders = ids.map(() => '?').join(',');
  const rows = getDb()
    .prepare(
      `SELECT material_id, IFNULL(quantity, 0) AS q FROM inventory WHERE material_id IN (${placeholders})`
    )
    .all(...ids);
  return Object.fromEntries(rows.map((r) => [Number(r.material_id), Number(r.q) || 0]));
}

function stockOf(materialId) {
  if (!materialId) return 0;
  return (
    getDb()
      .prepare('SELECT IFNULL(quantity, 0) AS q FROM inventory WHERE material_id = ?')
      .get(Number(materialId))?.q || 0
  );
}

function lockView(workOrderId, materialId, requiredQty) {
  if (!materialId) {
    return {
      bookQty: 0,
      availableQty: 0,
      lockedQty: 0,
      lockedByOthersQty: 0,
      issuedQty: 0,
      canSendQty: 0,
    };
  }
  return lockService.qtyViewForMaterial(workOrderId, materialId, requiredQty);
}

function loadIssuedQtyMap(workOrderId) {
  if (!workOrderId) return {};
  const rows = getDb()
    .prepare(
      `SELECT oi.material_id, IFNULL(SUM(oi.quantity), 0) AS qty
       FROM outbound_items oi
       JOIN outbound_orders o ON o.id = oi.outbound_order_id
       WHERE o.work_order_id = ?
         AND o.outbound_type = 'production'
         AND o.status = 'confirmed'
       GROUP BY oi.material_id`
    )
    .all(Number(workOrderId));
  return Object.fromEntries(rows.map((r) => [Number(r.material_id), Number(r.qty) || 0]));
}

function sendCountOf(workOrderId) {
  const db = getDb();
  const table = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='work_order_factory_sends'`)
    .get();
  if (!table) return 0;
  return (
    db
      .prepare(`SELECT COUNT(*) AS c FROM work_order_factory_sends WHERE work_order_id = ?`)
      .get(Number(workOrderId))?.c || 0
  );
}

function loadItems(prepListId, workOrderId) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM work_order_prep_items WHERE prep_list_id = ? ORDER BY sort_no ASC, id ASC`
    )
    .all(Number(prepListId));
  const sourcesByItem = {};
  if (rows.length) {
    const srcTable = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='work_order_prep_item_sources'`)
      .get();
    if (srcTable) {
      const ids = rows.map((r) => r.id);
      const placeholders = ids.map(() => '?').join(',');
      const srcs = db
        .prepare(
          `SELECT * FROM work_order_prep_item_sources WHERE prep_item_id IN (${placeholders}) ORDER BY id`
        )
        .all(...ids);
      for (const s of srcs) {
        if (!sourcesByItem[s.prep_item_id]) sourcesByItem[s.prep_item_id] = [];
        sourcesByItem[s.prep_item_id].push({
          assemblyId: s.assembly_id || null,
          assemblyName: s.assembly_name || null,
          snapshotId: s.snapshot_id || null,
          bomQty: Number(s.bom_qty) || 0,
        });
      }
    }
  }
  const purchaseMap = purchaseService.purchaseQtyMap(workOrderId);
  return rows.map((row) => {
    const mid = row.material_id ? Number(row.material_id) : null;
    const view = mid
      ? lockView(workOrderId, mid, Number(row.bom_qty) || 0)
      : { bookQty: 0, availableQty: 0, lockedQty: 0, lockedByOthersQty: 0, issuedQty: 0 };
    const po = mid ? purchaseMap[mid] : null;
    return mapItem(row, sourcesByItem[row.id] || [], {
      ...view,
      orderedQty: po?.orderedQty || 0,
      receivedQty: po?.receivedQty || 0,
      pendingQty: po?.pendingQty || 0,
    });
  });
}

function demandKey(row) {
  if (row.material_id) return `id:${row.material_id}`;
  return `code:${String(row.material_code || '').toUpperCase()}`;
}

function groupSnapshotDemand(snap) {
  const ids = [...new Set(snap.map((s) => s.assembly_id).filter(Boolean))];
  const names = {};
  if (ids.length) {
    const placeholders = ids.map(() => '?').join(',');
    getDb()
      .prepare(`SELECT id, product_name FROM products WHERE id IN (${placeholders})`)
      .all(...ids)
      .forEach((r) => {
        names[r.id] = r.product_name;
      });
  }
  const groups = [];
  const map = new Map();
  for (const s of snap) {
    const key = demandKey(s);
    if (!map.has(key)) {
      const g = {
        key,
        snapshotId: s.id,
        materialId: s.material_id || null,
        materialCode: s.material_code,
        materialName: s.material_name,
        spec: s.spec,
        package: s.package,
        bomQty: 0,
        sources: [],
      };
      map.set(key, g);
      groups.push(g);
    }
    const g = map.get(key);
    const req = Number(s.required_qty) || 0;
    g.bomQty += req;
    g.sources.push({
      snapshotId: s.id,
      assemblyId: s.assembly_id || null,
      assemblyName: s.assembly_id ? names[s.assembly_id] || null : null,
      bomQty: req,
    });
  }
  return groups;
}

function replaceSources(db, prepItemId, sources) {
  const srcTable = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='work_order_prep_item_sources'`)
    .get();
  if (!srcTable) return;
  db.prepare('DELETE FROM work_order_prep_item_sources WHERE prep_item_id = ?').run(prepItemId);
  const ins = db.prepare(
    `INSERT INTO work_order_prep_item_sources (prep_item_id, assembly_id, assembly_name, snapshot_id, bom_qty)
     VALUES (?, ?, ?, ?, ?)`
  );
  for (const s of sources || []) {
    ins.run(
      prepItemId,
      s.assemblyId || null,
      s.assemblyName || null,
      s.snapshotId || null,
      Number(s.bomQty) || 0
    );
  }
}

function matchPrepGroup(items, group) {
  return (
    items.find((it) => group.materialId && it.material_id === group.materialId) ||
    items.find(
      (it) =>
        String(it.material_code || '').toUpperCase() === String(group.materialCode || '').toUpperCase()
    )
  );
}

function loadSnapshot(workOrderId) {
  return getDb()
    .prepare(
      `SELECT * FROM work_order_bom_snapshot WHERE work_order_id = ? ORDER BY line_no ASC, id ASC`
    )
    .all(Number(workOrderId))
    .filter((row) => !isDnpSnapshotRow(row));
}

function getWorkOrderHeader(workOrderId) {
  const row = getDb()
    .prepare(
      `SELECT wo.id, wo.order_no, wo.plan_qty, wo.due_date, wo.smt_factory, wo.status,
              wo.flow_status, wo.closed_at, p.product_code, p.product_name
       FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       WHERE wo.id = ?`
    )
    .get(Number(workOrderId));
  if (!row) throw new AppError('生产单不存在', 404);
  return row;
}

function assertNotClosed(wo) {
  if (wo.status === 'closed' || wo.flow_status === 'closed') {
    throw new AppError('已结单，备料表不可改', 400);
  }
  if (wo.flow_status === 'aborted') throw new AppError('已中止，备料表不可改', 400);
}

function todayLocalDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 按当前 BOM 快照刷新需求：只改 bom_qty，不覆盖实际寄送和备注 */
export function syncPrepListFromBom(workOrderId) {
  const list = getListRow(workOrderId);
  if (!list) throw new AppError('尚未生成备料表', 404);
  if (list.status === 'done') {
    return { synced: false, changes: parseDemandChanges(list) };
  }

  const snap = loadSnapshot(workOrderId);
  if (!snap.length) return { synced: false, changes: parseDemandChanges(list) };

  const db = getDb();
  const items = db
    .prepare('SELECT * FROM work_order_prep_items WHERE prep_list_id = ?')
    .all(list.id);
  const used = new Set();
  const changes = [];

  db.exec('BEGIN');
  try {
    const upd = db.prepare(
      `UPDATE work_order_prep_items SET
         snapshot_id=?, material_id=?, material_code=?, material_name=?, spec=?, package=?,
         sort_no=?, bom_qty=?, suggested_qty=?,
         updated_at=datetime('now','localtime')
       WHERE id=?`
    );
    const insert = db.prepare(
      `INSERT INTO work_order_prep_items (
        prep_list_id, snapshot_id, material_id, material_code, material_name, spec, package,
        sort_no, bom_qty, factory_stock, suggested_qty, plan_qty, plan_qty_manual, actual_qty, remark
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, NULL)`
    );

    const groups = groupSnapshotDemand(snap);
    groups.forEach((g, idx) => {
      const bomQty = Number(g.bomQty) || 0;
      const cur = matchPrepGroup(items, g);
      if (cur && !used.has(cur.id)) {
        used.add(cur.id);
        const view = lockView(workOrderId, g.materialId || cur.material_id, bomQty);
        const suggested = suggestedSendQty(bomQty, view);
        if (qtyChanged(cur.bom_qty, bomQty)) {
          changes.push({
            type: 'updated',
            materialCode: g.materialCode,
            materialName: g.materialName || cur.material_name,
            oldBomQty: Number(cur.bom_qty) || 0,
            newBomQty: bomQty,
            stockQty: view.bookQty,
            actualQty: cur.actual_qty == null ? null : Number(cur.actual_qty),
            remarkKept: cur.remark || null,
          });
        }
        upd.run(
          g.snapshotId,
          g.materialId || cur.material_id || null,
          g.materialCode,
          g.materialName || cur.material_name || null,
          g.spec || cur.spec || null,
          g.package || cur.package || null,
          idx + 1,
          bomQty,
          suggested,
          cur.id
        );
        replaceSources(db, cur.id, g.sources);
        return;
      }

      const view = lockView(workOrderId, g.materialId, bomQty);
      const suggested = suggestedSendQty(bomQty, view);
      const added = insert.run(
        list.id,
        g.snapshotId,
        g.materialId || null,
        g.materialCode,
        g.materialName || null,
        g.spec || null,
        g.package || null,
        idx + 1,
        bomQty,
        suggested,
        suggested,
        suggested
      );
      replaceSources(db, Number(added.lastInsertRowid), g.sources);
      changes.push({
        type: 'added',
        materialCode: g.materialCode,
        materialName: g.materialName || null,
        oldBomQty: 0,
        newBomQty: bomQty,
        stockQty: view.bookQty,
        actualQty: suggested,
        remarkKept: null,
      });
    });

    for (const cur of items) {
      if (used.has(cur.id)) continue;
      const oldBomQty = Number(cur.bom_qty) || 0;
      if (oldBomQty <= 0) continue;
      const view = lockView(workOrderId, cur.material_id, 0);
      changes.push({
        type: 'removed',
        materialCode: cur.material_code,
        materialName: cur.material_name || null,
        oldBomQty,
        newBomQty: 0,
        stockQty: view.bookQty,
        actualQty: cur.actual_qty == null ? null : Number(cur.actual_qty),
        remarkKept: cur.remark || null,
      });
      upd.run(
        null,
        cur.material_id || null,
        cur.material_code,
        cur.material_name || null,
        cur.spec || null,
        cur.package || null,
        cur.sort_no || 0,
        0,
        0,
        cur.id
      );
      replaceSources(db, cur.id, []);
    }

    if (changes.length) {
      db.prepare(
        `UPDATE work_order_prep_lists SET
           need_reconfirm=1,
           demand_change_summary=?,
           updated_at=datetime('now','localtime')
         WHERE id=?`
      ).run(JSON.stringify(changes), list.id);
    } else {
      db.prepare(
        `UPDATE work_order_prep_lists SET updated_at=datetime('now','localtime') WHERE id=?`
      ).run(list.id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { synced: true, changes };
}

function buildPrepListPayload(workOrderId) {
  const wo = getWorkOrderHeader(workOrderId);
  const list = getListRow(workOrderId);
  if (!list) throw new AppError('尚未生成备料表', 404);
  const items = loadItems(list.id, workOrderId);
  const sendCount = Number(sendCountOf(workOrderId)) || 0;
  const nextIssueKind = outboundService.nextWorkOrderIssueKind(workOrderId);
  const requests = purchaseRequestService.listByWorkOrder(workOrderId);
  const openRequests = (requests.list || []).filter((r) => r.status === 'open');
  const stockArrivedHint = items.some(
    (it) => Number(it.receivedQty) > 0 && Number(it.remainingQty) > Number(it.lockedQty)
  );
  return {
    workOrder: {
      id: wo.id,
      orderNo: wo.order_no,
      productCode: wo.product_code,
      productName: wo.product_name,
      planQty: Number(wo.plan_qty),
      dueDate: wo.due_date,
      smtFactory: wo.smt_factory || null,
      closed: wo.status === 'closed' || wo.flow_status === 'closed' || wo.flow_status === 'aborted',
    },
    expressNo: latestSendExpress(workOrderId),
    sendCount,
    nextIssueKind,
    nextIssueKindLabel: outboundService.WO_ISSUE_KIND_LABEL[nextIssueKind] || nextIssueKind,
    stockArrivedHint,
    purchaseRequestCount: openRequests.length,
    lockedKindCount: items.filter((it) => Number(it.lockedQty) > 0).length,
    ...mapList(list, items),
  };
}

export function getPrepList(workOrderId) {
  const list = getListRow(workOrderId);
  if (!list) throw new AppError('尚未生成备料表', 404);
  if (list.status !== 'done') {
    syncPrepListFromBom(workOrderId);
  }
  return buildPrepListPayload(workOrderId);
}

export function recalcPrepList(workOrderId) {
  getWorkOrderHeader(workOrderId);
  const list = getListRow(workOrderId);
  if (!list) throw new AppError('尚未生成备料表', 404);
  if (list.status === 'done') throw new AppError('已确认送厂，不能再重算备料表', 400);
  if (!loadSnapshot(workOrderId).length) throw new AppError('没有 BOM 明细，无法重算备料表', 400);
  syncPrepListFromBom(workOrderId);
  return buildPrepListPayload(workOrderId);
}

/** 从单板最新 BOM 重建快照，并同步备料需求（保留实际寄送/备注） */
export function resyncFromLatestBom(workOrderId) {
  rebuildBomSnapshotFromLatest(workOrderId);
  const list = getListRow(workOrderId);
  if (list && list.status !== 'done') {
    syncPrepListFromBom(workOrderId);
    return buildPrepListPayload(workOrderId);
  }
  return {
    syncedSnapshot: true,
    prepListMissing: !list,
    workOrder: getWorkOrderHeader(workOrderId),
  };
}

export function generatePrepList(workOrderId, userId) {
  getWorkOrderHeader(workOrderId);
  const existing = getListRow(workOrderId);
  if (existing) return getPrepList(workOrderId);

  computeMatch(workOrderId);
  const snap = loadSnapshot(workOrderId);
  if (!snap.length) throw new AppError('没有 BOM 明细，无法生成备料表', 400);

  const db = getDb();
  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `INSERT INTO work_order_prep_lists (work_order_id, status, created_by)
         VALUES (?, 'pending', ?)`
      )
      .run(Number(workOrderId), userId || null);
    const listId = Number(result.lastInsertRowid);
    const insert = db.prepare(
      `INSERT INTO work_order_prep_items (
        prep_list_id, snapshot_id, material_id, material_code, material_name, spec, package,
        sort_no, bom_qty, factory_stock, suggested_qty, plan_qty, plan_qty_manual, actual_qty, remark
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, NULL)`
    );
    const groups = groupSnapshotDemand(snap);
    groups.forEach((g, idx) => {
      const bomQty = Number(g.bomQty) || 0;
      const view = lockView(workOrderId, g.materialId, bomQty);
      const sendQty = suggestedSendQty(bomQty, view);
      const added = insert.run(
        listId,
        g.snapshotId,
        g.materialId || null,
        g.materialCode,
        g.materialName || null,
        g.spec || null,
        g.package || null,
        idx + 1,
        bomQty,
        sendQty,
        sendQty,
        sendQty
      );
      replaceSources(db, Number(added.lastInsertRowid), g.sources);
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return buildPrepListPayload(workOrderId);
}

export function updatePrepList(workOrderId, body = {}) {
  const wo = getWorkOrderHeader(workOrderId);
  assertNotClosed(wo);
  const list = getListRow(workOrderId);
  if (!list) throw new AppError('尚未生成备料表', 404);

  const items = Array.isArray(body.items) ? body.items : [];
  const db = getDb();
  const currentRows = db
    .prepare('SELECT * FROM work_order_prep_items WHERE prep_list_id = ?')
    .all(list.id);
  const byId = Object.fromEntries(currentRows.map((r) => [r.id, r]));

  db.exec('BEGIN');
  try {
    const upd = db.prepare(
      `UPDATE work_order_prep_items SET
         suggested_qty=?, plan_qty=?, actual_qty=?, brand=?, remark=?, batch_id=?,
         pick_checked=?, kit_checked=?, stock_checked=?,
         updated_at=datetime('now','localtime')
       WHERE id=? AND prep_list_id=?`
    );
    for (const it of items) {
      const id = Number(it.id);
      const cur = byId[id];
      if (!cur) throw new AppError('备料明细不存在', 404);

      let actualQty = cur.actual_qty;
      if (it.actualQty !== undefined) {
        if (it.actualQty === null || it.actualQty === '') actualQty = null;
        else {
          actualQty = Number(it.actualQty);
          if (!Number.isFinite(actualQty) || actualQty < 0) {
            throw new AppError(`${cur.material_code} 实际寄送数量不能为负`, 400);
          }
        }
      }
      const view = lockView(workOrderId, cur.material_id, Number(cur.bom_qty) || 0);
      const suggested = suggestedSendQty(cur.bom_qty, view);
      const planQty = actualQty == null ? suggested : Number(actualQty) || 0;
      const brand =
        it.brand !== undefined ? (it.brand ? String(it.brand).trim() : null) : cur.brand;
      const remark =
        it.remark !== undefined ? (it.remark ? String(it.remark).trim() : null) : cur.remark;
      let batchId = cur.batch_id || null;
      if (it.batchId !== undefined) {
        batchId =
          it.batchId === null || it.batchId === '' ? null : Number(it.batchId) || null;
      }
      const kitChecked =
        it.kitChecked != null ? (it.kitChecked ? 1 : 0) : cur.kit_checked ?? cur.pick_checked;
      const stockChecked =
        it.stockChecked != null ? (it.stockChecked ? 1 : 0) : cur.stock_checked;

      upd.run(
        suggested,
        planQty,
        actualQty,
        brand,
        remark,
        batchId,
        kitChecked,
        kitChecked,
        stockChecked,
        id,
        list.id
      );
    }

    const nextStatus = list.status === 'pending' ? 'preparing' : list.status;
    db.prepare(
      `UPDATE work_order_prep_lists SET
         status=?, remark=?, need_reconfirm=0, demand_change_summary=NULL,
         updated_at=datetime('now','localtime')
       WHERE id=?`
    ).run(
      nextStatus,
      body.remark !== undefined ? (body.remark ? String(body.remark).trim() : null) : list.remark,
      list.id
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return buildPrepListPayload(workOrderId);
}

export function markPrepListPrinted(workOrderId) {
  const list = getListRow(workOrderId);
  if (!list) throw new AppError('尚未生成备料表', 404);
  const nextStatus = list.status === 'done' ? 'done' : 'preparing';
  getDb()
    .prepare(
      `UPDATE work_order_prep_lists SET
         printed_at=IFNULL(printed_at, datetime('now','localtime')),
         status=?,
         updated_at=datetime('now','localtime')
       WHERE id=?`
    )
    .run(nextStatus, list.id);
  return buildPrepListPayload(workOrderId);
}

function insertFactorySend(db, { wo, list, lines, userId, remark, sendDate, expressNo, outboundOrderId }) {
  const date = sendDate || todayLocalDate();
  const result = db
    .prepare(
      `INSERT INTO work_order_factory_sends (
         work_order_id, prep_list_id, send_date, smt_factory, express_no, remark, created_by, outbound_order_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      Number(wo.id),
      list.id,
      date,
      wo.smt_factory || null,
      expressNo || null,
      remark || list.remark || null,
      userId || null,
      outboundOrderId || null
    );
  const sendId = Number(result.lastInsertRowid);
  const ins = db.prepare(
    `INSERT INTO work_order_factory_send_items (
       send_id, material_id, material_code, material_name, spec, package, sort_no,
       bom_qty, factory_stock, suggested_qty, plan_qty, actual_qty, brand, remark
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insSrc = db.prepare(
    `INSERT INTO work_order_factory_send_item_sources (send_item_id, assembly_id, assembly_name, bom_qty)
     VALUES (?, ?, ?, ?)`
  );
  const loadSrc = db.prepare(
    `SELECT * FROM work_order_prep_item_sources WHERE prep_item_id = ? ORDER BY id`
  );
  for (const line of lines) {
    const added = ins.run(
      sendId,
      line.material_id || null,
      line.material_code,
      line.material_name || null,
      line.spec || null,
      line.package || null,
      line.sort_no || 0,
      Number(line.bom_qty) || 0,
      Number(line.factory_stock) || 0,
      Number(line.suggested_qty) || 0,
      Number(line.plan_qty) || 0,
      Number(line.actual_qty) || 0,
      line.brand || null,
      line.remark || null
    );
    const sendItemId = Number(added.lastInsertRowid);
    try {
      for (const s of loadSrc.all(line.id)) {
        insSrc.run(sendItemId, s.assembly_id || null, s.assembly_name || null, Number(s.bom_qty) || 0);
      }
    } catch {
      /* 旧库尚未有来源表时跳过 */
    }
  }
  return sendId;
}

export function confirmPrepSend(workOrderId, body = {}, userId) {
  const wo = getWorkOrderHeader(workOrderId);
  assertNotClosed(wo);
  const list = getListRow(workOrderId);
  if (!list) throw new AppError('尚未生成备料表', 404);
  if (list.need_reconfirm) {
    throw new AppError('BOM 需求已变化，请先核对实际寄送数量后再确认送厂', 400);
  }
  const expressNo = String(body.expressNo || '').trim();
  if (!expressNo) throw new AppError('请填写快递单号，方便事后追溯', 400);

  const incoming = Array.isArray(body.items) ? body.items : [];
  const byIncoming = Object.fromEntries(incoming.map((it) => [Number(it.id), it]));
  const rows = getDb()
    .prepare('SELECT * FROM work_order_prep_items WHERE prep_list_id = ? ORDER BY sort_no, id')
    .all(list.id);

  const issueKind = outboundService.nextWorkOrderIssueKind(workOrderId);
  const db = getDb();
  const archived = [];
  const outboundItems = [];
  db.exec('BEGIN');
  try {
    const upd = db.prepare(
      `UPDATE work_order_prep_items SET
         actual_qty=?, brand=?, remark=?, batch_id=?, updated_at=datetime('now','localtime')
       WHERE id=?`
    );
    for (const cur of rows) {
      const patch = byIncoming[cur.id] || {};
      let actualQty =
        patch.actualQty != null && patch.actualQty !== '' ? Number(patch.actualQty) : cur.actual_qty;
      if (actualQty == null || actualQty === '') {
        actualQty = 0;
      }
      actualQty = Number(actualQty);
      if (!Number.isFinite(actualQty) || actualQty < 0) {
        throw new AppError(`${cur.material_code} 实际寄送数量无效`, 400);
      }
      if (actualQty > 0 && !cur.material_id) {
        throw new AppError(`${cur.material_code} 未匹配库存编码，不能出库`, 400);
      }
      const brand =
        patch.brand !== undefined
          ? patch.brand
            ? String(patch.brand).trim()
            : null
          : cur.brand;
      const remark =
        patch.remark !== undefined
          ? patch.remark
            ? String(patch.remark).trim()
            : null
          : cur.remark;
      let batchId = cur.batch_id || null;
      if (patch.batchId !== undefined) {
        batchId =
          patch.batchId === null || patch.batchId === '' ? null : Number(patch.batchId) || null;
      }
      upd.run(actualQty, brand, remark, batchId, cur.id);
      archived.push({
        ...cur,
        actual_qty: actualQty,
        plan_qty: actualQty,
        brand,
        remark,
        batch_id: batchId,
      });
      if (cur.material_id && actualQty > 0) {
        outboundItems.push({
          materialId: cur.material_id,
          quantity: actualQty,
          batchId,
          brand: brand || null,
          remark: remark || null,
        });
      }
    }

    if (!outboundItems.length) {
      throw new AppError('请填写本次寄送数量后再确认', 400);
    }

    const outbound = outboundService.createAndConfirmOutbound(
      {
        outboundType: 'production',
        department: wo.order_no,
        expressNo,
        warehouseRemark:
          issueKind === 'replenish'
            ? `生产补料 ${wo.order_no}`
            : `生产首次备料 ${wo.order_no}`,
        workOrderId: Number(wo.id),
        woIssueKind: issueKind,
        items: outboundItems,
      },
      userId,
      { inTransaction: true }
    );

    lockService.consumeLocks(
      workOrderId,
      outboundItems,
      userId,
      {
        refType: 'outbound_order',
        refId: outbound.id,
        reason: issueKind === 'replenish' ? '确认补料出库核销' : '确认寄送出库核销',
      },
      { inTransaction: true }
    );

    db.prepare(
      `UPDATE work_order_prep_lists SET
         status='done',
         confirmed_at=datetime('now','localtime'),
         confirmed_by=?,
         need_reconfirm=0,
         demand_change_summary=NULL,
         updated_at=datetime('now','localtime')
       WHERE id=?`
    ).run(userId || null, list.id);

    insertFactorySend(db, {
      wo,
      list,
      lines: archived,
      userId,
      remark: body.remark,
      sendDate: body.sendDate || todayLocalDate(),
      expressNo,
      outboundOrderId: outbound.id,
    });

    db.prepare(
      `UPDATE work_order_prep_items SET
         actual_qty=0, plan_qty=0, batch_id=NULL, updated_at=datetime('now','localtime')
       WHERE prep_list_id=?`
    ).run(list.id);

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  }

  const flow = wo.flow_status || (wo.status === 'draft' ? 'draft' : 'in_production');
  if (flow === 'draft') {
    startProduction(workOrderId);
  }
  updateMilestones(workOrderId, {
    prepDone: true,
    shipFactory: true,
    shipExpressNo: expressNo,
  });
  return buildPrepListPayload(workOrderId);
}

export function prepListSummary(workOrderId) {
  const list = getListRow(workOrderId);
  if (!list) return null;
  const agg = getDb()
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN kit_checked=1 THEN 1 ELSE 0 END) AS kit_checked,
              SUM(CASE WHEN stock_checked=1 THEN 1 ELSE 0 END) AS stock_checked,
              SUM(CASE WHEN IFNULL(kit_checked,0)=0 AND IFNULL(stock_checked,0)=0 THEN 1 ELSE 0 END) AS skipped
       FROM work_order_prep_items WHERE prep_list_id = ?`
    )
    .get(list.id);
  return {
    id: list.id,
    status: list.status,
    statusLabel: STATUS_LABEL[list.status] || list.status,
    total: Number(agg?.total) || 0,
    kitCheckedCount: Number(agg?.kit_checked) || 0,
    stockCheckedCount: Number(agg?.stock_checked) || 0,
    skipCount: Number(agg?.skipped) || 0,
    checkedCount: Number(agg?.kit_checked) || 0,
    confirmedAt: list.confirmed_at || null,
    needReconfirm: !!list.need_reconfirm,
  };
}

export function listPrepLists(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = [
    `IFNULL(wo.flow_status, wo.status) != 'closed'`,
    `IFNULL(wo.flow_status, '') != 'aborted'`,
  ];
  const params = [];
  if (query.status) {
    where.push(`IFNULL(pl.status, 'pending') = ?`);
    params.push(String(query.status));
  }
  const q = String(query.q || '').trim();
  if (q) {
    const like = `%${q}%`;
    where.push(`(
      p.product_name LIKE ? OR p.product_code LIKE ? OR wo.order_no LIKE ?
      OR EXISTS (
        SELECT 1 FROM work_order_items i
        JOIN products a ON a.id = i.assembly_id
        WHERE i.work_order_id = wo.id AND (a.product_name LIKE ? OR a.product_code LIKE ?)
      )
    )`);
    params.push(like, like, like, like, like);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const db = getDb();
  const total =
    db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM work_orders wo
         JOIN products p ON p.id = wo.product_id
         LEFT JOIN work_order_prep_lists pl ON pl.work_order_id = wo.id
         ${whereSql}`
      )
      .get(...params).cnt || 0;
  const rows = db
    .prepare(
      `SELECT wo.id AS work_order_id, wo.order_no, wo.plan_qty, wo.due_date, wo.smt_factory,
              p.product_code, p.product_name, p.kind,
              pl.status AS prep_status, pl.updated_at AS prep_updated_at
       FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       LEFT JOIN work_order_prep_lists pl ON pl.work_order_id = wo.id
       ${whereSql}
       ORDER BY CASE WHEN wo.due_date IS NULL OR wo.due_date = '' THEN 1 ELSE 0 END,
                wo.due_date ASC, wo.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  const ids = rows.map((r) => r.work_order_id);
  const boardsByWo = {};
  if (ids.length) {
    const placeholders = ids.map(() => '?').join(',');
    const boards = db
      .prepare(
        `SELECT i.work_order_id, a.product_name
         FROM work_order_items i
         JOIN products a ON a.id = i.assembly_id
         WHERE i.work_order_id IN (${placeholders})
         ORDER BY i.sort_no, i.id`
      )
      .all(...ids);
    for (const b of boards) {
      if (!boardsByWo[b.work_order_id]) boardsByWo[b.work_order_id] = [];
      const name = b.product_name || '';
      if (name && !boardsByWo[b.work_order_id].includes(name)) {
        boardsByWo[b.work_order_id].push(name);
      }
    }
  }

  return {
    list: rows.map((r) => {
      const boards = boardsByWo[r.work_order_id] || [];
      const productName = r.product_name || r.product_code || r.order_no;
      return {
        id: r.work_order_id,
        workOrderId: r.work_order_id,
        orderNo: r.order_no,
        productCode: r.product_code,
        productName,
        kind: r.kind,
        boardNames: boards,
        title: boards.length && boards.join('、') !== productName ? `${productName}（${boards.join('、')}）` : productName,
        planQty: Number(r.plan_qty) || 0,
        dueDate: r.due_date || null,
        smtFactory: r.smt_factory || null,
        status: r.prep_status || 'pending',
        statusLabel: STATUS_LABEL[r.prep_status || 'pending'] || '待备料',
        updatedAt: r.prep_updated_at || null,
      };
    }),
    total,
    page,
    pageSize,
  };
}

