import fs from 'node:fs';import path from 'node:path';import {DatabaseSync,backup} from 'node:sqlite';import {randomUUID} from 'node:crypto';
import {installProductionIssue,installProductionIssueResolution} from '../src/db/subcontractProductionIssueSchema.js';
import {captureSqliteSnapshot,assertSqliteIntegrity,assertStructuredEqual} from './lib/sqliteSnapshotCheck.mjs';
const file=fs.realpathSync(process.argv[2]);
if(!file.toLowerCase().startsWith((fs.realpathSync('outputs')+path.sep).toLowerCase()))throw Error('仅允许隔离副本');
const db=new DatabaseSync(file);
try{
 await backup(db,file+'.before-issue-'+randomUUID()+'.db');
 db.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON; BEGIN IMMEDIATE');
 const before=captureSqliteSnapshot(db);installProductionIssue(db);installProductionIssueResolution(db);const after=captureSqliteSnapshot(db);
 for(const [t,v] of Object.entries(before.typedTables))assertStructuredEqual(after.typedTables[t],v,t);
 for(const o of before.state.definitions)if(o.name!=='subcontract_reference_events')assertStructuredEqual(after.state.definitions.find(n=>n.name===o.name&&n.type===o.type),o);
 assertSqliteIntegrity(db);db.exec('COMMIT');console.log('生产发料隔离迁移通过',file);
}catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}finally{db.close();}
