import fs from 'node:fs';import path from 'node:path';import {DatabaseSync,backup} from 'node:sqlite';
import {installMixedInboundReturnGuard} from '../src/db/subcontractDocumentLinksSchema.js';
import {captureSqliteSnapshot,assertStructuredEqual,assertSqliteIntegrity} from './lib/sqliteSnapshotCheck.mjs';
const out=fs.mkdtempSync(path.join('outputs','mixed-return-'));
const source=new DatabaseSync('C:/韩/仓库/server/data/inventory.db',{readOnly:true});
const file=path.resolve(out,'isolated.db');await backup(source,file);source.close();
const db=new DatabaseSync(file);
try{
 db.exec('BEGIN IMMEDIATE');const before=captureSqliteSnapshot(db);
 installMixedInboundReturnGuard(db);
 const after=captureSqliteSnapshot(db);assertStructuredEqual(after.typedTables,before.typedTables);
 assertStructuredEqual(after.state.definitions.filter(x=>x.name!=='subcontract_reference_document_link_guard'),before.state.definitions.filter(x=>x.name!=='subcontract_reference_document_link_guard'));
 assertSqliteIntegrity(db);db.exec('COMMIT');console.log(out);
}catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error;}finally{db.close();}
