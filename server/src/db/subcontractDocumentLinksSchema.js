// Explicit upgrade only. Uses the existing reference ledger; no separate balances.
export function documentLinksAvailable(db) {
  const columns=new Set(db.prepare('PRAGMA table_info(subcontract_reference_event_lines)').all().map(c=>c.name));
  return ['linked_quantity_units','linked_outbound_item_id','linked_inbound_item_id','reversal_of_line_id'].every(c=>columns.has(c))&&db.prepare('PRAGMA table_info(subcontract_reference_events)').all().some(c=>c.name==='source_inbound_order_id')&&['subcontract_reference_document_link_guard','subcontract_reference_legacy_link_cap_guard','subcontract_reference_link_seal_guard'].every(name=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?").get(name))&&!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='subcontract_reference_link_reversal_once'").get();
}
export function installDocumentLinks(db) {
  if(documentLinksAvailable(db))return;
  for(const column of ['purchase_order_id','purchase_receipt_id'])if(!db.prepare('PRAGMA table_info(inbound_orders)').all().some(c=>c.name===column))throw Error('正式入库来源结构缺少'+column+'，停止升级，不自动补建正式表');
  const names=['subcontract_reference_events','subcontract_reference_event_lines'];
  const objects=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE tbl_name IN (?,?) AND type IN ('index','trigger') AND sql IS NOT NULL").all(...names);
  let events=db.prepare("SELECT sql FROM sqlite_master WHERE name=?").get(names[0])?.sql;
  let lines=db.prepare("SELECT sql FROM sqlite_master WHERE name=?").get(names[1])?.sql;
  if(!events?.includes("'legacy_convert'")||!lines?.includes('source_outbound_item_id'))throw Error('不支持的参考账本结构，停止升级');
  events=events.replace("'shipment_adjust','legacy_convert'","'shipment_adjust','legacy_convert','shipment_link','return_link','link_reversal'");
  events=events.replace('UNIQUE(id,factory_id),', 'source_inbound_order_id INTEGER REFERENCES inbound_orders(id), UNIQUE(id,factory_id),');
  events=events.replace("(kind IN ('shipment','shipment_adjust') AND order_id IS NULL AND source_outbound_order_id IS NOT NULL)","(kind IN ('shipment','shipment_adjust','shipment_link') AND order_id IS NULL AND source_outbound_order_id IS NOT NULL AND source_inbound_order_id IS NULL) OR\n (kind='return_link' AND order_id IS NULL AND source_inbound_order_id IS NOT NULL AND source_outbound_order_id IS NULL) OR\n (kind='link_reversal' AND order_id IS NULL AND ((source_inbound_order_id IS NULL)!=(source_outbound_order_id IS NULL)))");
  lines=lines.replace('source_json TEXT NOT NULL,',`source_json TEXT NOT NULL,
 linked_outbound_item_id INTEGER REFERENCES outbound_items(id),
 linked_inbound_item_id INTEGER REFERENCES inbound_items(id),
 linked_quantity_units INTEGER CHECK(linked_quantity_units IS NULL OR (typeof(linked_quantity_units)='integer' AND ABS(linked_quantity_units)<=9000000000000000 AND linked_quantity_units!=0)),
 reversal_of_line_id INTEGER REFERENCES subcontract_reference_event_lines(id),
 CHECK(linked_quantity_units IS NULL OR ((linked_outbound_item_id IS NULL)!=(linked_inbound_item_id IS NULL))),
 CHECK(linked_quantity_units IS NULL OR ((linked_quantity_units>0 AND reversal_of_line_id IS NULL) OR (linked_quantity_units<0 AND reversal_of_line_id IS NOT NULL))),`);
  for(const [i,sql]of [events,lines].entries()){
    const name=names[i],temporary=name+'__document_links',columns=db.prepare('PRAGMA table_info('+name+')').all().map(c=>'"'+c.name+'"').join(',');
    db.exec(sql.replace(new RegExp('CREATE TABLE(?: IF NOT EXISTS)? '+name+'\\s*\\('),'CREATE TABLE '+temporary+' ('));
    db.exec('INSERT INTO '+temporary+' ('+columns+') SELECT '+columns+' FROM '+name+'; DROP TABLE '+name+'; ALTER TABLE '+temporary+' RENAME TO '+name);
  }
  for(const o of objects){let sql=o.sql;if(o.name==='subcontract_reference_events_no_update')sql=sql.replace("NEW.source_outbound_order_id IS OLD.source_outbound_order_id","NEW.source_inbound_order_id IS OLD.source_inbound_order_id AND NEW.source_outbound_order_id IS OLD.source_outbound_order_id");db.exec(sql);}
  db.exec(`CREATE INDEX subcontract_reference_link_outbound ON subcontract_reference_event_lines(linked_outbound_item_id);
 CREATE INDEX subcontract_reference_link_inbound ON subcontract_reference_event_lines(linked_inbound_item_id);
 CREATE UNIQUE INDEX subcontract_reference_link_reversal_once ON subcontract_reference_event_lines(reversal_of_line_id) WHERE reversal_of_line_id IS NOT NULL;
 CREATE TRIGGER subcontract_reference_document_link_guard BEFORE INSERT ON subcontract_reference_event_lines WHEN NEW.linked_quantity_units IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.source_outbound_item_id IS NOT NULL OR NEW.root_line_id IS NOT NULL THEN RAISE(ABORT,'新关联不能混用旧来源字段') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM subcontract_reference_events e WHERE e.id=NEW.event_id AND e.status='building' AND e.factory_id=NEW.factory_id AND e.order_id IS NULL AND
 ((NEW.linked_outbound_item_id IS NOT NULL AND EXISTS(SELECT 1 FROM outbound_items i JOIN outbound_orders o ON o.id=i.outbound_order_id WHERE i.id=NEW.linked_outbound_item_id AND o.id=e.source_outbound_order_id AND o.status='confirmed' AND o.correction_type IS NULL AND o.outbound_type!='scrap')) OR
 (NEW.linked_inbound_item_id IS NOT NULL AND EXISTS(SELECT 1 FROM inbound_items i JOIN inbound_orders o ON o.id=i.inbound_order_id JOIN materials m ON m.id=i.material_id WHERE i.id=NEW.linked_inbound_item_id AND o.id=e.source_inbound_order_id AND o.status='confirmed' AND m.category NOT IN ('pcba','mod'))))) THEN RAISE(ABORT,'关联来源不是有效已确认原材料单据') END;
 SELECT CASE WHEN NEW.linked_quantity_units>0 AND NOT EXISTS(SELECT 1 FROM subcontract_reference_events e WHERE e.id=NEW.event_id AND ((NEW.linked_outbound_item_id IS NOT NULL AND e.kind='shipment_link' AND NEW.delta_units BETWEEN 0 AND NEW.linked_quantity_units) OR (NEW.linked_inbound_item_id IS NOT NULL AND e.kind='return_link' AND NEW.delta_units BETWEEN -NEW.linked_quantity_units AND 0))) THEN RAISE(ABORT,'关联记账方向错误') END;
 SELECT CASE WHEN NEW.linked_quantity_units<0 AND NOT EXISTS(SELECT 1 FROM subcontract_reference_event_lines r JOIN subcontract_reference_events e ON e.id=NEW.event_id WHERE r.id=NEW.reversal_of_line_id AND r.factory_id=NEW.factory_id AND r.material_id=NEW.material_id AND e.kind='link_reversal' AND (
 (r.linked_quantity_units=-NEW.linked_quantity_units AND r.linked_outbound_item_id IS NEW.linked_outbound_item_id AND r.linked_inbound_item_id IS NEW.linked_inbound_item_id AND NEW.delta_units=-r.delta_units+(CASE WHEN r.delta_units<0 THEN -1 ELSE 1 END)*COALESCE((SELECT c.covered_units FROM subcontract_reference_snapshot_coverage c JOIN subcontract_materials m ON m.last_document_id=c.baseline_document_id AND m.id=r.material_id WHERE c.event_line_id=r.id),0)) OR
 (r.linked_quantity_units IS NULL AND r.source_outbound_item_id IS NOT NULL AND NEW.linked_inbound_item_id IS NULL AND NEW.linked_outbound_item_id=r.source_outbound_item_id AND -NEW.linked_quantity_units=r.delta_units+COALESCE((SELECT SUM(x.delta_units) FROM subcontract_reference_event_lines x WHERE x.root_line_id=r.id),0) AND NEW.delta_units=-(r.delta_units+COALESCE((SELECT SUM(x.delta_units) FROM subcontract_reference_event_lines x WHERE x.root_line_id=r.id),0))+COALESCE((SELECT SUM(c.covered_units) FROM subcontract_reference_snapshot_coverage c JOIN subcontract_reference_event_lines x ON x.id=c.event_line_id JOIN subcontract_materials m ON m.id=r.material_id AND m.last_document_id=c.baseline_document_id WHERE x.id=r.id OR x.root_line_id=r.id),0)))) THEN RAISE(ABORT,'撤销必须反向追溯原关联') END;
 SELECT CASE WHEN NEW.linked_outbound_item_id IS NOT NULL AND (NEW.linked_quantity_units+COALESCE((SELECT SUM(linked_quantity_units) FROM subcontract_reference_event_lines WHERE linked_outbound_item_id=NEW.linked_outbound_item_id),0)+COALESCE((SELECT SUM(l.delta_units) FROM subcontract_reference_event_lines l LEFT JOIN subcontract_reference_event_lines r ON r.id=l.root_line_id WHERE COALESCE(l.source_outbound_item_id,r.source_outbound_item_id)=NEW.linked_outbound_item_id),0) NOT BETWEEN 0 AND (SELECT ROUND(quantity*1000000) FROM outbound_items WHERE id=NEW.linked_outbound_item_id)) THEN RAISE(ABORT,'出库明细累计关联超额或重复撤销') END;
 SELECT CASE WHEN NEW.linked_inbound_item_id IS NOT NULL AND (NEW.linked_quantity_units+COALESCE((SELECT SUM(linked_quantity_units) FROM subcontract_reference_event_lines WHERE linked_inbound_item_id=NEW.linked_inbound_item_id),0) NOT BETWEEN 0 AND (SELECT ROUND(quantity*1000000) FROM inbound_items WHERE id=NEW.linked_inbound_item_id)) THEN RAISE(ABORT,'入库明细累计关联超额或重复撤销') END;
 END;
 CREATE TRIGGER subcontract_reference_legacy_link_cap_guard BEFORE INSERT ON subcontract_reference_event_lines WHEN NEW.source_outbound_item_id IS NOT NULL OR NEW.root_line_id IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.delta_units+COALESCE((SELECT SUM(x.linked_quantity_units) FROM subcontract_reference_event_lines x WHERE x.linked_outbound_item_id=COALESCE(NEW.source_outbound_item_id,(SELECT r.source_outbound_item_id FROM subcontract_reference_event_lines r WHERE r.id=NEW.root_line_id))),0)+COALESCE((SELECT SUM(l.delta_units) FROM subcontract_reference_event_lines l LEFT JOIN subcontract_reference_event_lines r ON r.id=l.root_line_id WHERE COALESCE(l.source_outbound_item_id,r.source_outbound_item_id)=COALESCE(NEW.source_outbound_item_id,(SELECT z.source_outbound_item_id FROM subcontract_reference_event_lines z WHERE z.id=NEW.root_line_id))),0) NOT BETWEEN 0 AND (SELECT ROUND(quantity*1000000) FROM outbound_items WHERE id=COALESCE(NEW.source_outbound_item_id,(SELECT r.source_outbound_item_id FROM subcontract_reference_event_lines r WHERE r.id=NEW.root_line_id))) THEN RAISE(ABORT,'历史寄料与新关联累计超额') END;
 END;
 CREATE TRIGGER subcontract_reference_link_seal_guard BEFORE UPDATE OF status ON subcontract_reference_events WHEN NEW.status='confirmed' AND OLD.kind IN ('shipment_link','return_link','link_reversal') BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM subcontract_reference_event_lines l WHERE l.event_id=OLD.id AND l.linked_quantity_units IS NOT NULL) THEN RAISE(ABORT,'关联事件必须有明细') END;
 END;`);
}

export function installMixedInboundReturnGuard(db){
 const name='subcontract_reference_document_link_guard';
 const current=db.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name=?").get(name)?.sql;
 if(!current)throw Error('寄退料保护触发器不存在');
 const prior="AND o.correction_type IS NULL AND o.inbound_type!='purchase' AND o.purchase_order_id IS NULL AND o.purchase_receipt_id IS NULL AND m.category NOT IN ('pcba','mod') AND COALESCE(o.warehouse_remark,'') NOT LIKE '生产贴回入库 %'";
 const updated=current.replace(prior,"AND m.category NOT IN ('pcba','mod')");
 if(updated===current){
  if(current.includes("o.inbound_type!='purchase'")||!current.includes("m.category NOT IN ('pcba','mod')"))throw Error('不支持的寄退料保护定义');
  return;
 }
 db.exec('DROP TRIGGER '+name);
 db.exec(updated);
}
