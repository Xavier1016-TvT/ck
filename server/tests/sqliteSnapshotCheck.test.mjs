import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assertStructuredEqual,captureSqliteSnapshot,checkBackupSnapshots,structuredValue} from '../scripts/lib/sqliteSnapshotCheck.mjs';

test('different plain/null prototypes and key ordering pass, including real SQLite row records loaded from JSON',()=>{
 const db=new DatabaseSync(':memory:');try{db.exec('CREATE TABLE sample(id INTEGER PRIMARY KEY,value TEXT); INSERT INTO sample VALUES(1,\'原值\')');
 const row=db.prepare('SELECT * FROM sample').get();assert.equal(Object.getPrototypeOf(row),null);assertStructuredEqual(row,JSON.parse(JSON.stringify(row)));
 assertStructuredEqual({nested:row,count:1},{count:1,nested:{value:'原值',id:1}});
 const snap=captureSqliteSnapshot(db).state;assertStructuredEqual(snap,JSON.parse(JSON.stringify(snap)));
 }finally{db.close();}
});
test('real field, type, null/undefined, array order, value, count and digest differences all fail',()=>{
 const original={definitions:[{type:'table',name:'t',sql:'CREATE TABLE t(id INTEGER)'}],tables:{t:{count:1,hash:'abc'}}};
 const mutations=[v=>delete v.tables.t.hash,v=>v.tables.t.extra=true,v=>v.tables.t.count='1',v=>v.tables.t.count=2,v=>v.tables.t.hash='def',v=>v.definitions[0].sql='CREATE TABLE t(id TEXT)',v=>v.definitions.push({type:'table',name:'extra',sql:'CREATE TABLE extra(id)'})];
 for(const mutate of mutations){const changed=structuredClone(original);mutate(changed);assert.throws(()=>assertStructuredEqual(changed,original));}
 for(const [a,b] of [[null,undefined],[{v:undefined},{}],[{v:1},{v:'1'}],[{v:1n},{v:1}],[[1,2],[2,1]],[Buffer.from([1]),{0:1}],[0,-0]])assert.throws(()=>assertStructuredEqual(a,b));
 assertStructuredEqual(Buffer.from([1,2]),new Uint8Array([1,2]));
 assert.throws(()=>structuredValue(new Date()),/对象类型/);assert.throws(()=>structuredValue(NaN),/非有限/);const cyclic={};cyclic.self=cyclic;assert.throws(()=>structuredValue(cyclic),/循环/);
});
const fresh=()=>{const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE sample(id INTEGER PRIMARY KEY,value); INSERT INTO sample VALUES(1,1),(2,'原值');");return db;};
test('database source/backup comparisons reject changed schema, rows, values and SQLite storage classes',()=>{
 const source=fresh(),baseline=captureSqliteSnapshot(source).state;
 try{
  for(const sql of ['UPDATE sample SET value=2 WHERE id=1','UPDATE sample SET value=\'1\' WHERE id=1','INSERT INTO sample VALUES(3,1)','DELETE FROM sample WHERE id=2','ALTER TABLE sample ADD COLUMN other TEXT','CREATE TABLE extra(id INTEGER)']){
   const changed=fresh();try{changed.exec(sql);assert.throws(()=>checkBackupSnapshots(source,changed,baseline),sql);}finally{changed.close();}
  }
  const real=fresh();try{real.exec('UPDATE sample SET value=CAST(1 AS REAL) WHERE id=1');assertStructuredEqual(captureSqliteSnapshot(source).state,captureSqliteSnapshot(real).state,'legacy JSON value hash alone cannot detect SQL storage class changes');assert.throws(()=>checkBackupSnapshots(source,real,baseline),/存储类型/);}finally{real.close();}
  const same=fresh();try{assert.equal(checkBackupSnapshots(source,same,JSON.parse(JSON.stringify(baseline))).tableCount,1);}finally{same.close();}
 }finally{source.close();}
});
test('read-only CLI passes on isolated Backup API copies and exits nonzero for real mismatches',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'reference-backup-check-')),file=path.join(directory,'source.db'),saved=path.join(directory,'backup.db'),expected=path.join(directory,'expected.json');
 const db=new DatabaseSync(file);db.exec("CREATE TABLE sample(id INTEGER PRIMARY KEY,value);INSERT INTO sample VALUES(1,'原值')");fs.writeFileSync(expected,JSON.stringify({state:captureSqliteSnapshot(db).state}));await backup(db,saved);db.close();
 const script=fileURLToPath(new URL('../scripts/check-subcontract-reference-backup.mjs',import.meta.url)),args=[script,'--database',file,'--backup',saved,'--expected',expected];
 let result=spawnSync(process.execPath,args,{encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.equal(JSON.parse(result.stdout).sqliteStorageTypesChecked,true);
 const modified=new DatabaseSync(saved);modified.exec("UPDATE sample SET value='真实差异'");modified.close();result=spawnSync(process.execPath,args,{encoding:'utf8'});assert.notEqual(result.status,0);assert.match(result.stderr,/备份检查失败/);
});
