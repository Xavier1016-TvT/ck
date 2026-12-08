import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync, backup } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { applyArchiveCorrection, archiveCorrectionHistory, previewArchiveCorrection } from '../src/services/materialArchiveCorrectionService.js';
import { prepareMaterialCreation, insertMaterial, listMaterials } from '../src/services/materialService.js';
import { findMaterialByCode } from '../src/services/materialCorrectionService.js';
import { buildAliasKey, findAliasHits, previewBomMatch } from '../src/services/bomMatchService.js';
import { assertSqliteIntegrity } from '../scripts/lib/sqliteSnapshotCheck.mjs';

test('isolated archive correction: both modes, search, references, history, and rollback', async () => {
  const root = fs.mkdtempSync('outputs/archive-correction-');
  const file = path.resolve(root,'test.db');
  const source = new DatabaseSync(process.env.ARCHIVE_CORRECTION_TEST_DB, {readOnly:true});
  await backup(source,file);
  source.close();
  const migrate = () => {
    const result = spawnSync(process.execPath,['server/scripts/migrate-material-archive-correction.mjs',file],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
  };
  migrate(); migrate();
  const db = new DatabaseSync(file);
  try {
    const actor = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get().id;
    const make = (serial) => ({materialCode:'SI-D'+serial,spec:'Archive-Isolated-'+serial,category:'semiconductor',subcategory:'IC'});
    const create = (n) => insertMaterial(db,prepareMaterialCreation(make(n),db));
    const existing = create(998200), fresh = create(998201), blocked = create(998202);
    const confirm = (id, body) => applyArchiveCorrection(id,{...body,token:previewArchiveCorrection(id,body,db).token,reason:'隔离纠正验证'},actor,db);
    const activeBom = db.prepare("SELECT id FROM boms WHERE status='active' LIMIT 1").get().id;
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO bom_items(bom_id,material_id,material_code,quantity,line_no) VALUES(?,?,?,?,?)')
        .run(activeBom,blocked,make(998202).materialCode,1,999999);
      assert.ok(previewArchiveCorrection(blocked,{mode:'existing',targetId:existing},db).blockers.some(item=>item.includes('当前 BOM')));
    } finally { db.exec('ROLLBACK'); }
    const active = db.prepare('SELECT id FROM materials WHERE status=1 ORDER BY id').all();
    const historic = active.find(({id}) => db.prepare('SELECT 1 FROM outbound_items WHERE material_id=?').get(id)
      && !previewArchiveCorrection(id,{mode:'existing',targetId:existing},db).blockers.length)?.id;
    assert.ok(historic,'需要有历史且库存为零的真实物料');
    const alias = {bomSpec:'archive-alias-unique',bomName:'',bomPackage:'',bomBrand:''};
    const old = db.prepare('SELECT * FROM materials WHERE id=?').get(historic);
    db.prepare('INSERT INTO material_aliases(alias_key,bom_spec,material_id,material_code) VALUES(?,?,?,?)').run(buildAliasKey(alias),alias.bomSpec,historic,old.material_code);
    assert.ok(findAliasHits(alias,db).some(row=>row.id===historic));
    const history = () => ['inbound_orders','inbound_items','outbound_orders','outbound_items','adjust_items','outbound_batch_allocs','work_order_bom_snapshot','material_code_snapshots','stock_transactions','inventory_batches','wo_stock_locks','material_merges'].map(table => db.prepare('SELECT * FROM '+table).all());
    const baseline = history();
    confirm(historic,{mode:'existing',targetId:existing});
    assert.equal(archiveCorrectionHistory(historic,db).path[0].target_id,existing);
    assert.equal(findMaterialByCode(db,old.material_code),undefined);
    assert.equal(findAliasHits(alias,db).length,0);
    for (const q of [old.material_code,old.material_code.slice(0,-1),old.spec]) {
      assert.ok(!listMaterials({q,pageSize:200},db).list.some(row=>row.id===historic));
    }
    assert.ok(listMaterials({q:old.material_code,archive:'inactive'},db).list.some(row=>row.id===historic));
    const match = previewBomMatch({items:[{materialCode:old.material_code,quantity:1},{spec:alias.bomSpec,quantity:1},{spec:old.spec,quantity:1}]},db);
    assert.ok(match.lines.every(row=>row.selectedMaterialId!==historic && !row.candidates.some(candidate=>candidate.id===historic)));
    assert.throws(()=>db.prepare('UPDATE materials SET status=1 WHERE id=?').run(historic),/不可修改/);
    assert.throws(()=>db.prepare('INSERT INTO bom_items(bom_id,material_id,material_code,quantity) VALUES(1,?,?,1)').run(historic,old.material_code),/停用/);
    assert.throws(()=>confirm(historic,{mode:'existing',targetId:existing}),/已停用/);
    db.prepare('UPDATE inventory SET quantity=1 WHERE material_id=?').run(blocked);
    assert.throws(()=>confirm(blocked,{mode:'existing',targetId:existing}),/仍有库存/);
    assert.throws(()=>previewArchiveCorrection(fresh,{mode:'new',material:make(998200)},db),/编码已存在/);
    const body = {mode:'new',material:make(998203)};
    const preview = previewArchiveCorrection(fresh,body,db);
    assert.throws(()=>applyArchiveCorrection(fresh,{...body,reason:'故障',token:preview.token},-1,db),/FOREIGN KEY/);
    assert.equal(previewArchiveCorrection(fresh,body,db).token,preview.token);
    const result = confirm(fresh,body);
    assert.equal(archiveCorrectionHistory(fresh,db).path[0].target_id,result.targetId);
    assert.equal(db.prepare('SELECT status FROM materials WHERE id=?').get(fresh).status,0);
    assert.equal(db.prepare('SELECT count(*) n FROM material_archive_corrections').get().n,2);
    assert.deepEqual(history(),baseline);
    assertSqliteIntegrity(db);
    console.log('隔离验收数据库',file);
  } finally { db.close(); }
});
