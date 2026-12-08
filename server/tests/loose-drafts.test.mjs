import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {installLooseDrafts} from '../src/db/looseDraftSchema.js';
import {initDatabase,closeDatabase} from '../src/db/index.js';
import {saveDraft,listDrafts,publishDraft,discardDraft,listNotes,editNote} from '../src/services/looseDraftService.js';

test('isolated draft persistence, free material registration, replay, stale edit, rollback and company stock isolation',()=>{
  assert(process.env.DB_PATH?.includes('outputs'),'必须明确提供隔离数据库');
  const db=initDatabase();
  try{
    const user=db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get().id;
    const zone=db.prepare('SELECT id FROM loose_material_zones LIMIT 1').get()?.id ??
      Number(db.prepare('INSERT INTO loose_material_zones(name,created_by,updated_by) VALUES(?,?,?)').run('隔离试验区',user,user).lastInsertRowid);
    const frozen=db.prepare('SELECT * FROM inventory_batches ORDER BY id').all();
    const stock=db.prepare('SELECT * FROM inventory ORDER BY id').all();
    const a=saveDraft({mode:'free',name:'试验传感器',remark:'测试不合适也保留记录'},user);
    const b=saveDraft({mode:'free',name:'试验连接器',zoneId:zone},user);
    assert(listDrafts().items.some(r=>r.id===a.id));
    assert(listDrafts().items.some(r=>r.id===b.id));
    assert.throws(()=>publishDraft(a.id,{revision:a.revision},user),/区域/);
    assert.equal(db.prepare('SELECT status FROM loose_material_drafts WHERE id=?').get(a.id).status,'draft');
    const updated=saveDraft({mode:'free',name:'试验传感器',zoneId:zone,revision:a.revision},user,a.id);
    assert.throws(()=>saveDraft({mode:'free',revision:a.revision},user,a.id),/变化/);
    const result=publishDraft(a.id,{revision:updated.revision},user);
    assert.equal(publishDraft(a.id,{revision:updated.revision},user).key,result.key);
    const note=listNotes().find(r=>'free-'+r.id===result.key);
    assert(note);
    const edited=editNote(note.id,{mode:'free',name:note.name,zoneId:zone,remark:'留作试验',status:'empty',updatedAt:note.updated_at},user);
    assert.equal(edited.status,'empty');
    assert.throws(()=>editNote(note.id,{name:note.name,zoneId:zone,updatedAt:note.updated_at},user),/变化/);
    discardDraft(b.id,{revision:b.revision},user);
    assert(!listDrafts().items.some(r=>r.id===b.id));
    const material=db.prepare('SELECT id FROM materials WHERE status=1 LIMIT 1').get();
    const coded=saveDraft({mode:'coded',materialId:material.id,zoneId:zone},user);
    const existing=db.prepare('SELECT id FROM loose_material_records WHERE material_id=? AND zone_id=?').get(material.id,zone);
    if(existing){
      assert.throws(()=>publishDraft(coded.id,{revision:coded.revision},user),/已有/);
      assert.equal(db.prepare('SELECT status FROM loose_material_drafts WHERE id=?').get(coded.id).status,'draft');
    }else{
      const record=publishDraft(coded.id,{revision:coded.revision},user);
      assert(db.prepare('SELECT id FROM loose_material_records WHERE id=?').get(Number(record.key)));
      const duplicate=saveDraft({mode:'coded',materialId:material.id,zoneId:zone},user);
      assert.throws(()=>publishDraft(duplicate.id,{revision:duplicate.revision},user),/已有/);
    }
    assert.deepEqual(db.prepare('SELECT * FROM inventory ORDER BY id').all(),stock);
    assert.deepEqual(db.prepare('SELECT * FROM inventory_batches ORDER BY id').all(),frozen);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    const mem=new DatabaseSync(':memory:');
    mem.exec('BEGIN');installLooseDrafts(mem);mem.exec('ROLLBACK');
    assert.equal(mem.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='loose_material_drafts'").get().n,0);
    mem.close();
  }finally{closeDatabase();}
});
