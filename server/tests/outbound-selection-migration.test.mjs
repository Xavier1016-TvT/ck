import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

test('explicit upgrade backs up, preserves original data, refuses missing and incompatible databases', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'outbound-migration-'));
  const filename = path.join(dir, '正式 测试.db');
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/migrate-outbound-selection.mjs', import.meta.url))],
    { env: { ...process.env, DB_PATH: filename }, encoding: 'utf8' });
  assert.notEqual(run().status, 0);
  assert.equal(fs.existsSync(filename), false);
  let db = new DatabaseSync(filename);
  db.exec('CREATE TABLE outbound_items(id INTEGER PRIMARY KEY); INSERT INTO outbound_items VALUES(1); CREATE TABLE inventory(material_id INTEGER PRIMARY KEY,quantity REAL); INSERT INTO inventory VALUES(1,5000)');
  db.close();
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const backups = fs.readdirSync(dir).filter((name) => name.includes('.before-outbound-selection-'));
  assert.equal(backups.length, 1);
  const backup = new DatabaseSync(path.join(dir, backups[0]), { readOnly: true });
  assert.equal(backup.prepare("SELECT name FROM sqlite_master WHERE name='outbound_item_selection'").get(), undefined);
  assert.equal(backup.prepare('SELECT quantity FROM inventory').get().quantity, 5000);
  backup.close();
  db = new DatabaseSync(filename);
  assert.equal(db.prepare('SELECT quantity FROM inventory').get().quantity, 5000);
  assert.equal(db.prepare('SELECT count(*) AS n FROM outbound_item_selection').get().n, 0);
  db.exec('DROP TABLE outbound_item_selection; CREATE TABLE outbound_item_selection(wrong TEXT)');
  db.close();
  assert.notEqual(run().status, 0);
  db = new DatabaseSync(filename, { readOnly: true });
  assert.equal(db.prepare('PRAGMA table_info(outbound_item_selection)').all()[0].name, 'wrong');
  assert.equal(db.prepare('SELECT quantity FROM inventory').get().quantity, 5000);
  db.close();
});
