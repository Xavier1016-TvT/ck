import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-existing-'));
const bootstrap = new URL('../src/db/init.js', import.meta.url).href;
const connection = new URL('../src/db/index.js', import.meta.url).href;
function run(dbPath, mode) {
  return spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {bootstrapDatabase} from ${JSON.stringify(bootstrap)}; import {closeDatabase} from ${JSON.stringify(connection)}; try {bootstrapDatabase();} finally {closeDatabase();}`],
  { env: { ...process.env, DB_PATH: dbPath, DB_OPEN_EXISTING_ONLY: mode }, encoding: 'utf8' });
}
test('existing-only refuses missing files and incompatible schemas without creating or migrating', () => {
  const absent = path.join(dir, 'absent.db');
  const missing = run(absent, '1');
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /禁止创建空库/);
  assert.equal(fs.existsSync(absent), false);
  const incomplete = path.join(dir, 'incomplete.db');
  const db = new DatabaseSync(incomplete);
  db.exec('CREATE TABLE users(id INTEGER PRIMARY KEY)');
  db.close();
  const before = fs.readFileSync(incomplete);
  const result = run(incomplete, '1');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /结构不兼容/);
  assert.deepEqual(fs.readFileSync(incomplete), before);
});
test('development bootstrap remains available; existing-only leaves compatible data unchanged', () => {
  const filename = path.join(dir, '正式 数据.db');
  const setup = run(filename, '0');
  assert.equal(setup.status, 0, setup.stderr);
  const db = new DatabaseSync(filename);
  // An empty user table must remain empty: no automatic administrator creation.
  db.exec('DELETE FROM users');
  db.close();
  const before = fs.readFileSync(filename);
  const result = run(filename, '1');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(filename), before);
});
