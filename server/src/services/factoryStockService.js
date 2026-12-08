import { createHash } from 'node:crypto';
import { AppError } from '../utils/AppError.js';
import { SMT_FACTORIES } from '../constants/production.js';
import { isDnpSnapshotRow } from '../constants/bomDnp.js';
import { factoryStockTables } from '../db/factoryStockSchema.js';

const fail = (message) => { throw new AppError(message, 400); };
const number = (v, label, min = 0) => {
  if (v === '' || v == null || !Number.isFinite(Number(v)) || Number(v) < min) fail(`${label}无效`);
  return Number(v);
};
const positiveId = (v) => { const n = number(v, '编号', 1); if (!Number.isSafeInteger(n)) fail('编号无效'); return n; };
const text = (v, max = 2000) => { const s = String(v ?? '').trim(); if (s.length > max) fail('文字过长'); return s; };
const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const now = (db) => db.prepare("SELECT datetime('now','localtime') t").get().t;
function date(v) {
  const s = text(v, 19).replace('T', ' ');
  if (!/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/.test(s) || !Number.isFinite(Date.parse(s.replace(' ', 'T')))) fail('请填写有效的实报截止日期时间');
  return s.length === 10 ? `${s} 23:59:59` : s.length === 16 ? `${s}:00` : s;
}
export function factoryStockAvailable(db) {
  return factoryStockTables.every((name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}
function transaction(db, fn) {
  db.exec('SAVEPOINT factory_stock_write');
  try { const result = fn(); db.exec('RELEASE factory_stock_write'); return result; }
  catch (e) { db.exec('ROLLBACK TO factory_stock_write; RELEASE factory_stock_write'); throw e; }
}
function mappedFactory(db, kind, name) {
  return db.prepare('SELECT factory_id FROM external_factory_aliases WHERE kind=? AND name=?').get(kind, text(name))?.factory_id || null;
}
function rowsForItem(db, itemId) {
  return db.prepare('SELECT * FROM work_order_bom_snapshot WHERE work_order_item_id=? ORDER BY id').all(itemId)
    .filter((r) => !isDnpSnapshotRow(r));
}

// Captures only reference facts, inside the source transaction when one exists.
// Missing module or capture failures must not change formal ERP business results.
export function captureFactoryStockSource(db, kind, sourceId, live = true) {
  if (!factoryStockAvailable(db)) return;
  const key = `${kind}:${positiveId(sourceId)}`;
  if (db.prepare('SELECT id FROM factory_stock_events WHERE source_key=?').get(key)) return;
  return transaction(db, () => {
    let source, lines = [], factoryName, factoryId, warning = '', before = null, after = null, returnQty = null;
    if (kind === 'send') {
      source = db.prepare('SELECT * FROM work_order_factory_sends WHERE id=?').get(sourceId);
      if (!source) fail('送厂来源不存在');
      factoryName = source.smt_factory;
      lines = db.prepare('SELECT * FROM work_order_factory_send_items WHERE send_id=? AND actual_qty>0 ORDER BY id').all(sourceId)
        .map((r) => ({ material: r.material_id, sourceLine: String(r.id), delta: r.actual_qty, basis: [r] }));
    } else if (kind === 'direct') {
      source = db.prepare("SELECT * FROM purchase_receipts WHERE id=? AND status='direct'").get(sourceId);
      if (!source) fail('采购直发来源不存在');
      factoryName = source.ship_to;
      lines = db.prepare('SELECT * FROM purchase_receipt_items WHERE receipt_id=? ORDER BY id').all(sourceId)
        .map((r) => ({ material: r.material_id, sourceLine: String(r.id), delta: r.quantity, basis: [r] }));
    } else if (kind === 'return') {
      source = db.prepare('SELECT s.*,w.smt_factory FROM work_order_shipments s JOIN work_orders w ON w.id=s.work_order_id WHERE s.id=?').get(sourceId);
      if (!source) fail('贴回来源不存在');
      factoryName = source.smt_factory;
      returnQty = source.quantity;
      if (!source.work_order_item_id) warning = '缺少单板关联，不能自动计算';
      const basis = source.work_order_item_id ? rowsForItem(db, source.work_order_item_id) : [];
      if (!basis.length || basis.some((r) => !r.material_id || !(r.qty_per > 0))) warning = '单板BOM快照不完整，不能自动计算';
      before = db.prepare('SELECT COALESCE(SUM(quantity),0) n FROM work_order_shipments WHERE work_order_item_id=? AND id<?').get(source.work_order_item_id || 0, sourceId).n;
      after = before + returnQty;
      const grouped = new Map();
      for (const r of basis) {
        if (!r.material_id) continue;
        if (!grouped.has(r.material_id)) grouped.set(r.material_id, []);
        grouped.get(r.material_id).push(r);
      }
      lines = [...grouped.entries()].map(([material, rows]) => {
        const per = rows.reduce((n, r) => n + Number(r.qty_per), 0);
        return { material, sourceLine: String(material), delta: -per * returnQty, per, basis: rows };
      });
      const factories = db.prepare('SELECT DISTINCT smt_factory FROM work_order_factory_sends WHERE work_order_id=?').all(source.work_order_id);
      if (factories.some((f) => text(f.smt_factory) !== text(factoryName))) warning = '生产单工厂与历史送厂不一致，需核对归属';
      if (!live && !warning) warning = '历史/补采贴回：BOM依据在本次接管时保存，请核对后确认';
    } else fail('不支持的来源');
    factoryId = mappedFactory(db, kind === 'direct' ? 'direct' : 'production', factoryName);
    if (!factoryId) warning ||= '未建立明确工厂对应';
    const happened = source.send_date || source.ship_date || source.created_at;
    const occurred = happened.length === 10 ? `${happened} 00:00:00` : happened;
    if (kind !== 'return' && factoryId && db.prepare('SELECT 1 FROM factory_stock_reports WHERE factory_id=? AND as_of>=? LIMIT 1').get(factoryId, occurred)) {
      warning ||= '补录历史来源：需确认是否已包含最近实报';
    }
    if (lines.some((l) => !l.material)) warning = '来源物料不完整，不能自动计算';
    const event = db.prepare(`INSERT INTO factory_stock_events(source_key,kind,factory_id,raw_factory,work_order_id,work_order_item_id,
      happened_at,source_created_at,status,warning,return_qty,cumulative_before,cumulative_after,source_json,operator_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`).get(key, kind, factoryId, factoryName || null,
      source.work_order_id || null, source.work_order_item_id || null, occurred, source.created_at || null,
      warning ? 'pending' : 'ready', warning || null, returnQty, before, after, JSON.stringify({ ...source, capture: live ? 'at_source' : 'historical_capture' }), source.operator_id || source.created_by || null);
    const insert = db.prepare('INSERT INTO factory_stock_event_items(event_id,material_id,source_line,delta,qty_per,basis_json) VALUES(?,?,?,?,?,?)');
    for (const l of lines) if (l.material) insert.run(event.id, l.material, l.sourceLine, l.delta, l.per ?? null, JSON.stringify(l.basis));
    return event.id;
  });
}
export function safelyCaptureFactoryStock(db, kind, sourceId) {
  try { captureFactoryStockSource(db, kind, sourceId, true); }
  catch (e) { console.error(`[外协参考] 来源未保存 ${kind}:${sourceId}，模块同步时将提示待核查：${e.message}`); }
}

export function factoryStockService(db) {
  const requireModule = () => { if (!factoryStockAvailable(db)) throw new AppError('外协参考模块未升级，请手动运行独立升级脚本', 503); };
  const factory = (id) => { const r = db.prepare('SELECT * FROM external_factories WHERE id=?').get(positiveId(id)); if (!r) fail('外协厂不存在'); return r; };
  const material = (id) => { const r = db.prepare('SELECT id FROM materials WHERE id=?').get(positiveId(id)); if (!r) fail('物料不存在'); return r; };
  function sync() {
    requireModule();
    return transaction(db, () => {
      for (const [kind, sql] of [['send','SELECT id FROM work_order_factory_sends ORDER BY id'],['direct',"SELECT id FROM purchase_receipts WHERE status='direct' ORDER BY id"],['return','SELECT id FROM work_order_shipments ORDER BY id']]) {
        for (const r of db.prepare(sql).all()) captureFactoryStockSource(db, kind, r.id, false);
      }
      return { pending: db.prepare("SELECT COUNT(*) n FROM factory_stock_events WHERE status='pending'").get().n };
    });
  }
  function meta() {
    if (!factoryStockAvailable(db)) return { available: false, factories: [], aliases: [] };
    return { available: true, factories: db.prepare('SELECT * FROM external_factories ORDER BY id').all(),
      aliases: db.prepare('SELECT a.*,f.name factory_name FROM external_factory_aliases a JOIN external_factories f ON f.id=a.factory_id ORDER BY a.id').all(),
      suggestedNames: SMT_FACTORIES };
  }
  function saveFactory(body, operator) {
    requireModule(); const name = text(body.name, 80); if (!name) fail('请填写工厂名称');
    return transaction(db, () => {
      const f = db.prepare('INSERT INTO external_factories(name,created_by) VALUES(?,?) RETURNING *').get(name, operator);
      db.prepare("INSERT INTO external_factory_aliases(factory_id,kind,name,created_by) VALUES(?,'production',?,?)").run(f.id, name, operator);
      return f;
    });
  }
  function saveAlias(body, operator) {
    requireModule(); factory(body.factoryId); const name = text(body.name, 100);
    if (!name || !['production','direct'].includes(body.kind)) fail('请填写精确名称及来源类型');
    return db.prepare('INSERT INTO external_factory_aliases(factory_id,kind,name,created_by) VALUES(?,?,?,?) RETURNING *').get(body.factoryId, body.kind, name, operator);
  }
  function eventLines(factoryId, materialId) {
    return db.prepare(`SELECT l.*,e.kind,e.source_key,e.happened_at,e.created_at,e.work_order_item_id,e.return_qty,
      e.cumulative_before,e.cumulative_after,e.reason,e.note,e.source_json FROM factory_stock_event_items l
      JOIN factory_stock_events e ON e.id=l.event_id WHERE e.factory_id=? AND e.status='ready' AND l.material_id=? ORDER BY e.id,l.id`).all(factoryId, materialId);
  }
  function latestReport(factoryId, materialId) {
    return db.prepare(`SELECT i.*,r.as_of,r.created_at,r.event_watermark FROM factory_stock_report_items i JOIN factory_stock_reports r ON r.id=i.report_id
      WHERE r.factory_id=? AND i.material_id=? ORDER BY r.as_of DESC,r.id DESC LIMIT 1`).get(factoryId, materialId);
  }
  function calculate(factoryId, materialId, baseline = latestReport(factoryId, materialId), preview = null) {
    if (!baseline) return { quantity: null, reportedQty: null, lines: [], totals: { send: 0, direct: 0, return: 0, adjust: 0 } };
    const coverage = preview?.coverage || Object.fromEntries(db.prepare('SELECT work_order_item_id,included_production FROM factory_stock_report_coverage WHERE report_id=?').all(baseline.report_id).map((r) => [r.work_order_item_id, r.included_production]));
    const included = preview?.included || new Set(db.prepare('SELECT event_item_id FROM factory_stock_report_inclusions WHERE report_id=? AND included=1').all(baseline.report_id).map((r) => r.event_item_id));
    const totals = { send: 0, direct: 0, return: 0, adjust: 0 };
    const lines = eventLines(factoryId, materialId).map((l) => {
      let delta = included.has(l.id) ? 0 : l.delta, countedProduction = null, coveredProduction = null;
      if (l.kind === 'return') {
        const c = Number(coverage[l.work_order_item_id] || 0);
        countedProduction = Math.max(0, l.cumulative_after - c) - Math.max(0, l.cumulative_before - c);
        coveredProduction = l.return_qty - countedProduction;
        delta = -countedProduction * l.qty_per;
      }
      totals[l.kind] += delta;
      return { ...l, fullDelta: l.delta, delta, countedProduction, coveredProduction, basis: JSON.parse(l.basis_json) };
    });
    const quantity = baseline.reported_qty + Object.values(totals).reduce((a, b) => a + b, 0);
    return { quantity, reportedQty: baseline.reported_qty, asOf: baseline.as_of, reportId: baseline.report_id,
      days: Math.max(0, Math.floor((Date.parse(now(db).replace(' ', 'T')) - Date.parse(baseline.as_of.replace(' ', 'T'))) / 86400000)), totals, lines };
  }
  function detail(factoryId, materialId) {
    requireModule(); factory(factoryId); material(materialId);
    return { ...calculate(factoryId, materialId), pending: pending().filter((r) => !r.factory_id || Number(r.factory_id) === Number(factoryId)) };
  }
  function list(query = {}) {
    requireModule(); const fid = query.factoryId ? factory(query.factoryId).id : null;
    const q = text(query.q).toLowerCase();
    const rows = db.prepare(`SELECT DISTINCT r.factory_id,f.name factory_name,m.id material_id,m.material_code,m.spec,m.package,m.unit
      FROM factory_stock_report_items i JOIN factory_stock_reports r ON r.id=i.report_id JOIN external_factories f ON f.id=r.factory_id
      JOIN materials m ON m.id=i.material_id WHERE (? IS NULL OR r.factory_id=?) ORDER BY m.material_code,f.id`).all(fid, fid);
    const waiting = pending();
    return rows.filter((r) => !q || [r.material_code,r.spec,r.package].some((v) => String(v || '').toLowerCase().includes(q)))
      .map((r) => { const { lines: _lines, ...value } = calculate(r.factory_id, r.material_id); return { ...r, ...value,
        pending: waiting.some((e) => !e.factory_id || e.factory_id === r.factory_id) }; });
  }
  function pending() {
    requireModule();
    return db.prepare("SELECT * FROM factory_stock_events WHERE status='pending' ORDER BY id DESC").all();
  }
  function resolve(body, operator) {
    requireModule(); const f = factory(body.factoryId); const note = text(body.note); if (!note) fail('请填写确认说明');
    return transaction(db, () => {
      const e = db.prepare('SELECT * FROM factory_stock_events WHERE id=?').get(positiveId(body.eventId));
      if (!e || e.status !== 'pending') fail('来源不存在或已经确认');
      const lines = db.prepare('SELECT * FROM factory_stock_event_items WHERE event_id=?').all(e.id);
      if (!lines.length || (e.kind === 'return' && (!e.work_order_item_id || /不完整|缺少单板/.test(e.warning || '')))) fail('来源缺少物料或单板依据，第一版不能自动纳入，请核查原始资料');
      if (e.kind === 'return' && !body.acceptBasis) fail('请核对并确认冻结的BOM依据');
      if (e.kind === 'return' && db.prepare("SELECT 1 FROM factory_stock_events WHERE kind='return' AND work_order_item_id=? AND status='ready' AND factory_id<>?").get(e.work_order_item_id, f.id)) fail('同一单板跨厂贴回暂不能自动估算，请单独核查');
      for (const l of lines) {
        const baseline = latestReport(f.id, l.material_id);
        if (e.kind !== 'return' && baseline && e.happened_at <= baseline.as_of) {
          if (typeof body.includedInReport !== 'boolean') fail('请确认这笔到货是否已包含最近实报');
          db.prepare('INSERT INTO factory_stock_report_inclusions(report_id,event_item_id,included,operator_id,note) VALUES(?,?,?,?,?)').run(baseline.report_id, l.id, body.includedInReport ? 1 : 0, operator, note);
        }
      }
      db.prepare("UPDATE factory_stock_events SET factory_id=?,status='ready',resolved_by=?,resolved_at=?,note=? WHERE id=?").run(f.id, operator, now(db), note, e.id);
      return { id: e.id };
    });
  }
  function context(factoryId) {
    requireModule(); const f = factory(factoryId);
    const items = db.prepare(`SELECT i.id,i.work_order_id,i.name,i.plan_qty,w.order_no,w.status,w.flow_status,
      COALESCE((SELECT SUM(s.quantity) FROM work_order_shipments s WHERE s.work_order_item_id=i.id),0) returned_qty
      FROM work_order_items i JOIN work_orders w ON w.id=i.work_order_id WHERE w.smt_factory IN
      (SELECT name FROM external_factory_aliases WHERE factory_id=? AND kind='production') OR i.id IN
      (SELECT work_order_item_id FROM factory_stock_events WHERE factory_id=?) ORDER BY w.id,i.sort_no,i.id`).all(f.id, f.id);
    const inflows = db.prepare(`SELECT l.*,e.kind,e.source_key,e.happened_at,e.source_created_at,m.material_code,m.spec
      FROM factory_stock_event_items l JOIN factory_stock_events e ON e.id=l.event_id JOIN materials m ON m.id=l.material_id
      WHERE e.factory_id=? AND e.status='ready' AND e.kind<>'return' ORDER BY e.id,l.id`).all(f.id);
    return { items: items.map((i) => ({ ...i, basis: rowsForItem(db, i.id), previousIncluded: db.prepare(`SELECT c.included_production FROM factory_stock_report_coverage c JOIN factory_stock_reports r ON r.id=c.report_id
      WHERE r.factory_id=? AND c.work_order_item_id=? ORDER BY r.id DESC LIMIT 1`).get(f.id, i.id)?.included_production ?? null })), inflows,
      pending: pending().filter((e) => !e.factory_id || e.factory_id === f.id) };
  }
  function normalizeReport(body) {
    const f = factory(body.factoryId), asOf = date(body.asOf);
    if (asOf > now(db)) fail('实报截止时间不能晚于现在');
    const current = db.prepare('SELECT MAX(as_of) t FROM factory_stock_reports WHERE factory_id=?').get(f.id).t;
    if (current && asOf < current) fail('第一版不插入早于最新实报的基准，请按时间顺序确认');
    if (!Array.isArray(body.items) || !body.items.length) fail('请导入并匹配至少一条物料');
    const used = new Set();
    const items = body.items.map((r) => {
      const mid = material(r.materialId).id; if (used.has(mid)) fail('同一物料出现多行，请人工合并后确认'); used.add(mid);
      return { materialId: mid, quantity: number(r.quantity, '实报数量'), raw: r.raw || {} };
    });
    const ctx = context(f.id);
    if (ctx.pending.some((e) => e.factory_id === f.id)) fail('请先处理该工厂待确认来源');
    const coverage = {};
    for (const item of ctx.items) {
      if (body.coverage?.[item.id] === undefined) fail(`请确认 ${item.order_no} / ${item.name} 本次实报已包含的累计生产数量`);
      coverage[item.id] = number(body.coverage[item.id], '已包含累计生产数量');
    }
    const included = new Set((body.includedLineIds || []).map(positiveId));
    for (const id of included) if (!ctx.inflows.some((r) => r.id === id)) fail('包含的送厂/到货来源已变化，请重新预览');
    return { factoryId: f.id, asOf, items, coverage, included, ctx };
  }
  function preview(body) {
    requireModule(); const n = normalizeReport(body);
    const rows = n.items.map((r) => {
      const before = calculate(n.factoryId, r.materialId).quantity;
      const next = calculate(n.factoryId, r.materialId, { reported_qty: r.quantity, as_of: n.asOf }, { coverage: n.coverage, included: n.included });
      return { ...r, before, difference: before == null ? null : r.quantity - before, after: next.quantity, totals: next.totals };
    });
    // Covers relevant facts, mappings, corrections, baselines and source BOM content.
    const token = hash({ factoryId: n.factoryId, asOf: n.asOf, rows, coverage: n.coverage, included: [...n.included].sort((a,b)=>a-b), ctx: n.ctx,
      events: db.prepare('SELECT * FROM factory_stock_events ORDER BY id').all(), reports: db.prepare('SELECT * FROM factory_stock_reports ORDER BY id').all() });
    return { rows, token, pendingUnknown: n.ctx.pending.filter((e) => !e.factory_id).length };
  }
  function confirmReport(body, operator) {
    requireModule(); const key = text(body.requestKey, 100); if (!key) fail('缺少请求标识');
    return transaction(db, () => {
      const existing = db.prepare('SELECT id FROM factory_stock_reports WHERE request_key=?').get(key); if (existing) return existing;
      const p = preview(body); if (p.token !== body.previewToken) fail('来源数据或填写内容已变化，请重新查看校准预览');
      const n = normalizeReport(body);
      const report = db.prepare(`INSERT INTO factory_stock_reports(request_key,factory_id,as_of,file_name,file_sha256,original_json,note,event_watermark,created_by)
        VALUES(?,?,?,?,?,?,?,?,?) RETURNING id`).get(key, n.factoryId, n.asOf, text(body.fileName, 255), text(body.fileHash, 64), JSON.stringify(body.originalRows || []), text(body.note), db.prepare('SELECT COALESCE(MAX(id),0) n FROM factory_stock_events').get().n, operator);
      for (const r of p.rows) db.prepare('INSERT INTO factory_stock_report_items(report_id,material_id,reported_qty,before_qty,difference,previous_item_id) VALUES(?,?,?,?,?,?)')
        .run(report.id, r.materialId, r.quantity, r.before, r.difference, latestReport(n.factoryId, r.materialId)?.id || null);
      for (const i of n.ctx.items) db.prepare('INSERT INTO factory_stock_report_coverage(report_id,work_order_item_id,included_production,returned_at_confirmation,basis_json) VALUES(?,?,?,?,?)')
        .run(report.id, i.id, n.coverage[i.id], i.returned_qty, JSON.stringify(i.basis));
      for (const i of n.ctx.inflows) db.prepare('INSERT INTO factory_stock_report_inclusions(report_id,event_item_id,included,operator_id,note) VALUES(?,?,?,?,?)')
        .run(report.id, i.id, n.included.has(i.id) ? 1 : 0, operator, '实报确认');
      return report;
    });
  }
  function adjust(body, operator) {
    requireModule(); const fid = factory(body.factoryId).id, mid = material(body.materialId).id;
    if (!latestReport(fid, mid)) fail('该物料暂无实报基准，请先登记实报');
    const amount = number(body.quantity, '修正数量'); if (!amount) fail('修正数量必须大于0');
    if (!['increase','decrease'].includes(body.direction)) fail('请选择增加或减少');
    const reason = text(body.reason), note = text(body.note), key = text(body.requestKey, 100);
    if (!['损耗','报废','返工','余料退回','跨厂转料','其他'].includes(reason) || !note || !key) fail('请选择原因并填写说明');
    return transaction(db, () => {
      const sourceKey = `adjust:${key}`;
      const old = db.prepare('SELECT id FROM factory_stock_events WHERE source_key=?').get(sourceKey); if (old) return old;
      const e = db.prepare(`INSERT INTO factory_stock_events(source_key,kind,factory_id,happened_at,status,reason,note,source_json,operator_id)
        VALUES(?,'adjust',?,?,'ready',?,?,?,?) RETURNING id`).get(sourceKey, fid, now(db), reason, note, JSON.stringify(body), operator);
      db.prepare('INSERT INTO factory_stock_event_items(event_id,material_id,source_line,delta) VALUES(?,?,?,?)').run(e.id, mid, 'manual', amount * (body.direction === 'increase' ? 1 : -1));
      return e;
    });
  }
  function history(factoryId) {
    requireModule(); factory(factoryId);
    return db.prepare('SELECT r.*,u.display_name operator_name FROM factory_stock_reports r LEFT JOIN users u ON u.id=r.created_by WHERE r.factory_id=? ORDER BY r.id DESC').all(factoryId)
      .map((r) => ({ ...r, items: db.prepare('SELECT i.*,m.material_code,m.spec FROM factory_stock_report_items i JOIN materials m ON m.id=i.material_id WHERE report_id=?').all(r.id),
        production: db.prepare('SELECT * FROM factory_stock_report_coverage WHERE report_id=?').all(r.id) }));
  }
  return { meta, sync, saveFactory, saveAlias, list, detail, context, preview, confirmReport, pending, resolve, adjust, history };
}
