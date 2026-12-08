export function installProductionIssue(db) {
  const table='subcontract_reference_events';
  const ddl=db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?").get(table)?.sql;
  if(!ddl?.includes("'link_reversal'"))throw Error('请先安装寄退料结构');
  if(ddl.includes("'production_issue'"))return;
  const objects=db.prepare("SELECT sql FROM sqlite_schema WHERE tbl_name=? AND type IN ('trigger','index') AND sql IS NOT NULL").all(table);
  const changed=ddl.replace("'return_link','link_reversal'","'return_link','link_reversal','production_issue'")
    .replace(" OR\n (kind='link_reversal'", " OR (kind='production_issue' AND order_id IS NULL AND source_outbound_order_id IS NULL AND source_inbound_order_id IS NULL) OR\n (kind='link_reversal'");
  if(!changed.includes("kind='production_issue'"))throw Error('不支持的参考事件结构');
  db.exec(changed.replace(/CREATE TABLE\s+"?subcontract_reference_events"?/,'CREATE TABLE subcontract_reference_events__issue'));
  db.exec(`INSERT INTO subcontract_reference_events__issue SELECT * FROM ${table};
    DROP TABLE ${table}; ALTER TABLE subcontract_reference_events__issue RENAME TO ${table};`);
  for(const object of objects)db.exec(object.sql);
  db.exec(`
    CREATE TABLE subcontract_production_issues (
      id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL REFERENCES subcontract_factories(id),
      order_no TEXT NOT NULL COLLATE NOCASE, production_qty INTEGER NOT NULL CHECK(production_qty>0),
      file_sha TEXT NOT NULL, filename TEXT NOT NULL, sheet_name TEXT NOT NULL, file_blob BLOB NOT NULL,
      operator_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT(datetime('now','localtime')),
      UNIQUE(factory_id,order_no), UNIQUE(factory_id,file_sha), UNIQUE(id,factory_id)
    );
    CREATE TABLE subcontract_production_issue_items (
      id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, factory_id INTEGER NOT NULL,
      source_row INTEGER NOT NULL, raw_json TEXT NOT NULL, erp_material_id INTEGER REFERENCES materials(id),
      material_id INTEGER, warehouse TEXT, demand_units INTEGER NOT NULL CHECK(demand_units>=0),
      issued_units INTEGER NOT NULL CHECK(issued_units>=0), lock_units INTEGER NOT NULL CHECK(lock_units>=0),
      consume_units INTEGER NOT NULL CHECK(consume_units>=0),
      FOREIGN KEY(issue_id,factory_id) REFERENCES subcontract_production_issues(id,factory_id),
      FOREIGN KEY(material_id,factory_id) REFERENCES subcontract_materials(id,factory_id),
      UNIQUE(issue_id,source_row)
    );
    CREATE INDEX subcontract_issue_items_stock ON subcontract_production_issue_items(factory_id,material_id);
  `);
  for(const name of ['subcontract_production_issues','subcontract_production_issue_items']){
    for(const action of ['UPDATE','DELETE'])db.exec(`CREATE TRIGGER ${name}_no_${action.toLowerCase()} BEFORE ${action} ON ${name}
      BEGIN SELECT RAISE(ABORT,'生产发料历史不可改写'); END`);
  }
}
export function installProductionIssueResolution(db){
 db.exec(`CREATE TABLE IF NOT EXISTS subcontract_production_issue_matches (
   item_id INTEGER PRIMARY KEY REFERENCES subcontract_production_issue_items(id),
   factory_id INTEGER NOT NULL, material_id INTEGER NOT NULL, warehouse TEXT,
   operator_id INTEGER NOT NULL REFERENCES users(id),
   created_at TEXT NOT NULL DEFAULT(datetime('now','localtime')),
   FOREIGN KEY(material_id,factory_id) REFERENCES subcontract_materials(id,factory_id)
 );
 CREATE TRIGGER IF NOT EXISTS subcontract_issue_match_no_update BEFORE UPDATE ON subcontract_production_issue_matches
 BEGIN SELECT RAISE(ABORT,'补配记录不可改写'); END;
 CREATE TRIGGER IF NOT EXISTS subcontract_issue_match_no_delete BEFORE DELETE ON subcontract_production_issue_matches
 BEGIN SELECT RAISE(ABORT,'补配记录不可删除'); END;`);
}
