import { createLooseMaterialsSchema } from './looseMaterialsSchema.js';
import path from 'path';
import { pathToFileURL } from 'url';
import bcrypt from 'bcryptjs';
import { config } from '../config/index.js';
import { initDatabase, getDb, closeDatabase } from './index.js';

/**
 * 初始化数据库结构，并确保存在默认管理员账号
 */
export function seedAdminUser() {
  const database = getDb();
  const existing = database
    .prepare('SELECT id FROM users WHERE username = ?')
    .get(config.adminUsername);

  if (existing) {
    console.log(`[db] 管理员已存在: ${config.adminUsername}`);
    return;
  }

  const passwordHash = bcrypt.hashSync(config.adminPassword, 10);
  database
    .prepare(
      `INSERT INTO users (username, password_hash, display_name, role, status)
       VALUES (?, ?, ?, 'admin', 1)`
    )
    .run(config.adminUsername, passwordHash, '系统管理员');

  console.log(`[db] 已创建管理员: ${config.adminUsername} / ${config.adminPassword}`);
}

export function bootstrapDatabase() {
  initDatabase();
  if (config.existingDatabaseOnly) {
    console.log(`[db] 仅打开现有数据库（不建表、不迁移、不初始化账号）: ${config.dbPath}`);
    return;
  }
  migrateSchema();
  createLooseMaterialsSchema(getDb());
  seedAdminUser();
  console.log(`[db] 数据库就绪: ${config.dbPath}`);
}

function tableExists(db, name) {
  return !!db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(name);
}

/** 兼容已有库：补齐新增列 / 批次表 / 期初批次 */
function migrateSchema() {
  const db = getDb();
  const materialCols = db.prepare(`PRAGMA table_info(materials)`).all().map((c) => c.name);
  if (!materialCols.includes('package')) {
    db.exec(`ALTER TABLE materials ADD COLUMN package TEXT`);
    console.log('[db] 已迁移: materials.package');
  }
  if (!materialCols.includes('func_type')) {
    db.exec(`ALTER TABLE materials ADD COLUMN func_type TEXT`);
    console.log('[db] 已迁移: materials.func_type');
  }

  // 物料知识卡扩展：包装容量、图片
  if (tableExists(db, 'material_knowledge')) {
    const knCols = db.prepare(`PRAGMA table_info(material_knowledge)`).all().map((c) => c.name);
    if (!knCols.includes('pack_qty')) {
      db.exec(`ALTER TABLE material_knowledge ADD COLUMN pack_qty TEXT`);
      console.log('[db] 已迁移: material_knowledge.pack_qty');
    }
    if (!knCols.includes('image_path')) {
      db.exec(`ALTER TABLE material_knowledge ADD COLUMN image_path TEXT`);
      console.log('[db] 已迁移: material_knowledge.image_path');
    }
    if (!knCols.includes('extra_images')) {
      db.exec(`ALTER TABLE material_knowledge ADD COLUMN extra_images TEXT`);
      console.log('[db] 已迁移: material_knowledge.extra_images');
    }
  }

  if (tableExists(db, 'product_knowledge')) {
    const pkCols = db.prepare(`PRAGMA table_info(product_knowledge)`).all().map((c) => c.name);
    if (!pkCols.includes('extra_images')) {
      db.exec(`ALTER TABLE product_knowledge ADD COLUMN extra_images TEXT`);
      console.log('[db] 已迁移: product_knowledge.extra_images');
    }
  }

  if (!tableExists(db, 'material_confusion_relations')) {
    db.exec(`
CREATE TABLE material_confusion_relations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL,
  related_material_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'confused' CHECK (status IN ('confused', 'ignored')),
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CHECK (material_id < related_material_id),
  UNIQUE (material_id, related_material_id)
);
CREATE INDEX IF NOT EXISTS idx_confusion_related ON material_confusion_relations(related_material_id);
    `);
    console.log('[db] 已迁移: material_confusion_relations');
  }

  const inboundItemCols = db.prepare(`PRAGMA table_info(inbound_items)`).all().map((c) => c.name);
  if (!inboundItemCols.includes('supplier_name')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN supplier_name TEXT`);
    console.log('[db] 已迁移: inbound_items.supplier_name');
  }
  if (!inboundItemCols.includes('brand')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN brand TEXT`);
    console.log('[db] 已迁移: inbound_items.brand');
  }
  if (!inboundItemCols.includes('express_no')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN express_no TEXT`);
    console.log('[db] 已迁移: inbound_items.express_no');
  }
  if (!inboundItemCols.includes('location_remark')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN location_remark TEXT`);
    console.log('[db] 已迁移: inbound_items.location_remark');
  }
  if (!inboundItemCols.includes('ref_inbound_item_id')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN ref_inbound_item_id INTEGER`);
    console.log('[db] 已迁移: inbound_items.ref_inbound_item_id');
  }
  if (!inboundItemCols.includes('ref_outbound_item_id')) {
    db.exec(`ALTER TABLE inbound_items ADD COLUMN ref_outbound_item_id INTEGER`);
    console.log('[db] 已迁移: inbound_items.ref_outbound_item_id');
  }

  const inboundOrderCols = db.prepare(`PRAGMA table_info(inbound_orders)`).all().map((c) => c.name);
  if (!inboundOrderCols.includes('ref_inbound_order_id')) {
    db.exec(`ALTER TABLE inbound_orders ADD COLUMN ref_inbound_order_id INTEGER`);
    console.log('[db] 已迁移: inbound_orders.ref_inbound_order_id');
  }
  if (!inboundOrderCols.includes('correction_type')) {
    db.exec(`ALTER TABLE inbound_orders ADD COLUMN correction_type TEXT`);
    console.log('[db] 已迁移: inbound_orders.correction_type');
  }
  if (!inboundOrderCols.includes('ref_outbound_order_id')) {
    db.exec(`ALTER TABLE inbound_orders ADD COLUMN ref_outbound_order_id INTEGER`);
    console.log('[db] 已迁移: inbound_orders.ref_outbound_order_id');
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_inbound_ref ON inbound_orders(ref_inbound_order_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_inbound_ref_out ON inbound_orders(ref_outbound_order_id)`);

  if (tableExists(db, 'adjust_items')) {
    const adjustItemCols = db.prepare(`PRAGMA table_info(adjust_items)`).all().map((c) => c.name);
    if (!adjustItemCols.includes('location_remark')) {
      db.exec(`ALTER TABLE adjust_items ADD COLUMN location_remark TEXT`);
      console.log('[db] 已迁移: adjust_items.location_remark');
    }
  }

  db.exec(`
    UPDATE inbound_items
    SET supplier_name = (
      SELECT o.supplier_name FROM inbound_orders o WHERE o.id = inbound_items.inbound_order_id
    )
    WHERE IFNULL(supplier_name, '') = ''
      AND EXISTS (
        SELECT 1 FROM inbound_orders o
        WHERE o.id = inbound_items.inbound_order_id
          AND IFNULL(o.supplier_name, '') != ''
      )
  `);

  const outboundCols = db.prepare(`PRAGMA table_info(outbound_orders)`).all().map((c) => c.name);
  if (!outboundCols.includes('express_no')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN express_no TEXT`);
    console.log('[db] 已迁移: outbound_orders.express_no');
  }
  if (!outboundCols.includes('brand')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN brand TEXT`);
    console.log('[db] 已迁移: outbound_orders.brand');
  }
  if (!outboundCols.includes('ref_inbound_order_id')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN ref_inbound_order_id INTEGER`);
    console.log('[db] 已迁移: outbound_orders.ref_inbound_order_id');
  }
  if (!outboundCols.includes('correction_type')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN correction_type TEXT`);
    console.log('[db] 已迁移: outbound_orders.correction_type');
  }
  if (!outboundCols.includes('ref_outbound_order_id')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN ref_outbound_order_id INTEGER`);
    console.log('[db] 已迁移: outbound_orders.ref_outbound_order_id');
  }
  if (!outboundCols.includes('work_order_id')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN work_order_id INTEGER`);
    console.log('[db] 已迁移: outbound_orders.work_order_id');
  }
  if (!outboundCols.includes('wo_issue_kind')) {
    db.exec(`ALTER TABLE outbound_orders ADD COLUMN wo_issue_kind TEXT`);
    console.log('[db] 已迁移: outbound_orders.wo_issue_kind');
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_outbound_ref ON outbound_orders(ref_inbound_order_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_outbound_ref_out ON outbound_orders(ref_outbound_order_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_outbound_wo ON outbound_orders(work_order_id)`);

  if (tableExists(db, 'kit_orders')) {
    db.exec(`
      UPDATE outbound_orders
      SET work_order_id = (
            SELECT k.work_order_id FROM kit_orders k
            WHERE k.outbound_order_id = outbound_orders.id
          ),
          wo_issue_kind = CASE
            WHEN wo_issue_kind IS NULL OR wo_issue_kind = '' THEN 'first_kit'
            ELSE wo_issue_kind
          END
      WHERE work_order_id IS NULL
        AND id IN (SELECT outbound_order_id FROM kit_orders WHERE outbound_order_id IS NOT NULL)
    `);
  }

  const outboundItemCols = db.prepare(`PRAGMA table_info(outbound_items)`).all().map((c) => c.name);
  if (!outboundItemCols.includes('batch_id')) {
    db.exec(`ALTER TABLE outbound_items ADD COLUMN batch_id INTEGER`);
    console.log('[db] 已迁移: outbound_items.batch_id');
  }
  if (!outboundItemCols.includes('brand')) {
    db.exec(`ALTER TABLE outbound_items ADD COLUMN brand TEXT`);
    console.log('[db] 已迁移: outbound_items.brand');
    db.exec(`
      UPDATE outbound_items
      SET brand = (
        SELECT o.brand FROM outbound_orders o WHERE o.id = outbound_items.outbound_order_id
      )
      WHERE IFNULL(brand, '') = ''
        AND EXISTS (
          SELECT 1 FROM outbound_orders o
          WHERE o.id = outbound_items.outbound_order_id
            AND IFNULL(o.brand, '') != ''
        )
        AND (
          SELECT COUNT(*) FROM outbound_items oi2
          WHERE oi2.outbound_order_id = outbound_items.outbound_order_id
        ) = 1
    `);
  }
  if (!outboundItemCols.includes('ref_inbound_item_id')) {
    db.exec(`ALTER TABLE outbound_items ADD COLUMN ref_inbound_item_id INTEGER`);
    console.log('[db] 已迁移: outbound_items.ref_inbound_item_id');
  }
  if (!outboundItemCols.includes('ref_outbound_item_id')) {
    db.exec(`ALTER TABLE outbound_items ADD COLUMN ref_outbound_item_id INTEGER`);
    console.log('[db] 已迁移: outbound_items.ref_outbound_item_id');
  }

  // 批次相关表（已有库可能缺）
  if (!tableExists(db, 'inventory_batches')) {
    db.exec(`
      CREATE TABLE inventory_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        material_id INTEGER NOT NULL,
        lot_no TEXT NOT NULL,
        inbound_date TEXT NOT NULL,
        inbound_qty REAL NOT NULL CHECK (inbound_qty > 0),
        remaining_qty REAL NOT NULL CHECK (remaining_qty >= 0),
        inbound_item_id INTEGER,
        source_type TEXT NOT NULL CHECK (source_type IN ('inbound', 'opening', 'adjust')),
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (material_id) REFERENCES materials(id),
        FOREIGN KEY (inbound_item_id) REFERENCES inbound_items(id)
      );
      CREATE INDEX IF NOT EXISTS idx_batches_fifo ON inventory_batches(material_id, inbound_date, id);
      CREATE INDEX IF NOT EXISTS idx_batches_remaining ON inventory_batches(material_id, remaining_qty);
    `);
    console.log('[db] 已迁移: inventory_batches');
  }

  if (!tableExists(db, 'outbound_batch_allocs')) {
    db.exec(`
      CREATE TABLE outbound_batch_allocs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        outbound_item_id INTEGER NOT NULL,
        batch_id INTEGER NOT NULL,
        quantity REAL NOT NULL CHECK (quantity > 0),
        before_qty REAL NOT NULL,
        after_qty REAL NOT NULL,
        FOREIGN KEY (outbound_item_id) REFERENCES outbound_items(id) ON DELETE CASCADE,
        FOREIGN KEY (batch_id) REFERENCES inventory_batches(id)
      );
      CREATE INDEX IF NOT EXISTS idx_outbound_allocs_item ON outbound_batch_allocs(outbound_item_id);
      CREATE INDEX IF NOT EXISTS idx_outbound_allocs_batch ON outbound_batch_allocs(batch_id);
    `);
    console.log('[db] 已迁移: outbound_batch_allocs');
  }

  if (!tableExists(db, 'stock_txn_batch_lines')) {
    db.exec(`
      CREATE TABLE stock_txn_batch_lines (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        txn_id INTEGER NOT NULL,
        batch_id INTEGER NOT NULL,
        quantity REAL NOT NULL CHECK (quantity > 0),
        before_qty REAL NOT NULL,
        after_qty REAL NOT NULL,
        FOREIGN KEY (txn_id) REFERENCES stock_transactions(id) ON DELETE CASCADE,
        FOREIGN KEY (batch_id) REFERENCES inventory_batches(id)
      );
      CREATE INDEX IF NOT EXISTS idx_txn_batch_lines_txn ON stock_txn_batch_lines(txn_id);
    `);
    console.log('[db] 已迁移: stock_txn_batch_lines');
  }

  // 旧库存迁为期初批次（仅当该物料尚无批次且数量 > 0）
  const openingRows = db
    .prepare(
      `SELECT i.material_id, i.quantity
       FROM inventory i
       WHERE i.quantity > 0
         AND NOT EXISTS (
           SELECT 1 FROM inventory_batches b WHERE b.material_id = i.material_id
         )`
    )
    .all();
  if (openingRows.length) {
    const insert = db.prepare(
      `INSERT INTO inventory_batches (
         material_id, lot_no, inbound_date, inbound_qty, remaining_qty,
         inbound_item_id, source_type, status
       ) VALUES (?, ?, date('now', 'localtime'), ?, ?, NULL, 'opening', 'open')`
    );
    db.exec('BEGIN');
    try {
      for (const r of openingRows) {
        insert.run(r.material_id, `OPENING-${r.material_id}`, r.quantity, r.quantity);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    console.log(`[db] 已迁移期初批次: ${openingRows.length} 个物料`);
  }

  migratePhase2Tables(db);
  migrateProductBoardColumns(db);
  backfillElectromechanicalSubs(db);
  migrateWorkOrderCockpitTables(db);
  migratePrepListTables(db);
  migrateAssemblyModel(db);
  migratePurchaseLockModule(db);
  migratePurchaseRequestModule(db);
  migratePurchaseFlowColumns(db);
  migrateBomDnpColumn(db);
  migrateFerriteBeadCategory(db);
}

/** 无源：10 颗磁珠从「滤波器」PF 迁到新子类「磁珠」PZ，BOM/配料等存档编码一并改 */
function migrateFerriteBeadCategory(db) {
  const beads = db
    .prepare(
      `SELECT id, material_code FROM materials
       WHERE category = 'passive'
         AND subcategory = '滤波器'
         AND TRIM(IFNULL(material_name, '')) = '磁珠'
       ORDER BY material_code`
    )
    .all();
  if (!beads.length) return;

  const clash = db
    .prepare(
      `SELECT material_code AS code FROM materials
       WHERE material_code LIKE 'PZ%' COLLATE NOCASE
       LIMIT 1`
    )
    .get();
  if (clash) {
    console.warn(`[db] 磁珠迁移跳过：已存在 ${clash.code}，请手工处理滤波器下的磁珠`);
    return;
  }

  const codeTables = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all()
    .map((r) => r.name)
    .filter((name) => {
      if (name === 'materials') return false;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return false;
      return columnNames(db, name).includes('material_code');
    });

  db.exec('BEGIN');
  try {
    beads.forEach((row, idx) => {
      const newCode = `PZ${String(idx + 1).padStart(4, '0')}`;
      db.prepare(
        `UPDATE materials
         SET material_code = ?, subcategory = '磁珠', updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(newCode, row.id);
      for (const table of codeTables) {
        const cols = columnNames(db, table);
        if (cols.includes('material_id')) {
          db.prepare(`UPDATE "${table}" SET material_code = ? WHERE material_id = ?`).run(newCode, row.id);
        }
        db.prepare(`UPDATE "${table}" SET material_code = ? WHERE material_code = ?`).run(
          newCode,
          row.material_code
        );
      }
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  console.log(
    `[db] 已将 ${beads.length} 颗磁珠从滤波器改为磁珠并重编码 ${beads[0].material_code}… → PZ0001…PZ${String(beads.length).padStart(4, '0')}`
  );
}

/** 机电器件：子类归并到 按键开关/继电器/蜂鸣器/保险丝（不改编码） */
function backfillElectromechanicalSubs(db) {
  const relay = db
    .prepare(
      `UPDATE materials
       SET subcategory = '继电器', updated_at = datetime('now', 'localtime')
       WHERE category = 'switch_fuse'
         AND IFNULL(TRIM(subcategory), '') = ''
         AND material_name = '继电器'`
    )
    .run();
  const buzzer = db
    .prepare(
      `UPDATE materials
       SET category = 'switch_fuse',
           subcategory = '蜂鸣器',
           updated_at = datetime('now', 'localtime')
       WHERE category = 'connector'
         AND IFNULL(TRIM(subcategory), '') = ''
         AND material_name = '蜂鸣器'`
    )
    .run();
  const keys = db
    .prepare(
      `UPDATE materials
       SET subcategory = '按键开关', updated_at = datetime('now', 'localtime')
       WHERE category = 'switch_fuse'
         AND subcategory IN ('拨动开关', '轻触开关')`
    )
    .run();
  const fuse = db
    .prepare(
      `UPDATE materials
       SET subcategory = '保险丝', updated_at = datetime('now', 'localtime')
       WHERE category = 'switch_fuse'
         AND subcategory IN ('自恢复保险丝 PTC', 'PTC')`
    )
    .run();
  const antenna = db
    .prepare(
      `UPDATE materials
       SET subcategory = '天线', updated_at = datetime('now', 'localtime')
       WHERE category = 'switch_fuse'
         AND IFNULL(TRIM(subcategory), '') = ''
         AND (material_name LIKE '%天线%' OR spec LIKE '%天线%')`
    )
    .run();
  const other = db
    .prepare(
      `UPDATE materials
       SET subcategory = '其他', updated_at = datetime('now', 'localtime')
       WHERE category = 'switch_fuse'
         AND IFNULL(TRIM(subcategory), '') = ''`
    )
    .run();
  if (relay.changes || buzzer.changes || keys.changes || fuse.changes || antenna.changes || other.changes) {
    console.log(
      `[db] 已归类机电器件: 继电器 ${relay.changes}，蜂鸣器 ${buzzer.changes}，按键开关 ${keys.changes}，保险丝 ${fuse.changes}，天线 ${antenna.changes}，其他 ${other.changes}（编码未改）`
    );
  }
}

/** 生产驾驶舱：子项 + 客户出货批次（不改动贴回 work_order_shipments） */
function migrateWorkOrderCockpitTables(db) {
  if (!tableExists(db, 'work_orders')) return;
  if (!tableExists(db, 'work_order_items')) {
    db.exec(`
CREATE TABLE work_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  plan_qty REAL NOT NULL CHECK (plan_qty > 0),
  produced_qty REAL NOT NULL DEFAULT 0 CHECK (produced_qty >= 0),
  remark TEXT,
  sort_no INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wo_items_wo ON work_order_items(work_order_id);
`);
    console.log('[db] 已迁移: work_order_items');
  }
  if (!tableExists(db, 'work_order_deliveries')) {
    db.exec(`
CREATE TABLE work_order_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL,
  batch_no INTEGER NOT NULL DEFAULT 1,
  ship_date TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  remark TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_deliv_wo ON work_order_deliveries(work_order_id);
`);
    console.log('[db] 已迁移: work_order_deliveries');
  }
  const woCols = db.prepare(`PRAGMA table_info(work_orders)`).all().map((c) => c.name);
  if (!woCols.includes('smt_factory')) {
    db.exec(`ALTER TABLE work_orders ADD COLUMN smt_factory TEXT`);
    console.log('[db] 已迁移: work_orders.smt_factory');
  }
  for (const col of ['flow_status', 'production_started_at', 'production_completed_at', 'closed_at']) {
    if (!woCols.includes(col)) {
      db.exec(`ALTER TABLE work_orders ADD COLUMN ${col} TEXT`);
      console.log(`[db] 已迁移: work_orders.${col}`);
    }
  }
  const flowBackfill = db
    .prepare(
      `UPDATE work_orders SET flow_status = CASE
         WHEN status = 'closed' THEN 'closed'
         WHEN status IN ('in_production', 'partial_shipped', 'preparing') THEN 'in_production'
         ELSE 'draft'
       END
       WHERE IFNULL(flow_status, '') = ''`
    )
    .run();
  if (flowBackfill.changes) {
    console.log(`[db] 已回填 work_orders.flow_status: ${flowBackfill.changes}`);
  }
  if (!tableExists(db, 'work_order_produce_logs')) {
    db.exec(`
CREATE TABLE work_order_produce_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL,
  work_order_item_id INTEGER,
  quantity REAL NOT NULL CHECK (quantity > 0),
  production_date TEXT,
  remark TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (work_order_item_id) REFERENCES work_order_items(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_produce_wo ON work_order_produce_logs(work_order_id);
`);
    console.log('[db] 已迁移: work_order_produce_logs');
  }
  if (tableExists(db, 'work_order_produce_logs')) {
    const logCols = db.prepare(`PRAGMA table_info(work_order_produce_logs)`).all().map((c) => c.name);
    if (!logCols.includes('production_date')) {
      db.exec(`ALTER TABLE work_order_produce_logs ADD COLUMN production_date TEXT`);
      db.exec(
        `UPDATE work_order_produce_logs
         SET production_date = date(created_at)
         WHERE IFNULL(production_date, '') = ''`
      );
      console.log('[db] 已迁移: work_order_produce_logs.production_date');
    }
  }

  const woCols2 = db.prepare(`PRAGMA table_info(work_orders)`).all().map((c) => c.name);
  for (const col of ['prep_qty', 'sent_qty']) {
    if (!woCols2.includes(col)) {
      db.exec(`ALTER TABLE work_orders ADD COLUMN ${col} REAL NOT NULL DEFAULT 0`);
      console.log(`[db] 已迁移: work_orders.${col}`);
    }
  }
  const awaitingToProd = db
    .prepare(
      `UPDATE work_orders SET flow_status = 'in_production'
       WHERE flow_status = 'awaiting_ship'`
    )
    .run();
  if (awaitingToProd.changes) {
    console.log(`[db] 已将待出货并入生产中: ${awaitingToProd.changes}`);
  }

  if (tableExists(db, 'work_order_items')) {
    const itemCols = db.prepare(`PRAGMA table_info(work_order_items)`).all().map((c) => c.name);
    if (!itemCols.includes('prep_status')) {
      db.exec(`ALTER TABLE work_order_items ADD COLUMN prep_status TEXT`);
      console.log('[db] 已迁移: work_order_items.prep_status');
    }
    for (const col of ['prep_qty', 'sent_qty', 'returned_qty']) {
      if (!itemCols.includes(col)) {
        db.exec(`ALTER TABLE work_order_items ADD COLUMN ${col} REAL NOT NULL DEFAULT 0`);
        console.log(`[db] 已迁移: work_order_items.${col}`);
      }
    }
  }

  if (tableExists(db, 'work_order_shipments')) {
    const shipCols = db.prepare(`PRAGMA table_info(work_order_shipments)`).all().map((c) => c.name);
    if (!shipCols.includes('work_order_item_id')) {
      db.exec(`ALTER TABLE work_order_shipments ADD COLUMN work_order_item_id INTEGER`);
      console.log('[db] 已迁移: work_order_shipments.work_order_item_id');
    }
  }

  if (tableExists(db, 'work_order_milestones')) {
    const sentFill = db
      .prepare(
        `UPDATE work_orders SET sent_qty = plan_qty
         WHERE IFNULL(sent_qty, 0) = 0
           AND id IN (SELECT work_order_id FROM work_order_milestones WHERE ship_factory = 1)`
      )
      .run();
    const prepFill = db
      .prepare(
        `UPDATE work_orders SET prep_qty = plan_qty
         WHERE IFNULL(prep_qty, 0) = 0
           AND id IN (SELECT work_order_id FROM work_order_milestones WHERE prep_done = 1)`
      )
      .run();
    if (sentFill.changes || prepFill.changes) {
      console.log(`[db] 已回填送厂/备料数量: 送厂 ${sentFill.changes}，备料 ${prepFill.changes}`);
    }
  }
}

/** 备料表：对照仓库库存填写实际寄送 */
function migratePrepListTables(db) {
  if (!tableExists(db, 'work_orders')) return;
  if (!tableExists(db, 'work_order_prep_lists')) {
    db.exec(`
CREATE TABLE work_order_prep_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'preparing', 'done')),
  printed_at TEXT,
  confirmed_at TEXT,
  confirmed_by INTEGER,
  remark TEXT,
  need_reconfirm INTEGER NOT NULL DEFAULT 0 CHECK (need_reconfirm IN (0, 1)),
  demand_change_summary TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (confirmed_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_prep_list_wo ON work_order_prep_lists(work_order_id);
`);
    console.log('[db] 已迁移: work_order_prep_lists');
  }
  if (!tableExists(db, 'work_order_prep_items')) {
    db.exec(`
CREATE TABLE work_order_prep_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prep_list_id INTEGER NOT NULL,
  snapshot_id INTEGER,
  material_id INTEGER,
  material_code TEXT NOT NULL,
  material_name TEXT,
  spec TEXT,
  package TEXT,
  sort_no INTEGER NOT NULL DEFAULT 1,
  bom_qty REAL NOT NULL CHECK (bom_qty >= 0),
  factory_stock REAL NOT NULL DEFAULT 0 CHECK (factory_stock >= 0),
  suggested_qty REAL NOT NULL DEFAULT 0 CHECK (suggested_qty >= 0),
  plan_qty REAL NOT NULL DEFAULT 0 CHECK (plan_qty >= 0),
  plan_qty_manual INTEGER NOT NULL DEFAULT 0 CHECK (plan_qty_manual IN (0, 1)),
  actual_qty REAL CHECK (actual_qty IS NULL OR actual_qty >= 0),
  brand TEXT,
  remark TEXT,
  pick_checked INTEGER NOT NULL DEFAULT 0 CHECK (pick_checked IN (0, 1)),
  kit_checked INTEGER NOT NULL DEFAULT 0 CHECK (kit_checked IN (0, 1)),
  stock_checked INTEGER NOT NULL DEFAULT 0 CHECK (stock_checked IN (0, 1)),
  batch_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (prep_list_id) REFERENCES work_order_prep_lists(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wo_prep_items_list ON work_order_prep_items(prep_list_id);
`);
    console.log('[db] 已迁移: work_order_prep_items');
  }

  if (tableExists(db, 'work_order_prep_items')) {
    const itemCols = db.prepare(`PRAGMA table_info(work_order_prep_items)`).all().map((c) => c.name);
    if (!itemCols.includes('kit_checked')) {
      db.exec(`ALTER TABLE work_order_prep_items ADD COLUMN kit_checked INTEGER NOT NULL DEFAULT 0`);
      db.exec(`UPDATE work_order_prep_items SET kit_checked = pick_checked WHERE pick_checked = 1`);
      console.log('[db] 已迁移: work_order_prep_items.kit_checked');
    }
    if (!itemCols.includes('stock_checked')) {
      db.exec(`ALTER TABLE work_order_prep_items ADD COLUMN stock_checked INTEGER NOT NULL DEFAULT 0`);
      console.log('[db] 已迁移: work_order_prep_items.stock_checked');
    }
    if (!itemCols.includes('batch_id')) {
      db.exec(`ALTER TABLE work_order_prep_items ADD COLUMN batch_id INTEGER`);
      console.log('[db] 已迁移: work_order_prep_items.batch_id');
    }
    if (!itemCols.includes('brand')) {
      db.exec(`ALTER TABLE work_order_prep_items ADD COLUMN brand TEXT`);
      console.log('[db] 已迁移: work_order_prep_items.brand');
    }
  }

  if (tableExists(db, 'work_order_prep_lists')) {
    const cols = db.prepare(`PRAGMA table_info(work_order_prep_lists)`).all().map((c) => c.name);
    if (!cols.includes('need_reconfirm')) {
      db.exec(`ALTER TABLE work_order_prep_lists ADD COLUMN need_reconfirm INTEGER NOT NULL DEFAULT 0`);
      console.log('[db] 已迁移: work_order_prep_lists.need_reconfirm');
    }
    if (!cols.includes('demand_change_summary')) {
      db.exec(`ALTER TABLE work_order_prep_lists ADD COLUMN demand_change_summary TEXT`);
      console.log('[db] 已迁移: work_order_prep_lists.demand_change_summary');
    }
  }

  if (!tableExists(db, 'work_order_factory_sends')) {
    db.exec(`
CREATE TABLE work_order_factory_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL,
  prep_list_id INTEGER,
  send_date TEXT NOT NULL,
  smt_factory TEXT,
  express_no TEXT,
  remark TEXT,
  outbound_order_id INTEGER,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (prep_list_id) REFERENCES work_order_prep_lists(id) ON DELETE SET NULL,
  FOREIGN KEY (outbound_order_id) REFERENCES outbound_orders(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_factory_sends_wo ON work_order_factory_sends(work_order_id);
`);
    console.log('[db] 已迁移: work_order_factory_sends');
  }
  if (tableExists(db, 'work_order_factory_sends')) {
    const sendCols = columnNames(db, 'work_order_factory_sends');
    if (!sendCols.includes('express_no')) {
      db.exec(`ALTER TABLE work_order_factory_sends ADD COLUMN express_no TEXT`);
      console.log('[db] 已迁移: work_order_factory_sends.express_no');
    }
    if (!sendCols.includes('outbound_order_id')) {
      db.exec(`ALTER TABLE work_order_factory_sends ADD COLUMN outbound_order_id INTEGER`);
      console.log('[db] 已迁移: work_order_factory_sends.outbound_order_id');
    }
    if (tableExists(db, 'work_order_milestones')) {
      db.exec(`
        UPDATE work_order_factory_sends
           SET express_no = (
             SELECT m.ship_express_no
             FROM work_order_milestones m
             WHERE m.work_order_id = work_order_factory_sends.work_order_id
           )
         WHERE IFNULL(express_no, '') = ''
           AND EXISTS (
             SELECT 1 FROM work_order_milestones m
             WHERE m.work_order_id = work_order_factory_sends.work_order_id
               AND IFNULL(m.ship_express_no, '') != ''
           )
      `);
    }
  }
  if (!tableExists(db, 'work_order_factory_send_items')) {
    db.exec(`
CREATE TABLE work_order_factory_send_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  send_id INTEGER NOT NULL,
  material_id INTEGER,
  material_code TEXT NOT NULL,
  material_name TEXT,
  spec TEXT,
  package TEXT,
  sort_no INTEGER NOT NULL DEFAULT 1,
  bom_qty REAL NOT NULL DEFAULT 0,
  factory_stock REAL NOT NULL DEFAULT 0,
  suggested_qty REAL NOT NULL DEFAULT 0,
  plan_qty REAL NOT NULL DEFAULT 0,
  actual_qty REAL NOT NULL DEFAULT 0,
  brand TEXT,
  remark TEXT,
  FOREIGN KEY (send_id) REFERENCES work_order_factory_sends(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wo_factory_send_items_send ON work_order_factory_send_items(send_id);
`);
    console.log('[db] 已迁移: work_order_factory_send_items');
  }
  if (tableExists(db, 'work_order_factory_send_items')) {
    const sendItemCols = db
      .prepare(`PRAGMA table_info(work_order_factory_send_items)`)
      .all()
      .map((c) => c.name);
    if (!sendItemCols.includes('brand')) {
      db.exec(`ALTER TABLE work_order_factory_send_items ADD COLUMN brand TEXT`);
      console.log('[db] 已迁移: work_order_factory_send_items.brand');
    }
  }

  backfillFactorySends(db);
}

function backfillFactorySends(db) {
  if (!tableExists(db, 'work_order_factory_sends') || !tableExists(db, 'work_order_prep_lists')) return;
  const pending = db
    .prepare(
      `SELECT pl.id AS prep_list_id, pl.work_order_id, pl.confirmed_at, pl.confirmed_by, pl.remark, wo.smt_factory
       FROM work_order_prep_lists pl
       JOIN work_orders wo ON wo.id = pl.work_order_id
       WHERE pl.status = 'done'
         AND NOT EXISTS (
           SELECT 1 FROM work_order_factory_sends s WHERE s.work_order_id = pl.work_order_id
         )`
    )
    .all();
  if (!pending.length) return;

  const insSend = db.prepare(
    `INSERT INTO work_order_factory_sends (
       work_order_id, prep_list_id, send_date, smt_factory, remark, created_by, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insItem = db.prepare(
    `INSERT INTO work_order_factory_send_items (
       send_id, material_id, material_code, material_name, spec, package, sort_no,
       bom_qty, factory_stock, suggested_qty, plan_qty, actual_qty, remark
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const loadItems = db.prepare(
    `SELECT * FROM work_order_prep_items WHERE prep_list_id = ? ORDER BY sort_no, id`
  );

  db.exec('BEGIN');
  try {
    for (const row of pending) {
      const sendDate = row.confirmed_at ? String(row.confirmed_at).slice(0, 10) : null;
      const createdAt = row.confirmed_at || null;
      const result = insSend.run(
        row.work_order_id,
        row.prep_list_id,
        sendDate || new Date().toISOString().slice(0, 10),
        row.smt_factory || null,
        row.remark || null,
        row.confirmed_by || null,
        createdAt || new Date().toISOString().slice(0, 19).replace('T', ' ')
      );
      const sendId = Number(result.lastInsertRowid);
      for (const it of loadItems.all(row.prep_list_id)) {
        insItem.run(
          sendId,
          it.material_id || null,
          it.material_code,
          it.material_name || null,
          it.spec || null,
          it.package || null,
          it.sort_no || 0,
          Number(it.bom_qty) || 0,
          Number(it.factory_stock) || 0,
          Number(it.suggested_qty) || 0,
          Number(it.plan_qty) || 0,
          it.actual_qty == null ? Number(it.plan_qty) || 0 : Number(it.actual_qty) || 0,
          it.remark || null
        );
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  console.log(`[db] 已回填送厂资料: ${pending.length} 单`);
}

function columnNames(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
}

/** 项目 / 单板 / BOM 挂单板；历史单板单补明细行，不改快照数量 */
function migrateAssemblyModel(db) {
  if (!tableExists(db, 'products')) return;

  const productCols = columnNames(db, 'products');
  if (!productCols.includes('kind')) {
    db.exec(`ALTER TABLE products ADD COLUMN kind TEXT NOT NULL DEFAULT 'assembly'`);
    console.log('[db] 已迁移: products.kind');
  }
  db.exec(`UPDATE products SET kind='assembly' WHERE IFNULL(kind,'') = ''`);

  if (!tableExists(db, 'product_components')) {
    db.exec(`
CREATE TABLE product_components (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  assembly_id INTEGER NOT NULL,
  qty_per REAL NOT NULL DEFAULT 1 CHECK (qty_per > 0),
  sort_no INTEGER NOT NULL DEFAULT 1,
  remark TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (project_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (assembly_id) REFERENCES products(id),
  UNIQUE (project_id, assembly_id)
);
CREATE INDEX IF NOT EXISTS idx_product_components_project ON product_components(project_id);
CREATE INDEX IF NOT EXISTS idx_product_components_assembly ON product_components(assembly_id);
`);
    console.log('[db] 已迁移: product_components');
  }

  if (tableExists(db, 'work_order_items')) {
    const cols = columnNames(db, 'work_order_items');
    if (!cols.includes('assembly_id')) {
      db.exec(`ALTER TABLE work_order_items ADD COLUMN assembly_id INTEGER`);
      console.log('[db] 已迁移: work_order_items.assembly_id');
    }
    if (!cols.includes('bom_id')) {
      db.exec(`ALTER TABLE work_order_items ADD COLUMN bom_id INTEGER`);
      console.log('[db] 已迁移: work_order_items.bom_id');
    }
  }

  if (tableExists(db, 'work_order_bom_snapshot')) {
    const cols = columnNames(db, 'work_order_bom_snapshot');
    if (!cols.includes('assembly_id')) {
      db.exec(`ALTER TABLE work_order_bom_snapshot ADD COLUMN assembly_id INTEGER`);
      console.log('[db] 已迁移: work_order_bom_snapshot.assembly_id');
    }
    if (!cols.includes('source_bom_id')) {
      db.exec(`ALTER TABLE work_order_bom_snapshot ADD COLUMN source_bom_id INTEGER`);
      console.log('[db] 已迁移: work_order_bom_snapshot.source_bom_id');
    }
    if (!cols.includes('work_order_item_id')) {
      db.exec(`ALTER TABLE work_order_bom_snapshot ADD COLUMN work_order_item_id INTEGER`);
      console.log('[db] 已迁移: work_order_bom_snapshot.work_order_item_id');
    }
    db.exec(`
      UPDATE work_order_bom_snapshot
      SET assembly_id = (
        SELECT wo.product_id FROM work_orders wo WHERE wo.id = work_order_bom_snapshot.work_order_id
      )
      WHERE assembly_id IS NULL;
      UPDATE work_order_bom_snapshot
      SET source_bom_id = (
        SELECT wo.bom_id FROM work_orders wo WHERE wo.id = work_order_bom_snapshot.work_order_id
      )
      WHERE source_bom_id IS NULL;
    `);
  }

  if (tableExists(db, 'work_orders') && tableExists(db, 'work_order_items')) {
    const missing = db
      .prepare(
        `SELECT wo.id, wo.plan_qty, wo.product_id, wo.bom_id, p.product_name
         FROM work_orders wo
         JOIN products p ON p.id = wo.product_id
         WHERE NOT EXISTS (
           SELECT 1 FROM work_order_items i WHERE i.work_order_id = wo.id
         )`
      )
      .all();
    if (missing.length) {
      const ins = db.prepare(
        `INSERT INTO work_order_items (work_order_id, name, plan_qty, remark, sort_no, assembly_id, bom_id)
         VALUES (?, ?, ?, NULL, 1, ?, ?)`
      );
      for (const row of missing) {
        ins.run(row.id, row.product_name, row.plan_qty, row.product_id, row.bom_id || null);
      }
      console.log(`[db] 已回填单板明细行: ${missing.length} 单`);
    }

    db.exec(`
      UPDATE work_order_bom_snapshot
      SET work_order_item_id = (
        SELECT i.id FROM work_order_items i
        WHERE i.work_order_id = work_order_bom_snapshot.work_order_id
          AND i.assembly_id = work_order_bom_snapshot.assembly_id
        ORDER BY i.id ASC LIMIT 1
      )
      WHERE work_order_item_id IS NULL
        AND assembly_id IS NOT NULL
        AND (
          SELECT COUNT(*) FROM work_order_items i
          WHERE i.work_order_id = work_order_bom_snapshot.work_order_id
            AND i.assembly_id IS NOT NULL
        ) = 1;
    `);
  }

  if (!tableExists(db, 'work_order_prep_item_sources') && tableExists(db, 'work_order_prep_items')) {
    db.exec(`
CREATE TABLE work_order_prep_item_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prep_item_id INTEGER NOT NULL,
  assembly_id INTEGER,
  assembly_name TEXT,
  snapshot_id INTEGER,
  bom_qty REAL NOT NULL DEFAULT 0,
  FOREIGN KEY (prep_item_id) REFERENCES work_order_prep_items(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wo_prep_item_sources_item ON work_order_prep_item_sources(prep_item_id);
`);
    console.log('[db] 已迁移: work_order_prep_item_sources');
  }

  if (tableExists(db, 'work_order_prep_item_sources') && tableExists(db, 'work_order_prep_items')) {
    const n = db
      .prepare(
        `INSERT INTO work_order_prep_item_sources (prep_item_id, assembly_id, assembly_name, snapshot_id, bom_qty)
         SELECT pi.id, wo.product_id, p.product_name, pi.snapshot_id, pi.bom_qty
         FROM work_order_prep_items pi
         JOIN work_order_prep_lists pl ON pl.id = pi.prep_list_id
         JOIN work_orders wo ON wo.id = pl.work_order_id
         JOIN products p ON p.id = wo.product_id
         WHERE NOT EXISTS (
           SELECT 1 FROM work_order_prep_item_sources s WHERE s.prep_item_id = pi.id
         )`
      )
      .run();
    if (n.changes) console.log(`[db] 已回填备料来源: ${n.changes} 行`);
  }

  if (!tableExists(db, 'work_order_factory_send_item_sources') && tableExists(db, 'work_order_factory_send_items')) {
    db.exec(`
CREATE TABLE work_order_factory_send_item_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  send_item_id INTEGER NOT NULL,
  assembly_id INTEGER,
  assembly_name TEXT,
  bom_qty REAL NOT NULL DEFAULT 0,
  FOREIGN KEY (send_item_id) REFERENCES work_order_factory_send_items(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wo_factory_send_item_sources_item ON work_order_factory_send_item_sources(send_item_id);
`);
    console.log('[db] 已迁移: work_order_factory_send_item_sources');
  }

  if (tableExists(db, 'work_order_factory_send_item_sources') && tableExists(db, 'work_order_factory_send_items')) {
    const n = db
      .prepare(
        `INSERT INTO work_order_factory_send_item_sources (send_item_id, assembly_id, assembly_name, bom_qty)
         SELECT fi.id, wo.product_id, p.product_name, fi.bom_qty
         FROM work_order_factory_send_items fi
         JOIN work_order_factory_sends fs ON fs.id = fi.send_id
         JOIN work_orders wo ON wo.id = fs.work_order_id
         JOIN products p ON p.id = wo.product_id
         WHERE NOT EXISTS (
           SELECT 1 FROM work_order_factory_send_item_sources s WHERE s.send_item_id = fi.id
         )`
      )
      .run();
    if (n.changes) console.log(`[db] 已回填送厂来源: ${n.changes} 行`);
  }

  migrateProductKindSemi(db);
}

/** 产品类型增加半成品；旧库 CHECK 只允许 assembly/project 时重建表 */
function migrateProductKindSemi(db) {
  if (!tableExists(db, 'products')) return;
  const createSql =
    db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='products'`).get()?.sql ||
    '';
  if (createSql.includes("'semi'")) return;
  if (!createSql.includes("kind IN ('assembly', 'project')")) return;

  const cols = columnNames(db, 'products');
  const colList = cols.map((c) => `"${c}"`).join(', ');
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`
CREATE TABLE products_kind_mig (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_code TEXT NOT NULL UNIQUE,
  category TEXT,
  product_name TEXT NOT NULL,
  model TEXT,
  spec TEXT,
  package TEXT,
  unit TEXT NOT NULL DEFAULT 'PCS',
  brand TEXT,
  material_id INTEGER,
  stock_material_id INTEGER,
  kind TEXT NOT NULL DEFAULT 'assembly' CHECK (kind IN ('assembly', 'semi', 'project')),
  remark TEXT,
  status INTEGER NOT NULL DEFAULT 1 CHECK (status IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (stock_material_id) REFERENCES materials(id)
);
`);
  db.exec(`INSERT INTO products_kind_mig (${colList}) SELECT ${colList} FROM products`);
  db.exec('DROP TABLE products');
  db.exec('ALTER TABLE products_kind_mig RENAME TO products');
  db.exec('CREATE INDEX IF NOT EXISTS idx_products_name ON products(product_name)');
  db.exec('PRAGMA foreign_keys = ON');
  console.log('[db] 已迁移: products.kind 支持半成品');
}

/** 产品：material_id = PCB 空板；stock_material_id = 成品 PCBA（贴回入库） */
function migrateProductBoardColumns(db) {
  if (!tableExists(db, 'products')) return;
  const cols = db.prepare(`PRAGMA table_info(products)`).all().map((c) => c.name);
  if (!cols.includes('stock_material_id')) {
    db.exec(`ALTER TABLE products ADD COLUMN stock_material_id INTEGER`);
    console.log('[db] 已迁移: products.stock_material_id');
  }

  db.exec(`
    UPDATE products
    SET stock_material_id = material_id
    WHERE stock_material_id IS NULL
      AND material_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM materials m
        WHERE m.id = products.material_id
          AND LOWER(IFNULL(m.category, '')) = 'pcba'
      );

    UPDATE products
    SET material_id = NULL
    WHERE stock_material_id IS NOT NULL
      AND material_id = stock_material_id
      AND EXISTS (
        SELECT 1 FROM materials m
        WHERE m.id = products.stock_material_id
          AND LOWER(IFNULL(m.category, '')) = 'pcba'
      );
  `);
}

/** 二期雏形表：产品 / BOM / 生产 / 采购 / 配料 / 贴回 */
function migratePhase2Tables(db) {
  const needed = [
    'products',
    'product_knowledge',
    'material_knowledge',
    'material_aliases',
    'boms',
    'bom_items',
    'work_orders',
    'work_order_bom_snapshot',
    'work_order_milestones',
    'purchase_orders',
    'purchase_items',
    'kit_orders',
    'kit_items',
    'work_order_shipments',
  ];
  const missing = needed.filter((t) => !tableExists(db, t));
  if (!missing.length) return;

  db.exec(`
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_code TEXT NOT NULL UNIQUE,
  category TEXT,
  product_name TEXT NOT NULL,
  model TEXT,
  spec TEXT,
  package TEXT,
  unit TEXT NOT NULL DEFAULT 'PCS',
  brand TEXT,
  material_id INTEGER,
  stock_material_id INTEGER,
  remark TEXT,
  status INTEGER NOT NULL DEFAULT 1 CHECK (status IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (stock_material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_products_name ON products(product_name);

CREATE TABLE IF NOT EXISTS product_knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL UNIQUE,
  description TEXT,
  datasheet_path TEXT,
  alternate_parts TEXT,
  notes TEXT,
  applications TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS material_knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL UNIQUE,
  description TEXT,
  datasheet_path TEXT,
  alternate_parts TEXT,
  notes TEXT,
  applications TEXT,
  pack_qty TEXT,
  image_path TEXT,
  extra_images TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (material_id) REFERENCES materials(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS material_aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alias_key TEXT NOT NULL UNIQUE,
  bom_name TEXT,
  bom_spec TEXT,
  bom_brand TEXT,
  bom_package TEXT,
  material_id INTEGER NOT NULL,
  material_code TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_material_aliases_spec ON material_aliases(bom_spec);
CREATE INDEX IF NOT EXISTS idx_material_aliases_material ON material_aliases(material_id);

CREATE TABLE IF NOT EXISTS boms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bom_name TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT 'V1',
  product_id INTEGER,
  source_file_path TEXT,
  source_file_name TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  remark TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_boms_product ON boms(product_id);

CREATE TABLE IF NOT EXISTS bom_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bom_id INTEGER NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  material_id INTEGER,
  material_code TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  designator TEXT,
  remark TEXT,
  match_status TEXT NOT NULL DEFAULT 'matched' CHECK (match_status IN ('matched', 'unmatched')),
  FOREIGN KEY (bom_id) REFERENCES boms(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_bom_items_bom ON bom_items(bom_id);

CREATE TABLE IF NOT EXISTS work_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  customer_project TEXT,
  product_id INTEGER NOT NULL,
  bom_id INTEGER,
  plan_qty REAL NOT NULL CHECK (plan_qty > 0),
  due_date TEXT,
  smt_factory TEXT,
  flow_status TEXT,
  production_started_at TEXT,
  production_completed_at TEXT,
  closed_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'preparing', 'in_production', 'partial_shipped', 'closed')),
  material_ready TEXT,
  stop_ship INTEGER NOT NULL DEFAULT 0 CHECK (stop_ship IN (0, 1)),
  stop_ship_reason TEXT,
  remark TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (bom_id) REFERENCES boms(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_work_orders_status ON work_orders(status);

CREATE TABLE IF NOT EXISTS work_order_bom_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 1,
  material_id INTEGER,
  material_code TEXT NOT NULL,
  material_name TEXT,
  spec TEXT,
  package TEXT,
  qty_per REAL NOT NULL CHECK (qty_per > 0),
  required_qty REAL NOT NULL CHECK (required_qty > 0),
  designator TEXT,
  remark TEXT,
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_snap_wo ON work_order_bom_snapshot(work_order_id);

CREATE TABLE IF NOT EXISTS work_order_milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL UNIQUE,
  prep_done INTEGER NOT NULL DEFAULT 0,
  prep_at TEXT,
  prep_remark TEXT,
  ship_factory INTEGER NOT NULL DEFAULT 0,
  ship_at TEXT,
  ship_express_no TEXT,
  ship_remark TEXT,
  factory_recv INTEGER NOT NULL DEFAULT 0,
  factory_recv_at TEXT,
  factory_recv_remark TEXT,
  factory_ready INTEGER NOT NULL DEFAULT 0,
  factory_ready_at TEXT,
  factory_ready_remark TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  supplier_name TEXT,
  order_date TEXT,
  expect_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'ordering', 'done')),
  source_type TEXT NOT NULL DEFAULT 'manual'
    CHECK (source_type IN ('manual', 'shortage')),
  work_order_id INTEGER,
  remark TEXT,
  inbound_order_id INTEGER,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id),
  FOREIGN KEY (inbound_order_id) REFERENCES inbound_orders(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(status);

CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price REAL,
  remark TEXT,
  FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_po_items_order ON purchase_items(purchase_order_id);

CREATE TABLE IF NOT EXISTS kit_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  work_order_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'issued', 'cancelled')),
  outbound_order_id INTEGER,
  remark TEXT,
  created_by INTEGER,
  issued_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id),
  FOREIGN KEY (outbound_order_id) REFERENCES outbound_orders(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_kit_wo ON kit_orders(work_order_id);

CREATE TABLE IF NOT EXISTS kit_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kit_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  remark TEXT,
  FOREIGN KEY (kit_order_id) REFERENCES kit_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_kit_items_order ON kit_items(kit_order_id);

CREATE TABLE IF NOT EXISTS work_order_shipments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL,
  ship_date TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  express_no TEXT,
  remark TEXT,
  outbound_order_id INTEGER,
  stocked INTEGER NOT NULL DEFAULT 0 CHECK (stocked IN (0, 1)),
  operator_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (outbound_order_id) REFERENCES outbound_orders(id),
  FOREIGN KEY (operator_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_ship_wo ON work_order_shipments(work_order_id);
  `);
  console.log(`[db] 已迁移二期表: ${missing.join(', ')}`);
}

/**
 * 采购锁定模块：只加表/加列，不改库存流水。
 * 回滚（手工）：DROP TABLE wo_stock_lock_logs / wo_stock_locks / purchase_receipt_items /
 * purchase_receipts / suppliers；已 ADD 的列 SQLite 可保留，旧代码不读即可。
 */
function migratePurchaseLockModule(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  status INTEGER NOT NULL DEFAULT 1 CHECK (status IN (0, 1)),
  remark TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS wo_stock_locks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  qty REAL NOT NULL DEFAULT 0 CHECK (qty >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  UNIQUE (work_order_id, material_id),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id),
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_locks_wo ON wo_stock_locks(work_order_id);
CREATE INDEX IF NOT EXISTS idx_wo_locks_mat ON wo_stock_locks(material_id);

CREATE TABLE IF NOT EXISTS wo_stock_lock_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  qty REAL NOT NULL CHECK (qty > 0),
  action TEXT NOT NULL,
  related_work_order_id INTEGER,
  ref_type TEXT,
  ref_id INTEGER,
  reason TEXT,
  operator_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id),
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (related_work_order_id) REFERENCES work_orders(id),
  FOREIGN KEY (operator_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_wo_lock_logs_wo ON wo_stock_lock_logs(work_order_id);
CREATE INDEX IF NOT EXISTS idx_wo_lock_logs_mat ON wo_stock_lock_logs(material_id);

CREATE TABLE IF NOT EXISTS purchase_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL,
  receipt_no TEXT NOT NULL UNIQUE,
  delivery_note_no TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  inbound_order_id INTEGER,
  file_path TEXT,
  ocr_status TEXT,
  ocr_payload TEXT,
  remark TEXT,
  operator_id INTEGER,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id),
  FOREIGN KEY (inbound_order_id) REFERENCES inbound_orders(id),
  FOREIGN KEY (operator_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_po_receipts_po ON purchase_receipts(purchase_order_id);

CREATE TABLE IF NOT EXISTS purchase_receipt_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_id INTEGER NOT NULL,
  purchase_item_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  brand TEXT,
  remark TEXT,
  FOREIGN KEY (receipt_id) REFERENCES purchase_receipts(id) ON DELETE CASCADE,
  FOREIGN KEY (purchase_item_id) REFERENCES purchase_items(id),
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_po_receipt_items_receipt ON purchase_receipt_items(receipt_id);
`);

  if (tableExists(db, 'purchase_orders')) {
    const poCols = columnNames(db, 'purchase_orders');
    if (!poCols.includes('supplier_id')) {
      db.exec(`ALTER TABLE purchase_orders ADD COLUMN supplier_id INTEGER`);
      console.log('[db] 已迁移: purchase_orders.supplier_id');
    }
    if (!poCols.includes('source_kind')) {
      db.exec(`ALTER TABLE purchase_orders ADD COLUMN source_kind TEXT`);
      console.log('[db] 已迁移: purchase_orders.source_kind');
    }
    if (!poCols.includes('cancelled')) {
      db.exec(`ALTER TABLE purchase_orders ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0`);
      console.log('[db] 已迁移: purchase_orders.cancelled');
    }
  }

  if (tableExists(db, 'purchase_items')) {
    const piCols = columnNames(db, 'purchase_items');
    if (!piCols.includes('brand')) {
      db.exec(`ALTER TABLE purchase_items ADD COLUMN brand TEXT`);
      console.log('[db] 已迁移: purchase_items.brand');
    }
    if (!piCols.includes('received_qty')) {
      db.exec(`ALTER TABLE purchase_items ADD COLUMN received_qty REAL NOT NULL DEFAULT 0`);
      console.log('[db] 已迁移: purchase_items.received_qty');
    }
  }

  if (tableExists(db, 'inbound_orders')) {
    const inCols = columnNames(db, 'inbound_orders');
    if (!inCols.includes('purchase_order_id')) {
      db.exec(`ALTER TABLE inbound_orders ADD COLUMN purchase_order_id INTEGER`);
      console.log('[db] 已迁移: inbound_orders.purchase_order_id');
    }
    if (!inCols.includes('purchase_receipt_id')) {
      db.exec(`ALTER TABLE inbound_orders ADD COLUMN purchase_receipt_id INTEGER`);
      console.log('[db] 已迁移: inbound_orders.purchase_receipt_id');
    }
    db.exec(`CREATE INDEX IF NOT EXISTS idx_inbound_po ON inbound_orders(purchase_order_id)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_inbound_receipt ON inbound_orders(purchase_receipt_id)`);
  }

  db.exec(`
    UPDATE purchase_orders
    SET source_kind = CASE
      WHEN IFNULL(source_kind,'') != '' THEN source_kind
      WHEN source_type = 'shortage' THEN 'production'
      ELSE 'other'
    END
    WHERE source_kind IS NULL OR source_kind = ''
  `);

  db.exec(`
    UPDATE purchase_items
    SET received_qty = quantity
    WHERE IFNULL(received_qty, 0) = 0
      AND purchase_order_id IN (SELECT id FROM purchase_orders WHERE status = 'done')
  `);

  const insertSupplier = db.prepare(
    `INSERT OR IGNORE INTO suppliers (name, status) VALUES (?, 1)`
  );
  const names = db
    .prepare(
      `SELECT DISTINCT TRIM(name) AS name FROM (
         SELECT supplier_name AS name FROM purchase_orders
         UNION
         SELECT supplier_name AS name FROM inbound_items
         UNION
         SELECT supplier_name AS name FROM inbound_orders
       ) WHERE IFNULL(TRIM(name),'') != ''`
    )
    .all();
  db.exec('BEGIN');
  try {
    for (const row of names) insertSupplier.run(row.name);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  db.exec(`
    UPDATE purchase_orders
    SET supplier_id = (
      SELECT s.id FROM suppliers s
      WHERE s.name = TRIM(IFNULL(purchase_orders.supplier_name, ''))
    )
    WHERE supplier_id IS NULL AND IFNULL(TRIM(supplier_name),'') != ''
  `);

  console.log('[db] 采购锁定模块表已就绪');
}

/**
 * 采购需求：与正式采购单分开。只加表/加列。
 */
function migratePurchaseRequestModule(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS purchase_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_no TEXT NOT NULL UNIQUE,
  work_order_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  remark TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_purchase_requests_wo ON purchase_requests(work_order_id);

CREATE TABLE IF NOT EXISTS purchase_request_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  bom_qty REAL NOT NULL DEFAULT 0,
  suggested_qty REAL NOT NULL DEFAULT 0,
  qty REAL NOT NULL CHECK (qty > 0),
  remark TEXT,
  FOREIGN KEY (request_id) REFERENCES purchase_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
CREATE INDEX IF NOT EXISTS idx_purchase_request_items_req ON purchase_request_items(request_id);
`);

  if (tableExists(db, 'purchase_orders')) {
    const poCols = columnNames(db, 'purchase_orders');
    if (!poCols.includes('request_id')) {
      db.exec(`ALTER TABLE purchase_orders ADD COLUMN request_id INTEGER`);
      console.log('[db] 已迁移: purchase_orders.request_id');
    }
  }

  db.exec(`
CREATE TABLE IF NOT EXISTS wo_purchase_arrived (
  work_order_id INTEGER NOT NULL,
  material_id INTEGER NOT NULL,
  arrived INTEGER NOT NULL DEFAULT 0 CHECK (arrived IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  PRIMARY KEY (work_order_id, material_id),
  FOREIGN KEY (work_order_id) REFERENCES work_orders(id),
  FOREIGN KEY (material_id) REFERENCES materials(id)
);
`);
  console.log('[db] 采购需求表已就绪');
}

function migratePurchaseFlowColumns(db) {
  if (tableExists(db, 'purchase_orders')) {
    const poCols = columnNames(db, 'purchase_orders');
    if (!poCols.includes('ship_to')) {
      db.exec(`ALTER TABLE purchase_orders ADD COLUMN ship_to TEXT`);
      console.log('[db] 已迁移: purchase_orders.ship_to');
    }
  }
  if (tableExists(db, 'purchase_items')) {
    const piCols = columnNames(db, 'purchase_items');
    if (!piCols.includes('ship_to')) {
      db.exec(`ALTER TABLE purchase_items ADD COLUMN ship_to TEXT`);
      console.log('[db] 已迁移: purchase_items.ship_to');
    }
  }
  if (tableExists(db, 'purchase_receipts')) {
    const prCols = columnNames(db, 'purchase_receipts');
    if (!prCols.includes('ship_to')) {
      db.exec(`ALTER TABLE purchase_receipts ADD COLUMN ship_to TEXT`);
      console.log('[db] 已迁移: purchase_receipts.ship_to');
    }
  }
}

/** BOM NC/不贴：只加列，不改历史库存流水。 */
function migrateBomDnpColumn(db) {
  if (!tableExists(db, 'bom_items')) return;
  const cols = columnNames(db, 'bom_items');
  if (!cols.includes('dnp')) {
    db.exec(`ALTER TABLE bom_items ADD COLUMN dnp INTEGER NOT NULL DEFAULT 0`);
    console.log('[db] 已迁移: bom_items.dnp');
  }
  db.exec(`
    UPDATE bom_items
    SET dnp = 1
    WHERE IFNULL(dnp, 0) = 0
      AND (
        LOWER(REPLACE(REPLACE(TRIM(IFNULL(material_code, '')), ' ', ''), '.', '')) IN ('nc', 'dnp')
        OR LOWER(REPLACE(REPLACE(TRIM(IFNULL(remark, '')), ' ', ''), '.', '')) IN ('nc', 'dnp')
        OR TRIM(IFNULL(remark, '')) IN ('不贴', '不装', '不贴装', '不装配')
        OR material_id IN (
          SELECT id FROM materials
          WHERE LOWER(REPLACE(REPLACE(TRIM(IFNULL(spec, '')), ' ', ''), '.', '')) IN ('nc', 'dnp')
             OR LOWER(REPLACE(REPLACE(TRIM(IFNULL(material_code, '')), ' ', ''), '.', '')) IN ('nc', 'dnp')
        )
      )
  `);
}

const runningDirectly =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (runningDirectly) {
  bootstrapDatabase();
  closeDatabase();
}
