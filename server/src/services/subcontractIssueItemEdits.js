import {AppError} from '../utils/AppError.js';

export function issueItemEdit(db,itemId,factoryId){
 const row=db.prepare(`SELECT after_json FROM subcontract_audit_logs WHERE factory_id=? AND action='production_issue_item_edit'
  AND json_extract(after_json,'$.itemId')=? ORDER BY id DESC LIMIT 1`).get(factoryId,itemId);
 return row?JSON.parse(row.after_json):{};
}
export function issueItemHasBusiness(db,itemId){
 return !!db.prepare(`SELECT 1 FROM subcontract_reference_event_lines
  WHERE json_extract(source_json,'$.issueItemId')=?
  OR EXISTS(SELECT 1 FROM json_each(source_json,'$.items') WHERE json_extract(value,'$.id')=?) LIMIT 1`).get(itemId,itemId);
}
export function requireEditableIssueItem(db,row){
 if(issueItemHasBusiness(db,row.id))throw new AppError('该行已有库存流水或关联记录，请保留历史',409);
}
export function issueDeleted(db,issueId){
 return !!db.prepare(`SELECT 1 FROM subcontract_audit_logs WHERE action='production_issue_delete'
  AND json_extract(after_json,'$.issueId')=? LIMIT 1`).get(issueId);
}
