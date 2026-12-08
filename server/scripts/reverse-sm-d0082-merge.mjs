import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync, backup} from 'node:sqlite';

const production='C:/韩/仓库/server/data/inventory.db';
const originalFile='outputs/material-merge-before-2026-11-07T02-37-37.655Z-27245079-1751-4c5d-83a0-8b68c70b2553.db';
const mode=process.argv[2];
assert.ok(['--isolate','--production'].includes(mode) && process.argv.length===3);
assert.equal(fs.realpathSync(production).replaceAll('\\','/').toLowerCase(),production.toLowerCase());
const unique=label=>path.resolve('outputs',label+'-'+new Date().toISOString().replaceAll(':','-')+'-'+randomUUID()+'.db');
const read=file=>new DatabaseSync(file,{readOnly:true});
const check=db=>{
  assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map(r=>r.integrity_check),['ok']);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
};
const quote=x=>'"'+x.replaceAll('"','""')+'"';
const rows=(db,t)=>db.prepare('SELECT * FROM '+quote(t)+' ORDER BY rowid').all();
const schema=db=>db.prepare('SELECT * FROM sqlite_schema ORDER BY name').all();
const original=read(originalFile);
const tables=original.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r=>r.name);
const from=1427,to=1236;
const ids={inventory_batches:[331,619],stock_transactions:[562,582,758,1066,1069],material_aliases:[368],material_knowledge:[253]};
const expected=Object.fromEntries(tables.map(t=>[t,rows(original,t)]));
const source=expected.materials.find(r=>r.id===from);
const target=expected.materials.find(r=>r.id===to);
assert.equal(source.material_code,'SM-D0082');assert.equal(target.material_code,'SM-D0044');
const compareRows=(actual,wanted,label)=>assert.deepEqual(actual.map(r=>({...r})),wanted.map(r=>({...r})),label);
const snapshot=unique(mode==='--production'?'material-unmerge-production-before':'material-unmerge-isolated');
let file=production;
if(mode==='--isolate'){
  const src=read(production);
  try{await backup(src,snapshot);}finally{src.close();}
  file=snapshot;
}
const db=new DatabaseSync(file);
db.exec('PRAGMA foreign_keys=ON');
let transaction=false;
try{
  db.exec('BEGIN IMMEDIATE');transaction=true;
  check(db);check(original);
  const audit=db.prepare('SELECT * FROM material_merges').all();
  assert.equal(audit.length,1);
  const merge=audit[0];
  assert.deepEqual([merge.source_id,merge.target_id,merge.created_at],[from,to,'2026-11-07 10:38:53']);
  const pre=JSON.parse(merge.before_json),post=JSON.parse(merge.after_json);
  assert.deepEqual(pre.source,{...source});assert.deepEqual(pre.target,{...target});
  assert.deepEqual(pre.from.batches.map(r=>r.id),ids.inventory_batches);
  assert.deepEqual(pre.to.batches,[]);assert.deepEqual(pre.from.locks,[]);assert.deepEqual(pre.to.locks,[]);
  assert.equal(pre.from.book,0);assert.equal(pre.to.book,0);assert.equal(post.book,0);
  compareRows(post.batches,pre.from.batches.map(r=>({...r,material_id:to})),'合并审计批次');
  const blank=db.prepare('SELECT * FROM material_knowledge WHERE id=498').get();
  if(blank){
    assert.equal(blank.material_id,from);
    for(const field of ['description','datasheet_path','alternate_parts','notes','applications','pack_qty','image_path','extra_images']){
      assert.ok([null,'',...(field==='extra_images'?['[]']:[])].includes(blank[field]),'档案498非空：'+field);
    }
  }
  const movedInventory=db.prepare('SELECT * FROM inventory WHERE id=1788').get();
  assert.deepEqual({...movedInventory},{id:1788,material_id:to,quantity:0,updated_at:merge.created_at});
  const baselineSchema=schema(db);
  const originalSchema=schema(original);
  const definitions=list=>list.map(({type,name,tbl_name,sql})=>({type,name,tbl_name,sql}));
  assert.deepEqual(definitions(baselineSchema.filter(x=>originalSchema.some(y=>y.name===x.name))),definitions(originalSchema));
  const guards=baselineSchema.filter(x=>x.type==='trigger'&&(x.name==='material_merge_source_guard'||x.name.startsWith('merge_guard_')));
  assert.equal(guards.length,31);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='material_merge_reversals'").get().n,0);
  const before=Object.fromEntries(tables.map(t=>[t,rows(db,t)]));
  for(const t of tables){
    if(t==='sqlite_sequence')continue;
    let wanted=expected[t];
    if(t==='materials')wanted=wanted.map(r=>r.id===from?{...r,status:0,correction_revision:r.correction_revision+1}:r);
    if(t==='inventory')wanted=[...wanted.filter(r=>r.id!==1559),movedInventory].sort((a,b)=>a.id-b.id);
    if(ids[t])wanted=wanted.map(r=>ids[t].includes(r.id)?{...r,material_id:to,...(t==='material_aliases'?{material_code:'SM-D0044'}:{})}:r);
    if(t==='material_knowledge'&&blank)wanted=[...wanted,blank].sort((a,b)=>a.id-b.id);
    compareRows(before[t],wanted,t+' 出现未授权差异');
  }
  if(mode==='--production'){
    const src=read(production);
    try{await backup(src,snapshot);}finally{src.close();}
    const saved=read(snapshot);
    try{
      check(saved);assert.deepEqual(schema(saved),baselineSchema);
      for(const {name} of baselineSchema.filter(x=>x.type==='table'))compareRows(rows(saved,name),rows(db,name),'备份 '+name);
    }finally{saved.close();}
  }
  console.log(JSON.stringify({mode,file,snapshot,backupVerified:true,bytes:fs.statSync(snapshot).size,blankArchived:!!blank}));
  function reverse(){
    db.exec(`
      CREATE TABLE material_merge_reversals (
        source_id INTEGER PRIMARY KEY REFERENCES material_merges(source_id),
        operator_id INTEGER NOT NULL REFERENCES users(id),
        reason TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT(datetime('now','localtime'))
      );
      CREATE TRIGGER merge_reversal_no_update BEFORE UPDATE ON material_merge_reversals
        BEGIN SELECT RAISE(ABORT,'撤销审计不可修改'); END;
      CREATE TRIGGER merge_reversal_no_delete BEFORE DELETE ON material_merge_reversals
        BEGIN SELECT RAISE(ABORT,'撤销审计不可删除'); END;
      CREATE VIEW active_material_merges AS SELECT m.* FROM material_merges m
        WHERE NOT EXISTS(SELECT 1 FROM material_merge_reversals r WHERE r.source_id=m.source_id);
    `);
    for(const guard of guards){
      assert.ok(guard.sql.includes('FROM material_merges'));
      db.exec('DROP TRIGGER '+quote(guard.name));
      db.exec(guard.sql.replace('FROM material_merges','FROM active_material_merges'));
    }
    db.prepare('INSERT INTO material_merge_reversals(source_id,operator_id,reason,details_json) VALUES(?,?,?,?)')
      .run(from,merge.operator_id,'用户授权撤销错误合并 SM-D0082 → SM-D0044',JSON.stringify({snapshot,originalFile,ids,blank,removedInventory:movedInventory,restoredInventory:expected.inventory.find(r=>r.id===1559)}));
    if(blank)assert.equal(db.prepare('DELETE FROM material_knowledge WHERE id=498 AND material_id=?').run(from).changes,1);
    for(const [table,keys] of Object.entries(ids)){
      for(const id of keys){
        const originalRow=expected[table].find(r=>r.id===id);
        const update=table==='material_aliases'?'material_id=?,material_code=?':'material_id=?';
        assert.equal(db.prepare('UPDATE '+table+' SET '+update+' WHERE id=? AND material_id=?')
          .run(from,...(table==='material_aliases'?[originalRow.material_code]:[]),id,to).changes,1);
      }
    }
    assert.equal(db.prepare('DELETE FROM inventory WHERE id=1788 AND material_id=?').run(to).changes,1);
    const inv=expected.inventory.find(r=>r.id===1559);
    db.prepare('INSERT INTO inventory(id,material_id,quantity,updated_at) VALUES(?,?,?,?)').run(inv.id,inv.material_id,inv.quantity,inv.updated_at);
    assert.equal(db.prepare('UPDATE materials SET status=1 WHERE id=? AND status=0').run(from).changes,1);
  }
  function verify(){
    check(db);
    compareRows(rows(db,'material_merges'),audit,'原合并审计');
    assert.equal(db.prepare('SELECT count(*) n FROM active_material_merges').get().n,0);
    assert.equal(db.prepare('SELECT count(*) n FROM material_merge_reversals').get().n,1);
    for(const t of tables){
      const wanted=t==='sqlite_sequence'?before[t]:t==='materials'?expected[t].map(r=>r.id===from?{...r,correction_revision:r.correction_revision+2}:r):expected[t];
      compareRows(rows(db,t),wanted,'恢复后 '+t);
    }
  }
  if(mode==='--isolate'){
    db.exec('SAVEPOINT failure_test');
    assert.throws(()=>{reverse();verify();db.exec('INSERT INTO material_merge_reversals SELECT * FROM material_merge_reversals');},/UNIQUE/);
    db.exec('ROLLBACK TO failure_test; RELEASE failure_test');
    assert.deepEqual(schema(db),baselineSchema);
    for(const t of tables)compareRows(rows(db,t),before[t],'回滚 '+t);
    compareRows(rows(db,'material_merges'),audit,'回滚原审计');
    console.log('PASS: injected failure rolls back schema and data');
  }
  reverse();verify();
  db.exec('COMMIT');transaction=false;
  verify();
  console.log(JSON.stringify({committed:true,checkedOriginalTables:tables.length,historyUnchanged:true,integrity:'ok',foreignKeyViolations:0,
    audit:db.prepare('SELECT source_id,operator_id,created_at,reason FROM material_merge_reversals').get(),restored:ids}));
}finally{if(transaction)db.exec('ROLLBACK');db.close();original.close();}
