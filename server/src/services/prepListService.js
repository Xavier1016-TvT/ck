import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { computeMatch, startProduction, updateMilestones } from './workOrderService.js';

const STATUS_LABEL = {
  pending: '待备料',
  preparing: '备料中',
  done: '已完成',
};

function suggestedSend(bomQty, factoryStock) {
  return Math.max(0, (Number(bomQty) || 0) - (Number(factoryStock) || 0));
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

function linePickStatus(row) {
  if (row.pick_checked) return { pickStatus: 'checked', pickStatusLabel: '已勾选' };
  if (Number(row.plan_qty) === 0) return { pickStatus: 'skip', pickStatusLabel: '不寄' };
  return { pickStatus: 'pending', pickStatusLabel: '待配料' };
}

function mapItem(row, sources = []) {
  const pick = linePickStatus(row);
  return {
    id: row.id,
    snapshotId: row.snapshot_id || null,
    materialId: row.material_id || null,
    materialCode: row.material_code,
    materialName: row.material_name || null,
    spec: row.spec || null,
    package: row.package || null,
    sortNo: row.sort_no,
    bomQty: Number(row.bom_qty) || 0,
    factoryStock: Number(row.factory_stock) || 0,
    suggestedQty: Number(row.suggested_qty) || 0,
    planQty: Number(row.plan_qty) || 0,
    planQtyManual: !!row.plan_qty_manual,
    actualQty: row.actual_qty == null ? null : Number(row.actual_qty),
    remark: row.remark || null,
    pickChecked: !!row.pick_checked,
    sources,
    ...pick,
  };
}

function mapList(row, items = []) {
  const checkedCount = items.filter((it) => it.pickChecked).length;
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
    checkedCount,
    items,
  };
}

function getListRow(workOrderId) {
  return getDb()
    .prepare('SELECT * FROM work_order_prep_lists WHERE work_order_id = ?')
    .get(Number(workOrderId));
}

function loadItems(prepListId) {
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
  return rows.map((row) => mapItem(row, sourcesByItem[row.id] || []));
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
    .all(Number(workOrderId));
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
}

function todayLocalDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 按当前 BOM 快照重算建议寄送：只改 bom_qty / suggested_qty，不覆盖计划寄送和备注 */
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
        sort_no, bom_qty, factory_stock, suggested_qty, plan_qty, plan_qty_manual, remark
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, NULL)`
    );

    const groups = groupSnapshotDemand(snap);
    groups.forEach((g, idx) => {
      const bomQty = Number(g.bomQty) || 0;
      const cur = matchPrepGroup(items, g);
      if (cur && !used.has(cur.id)) {
        used.add(cur.id);
        const suggested = suggestedSend(bomQty, cur.factory_stock);
        if (qtyChanged(cur.bom_qty, bomQty)) {
          changes.push({
            type: 'updated',
            materialCode: g.materialCode,
            materialName: g.materialName || cur.material_name,
            oldBomQty: Number(cur.bom_qty) || 0,
            newBomQty: bomQty,
            suggestedQty: suggested,
            planQty: Number(cur.plan_qty) || 0,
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

      const suggested = suggestedSend(bomQty, 0);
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
        suggested
      );
      replaceSources(db, Number(added.lastInsertRowid), g.sources);
      changes.push({
        type: 'added',
        materialCode: g.materialCode,
        materialName: g.materialName || null,
        oldBomQty: 0,
        newBomQty: bomQty,
        suggestedQty: suggested,
        planQty: suggested,
        remarkKept: null,
      });
    });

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
  return {
    workOrder: {
      id: wo.id,
      orderNo: wo.order_no,
      productCode: wo.product_code,
      productName: wo.product_name,
      planQty: Number(wo.plan_qty),
      dueDate: wo.due_date,
      smtFactory: wo.smt_factory || null,
    },
    ...mapList(list, loadItems(list.id)),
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
        sort_no, bom_qty, factory_stock, suggested_qty, plan_qty, plan_qty_manual, remark
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, NULL)`
    );
    const groups = groupSnapshotDemand(snap);
    groups.forEach((g, idx) => {
      const bomQty = Number(g.bomQty) || 0;
      const suggested = suggestedSend(bomQty, 0);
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
        suggested,
        suggested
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
  if (list.status === 'done') throw new AppError('已确认送厂，不能再改备料表', 400);

  const items = Array.isArray(body.items) ? body.items : [];
  const db = getDb();
  const currentRows = db
    .prepare('SELECT * FROM work_order_prep_items WHERE prep_list_id = ?')
    .all(list.id);
  const byId = Object.fromEntries(currentRows.map((r) => [r.id, r]));
  const waitingReconfirm = !!list.need_reconfirm;

  db.exec('BEGIN');
  try {
    const upd = db.prepare(
      `UPDATE work_order_prep_items SET
         factory_stock=?, suggested_qty=?, plan_qty=?, plan_qty_manual=?,
         actual_qty=?, remark=?, pick_checked=?,
         updated_at=datetime('now','localtime')
       WHERE id=? AND prep_list_id=?`
    );
    for (const it of items) {
      const id = Number(it.id);
      const cur = byId[id];
      if (!cur) throw new AppError('备料明细不存在', 404);

      const factoryStock =
        it.factoryStock != null ? Number(it.factoryStock) : Number(cur.factory_stock) || 0;
      if (!Number.isFinite(factoryStock) || factoryStock < 0) {
        throw new AppError(`${cur.material_code} 外协厂库存不能为负`, 400);
      }
      const suggested = suggestedSend(cur.bom_qty, factoryStock);
      let planManual = !!cur.plan_qty_manual;
      let planQty = Number(cur.plan_qty) || 0;
      if (it.planQty != null && Number(it.planQty) !== planQty) {
        planQty = Number(it.planQty);
        planManual = 1;
      } else if (!planManual && !waitingReconfirm) {
        planQty = suggested;
      }
      if (!Number.isFinite(planQty) || planQty < 0) {
        throw new AppError(`${cur.material_code} 计划寄送数量不能为负`, 400);
      }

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

      const remark =
        it.remark !== undefined ? (it.remark ? String(it.remark).trim() : null) : cur.remark;
      const pickChecked = it.pickChecked != null ? (it.pickChecked ? 1 : 0) : cur.pick_checked;

      upd.run(
        factoryStock,
        suggested,
        planQty,
        planManual ? 1 : 0,
        actualQty,
        remark,
        pickChecked,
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

function insertFactorySend(db, { wo, list, lines, userId, remark, sendDate }) {
  const date = sendDate || todayLocalDate();
  const result = db
    .prepare(
      `INSERT INTO work_order_factory_sends (
         work_order_id, prep_list_id, send_date, smt_factory, remark, created_by
       ) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      Number(wo.id),
      list.id,
      date,
      wo.smt_factory || null,
      remark || list.remark || null,
      userId || null
    );
  const sendId = Number(result.lastInsertRowid);
  const ins = db.prepare(
    `INSERT INTO work_order_factory_send_items (
       send_id, material_id, material_code, material_name, spec, package, sort_no,
       bom_qty, factory_stock, suggested_qty, plan_qty, actual_qty, remark
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
  if (list.status === 'done') throw new AppError('已确认送厂', 400);
  if (list.need_reconfirm) {
    throw new AppError('BOM 需求已变化，请先核对并保存计划寄送数量后再确认送厂', 400);
  }

  const incoming = Array.isArray(body.items) ? body.items : [];
  const byIncoming = Object.fromEntries(incoming.map((it) => [Number(it.id), it]));
  const rows = getDb()
    .prepare('SELECT * FROM work_order_prep_items WHERE prep_list_id = ? ORDER BY sort_no, id')
    .all(list.id);

  const db = getDb();
  const archived = [];
  db.exec('BEGIN');
  try {
    const upd = db.prepare(
      `UPDATE work_order_prep_items SET
         actual_qty=?, remark=?, updated_at=datetime('now','localtime')
       WHERE id=?`
    );
    for (const cur of rows) {
      const patch = byIncoming[cur.id] || {};
      const planQty = Number(cur.plan_qty) || 0;
      let actualQty =
        patch.actualQty != null && patch.actualQty !== '' ? Number(patch.actualQty) : cur.actual_qty;
      if (actualQty == null || actualQty === '') actualQty = planQty;
      actualQty = Number(actualQty);
      if (!Number.isFinite(actualQty) || actualQty < 0) {
        throw new AppError(`${cur.material_code} 实际寄送数量无效`, 400);
      }
      const remark =
        patch.remark !== undefined
          ? patch.remark
            ? String(patch.remark).trim()
            : null
          : cur.remark;
      if (actualQty !== planQty && !remark) {
        throw new AppError(
          `${cur.material_code} 实际寄送 ${actualQty} 与计划寄送 ${planQty} 不同，请填写备注`,
          400
        );
      }
      upd.run(actualQty, remark, cur.id);
      archived.push({ ...cur, actual_qty: actualQty, remark });
    }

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
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const flow = wo.flow_status || (wo.status === 'draft' ? 'draft' : 'in_production');
  if (flow === 'draft') {
    startProduction(workOrderId);
  }
  updateMilestones(workOrderId, {
    prepDone: true,
    shipFactory: true,
    shipExpressNo: body.expressNo,
  });
  return buildPrepListPayload(workOrderId);
}

export function prepListSummary(workOrderId) {
  const list = getListRow(workOrderId);
  if (!list) return null;
  const agg = getDb()
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN pick_checked=1 THEN 1 ELSE 0 END) AS checked
       FROM work_order_prep_items WHERE prep_list_id = ?`
    )
    .get(list.id);
  return {
    id: list.id,
    status: list.status,
    statusLabel: STATUS_LABEL[list.status] || list.status,
    total: Number(agg?.total) || 0,
    checkedCount: Number(agg?.checked) || 0,
    confirmedAt: list.confirmed_at || null,
    needReconfirm: !!list.need_reconfirm,
  };
}
