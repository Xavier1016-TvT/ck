// Independent installation only. Never called by ERP startup.
export const comparisonSchema=`
CREATE TABLE IF NOT EXISTS subcontract_comparison_mappings (
 id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL REFERENCES subcontract_factories(id),
 source_key TEXT NOT NULL, source_json TEXT NOT NULL,
 external_material_id INTEGER, erp_material_id INTEGER REFERENCES materials(id),
 external_fingerprint TEXT, erp_fingerprint TEXT, decision_json TEXT NOT NULL DEFAULT '{}',
 revision INTEGER NOT NULL DEFAULT 1, confirmed_by INTEGER NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 UNIQUE(factory_id,source_key),
 FOREIGN KEY(external_material_id,factory_id) REFERENCES subcontract_materials(id,factory_id),
 CHECK(external_material_id IS NOT NULL OR erp_material_id IS NOT NULL),
 CHECK((external_material_id IS NULL)=(external_fingerprint IS NULL)),
 CHECK((erp_material_id IS NULL)=(erp_fingerprint IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_subcontract_comparison_erp ON subcontract_comparison_mappings(factory_id,erp_material_id);
`;
export function comparisonAvailable(db){return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='subcontract_comparison_mappings'").get();}
export function installComparison(db){db.exec(comparisonSchema);}
