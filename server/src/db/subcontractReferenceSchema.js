// Explicit independent migration only. Never installed from ERP bootstrap.
export const referenceTables=['subcontract_reference_events','subcontract_reference_event_lines','subcontract_reference_snapshot_coverage'];
export const referenceSchema=`
CREATE TABLE IF NOT EXISTS subcontract_reference_events (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL REFERENCES subcontract_factories(id),
 kind TEXT NOT NULL CHECK(kind IN ('order_confirm','order_cancel','shipment','shipment_adjust','legacy_convert')),
 request_key TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'building' CHECK(status IN ('building','confirmed')),
 order_id INTEGER, revision_id INTEGER, order_state_revision INTEGER,
 source_outbound_order_id INTEGER REFERENCES outbound_orders(id), legacy_run_id INTEGER UNIQUE REFERENCES subcontract_allocation_runs(id),
 previous_event_id INTEGER REFERENCES subcontract_reference_events(id),
 occurred_at TEXT NOT NULL, operator_id INTEGER NOT NULL REFERENCES users(id), reason TEXT NOT NULL DEFAULT '', source_json TEXT NOT NULL DEFAULT '{}',
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(id,factory_id),
 FOREIGN KEY(order_id,factory_id) REFERENCES subcontract_reference_orders(id,factory_id),
 FOREIGN KEY(revision_id,order_id,factory_id) REFERENCES subcontract_order_revisions(id,order_id,factory_id),
 CHECK((kind IN ('order_confirm','order_cancel','legacy_convert') AND order_id IS NOT NULL AND revision_id IS NOT NULL AND order_state_revision IS NOT NULL) OR
 (kind IN ('shipment','shipment_adjust') AND order_id IS NULL AND source_outbound_order_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS subcontract_reference_order_action ON subcontract_reference_events(order_id,order_state_revision) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS subcontract_reference_order_confirmation ON subcontract_reference_events(order_id,revision_id) WHERE kind='order_confirm';
CREATE INDEX IF NOT EXISTS subcontract_reference_events_factory ON subcontract_reference_events(factory_id,id);
CREATE TABLE IF NOT EXISTS subcontract_reference_event_lines (
 id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL, factory_id INTEGER NOT NULL, material_id INTEGER NOT NULL,
 delta_units INTEGER NOT NULL CHECK(typeof(delta_units)='integer' AND ABS(delta_units)<=9000000000000000),
 before_units INTEGER NOT NULL CHECK(typeof(before_units)='integer' AND ABS(before_units)<=9000000000000000),
 after_units INTEGER NOT NULL CHECK(typeof(after_units)='integer' AND ABS(after_units)<=9000000000000000),
 source_outbound_item_id INTEGER UNIQUE REFERENCES outbound_items(id),
 source_quantity_units INTEGER CHECK(source_quantity_units IS NULL OR (typeof(source_quantity_units)='integer' AND source_quantity_units>0 AND source_quantity_units<=9000000000000000)),
 root_line_id INTEGER REFERENCES subcontract_reference_event_lines(id),
 source_json TEXT NOT NULL, CHECK(after_units=before_units+delta_units),
 UNIQUE(event_id,source_outbound_item_id), UNIQUE(id,factory_id,material_id),
 FOREIGN KEY(event_id,factory_id) REFERENCES subcontract_reference_events(id,factory_id),
 FOREIGN KEY(material_id,factory_id) REFERENCES subcontract_materials(id,factory_id),
 CHECK(source_outbound_item_id IS NULL OR (delta_units>0 AND delta_units<=source_quantity_units AND root_line_id IS NULL))
);
CREATE INDEX IF NOT EXISTS subcontract_reference_lines_material ON subcontract_reference_event_lines(factory_id,material_id,id);
CREATE TABLE IF NOT EXISTS subcontract_reference_snapshot_coverage (
 id INTEGER PRIMARY KEY, baseline_document_id INTEGER NOT NULL, factory_id INTEGER NOT NULL, material_id INTEGER NOT NULL,
 event_line_id INTEGER NOT NULL, covered_units INTEGER NOT NULL CHECK(typeof(covered_units)='integer' AND covered_units>=0),
 reason TEXT NOT NULL CHECK(length(trim(reason))>0), operator_id INTEGER NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(baseline_document_id,event_line_id),
 FOREIGN KEY(baseline_document_id,material_id) REFERENCES subcontract_document_lines(document_id,material_id),
 FOREIGN KEY(baseline_document_id,factory_id) REFERENCES subcontract_documents(id,factory_id),
 FOREIGN KEY(event_line_id,factory_id,material_id) REFERENCES subcontract_reference_event_lines(id,factory_id,material_id)
);
CREATE TRIGGER IF NOT EXISTS subcontract_reference_coverage_guard BEFORE INSERT ON subcontract_reference_snapshot_coverage BEGIN
 SELECT CASE WHEN NEW.covered_units>(SELECT ABS(delta_units) FROM subcontract_reference_event_lines WHERE id=NEW.event_line_id)
 THEN RAISE(ABORT,'快照覆盖量超过原流水') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM subcontract_reference_snapshot_coverage c WHERE c.event_line_id=NEW.event_line_id AND c.covered_units>NEW.covered_units)
 THEN RAISE(ABORT,'已确认覆盖事实不能退回未覆盖') END;
END;
CREATE TRIGGER IF NOT EXISTS subcontract_reference_shipment_guard BEFORE INSERT ON subcontract_reference_event_lines BEGIN
 SELECT CASE WHEN (SELECT status FROM subcontract_reference_events WHERE id=NEW.event_id)!='building' THEN RAISE(ABORT,'已确认参考事件不能追加明细') END;
 SELECT CASE WHEN NEW.source_outbound_item_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM outbound_items i JOIN outbound_orders o ON o.id=i.outbound_order_id JOIN subcontract_reference_events e ON e.id=NEW.event_id
 WHERE i.id=NEW.source_outbound_item_id AND o.id=e.source_outbound_order_id AND o.status='confirmed' AND e.kind='shipment')
 THEN RAISE(ABORT,'寄料来源不属于已确认出库单') END;
 SELECT CASE WHEN NEW.root_line_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM subcontract_reference_event_lines r JOIN subcontract_reference_events e ON e.id=NEW.event_id
 WHERE r.id=NEW.root_line_id AND r.source_outbound_item_id IS NOT NULL AND r.factory_id=NEW.factory_id AND r.material_id=NEW.material_id
 AND e.kind='shipment_adjust' AND r.delta_units+COALESCE((SELECT SUM(l.delta_units) FROM subcontract_reference_event_lines l WHERE l.root_line_id=r.id),0)+NEW.delta_units BETWEEN 0 AND r.source_quantity_units)
 THEN RAISE(ABORT,'寄料累计数量超出来源或关联不一致') END;
END;
CREATE TRIGGER IF NOT EXISTS subcontract_reference_event_insert_guard BEFORE INSERT ON subcontract_reference_events BEGIN
 SELECT CASE WHEN NEW.status!='building' THEN RAISE(ABORT,'参考事件必须先预建') END;
 SELECT CASE WHEN NEW.order_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM subcontract_reference_orders o JOIN subcontract_order_revisions v ON v.id=NEW.revision_id
 WHERE o.id=NEW.order_id AND o.factory_id=NEW.factory_id AND o.status='open' AND o.revision=NEW.order_state_revision AND o.current_revision=v.revision_no)
 THEN RAISE(ABORT,'订单状态或需求版本已变化') END;
 SELECT CASE WHEN NEW.order_id IS NOT NULL AND NEW.previous_event_id IS NOT (SELECT id FROM subcontract_reference_events WHERE order_id=NEW.order_id ORDER BY id DESC LIMIT 1)
 THEN RAISE(ABORT,'订单调整必须追溯到前一事件') END;
END;
`;
export function installReference(db){db.exec(referenceSchema);for(const table of referenceTables)for(const action of ['UPDATE','DELETE']){if(table===referenceTables[0]&&action==='UPDATE')continue;db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_no_${action.toLowerCase()} BEFORE ${action} ON ${table} BEGIN SELECT RAISE(ABORT,'参考流水及覆盖历史不可改写或删除'); END;`);}
 const fields=['id','factory_id','kind','request_key','payload_hash','order_id','revision_id','order_state_revision','source_outbound_order_id','legacy_run_id','previous_event_id','occurred_at','operator_id','reason','source_json','created_at'];
 db.exec(`CREATE TRIGGER IF NOT EXISTS subcontract_reference_events_no_update BEFORE UPDATE ON subcontract_reference_events WHEN NOT(OLD.status='building' AND NEW.status='confirmed' AND ${fields.map(f=>`NEW.${f} IS OLD.${f}`).join(' AND ')}) BEGIN SELECT RAISE(ABORT,'参考流水及覆盖历史不可改写或删除'); END;`);
}
export function referenceAvailable(db){return referenceTables.every(name=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));}
