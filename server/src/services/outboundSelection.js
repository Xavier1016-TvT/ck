import { AppError } from '../utils/AppError.js';

export function selectionAvailable(db) {
  return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='outbound_item_selection'").get();
}

export function readSelection(db, item) {
  const saved = selectionAvailable(db) ? db.prepare('SELECT * FROM outbound_item_selection WHERE outbound_item_id=?').get(item.id) : null;
  return { selectionMode: saved?.mode || (item.batch_id ? 'restricted' : 'fifo'),
    selectionBrand: saved?.brand || null, selectionSupplier: saved?.supplier || null,
    selectionRemark: saved?.remark || null };
}

export function normalizeSelection(item) {
  const mode = item.selectionMode ?? 'fifo';
  if (!['fifo', 'restricted'].includes(mode)) throw new AppError('出库模式无效', 400);
  const clean = (v) => String(v ?? '').trim() || null;
  return { selectionMode: mode, selectionBrand: mode === 'restricted' ? clean(item.selectionBrand) : null,
    selectionSupplier: mode === 'restricted' ? clean(item.selectionSupplier) : null,
    selectionRemark: mode === 'restricted' ? clean(item.selectionRemark) : null };
}

export function saveSelection(db, id, item) {
  if (!selectionAvailable(db)) {
    if (item.selectionMode === 'restricted') throw new AppError('特殊指定尚未启用，请先执行出库条件结构升级脚本', 400);
    return;
  }
  db.prepare('INSERT INTO outbound_item_selection(outbound_item_id,mode,brand,supplier,remark) VALUES(?,?,?,?,?)')
    .run(id, item.selectionMode, item.selectionBrand, item.selectionSupplier, item.selectionRemark);
}

// Only selects candidates. The existing inventory FIFO allocator performs every deduction.
export function selectOutboundBatches(batches, selection, batchId) {
  if (selection.selectionMode !== 'restricted') return batches;
  const clean = (value) => String(value ?? '').trim();
  const empty = (value) => !clean(value) || clean(value) === '0';
  return batches.filter((b) =>
    (!batchId || Number(b.id) === Number(batchId)) &&
    (!selection.selectionBrand || clean(b.inboundBrand) === selection.selectionBrand) &&
    (!selection.selectionSupplier || clean(b.inboundSupplier) === selection.selectionSupplier) &&
    (!selection.selectionRemark || (selection.selectionRemark === '默认'
      ? empty(b.inboundBrand) && empty(b.inboundRemark)
      : clean(b.inboundRemark) === selection.selectionRemark)));
}
