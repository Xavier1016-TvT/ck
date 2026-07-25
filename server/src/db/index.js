import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let db = null;

export function getDb() {
  if (!db) {
    throw new Error('数据库尚未初始化，请先调用 initDatabase()');
  }
  return db;
}

export function initDatabase() {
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
}

export function closeDatabase() {
  if (db) {
    db.close();
    db = null;
  }
}
