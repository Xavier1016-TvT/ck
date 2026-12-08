import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import {looseDraftAvailable} from '../db/looseDraftSchema.js';

function tx(fn, inTransaction=false) {
  if(inTransaction)return fn(getDb());
  const db = getDb(); db.exec('BEGIN IMMEDIATE');
  try { const result = fn(db); db.exec('COMMIT'); return result; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}
function text(value, max) {
  const result = String(value ?? '').trim();
  if (result.length > max) throw new AppError(`内容不能超过 ${max} 字`, 400);
  return result;
}
function id(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new AppError('无效的记录编号', 400);
  return n;
}
function zone(db, value) {
  const row = db.prepare('SELECT * FROM loose_material_zones WHERE id=?').get(id(value));
  if (!row) throw new AppError('散料区域不存在', 400);
  return row;
}
function log(db, action, before, after, operator, recordId = null, zoneId = null) {
  db.prepare('INSERT INTO loose_material_logs(record_id,zone_id,action,before_json,after_json,operator_id) VALUES(?,?,?,?,?,?)')
    .run(recordId, zoneId, action, before === null ? null : JSON.stringify(before), JSON.stringify(after), operator);
}
export function zones() { return getDb().prepare('SELECT * FROM loose_material_zones ORDER BY name,id').all(); }
export function saveZone(body, operator, zoneId = null) {
  return tx((db) => {
    const name = text(body.name, 80);
    if (!name) throw new AppError('请填写区域名称', 400);
    const before = zoneId ? zone(db, zoneId) : null;
    if (db.prepare('SELECT id FROM loose_material_zones WHERE name=? AND id<>?').get(name, before?.id || 0)) throw new AppError('区域名称已存在', 409);
    if (!before) return db.prepare('INSERT INTO loose_material_zones(name,created_by,updated_by) VALUES(?,?,?) RETURNING *').get(name, operator, operator);
    if (before.name === name) return before;
    const after = db.prepare("UPDATE loose_material_zones SET name=?,updated_by=?,updated_at=datetime('now','localtime') WHERE id=? RETURNING *").get(name, operator, before.id);
    log(db, 'rename_zone', { name: before.name }, { name }, operator, null, before.id);
    return after;
  });
}
const select = `SELECT r.*,m.material_code,m.spec,m.package,m.manufacturer AS brand,m.status AS material_status,z.name AS zone_name,
 c.display_name AS created_by_name,u.display_name AS updated_by_name
 FROM loose_material_records r JOIN materials m ON m.id=r.material_id JOIN loose_material_zones z ON z.id=r.zone_id
 JOIN users c ON c.id=r.created_by JOIN users u ON u.id=r.updated_by`;
export function list(query = {}) {
  if(looseDraftAvailable(getDb()))return listCombined(query);
  const where = [], params = [];
  if (query.q?.trim()) {
    const q = '%' + query.q.trim().replace(/[\\%_]/g, '\\$&') + '%';
    where.push("(m.material_code LIKE ? ESCAPE '\\' OR m.spec LIKE ? ESCAPE '\\' OR m.package LIKE ? ESCAPE '\\' OR m.manufacturer LIKE ? ESCAPE '\\')");
    params.push(q, q, q, q);
  }
  if (query.zoneId) { where.push('r.zone_id=?'); params.push(id(query.zoneId)); }
  if (query.materialId) { where.push('r.material_id=?'); params.push(id(query.materialId)); }
  if (query.status) {
    if (!['available','empty'].includes(query.status)) throw new AppError('状态无效', 400);
    where.push('r.status=?'); params.push(query.status);
  }
  const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.pageSize) || 30)));
  const db = getDb();
  const total = db.prepare('SELECT COUNT(*) n FROM (' + select + clause + ')').get(...params).n;
  return { total, page, pageSize, items: db.prepare(select + clause + " ORDER BY CASE r.status WHEN 'available' THEN 0 ELSE 1 END,r.updated_at DESC,r.id DESC LIMIT ? OFFSET ?").all(...params, pageSize, (page-1)*pageSize) };
}
function listCombined(query){
  const db=getDb(),where=[],params=[];
  const source=`SELECT r.id,'coded' record_kind,r.material_id,r.zone_id,r.remark,r.status,r.created_at,r.updated_at,
    m.material_code,m.spec,m.package,m.manufacturer brand,m.material_name name,'' specification,z.name zone_name,
    c.display_name created_by_name,u.display_name updated_by_name
    FROM loose_material_records r JOIN materials m ON m.id=r.material_id JOIN loose_material_zones z ON z.id=r.zone_id
    JOIN users c ON c.id=r.created_by JOIN users u ON u.id=r.updated_by
    UNION ALL
    SELECT n.id,'free',NULL,n.zone_id,n.remark,n.status,n.created_at,n.updated_at,
    NULL,n.name,n.package,n.brand,n.name,n.specification,z.name,c.display_name,u.display_name
    FROM loose_material_notes n JOIN loose_material_zones z ON z.id=n.zone_id
    JOIN users c ON c.id=n.created_by JOIN users u ON u.id=n.updated_by`;
  if(query.q?.trim()){
    const q='%'+query.q.trim().replace(/[\\%_]/g,'\\$&')+'%';
    where.push("("+['material_code','spec','package','brand','name','specification','remark'].map(k=>k+" LIKE ? ESCAPE '\\'").join(' OR ')+")");
    params.push(...Array(7).fill(q));
  }
  if(query.zoneId){where.push('zone_id=?');params.push(id(query.zoneId));}
  if(query.materialId){where.push('material_id=?');params.push(id(query.materialId));}
  if(query.status){
    if(!['available','empty'].includes(query.status))throw new AppError('状态无效',400);
    where.push('status=?');params.push(query.status);
  }
  const clause=where.length?' WHERE '+where.join(' AND '):'';
  const page=Math.max(1,Math.floor(Number(query.page)||1)),pageSize=Math.min(100,Math.max(1,Math.floor(Number(query.pageSize)||30)));
  const base=' FROM ('+source+') combined'+clause;
  const total=db.prepare('SELECT COUNT(*) n'+base).get(...params).n;
  const items=db.prepare('SELECT *'+base+" ORDER BY CASE status WHEN 'available' THEN 0 ELSE 1 END,updated_at DESC,record_kind,id DESC LIMIT ? OFFSET ?")
    .all(...params,pageSize,(page-1)*pageSize).map(r=>({...r,row_key:r.record_kind+'-'+r.id}));
  return {total,page,pageSize,items};
}
export function saveRecord(body, operator, recordId = null, {inTransaction=false}={}) {
  return tx((db) => {
    const before = recordId ? db.prepare('SELECT * FROM loose_material_records WHERE id=?').get(id(recordId)) : null;
    if (recordId && !before) throw new AppError('散料登记不存在', 404);
    const materialId = before?.material_id || id(body.materialId);
    if (body.materialId !== undefined && before && Number(body.materialId) !== materialId) throw new AppError('不能更换登记物料', 400);
    const material = db.prepare('SELECT status FROM materials WHERE id=?').get(materialId);
    if (!material || (!before && material.status !== 1)) throw new AppError('物料不存在或已停用', 400);
    const zoneId = zone(db, body.zoneId ?? before?.zone_id).id;
    const remark = text(body.remark ?? before?.remark, 2000);
    const status = body.status ?? before?.status ?? 'available';
    if (!['available','empty'].includes(status)) throw new AppError('状态无效', 400);
    const duplicate = db.prepare('SELECT status FROM loose_material_records WHERE material_id=? AND zone_id=? AND id<>?').get(materialId,zoneId,before?.id || 0);
    if (duplicate) throw new AppError(duplicate.status === 'empty' ? '该区域已有已无登记，请恢复原记录' : '该物料在此区域已有登记', 409);
    if (!before) {
      const row = db.prepare('INSERT INTO loose_material_records(material_id,zone_id,remark,status,created_by,updated_by) VALUES(?,?,?,?,?,?) RETURNING *').get(materialId,zoneId,remark,status,operator,operator);
      log(db,'create',null,{ materialId, zoneId, zoneName:zone(db,zoneId).name, remark, status },operator,row.id,zoneId); return row;
    }
    if (before.zone_id===zoneId && before.remark===remark && before.status===status) return before;
    const row = db.prepare("UPDATE loose_material_records SET zone_id=?,remark=?,status=?,updated_by=?,updated_at=datetime('now','localtime') WHERE id=? RETURNING *").get(zoneId,remark,status,operator,before.id);
    if (before.zone_id!==zoneId) log(db,'move',{zoneId:before.zone_id,zoneName:zone(db,before.zone_id).name},{zoneId,zoneName:zone(db,zoneId).name},operator,row.id,zoneId);
    if (before.remark!==remark) log(db,'remark',{remark:before.remark},{remark},operator,row.id,zoneId);
    if (before.status!==status) log(db,status==='empty'?'empty':'restore',{status:before.status},{status},operator,row.id,zoneId);
    return row;
  },inTransaction);
}
export function logs(query = {}) {
  const params = [], where = [];
  if (query.recordId) { where.push('l.record_id=?'); params.push(id(query.recordId)); }
  if (query.zoneId) { where.push('l.zone_id=?'); params.push(id(query.zoneId)); }
  return getDb().prepare(`SELECT l.*,u.display_name AS operator_name FROM loose_material_logs l JOIN users u ON u.id=l.operator_id ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY l.id DESC LIMIT 200`).all(...params);
}
export function summary(materialId) {
  const rows = getDb().prepare("SELECT z.id,z.name FROM loose_material_records r JOIN loose_material_zones z ON z.id=r.zone_id WHERE r.material_id=? AND r.status='available' ORDER BY z.name,z.id").all(id(materialId));
  return { hasAvailable: rows.length>0, zones: rows };
}
