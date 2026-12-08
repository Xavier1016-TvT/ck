import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {installComparison} from '../src/db/subcontractComparisonSchema.js';
import {captureSqliteSnapshot,assertStructuredEqual,assertSqliteIntegrity} from './lib/sqliteSnapshotCheck.mjs';
const file=process.env.DB_PATH;
if(!file||!path.isAbsolute(file)||!fs.statSync(file).isFile())throw Error('DB_PATH必须明确指定已有隔离数据库');
const productionFile=path.resolve('C:/韩/仓库/server/data/inventory.db');
const production=fs.realpathSync(file).toLowerCase()===(fs.existsSync(productionFile)?fs.realpathSync(productionFile):productionFile).toLowerCase();
if(production&&!process.argv.includes('--allow-production'))throw Error('生产迁移必须单独审批并显式 --allow-production；本轮禁止执行');
if(production&&process.argv.includes('--test-fail-before-commit'))throw Error('生产库禁止故障注入');
const saved=file+'.before-comparison-'+randomUUID()+'.db',reader=new DatabaseSync(file,{readOnly:true});
try{reader.exec('PRAGMA query_only=ON');await backup(reader,saved);}finally{reader.close();}
const check=new DatabaseSync(saved,{readOnly:true});let before;try{assertSqliteIntegrity(check);before=captureSqliteSnapshot(check);}finally{check.close();}
const db=new DatabaseSync(file);let active=false;
try{db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');active=true;assertStructuredEqual(captureSqliteSnapshot(db),before);
 installComparison(db);const after=captureSqliteSnapshot(db);
 for(const [name,table]of Object.entries(before.typedTables))assertStructuredEqual(after.typedTables[name],table,name);
 for(const definition of before.state.definitions)assertStructuredEqual(after.state.definitions.find(d=>d.type===definition.type&&d.name===definition.name),definition,definition.name);
 const expected=new DatabaseSync(':memory:');try{installComparison(expected);for(const object of expected.prepare('SELECT type,name,sql FROM sqlite_master').all())assertStructuredEqual(db.prepare('SELECT type,name,sql FROM sqlite_master WHERE type=? AND name=?').get(object.type,object.name),object,object.name);}finally{expected.close();}
 assertSqliteIntegrity(db);if(process.argv.includes('--test-fail-before-commit'))throw Error('隔离提交前故障注入');
 db.exec('COMMIT');active=false;console.log(JSON.stringify({success:true,backup:saved,originalTablesUnchanged:true,integrity:'ok'}));
}catch(e){if(active)db.exec('ROLLBACK');throw e;}finally{db.close();}
