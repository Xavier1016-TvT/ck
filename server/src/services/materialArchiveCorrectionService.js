import { createHash } from 'node:crypto';
import { getDb } from '../db/index.js';
import { archiveCorrectionAvailable } from '../db/materialArchiveCorrectionSchema.js';
import { prepareMaterialCreation, insertMaterial } from './materialService.js';
import { AppError } from '../utils/AppError.js';

const material = (db, id) => db.prepare('SELECT * FROM materials WHERE id=?').get(Number(id));

export function archiveCorrectionHistory(id, db = getDb()) {
  const source = material(db, id);
  if (!source) throw new AppError('物料不存在', 404);
  if (!archiveCorrectionAvailable(db)) return { available: false };
  const path = db.prepare(`WITH RECURSIVE chain(id) AS (
    SELECT ? UNION SELECT c.target_id FROM material_archive_corrections c JOIN chain ON c.source_id=chain.id
  ) SELECT c.* FROM chain JOIN material_archive_corrections c ON c.source_id=chain.id ORDER BY c.created_at,c.source_id`).all(source.id);
  return { available: true, source, path };
}

export function previewArchiveCorrection(id, body, db = getDb()) {
  const context = archiveCorrectionHistory(id, db);
  if (!context.available) throw new AppError('物料档案纠正尚未安装', 409);
  const { source } = context;
  if (source.status !== 1) throw new AppError('原档案已停用或已纠正', 409);
  let target;
  if (body.mode === 'existing') {
    target = material(db, body.targetId);
    if (!target || target.status !== 1 || target.id === source.id) throw new AppError('请选择另一个启用的物料', 400);
  } else if (body.mode === 'new') {
    target = prepareMaterialCreation(body.material || {}, db);
  } else throw new AppError('请选择纠正方式', 400);
  const blockers = [];
  const has = (sql) => !!db.prepare(sql).get(source.id);
  if (has('SELECT 1 FROM inventory WHERE material_id=? AND quantity<>0') ||
      has('SELECT 1 FROM inventory_batches WHERE material_id=? AND remaining_qty<>0')) blockers.push('原档案仍有库存或冻结批次，请先独立处理库存归属');
  if (has('SELECT 1 FROM wo_stock_locks WHERE material_id=? AND qty<>0')) blockers.push('原档案仍有生产软占用');
  const documents = [
    ['inbound_items','inbound_orders','inbound_order_id',"o.status='draft'",'入库'],
    ['outbound_items','outbound_orders','outbound_order_id',"o.status='draft'",'出库'],
    ['adjust_items','adjust_orders','adjust_order_id',"o.status='draft'",'盘点或调整'],
    ['purchase_items','purchase_orders','purchase_order_id',"o.status NOT IN ('closed','cancelled','done','completed','received')",'采购'],
    ['kit_items','kit_orders','kit_order_id',"o.status='draft'",'备料'],
    ['purchase_request_items','purchase_requests','request_id',"o.status='open'",'采购申请'],
    ['purchase_receipt_items','purchase_receipts','receipt_id',"o.status='draft'",'采购收货'],
    ['work_order_bom_snapshot','work_orders','work_order_id',"o.status<>'closed' AND COALESCE(o.flow_status,'') NOT IN ('aborted','closed')",'生产'],
  ];
  for (const [items, orders, parent, condition, label] of documents) {
    if (has(`SELECT 1 FROM ${items} i JOIN ${orders} o ON o.id=i.${parent} WHERE i.material_id=? AND ${condition}`)) blockers.push(`存在未完成的${label}引用`);
  }
  if (has("SELECT 1 FROM bom_items i JOIN boms b ON b.id=i.bom_id WHERE i.material_id=? AND b.status='active'")) blockers.push('原档案仍被当前 BOM 引用，请先核对并更新 BOM');
  for (const [items, parent, key, label] of [
    ['work_order_prep_items','work_order_prep_lists','prep_list_id','备料'],
    ['work_order_factory_send_items','work_order_factory_sends','send_id','寄料'],
  ]) {
    if (has(`SELECT 1 FROM ${items} i JOIN ${parent} p ON p.id=i.${key}
      JOIN work_orders o ON o.id=p.work_order_id WHERE i.material_id=? AND o.status<>'closed' AND COALESCE(o.flow_status,'') NOT IN ('aborted','closed')`)) {
      blockers.push(`存在未完成的生产${label}引用`);
    }
  }
  if (has('SELECT 1 FROM products WHERE stock_material_id=?')) blockers.push('原档案仍被产品库存设置引用');
  const preview = { source, target, mode: body.mode, blockers };
  return { ...preview, token: createHash('sha256').update(JSON.stringify(preview)).digest('hex') };
}

export function applyArchiveCorrection(id, body, operatorId, db = getDb()) {
  const reason = String(body.reason || '').trim();
  if (!reason) throw new AppError('请填写纠正原因', 400);
  db.exec('BEGIN IMMEDIATE');
  try {
    const preview = previewArchiveCorrection(id, body, db);
    if (preview.token !== body.token || preview.blockers.length) throw new AppError(preview.blockers.join('、') || '预览已变化，请重新核对', 409);
    const targetId = preview.mode === 'new' ? insertMaterial(db, preview.target) : preview.target.id;
    db.prepare("UPDATE materials SET status=0,updated_at=datetime('now','localtime') WHERE id=?").run(preview.source.id);
    db.prepare(`INSERT INTO material_archive_corrections
      (source_id,target_id,mode,source_before,source_after,target_snapshot,reason,operator_id)
      VALUES(?,?,?,?,?,?,?,?)`).run(preview.source.id, targetId, preview.mode,
      JSON.stringify(preview.source), JSON.stringify(material(db, id)), JSON.stringify(material(db, targetId)), reason, operatorId);
    db.exec('COMMIT');
    return { sourceId: preview.source.id, targetId };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
