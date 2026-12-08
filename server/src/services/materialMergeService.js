import { createHash } from 'node:crypto';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';

const history = new Set(['inbound_items','outbound_items','adjust_items','wo_stock_lock_logs',
  'work_order_factory_send_items','material_code_registry','material_code_snapshots','material_corrections']);
const movable = new Set(['inventory','inventory_batches','stock_transactions','material_aliases',
  'material_knowledge','bom_items','wo_stock_locks','products']);
const quote = name => '"' + name.replaceAll('"','""') + '"';
const activeMerges = db => db.prepare("SELECT 1 FROM sqlite_schema WHERE name='active_material_merges' AND type='view'").get()
  ? 'active_material_merges' : 'material_merges';

// Aborted production records are historical evidence, not current demand.
// Keep their original identities; any live production reference still blocks merging.
function preservedProduction(db, materialId) {
  const snapshots=db.prepare(`SELECT s.*,o.flow_status FROM work_order_bom_snapshot s
    JOIN work_orders o ON o.id=s.work_order_id WHERE s.material_id=?`).all(materialId);
  const prep=db.prepare(`SELECT i.*,o.flow_status FROM work_order_prep_items i
    JOIN work_order_prep_lists p ON p.id=i.prep_list_id JOIN work_orders o ON o.id=p.work_order_id
    WHERE i.material_id=?`).all(materialId);
  return {snapshots,prep};
}

export function mergedTargetForCode(db, code) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='material_merges'").get()) return null;
  return db.prepare(`SELECT t.* FROM ${activeMerges(db)} x
    JOIN materials s ON s.id=x.source_id JOIN materials t ON t.id=x.target_id
    WHERE s.material_code=? COLLATE NOCASE AND t.status=1`).get(code) || null;
}

export function previewMaterialMerge(sourceId, targetId, db = getDb()) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='material_merges'").get()) {
    throw new AppError('物料合并尚未升级',409);
  }
  const find = db.prepare('SELECT * FROM materials WHERE id=? OR material_code=? COLLATE NOCASE');
  const source = find.get(Number(sourceId)||0,String(sourceId));
  const target = find.get(Number(targetId)||0,String(targetId));
  if (!source || !target || source.id===target.id || source.status!==1 || target.status!==1) {
    throw new AppError('请选择两个不同且启用的物料',400);
  }
  const blockers = [], references = [];
  const preserved=preservedProduction(db,source.id);
  const productionHistory=new Set();
  if(preserved.snapshots.every(r=>r.flow_status==='aborted'))productionHistory.add('work_order_bom_snapshot');
  if(preserved.prep.every(r=>r.flow_status==='aborted'))productionHistory.add('work_order_prep_items');
  if (db.prepare(`SELECT 1 FROM ${activeMerges(db)} WHERE target_id=?`).get(source.id)) {
    blockers.push('原物料已有合并来源，需单独审核链式合并');
  }
  if (db.prepare('SELECT 1 FROM material_merges WHERE source_id=?').get(source.id)) {
    blockers.push('原物料已有合并审计，需单独审核再次合并');
  }
  for (const {name} of db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()) {
    if (name.startsWith('subcontract_') && name !== 'subcontract_comparison_mappings') continue;
    const table = quote(name);
    const fk = new Set(db.prepare('PRAGMA foreign_key_list('+table+')').all().filter(x=>x.table==='materials').map(x=>x.from));
    for (const {name:column} of db.prepare('PRAGMA table_info('+table+')').all()) {
      if (!fk.has(column) && !['material_id','stock_material_id','related_material_id','erp_material_id','erp_id','material_code'].includes(column)) continue;
      if (name==='materials' || name==='material_merges') continue;
      const key=column==='material_code'?'material_code':'id';
      const count=db.prepare('SELECT count(*) n FROM '+table+' WHERE '+quote(column)+'=?');
      const from=count.get(source[key]).n, to=count.get(target[key]).n;
      if (from || to) references.push({table:name,column,from,to});
      if (from && !history.has(name) && !movable.has(name) && !productionHistory.has(name)) blockers.push(name+'.'+column+' 尚需业务处置');
    }
  }
  for (const [items,orders,parent] of [['inbound_items','inbound_orders','inbound_order_id'],['outbound_items','outbound_orders','outbound_order_id'],['adjust_items','adjust_orders','adjust_order_id']]) {
    if (db.prepare(`SELECT 1 FROM ${items} i JOIN ${orders} o ON o.id=i.${parent} WHERE i.material_id=? AND o.status='draft' LIMIT 1`).get(source.id)) {
      blockers.push(items+' 存在未确认单据');
    }
  }
  const knowledge=db.prepare('SELECT * FROM material_knowledge WHERE material_id IN (?,?) ORDER BY id').all(source.id,target.id);
  const summary = id => {
    const batches = db.prepare('SELECT * FROM inventory_batches WHERE material_id=? ORDER BY id').all(id);
    const inventory = db.prepare('SELECT * FROM inventory WHERE material_id=?').get(id);
    const locks = db.prepare('SELECT * FROM wo_stock_locks WHERE material_id=? ORDER BY work_order_id').all(id);
    const book = inventory?.quantity ?? 0;
    if (Math.abs(book-batches.reduce((sum,b)=>sum+b.remaining_qty,0))>1e-8) blockers.push('物料 '+id+' 的账面与批次余额不一致');
    return {book,batches,frozen:batches.reduce((sum,b)=>sum+(b.frozen_qty??0),0),locks};
  };
  const data={source,target,from:summary(source.id),to:summary(target.id),references,blockers,preserved,knowledge,
    knowledgePolicy:knowledge.length===2?'保留双方知识档案及原归属，通过永久合并映射追溯':'转移原知识档案'};
  return {...data,token:createHash('sha256').update(JSON.stringify(data)).digest('hex')};
}

export function applyMaterialMerge(sourceId, body, operatorId, db = getDb()) {
  const reason=String(body.reason??'').trim();
  if (!reason) throw new AppError('请填写合并原因',400);
  db.exec('BEGIN IMMEDIATE');
  try {
    const p=previewMaterialMerge(sourceId,body.targetId,db);
    if (p.blockers.length || p.token!==body.token) throw new AppError(p.blockers.join('；')||'资料已变化，请重新预览',409);
    const from=p.source.id,to=p.target.id;
    db.prepare(`INSERT OR IGNORE INTO material_code_snapshots(source_type,source_id,material_id,code)
      SELECT 'stock_transactions',id,material_id,? FROM stock_transactions WHERE material_id=?`).run(p.source.material_code,from);
    for (const table of ['inventory_batches','stock_transactions','bom_items','material_aliases','products',...(p.knowledge.length===2?[]:['material_knowledge'])]) {
      db.prepare(`UPDATE ${table} SET material_id=? WHERE material_id=?`).run(to,from);
    }
    db.prepare('UPDATE products SET stock_material_id=? WHERE stock_material_id=?').run(to,from);
    for(const table of ['bom_items','material_aliases']) {
      db.prepare(`UPDATE ${table} SET material_id=?,material_code=? WHERE material_id=? AND (material_code=? COLLATE NOCASE OR ?='material_aliases')`).run(to,p.target.material_code,to,p.source.material_code,table);
    }
    db.prepare('UPDATE bom_items SET material_id=?,material_code=? WHERE material_id IS NULL AND material_code=? COLLATE NOCASE')
      .run(to,p.target.material_code,p.source.material_code);
    for (const lock of p.from.locks) {
      db.prepare(`INSERT INTO wo_stock_locks(work_order_id,material_id,qty) VALUES(?,?,?)
        ON CONFLICT(work_order_id,material_id) DO UPDATE SET qty=qty+excluded.qty`).run(lock.work_order_id,to,lock.qty);
    }
    db.prepare('DELETE FROM wo_stock_locks WHERE material_id=?').run(from);
    db.prepare('INSERT INTO inventory(material_id,quantity) VALUES(?,?) ON CONFLICT(material_id) DO UPDATE SET quantity=excluded.quantity,updated_at=datetime(\'now\',\'localtime\')').run(to,p.from.book+p.to.book);
    db.prepare('DELETE FROM inventory WHERE material_id=?').run(from);
    db.prepare('UPDATE materials SET status=0 WHERE id=?').run(from);
    const after={book:p.from.book+p.to.book,batches:db.prepare('SELECT * FROM inventory_batches WHERE material_id=? ORDER BY id').all(to),
      locks:db.prepare('SELECT * FROM wo_stock_locks WHERE material_id=? ORDER BY work_order_id').all(to)};
    if(Math.abs(after.batches.reduce((n,b)=>n+b.remaining_qty,0)-after.book)>1e-8 ||
      Math.abs(after.batches.reduce((n,b)=>n+(b.frozen_qty??0),0)-p.from.frozen-p.to.frozen)>1e-8) {
      throw new AppError('合并后的批次、库存或冻结量不一致',409);
    }
    if(JSON.stringify(preservedProduction(db,from))!==JSON.stringify(p.preserved))throw new AppError('历史生产记录发生变化',409);
    if(p.knowledge.length===2 && JSON.stringify(db.prepare('SELECT * FROM material_knowledge WHERE material_id IN (?,?) ORDER BY id').all(from,to))!==JSON.stringify(p.knowledge))throw new AppError('知识档案发生变化',409);
    if(db.prepare('PRAGMA foreign_key_check').all().length)throw new AppError('合并外键校验失败',409);
    db.prepare('INSERT INTO material_merges(source_id,target_id,operator_id,reason,before_json,after_json) VALUES(?,?,?,?,?,?)')
      .run(from,to,operatorId,reason,JSON.stringify(p),JSON.stringify(after));
    db.exec('COMMIT');
    return {sourceId:from,targetId:to,after};
  } catch(error) { db.exec('ROLLBACK'); throw error; }
}
