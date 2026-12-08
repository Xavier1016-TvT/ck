import {getDb} from '../db/index.js';
import {AppError} from '../utils/AppError.js';
import {looseDraftAvailable} from '../db/looseDraftSchema.js';
import {saveRecord} from './looseMaterialService.js';

function ready() {
  const db=getDb();
  if(!looseDraftAvailable(db))throw new AppError('散料多条草稿尚未升级',409);
  return db;
}
const fail=message=>{throw new AppError(message,409);};
function fields(body) {
  const out={mode:body.mode==='free'?'free':'coded'};
  for(const key of ['name','specification','package','brand','remark']){
    out[key]=String(body[key]??'').trim();
    if(out[key].length>(key==='remark'?2000:300))fail('填写内容过长');
  }
  for(const key of ['materialId','zoneId']){
    const value=body[key];
    if(value!=null&&value!==''&&(!Number.isSafeInteger(Number(value))||Number(value)<=0))fail('无效的物料或区域');
    out[key]=value==null||value===''?null:Number(value);
  }
  return out;
}
function transact(db,fn){
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}
}
export function listDrafts(){
  const db=getDb();
  if(!looseDraftAvailable(db))return {available:false,items:[]};
  return {available:true,items:db.prepare(`SELECT d.*,u.display_name operator_name,
    m.material_code,m.material_name,m.spec material_spec,m.package material_package
    FROM loose_material_drafts d LEFT JOIN users u ON u.id=d.updated_by
    LEFT JOIN materials m ON m.id=json_extract(d.payload_json,'$.materialId')
    WHERE d.status='draft' ORDER BY d.id DESC`).all().map(r=>({...r,payload:JSON.parse(r.payload_json),payload_json:undefined}))};
}
export function saveDraft(body,operator,draftId=null){
  const db=ready(),payload=fields(body);
  return transact(db,()=>{
    if(draftId){
      const result=db.prepare("UPDATE loose_material_drafts SET payload_json=?,revision=revision+1,updated_by=?,updated_at=datetime('now','localtime') WHERE id=? AND status='draft' AND revision=? RETURNING *")
        .get(JSON.stringify(payload),operator,Number(draftId),Number(body.revision));
      if(!result)fail('草稿已变化，请重新打开');
      return result;
    }
    return db.prepare('INSERT INTO loose_material_drafts(payload_json,created_by,updated_by) VALUES(?,?,?) RETURNING *').get(JSON.stringify(payload),operator,operator);
  });
}
export function discardDraft(draftId,body,operator){
  const db=ready();
  const result=db.prepare("UPDATE loose_material_drafts SET status='discarded',revision=revision+1,updated_by=? WHERE id=? AND revision=? AND status='draft'").run(operator,Number(draftId),Number(body.revision));
  if(!result.changes)fail('草稿已变化，请刷新');
  return {id:Number(draftId)};
}
export function publishDraft(draftId,body,operator){
  const db=ready();
  // saveRecord owns the same transaction. A savepoint keeps both operations atomic.
  return transact(db,()=>{
    const draft=db.prepare('SELECT * FROM loose_material_drafts WHERE id=?').get(Number(draftId));
    if(draft?.status==='published')return {key:draft.result_key,replayed:true};
    if(!draft||draft.status!=='draft'||draft.revision!==Number(body.revision))fail('草稿已变化，请刷新');
    const p=fields(JSON.parse(draft.payload_json));
    if(!p.zoneId||!db.prepare('SELECT id FROM loose_material_zones WHERE id=?').get(p.zoneId))fail('请选择散料区域');
    let key;
    if(p.mode==='coded'){
      const row=saveRecord(p,operator,null,{inTransaction:true});
      key=String(row.id);
    }else{
      if(!p.name)fail('请填写型号或名称');
      const row=db.prepare('INSERT INTO loose_material_notes(name,specification,package,brand,zone_id,remark,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?) RETURNING *')
        .get(p.name,p.specification,p.package,p.brand,p.zoneId,p.remark,operator,operator);
      db.prepare('INSERT INTO loose_material_note_logs(note_id,after_json,operator_id) VALUES(?,?,?)').run(row.id,JSON.stringify(row),operator);
      key='free-'+row.id;
    }
    db.prepare("UPDATE loose_material_drafts SET status='published',result_key=?,revision=revision+1,updated_by=? WHERE id=?").run(key,operator,draft.id);
    return {key};
  });
}
export function listNotes(query={}){
  const db=getDb();if(!looseDraftAvailable(db))return [];
  const rows=db.prepare(`SELECT n.*,z.name zone_name,u.display_name updated_by_name,c.display_name created_by_name
    FROM loose_material_notes n JOIN loose_material_zones z ON z.id=n.zone_id
    JOIN users u ON u.id=n.updated_by JOIN users c ON c.id=n.created_by ORDER BY n.id DESC`).all();
  const q=String(query.q||'').toLowerCase();
  return rows.filter(r=>(!q||[r.name,r.specification,r.package,r.brand,r.remark].some(v=>v.toLowerCase().includes(q)))&&
    (!query.zoneId||r.zone_id===Number(query.zoneId))&&(!query.status||r.status===query.status));
}
export function editNote(noteId,body,operator){
  const db=ready();
  return transact(db,()=>{
    const before=db.prepare('SELECT * FROM loose_material_notes WHERE id=?').get(Number(noteId));
    if(!before)fail('散料记录不存在');
    if(body.updatedAt!==before.updated_at)fail('记录已变化，请刷新');
    const p=fields(body);
    const status=body.status??before.status;
    if(!['available','empty'].includes(status)||!p.name||!db.prepare('SELECT id FROM loose_material_zones WHERE id=?').get(p.zoneId))fail('请填写型号或名称并选择区域');
    const row=db.prepare("UPDATE loose_material_notes SET name=?,specification=?,package=?,brand=?,zone_id=?,remark=?,status=?,updated_by=?,updated_at=strftime('%Y-%m-%d %H:%M:%f','now','localtime') WHERE id=? RETURNING *")
      .get(p.name,p.specification,p.package,p.brand,p.zoneId,p.remark,status,operator,before.id);
    db.prepare('INSERT INTO loose_material_note_logs(note_id,before_json,after_json,operator_id) VALUES(?,?,?,?)').run(before.id,JSON.stringify(before),JSON.stringify(row),operator);
    return row;
  });
}
export function noteLogs(noteId){
  return ready().prepare('SELECT l.*,u.display_name operator_name FROM loose_material_note_logs l JOIN users u ON u.id=l.operator_id WHERE note_id=? ORDER BY id DESC LIMIT 200').all(Number(noteId));
}
