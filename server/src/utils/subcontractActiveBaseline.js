import {isDualWarehouseFactory,warehouseOf} from '../../../web/src/utils/subcontractWarehouses.js';
export function activeBaselineMaterials(db, rows) {
  const omitted = db.prepare(`SELECT 1 FROM subcontract_document_lines
    WHERE document_id=? AND material_id=? AND json_extract(raw_json,'$.omitted')=1`);
  return rows.filter(row => row.last_document_id == null || !omitted.get(row.last_document_id, row.id));
}

export function customerBaselineMaterials(db, factoryId, rows) {
  const factory = db.prepare('SELECT name FROM subcontract_factories WHERE id=?').get(factoryId);
  return isDualWarehouseFactory(factory?.name) ? rows.filter(row => warehouseOf(row)==='customer') : rows;
}
