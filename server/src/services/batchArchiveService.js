import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {getDb} from '../db/index.js';
import {archiveAvailable} from '../db/batchArchiveSchema.js';
import {AppError} from '../utils/AppError.js';
const root=path.resolve(process.env.BATCH_ARCHIVE_ROOT||fileURLToPath(new URL('../../private-batch-archives',import.meta.url)));
const types={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',pdf:'application/pdf',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',xls:'application/vnd.ms-excel',csv:'text/csv'};
export const photoCategories=['实物整体','包装标签','数量照片','其他照片'];
export const attachmentCategories=['供应商送货单','包装标签','采购随货资料','检验记录','其他资料'];
function ready(){const d=getDb();if(!archiveAvailable(d))throw new AppError('批次附件尚未独立升级',409);return d;}
function batch(d,id){const b=d.prepare('SELECT * FROM inventory_batches WHERE id=?').get(Number(id));if(!b)throw new AppError('批次不存在',404);return b;}
function transaction(d,fn){d.exec('BEGIN IMMEDIATE');try{const r=fn();d.exec('COMMIT');return r;}catch(e){d.exec('ROLLBACK');throw e;}}
function log(d,id,action,before,after,user){d.prepare('INSERT INTO batch_archive_logs(batch_id,action,before_json,after_json,operator_id) VALUES(?,?,?,?,?)').run(id,action,before?JSON.stringify(before):null,JSON.stringify(after),user);}
const selection=`SELECT b.*,m.material_code,m.material_name,m.spec,m.package,
 i.supplier_name,i.brand,i.location_remark,o.order_no,o.id inbound_order_id,
 COALESCE(a.supplier_lot,'') supplier_lot,a.production_date,COALESCE(a.revision,0) archive_revision,
 (SELECT count(*) FROM batch_archive_files f WHERE f.batch_id=b.id AND f.kind='photo' AND f.deleted=0) photo_count,
 CASE WHEN NOT EXISTS(SELECT 1 FROM batch_archive_files f WHERE f.batch_id=b.id AND f.kind='photo' AND f.deleted=0) THEN '待补照片'
 WHEN a.complete=1 THEN '已完成照片留档' ELSE '部分留档' END photo_status
 FROM inventory_batches b JOIN materials m ON m.id=b.material_id
 LEFT JOIN inbound_items i ON i.id=b.inbound_item_id LEFT JOIN inbound_orders o ON o.id=i.inbound_order_id
 LEFT JOIN batch_archive_info a ON a.batch_id=b.id`;
export function listArchives(query={}){
 const d=ready(),where=[],params=[];
 if(query.q){const q='%'+String(query.q).trim()+'%';where.push("(m.material_code LIKE ? OR m.spec LIKE ? OR b.lot_no LIKE ? OR a.supplier_lot LIKE ? OR i.supplier_name LIKE ?)");params.push(q,q,q,q,q);}
 if(query.materialId){where.push('b.material_id=?');params.push(Number(query.materialId));}
 for(const [key,op]of [['from','>='],['to','<=']])if(query[key]){where.push('b.inbound_date'+op+'?');params.push(query[key]);}
 if(query.status){where.push('photo_status=?');params.push(query.status);}
 const clause=where.length?' WHERE '+where.join(' AND '):'';
 const page=Math.max(1,Number(query.page)||1),size=20;
 return {items:d.prepare(selection+clause+' ORDER BY b.id DESC LIMIT ? OFFSET ?').all(...params,size,(page-1)*size),
 total:d.prepare('SELECT count(*) n FROM ('+selection+clause+')').get(...params).n,page};
}
export function archiveDetail(id){
 const d=ready();batch(d,id);
 return {batch:d.prepare(selection+' WHERE b.id=?').get(Number(id)),
 files:d.prepare('SELECT id,kind,category,filename,mime,size,operator_id,created_at FROM batch_archive_files WHERE batch_id=? AND deleted=0 ORDER BY id DESC').all(Number(id)),
 outbounds:d.prepare('SELECT a.*,o.order_no,o.confirmed_at FROM outbound_batch_allocs a JOIN outbound_items i ON i.id=a.outbound_item_id JOIN outbound_orders o ON o.id=i.outbound_order_id WHERE a.batch_id=? ORDER BY a.id DESC').all(Number(id)),
 transactions:d.prepare('SELECT l.*,t.txn_no,t.direction,t.ref_no,t.remark,t.created_at FROM stock_txn_batch_lines l JOIN stock_transactions t ON t.id=l.txn_id WHERE l.batch_id=? ORDER BY l.id DESC').all(Number(id)),
 logs:d.prepare('SELECT l.*,u.display_name operator_name FROM batch_archive_logs l LEFT JOIN users u ON u.id=l.operator_id WHERE l.batch_id=? ORDER BY l.id DESC').all(Number(id))};
}
export function updateArchive(id,body,user){
 const d=ready();return transaction(d,()=>{
 batch(d,id);const before=d.prepare('SELECT * FROM batch_archive_info WHERE batch_id=?').get(Number(id));
 if(Number(body.revision)!==(before?.revision||0))throw new AppError('档案已变化，请刷新',409);
 const lot=String(body.supplierLot??'').trim(),date=body.productionDate||null;
 if(lot.length>200||(date&&!/^\d{4}-\d{2}-\d{2}$/.test(date)))throw new AppError('供应商批号或生产日期格式不正确',400);
 if(body.complete&&!d.prepare("SELECT id FROM batch_archive_files WHERE batch_id=? AND kind='photo' AND deleted=0").get(Number(id)))throw new AppError('请先上传实物照片',400);
 d.prepare('INSERT INTO batch_archive_info(batch_id,supplier_lot,production_date,complete) VALUES(?,?,?,?) ON CONFLICT(batch_id) DO UPDATE SET supplier_lot=excluded.supplier_lot,production_date=excluded.production_date,complete=excluded.complete,revision=revision+1').run(Number(id),lot,date,body.complete?1:0);
 log(d,Number(id),'metadata',before,body,user);return archiveDetail(id);
 });
}
function validContent(ext,b){
 if(['jpg','jpeg'].includes(ext))return b[0]===255&&b[1]===216&&b[2]===255;
 if(ext==='png')return b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 if(ext==='webp')return b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP';
 if(ext==='pdf')return b.toString('ascii',0,5)==='%PDF-';
 if(ext==='xlsx')return b[0]===80&&b[1]===75;
 if(ext==='xls')return b.subarray(0,4).equals(Buffer.from([208,207,17,224]));
 return ext==='csv'&&!b.includes(0);
}
export function uploadArchive(id,body,user){
 const d=ready();batch(d,id);
 const files=body.files;if(!Array.isArray(files)||!files.length||files.length>10)throw new AppError('每次上传1至10个文件',400);
 const stored=[];
 try{
 const prepared=files.map(f=>{
 const name=path.basename(String(f.filename||'')).slice(0,180),ext=name.split('.').pop().toLowerCase();
 const allowed=body.kind==='photo'?['jpg','jpeg','png','webp']:Object.keys(types);
 if(!allowed.includes(ext)||!(body.kind==='photo'?photoCategories:attachmentCategories).includes(body.category))throw new AppError('文件格式或分类不支持',400);
 if(typeof f.base64!=='string'||f.base64.length>14*1024*1024||!/^[A-Za-z0-9+/]*={0,2}$/.test(f.base64))throw new AppError('文件内容无效或过大',400);
 const data=Buffer.from(f.base64,'base64');
 if(!data.length||data.length>10*1024*1024||!validContent(ext,data))throw new AppError('文件内容与扩展名不符或超过10MB',400);
 return {name,ext,data};
 });
 return transaction(d,()=>{
 let replaced;
 if(body.replaceId){replaced=d.prepare('SELECT * FROM batch_archive_files WHERE id=? AND batch_id=? AND deleted=0').get(Number(body.replaceId),Number(id));if(!replaced||prepared.length!==1||replaced.kind!==body.kind)throw new AppError('被替换文件已变化',409);}
 fs.mkdirSync(root,{recursive:true});
 for(const f of prepared){
 const filename=randomUUID()+'.'+f.ext,full=path.join(root,filename);
 fs.writeFileSync(full,f.data,{flag:'wx'});stored.push(full);
 const r=d.prepare('INSERT INTO batch_archive_files(batch_id,kind,category,filename,path,mime,size,sha256,operator_id) VALUES(?,?,?,?,?,?,?,?,?)')
 .run(Number(id),body.kind,body.category,f.name,filename,types[f.ext],f.data.length,createHash('sha256').update(f.data).digest('hex'),user);
 log(d,Number(id),body.replaceId?'replace':'upload',replaced,{fileId:Number(r.lastInsertRowid),filename:f.name},user);
 }
 if(replaced)d.prepare('UPDATE batch_archive_files SET deleted=1 WHERE id=?').run(replaced.id);
 d.prepare('UPDATE batch_archive_info SET complete=0,revision=revision+1 WHERE batch_id=?').run(Number(id));
 return archiveDetail(id);
 });
 }catch(e){for(const file of stored){try{fs.unlinkSync(file);}catch{}}throw e;}
}
export function deleteArchiveFile(id,user){
 const d=ready();return transaction(d,()=>{
 const f=d.prepare('SELECT * FROM batch_archive_files WHERE id=? AND deleted=0').get(Number(id));
 if(!f)throw new AppError('文件不存在或已删除',404);
 d.prepare('UPDATE batch_archive_files SET deleted=1 WHERE id=?').run(f.id);
 d.prepare('UPDATE batch_archive_info SET complete=0,revision=revision+1 WHERE batch_id=?').run(f.batch_id);
 log(d,f.batch_id,'delete',f,{deleted:true},user);return {id:f.id};
 });
}
export function archiveFile(id){
 const f=ready().prepare('SELECT * FROM batch_archive_files WHERE id=? AND deleted=0').get(Number(id));
 if(!f)throw new AppError('文件不存在',404);
 const full=path.resolve(root,f.path);
 if(path.dirname(full)!==root||!fs.existsSync(full))throw new AppError('附件文件缺失，请检查文件备份',404);
 return {...f,full};
}
