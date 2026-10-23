import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installMaterialCorrection } from '../src/db/materialCorrectionSchema.js';
import { applyCorrection, previewCorrection, findMaterialByCode, historicalCode } from '../src/services/materialCorrectionService.js';

test('latest isolated backup: category, packaging, code chain, history, reservations, concurrency and rollback', () => {
  assert.ok(process.env.MATERIAL_CORRECTION_TEST_BACKUP, '必须指定隔离备份，不默认读取正式库');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'material-correction-')), 'test.db');
  fs.copyFileSync(process.env.MATERIAL_CORRECTION_TEST_BACKUP, file);
  const db = new DatabaseSync(file); db.exec('PRAGMA foreign_keys=ON');
  const digest = () => {
    const hash = createHash('sha256');
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('materials','sqlite_sequence','material_code_registry','material_corrections','material_code_snapshots') ORDER BY name").all()) {
      hash.update(name).update(JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()));
    }
    return hash.digest('hex');
  };
  try {
    const untouched = digest();
    db.exec('BEGIN'); installMaterialCorrection(db); db.exec('COMMIT');
    const original = db.prepare("SELECT m.* FROM materials m WHERE category='semiconductor' AND subcategory='IC' AND EXISTS(SELECT 1 FROM outbound_items i WHERE i.material_id=m.id) ORDER BY id LIMIT 1").get();
    assert.ok(original);
    const id = original.id;
    const otherMaterials = db.prepare('SELECT * FROM materials WHERE id!=? ORDER BY id').all(id);
    const actor = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get().id;
    const current = () => db.prepare('SELECT * FROM materials WHERE id=?').get(id);
    const oldRows = db.prepare("SELECT * FROM material_code_snapshots WHERE material_id=? ORDER BY source_type,source_id").all(id);
    assert.ok(oldRows.some((r) => r.source_type === 'outbound_items'));
    const body = (category, subcategory, pack, materialCode = '') => ({ revision: current().correction_revision, category, subcategory, pack, materialCode, reason: '隔离测试纠正', acknowledgeSimilar: true });
    const correct = (b) => { const p = previewCorrection(id, b, db); return applyCorrection(id, { ...b, token: p.token }, actor, db); };
    const mos = correct(body('semiconductor', 'MOS', 'D'));
    assert.match(mos.materialCode, /^SM-D\d+$/);
    correct(body('semiconductor', 'MOS', 'X'));
    correct(body('passive', '电阻', null));
    correct(body('semiconductor', 'IC', 'T'));
    correct(body('semiconductor', 'IC', 'D'));
    correct(body('semiconductor', 'IC', 'X'));
    correct(body('semiconductor', 'IC', 'X', 'SI-X99999999'));
    const selfCode = current().material_code;
    assert.equal(current().id, id); assert.equal(current().package, original.package);
    assert.equal(findMaterialByCode(db, original.material_code).id, id);
    assert.equal(findMaterialByCode(db, mos.materialCode).material_code, selfCode);
    assert.equal(db.prepare('SELECT count(*) n FROM material_corrections WHERE material_id=?').get(id).n, 7);
    assert.deepEqual(db.prepare('SELECT * FROM material_code_snapshots WHERE material_id=? ORDER BY source_type,source_id').all(id), oldRows);
    assert.equal(historicalCode(db, oldRows[0].source_type, oldRows[0].source_id, selfCode), oldRows[0].code);
    assert.throws(() => db.prepare("INSERT INTO materials(material_code,material_name,category) VALUES(?,'TEST','passive')").run(original.material_code), /永久占用/);
    assert.throws(() => correct(body('semiconductor', 'IC', '管装')), /包装/);
    assert.throws(() => correct(body('semiconductor', 'MOS', 'X', selfCode)), /编码不符合/);
    const other = db.prepare("SELECT material_code FROM materials WHERE id!=? AND material_code LIKE 'SI-X%' LIMIT 1").get(id);
    if (other) assert.throws(() => correct(body('semiconductor', 'IC', 'X', other.material_code)), /永久占用/);
    assert.throws(() => db.prepare("UPDATE materials SET category='passive',subcategory='电阻' WHERE id=?").run(id), /纠正入口/);
    const stale = body('semiconductor', 'MOS', 'X'); const p = previewCorrection(id, stale, db);
    db.prepare('UPDATE materials SET remark=remark WHERE id=?').run(id);
    assert.throws(() => applyCorrection(id, { ...stale, token: p.token }, actor, db), /已被修改/);
    const rollback = body('semiconductor', 'MOS', 'X'); const preview = previewCorrection(id, rollback, db);
    const auditCount = db.prepare('SELECT count(*) n FROM material_corrections').get().n;
    db.exec("CREATE TRIGGER test_fail BEFORE UPDATE OF material_code ON materials BEGIN SELECT RAISE(ABORT,'test rollback'); END");
    assert.throws(() => applyCorrection(id, { ...rollback, token: preview.token }, actor, db), /test rollback/);
    db.exec('DROP TRIGGER test_fail');
    assert.equal(db.prepare('SELECT count(*) n FROM material_corrections').get().n, auditCount);
    assert.equal(current().material_code, selfCode);
    assert.equal(digest(), untouched, '全部原有库存、批次、BOM、采购、生产及单据表逐表一致');
    assert.deepEqual(db.prepare('SELECT * FROM materials WHERE id!=? ORDER BY id').all(id), otherMaterials, '其他物料主档不变');
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});

test('standalone migration backs up, is repeatable, refuses missing databases and rolls back conflicts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'correction-migrate-'));
  const file = path.join(dir, 'test.db');
  fs.copyFileSync(process.env.MATERIAL_CORRECTION_TEST_BACKUP, file);
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/migrate-material-correction.mjs', import.meta.url))], { env: {...process.env, DB_PATH:file}, encoding:'utf8' });
  // fileURLToPath is required for Unicode Windows paths.
  const first = run(); assert.equal(first.status, 0, first.stderr);
  const second = run(); assert.equal(second.status, 0, second.stderr);
  assert.equal(fs.readdirSync(dir).filter((name) => name.includes('.before-material-correction-') && name.endsWith('.db')).length, 2);
  const missing = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/migrate-material-correction.mjs', import.meta.url))], {env:{...process.env,DB_PATH:path.join(dir,'absent.db')},encoding:'utf8'});
  assert.notEqual(missing.status, 0); assert.equal(fs.existsSync(path.join(dir,'absent.db')), false);
  const conflictFile = path.join(dir,'conflict.db'); fs.copyFileSync(process.env.MATERIAL_CORRECTION_TEST_BACKUP,conflictFile);
  let check = new DatabaseSync(conflictFile);
  const materials = check.prepare('SELECT id,material_code FROM materials ORDER BY id LIMIT 2').all();
  check.exec("CREATE TABLE material_code_registry(code TEXT PRIMARY KEY COLLATE NOCASE, material_id INTEGER NOT NULL, created_at TEXT)");
  check.prepare('INSERT INTO material_code_registry VALUES(?,?,NULL)').run(materials[0].material_code,materials[1].id);
  check.close();
  const conflict = spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/migrate-material-correction.mjs',import.meta.url))],{env:{...process.env,DB_PATH:conflictFile},encoding:'utf8'});
  assert.notEqual(conflict.status,0); assert.match(conflict.stderr,/历史编码归属冲突/);
  check = new DatabaseSync(conflictFile);
  try {
    assert.equal(check.prepare('PRAGMA table_info(materials)').all().some((c)=>c.name==='correction_revision'),false);
    assert.equal(check.prepare("SELECT count(*) n FROM sqlite_master WHERE name='material_corrections'").get().n,0);
  } finally {check.close();}
});

test('real isolated API: authorization, aliases, stale edits, old document snapshots and new FIFO documents', async () => {
  process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'correction-api-')), 'test.db');
  fs.copyFileSync(process.env.MATERIAL_CORRECTION_TEST_BACKUP, process.env.DB_PATH);
  process.env.DB_OPEN_EXISTING_ONLY = '1';
  // The service's config was loaded by earlier imports; set only this process's isolated config explicitly.
  const {config} = await import('../src/config/index.js');
  config.dbPath = process.env.DB_PATH; config.existingDatabaseOnly = true;
  const {initDatabase,closeDatabase} = await import('../src/db/index.js');
  const {createApp} = await import('../src/app.js');
  const {signToken} = await import('../src/middleware/auth.js');
  const inbound = await import('../src/services/inboundService.js');
  const outbound = await import('../src/services/outboundService.js');
  const db = initDatabase(); db.exec('BEGIN'); installMaterialCorrection(db); db.exec('COMMIT');
  const actor = db.prepare("SELECT * FROM users WHERE role='admin' LIMIT 1").get();
  const material = db.prepare("SELECT * FROM materials WHERE category='semiconductor' AND subcategory='IC' ORDER BY id LIMIT 1").get();
  const server = await new Promise((resolve) => { const s=createApp().listen(0,'127.0.0.1',()=>resolve(s)); });
  const url = `http://127.0.0.1:${server.address().port}/api/materials/${material.id}`;
  const call = (suffix, body, role=actor.role) => fetch(url+suffix, {method:body?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:`Bearer ${signToken({...actor,role})}`},...(body?{body:JSON.stringify(body)}:{})});
  try {
    assert.equal((await call('/correction',null,'viewer')).status,403);
    assert.equal((await fetch(url+'/correction')).status,401);
    const old = inbound.confirmInbound(inbound.createInbound({inboundType:'other',items:[{materialId:material.id,quantity:10}]}).id);
    const draft = outbound.createOutbound({outboundType:'other',items:[{materialId:material.id,quantity:1}]});
    const data = {category:'semiconductor',subcategory:'MOS',pack:'D',materialCode:'',revision:material.correction_revision,reason:'接口验收',acknowledgeSimilar:true};
    const preview = (await (await call('/correction-preview',data)).json()).data;
    assert.ok(preview.token);
    assert.equal((await call('/correction',{...data,token:preview.token})).status,200);
    assert.equal((await call('/correction',{...data,token:preview.token})).status,409);
    const oldView = inbound.getInbound(old.id).items[0];
    assert.equal(oldView.materialCode,material.material_code); assert.equal(oldView.currentMaterialCode,preview.after.material_code);
    const confirmed = outbound.confirmOutbound(draft.id);
    assert.equal(confirmed.items[0].materialCode,preview.after.material_code);
    const fresh = inbound.createInbound({inboundType:'other',items:[{materialId:material.id,quantity:2}]});
    assert.equal(fresh.items[0].materialCode,preview.after.material_code);
    const {listMaterials,updateMaterial,getMaterialById} = await import('../src/services/materialService.js');
    assert.ok(listMaterials({q:material.material_code}).list.some((m)=>m.id===material.id));
    const stale = await fetch(url,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${signToken(actor)}`},body:JSON.stringify({correctionRevision:material.correction_revision,remark:'stale'})});
    assert.equal(stale.status,409);
    const current = getMaterialById(material.id);
    updateMaterial(material.id,{correctionRevision:current.correctionRevision,remark:'ordinary edit after correction',forceConfirm:true});
    assert.equal(getMaterialById(material.id).materialCode,preview.after.material_code);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  } finally { await new Promise((resolve)=>server.close(resolve)); closeDatabase(); }
});
