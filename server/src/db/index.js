import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config/index.js';
import { createOutboundSelectionSchema } from './outboundSelectionSchema.js';
import { ensureOutboundOrderName } from './outboundOrderName.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let db = null;

export function getDb() {
  if (!db) {
    throw new Error('数据库尚未初始化，请先调用 initDatabase()');
  }
  return db;
}

export function initDatabase() {
  if (config.existingDatabaseOnly) {
    if (!fs.existsSync(config.dbPath) || !fs.statSync(config.dbPath).isFile()) {
      throw new Error(`正式数据库不存在，禁止创建空库：${config.dbPath}`);
    }
    const required = JSON.parse(fs.readFileSync(path.join(__dirname, 'required-schema.json'), 'utf8'));
    const reader = new DatabaseSync(config.dbPath, { readOnly: true });
    try {
      const missing = [];
      for (const [table, columns] of Object.entries(required)) {
        const actual = reader.prepare(`PRAGMA table_info("${table.replaceAll('"', '""')}")`).all();
        if (!actual.length) missing.push(`表 ${table}`);
        else for (const column of columns) {
          if (!actual.some((c) => c.name === column)) missing.push(`${table}.${column}`);
        }
      }
      if (missing.length) throw new Error(`数据库结构不兼容，未执行迁移。缺少：${missing.join(', ')}`);
    } finally { reader.close(); }
    // mode=rw refuses to create a database if it disappears after the check.
    const uri = pathToFileURL(config.dbPath);
    uri.searchParams.set('mode', 'rw');
    db = new DatabaseSync(uri.href);
    db.exec('PRAGMA foreign_keys = ON;');
    return db;
  }
  const dir = path.dirname(config.dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  runSchema(db);
  return db;
}

export function runSchema(database = getDb()) {
  const schemaFile = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaFile, 'utf8');
  database.exec(sql);
  createOutboundSelectionSchema(database);
  ensureOutboundOrderName(database);
}

export function closeDatabase() {
  if (db) {
    db.close();
    db = null;
  }
}
