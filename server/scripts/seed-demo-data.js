/**
 * 写入演示测试数据：物料档案 + 入库/出库/盘点单
 *
 * 用法：
 *   node scripts/seed-demo-data.js          # 若已有 [DEMO] 标记单则跳过
 *   node scripts/seed-demo-data.js --fresh    # 先清空全部业务数据再写入
 */
import { bootstrapDatabase } from '../src/db/init.js';
import { getDb, closeDatabase } from '../src/db/index.js';
import { createMaterial } from '../src/services/materialService.js';
import { createInbound, confirmInbound } from '../src/services/inboundService.js';
import { createOutbound, confirmOutbound } from '../src/services/outboundService.js';
import { createAdjust, confirmAdjust } from '../src/services/adjustService.js';

const DEMO_TAG = '[DEMO]';

const DEMO_MATERIALS = [
  {
    materialCode: 'PR9901',
    category: 'passive',
    subcategory: '电阻',
    spec: 'RC0402FR-0710KL',
    package: '0402',
    brand: 'Yageo',
    remark: 'DEMO测试物料',
  },
  {
    materialCode: 'PR9902',
    category: 'passive',
    subcategory: '电阻',
    spec: 'RC0402FR-07100KL',
    package: '0402',
    brand: 'Samsung',
    remark: 'DEMO测试物料',
  },
  {
    materialCode: 'PC9901',
    category: 'passive',
    subcategory: '电容',
    spec: 'CL05B104KO5NNNC',
    package: '0402',
    brand: 'Murata',
    remark: 'DEMO测试物料',
  },
  {
    materialCode: 'PL-X9901',
    category: 'passive',
    subcategory: '电感',
    spec: 'LQH32CN100K53L',
    package: '0603',
    brand: 'TDK',
    remark: 'DEMO测试物料',
  },
  {
    materialCode: 'SI-T9901',
    category: 'semiconductor',
    subcategory: 'IC',
    spec: 'STM32F103C8T6',
    package: 'LQFP-48',
    brand: 'ST',
    remark: 'DEMO测试物料',
  },
  {
    materialCode: 'CK9901',
    category: 'connector',
    subcategory: 'USB连接器',
    spec: 'TYPE-C-16P',
    package: 'SMD',
    brand: 'HRO',
    remark: 'DEMO测试物料',
  },
];

function wipeBizData(db) {
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN');
  try {
    for (const table of [
      'stock_txn_batch_lines',
      'outbound_batch_allocs',
      'stock_transactions',
      'outbound_items',
      'outbound_orders',
      'inbound_items',
      'inbound_orders',
      'adjust_items',
      'adjust_orders',
      'inventory_batches',
      'sequence_counters',
    ]) {
      db.exec(`DELETE FROM ${table}`);
    }
    db.exec(`UPDATE inventory SET quantity = 0, updated_at = datetime('now', 'localtime')`);
    db.exec(`
      INSERT INTO inventory (material_id, quantity)
      SELECT m.id, 0 FROM materials m
      WHERE NOT EXISTS (SELECT 1 FROM inventory i WHERE i.material_id = m.id)
    `);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

function hasDemoData(db) {
  return !!db
    .prepare(
      `SELECT 1 FROM inbound_orders
       WHERE IFNULL(warehouse_remark,'') LIKE ? LIMIT 1`
    )
    .get(`${DEMO_TAG}%`);
}

function getOrCreateMaterial(db, def) {
  const existing = db
    .prepare('SELECT id, material_code FROM materials WHERE UPPER(material_code) = UPPER(?)')
    .get(def.materialCode);
  if (existing) {
    console.log(`  物料已存在: ${existing.material_code}`);
    return existing.id;
  }
  const created = createMaterial({
    materialCode: def.materialCode,
    category: def.category,
    subcategory: def.subcategory,
    spec: def.spec,
    package: def.package,
    brand: def.brand,
    remark: def.remark,
    forceConfirm: true,
  });
  console.log(`  新建物料: ${created.materialCode}`);
  return created.id;
}

function seedOrders(ids, operatorId) {
  const { pr9901, pr9902, pc9901, plx9901, sit9901, ck9901 } = ids;
  const tag = (note) => `${DEMO_TAG} ${note}`;

  // 单行入库 — 用于补录/冲减测试（录入 1000）
  const in1 = createInbound(
    {
      inboundType: 'purchase',
      warehouseRemark: tag('单行入库-电阻10K'),
      items: [
        {
          materialId: pr9901,
          quantity: 1000,
          supplierName: '立创商城',
          brand: 'Yageo',
          locationRemark: 'A',
          lotNo: 'LOT-A001',
        },
      ],
    },
    operatorId
  );
  confirmInbound(in1.id, operatorId);
  console.log(`  入库确认: ${in1.orderNo} ×1 行，PR9901 1000pcs A区`);

  // 同物料第二批次 — 不同品牌/供应商/库位，测批次筛选
  const in2 = createInbound(
    {
      inboundType: 'purchase',
      warehouseRemark: tag('单行入库-同料第二批次'),
      items: [
        {
          materialId: pr9901,
          quantity: 3000,
          supplierName: '得捷电子',
          brand: 'Samsung',
          locationRemark: 'A-01-03',
          lotNo: 'LOT-A002',
        },
      ],
    },
    operatorId
  );
  confirmInbound(in2.id, operatorId);
  console.log(`  入库确认: ${in2.orderNo} ×1 行，PR9901 3000pcs`);

  // 多行入库 — 测列表「看明细」
  const in3 = createInbound(
    {
      inboundType: 'purchase',
      warehouseRemark: tag('多行入库-无源器件组合'),
      items: [
        {
          materialId: pr9902,
          quantity: 2000,
          supplierName: '立创商城',
          brand: 'Samsung',
          locationRemark: 'B',
        },
        {
          materialId: pc9901,
          quantity: 5000,
          supplierName: '华秋商城',
          brand: 'Murata',
          locationRemark: 'C',
        },
        {
          materialId: plx9901,
          quantity: 800,
          supplierName: '立创商城',
          brand: 'TDK',
          locationRemark: 'D',
        },
      ],
    },
    operatorId
  );
  confirmInbound(in3.id, operatorId);
  console.log(`  入库确认: ${in3.orderNo} ×3 行`);

  // IC 入库
  const in4 = createInbound(
    {
      inboundType: 'purchase',
      warehouseRemark: tag('单行入库-IC'),
      items: [
        {
          materialId: sit9901,
          quantity: 120,
          supplierName: '艾睿电子',
          brand: 'ST',
          locationRemark: 'B',
          lotNo: 'LOT-IC001',
        },
      ],
    },
    operatorId
  );
  confirmInbound(in4.id, operatorId);
  console.log(`  入库确认: ${in4.orderNo} ×1 行，SI-T9901 120pcs`);

  // 草稿多行 — 测编辑
  const inDraft = createInbound(
    {
      inboundType: 'purchase',
      warehouseRemark: tag('草稿-多行待确认'),
      items: [
        {
          materialId: ck9901,
          quantity: 500,
          supplierName: '立创商城',
          brand: 'HRO',
          locationRemark: 'G',
        },
        {
          materialId: pc9901,
          quantity: 1000,
          supplierName: '立创商城',
          brand: 'Murata',
          locationRemark: 'C',
        },
      ],
    },
    operatorId
  );
  console.log(`  入库草稿: ${inDraft.orderNo} ×2 行（未确认）`);

  // 生产出库
  const out1 = createOutbound(
    {
      outboundType: 'production',
      department: 'SMT一线',
      warehouseRemark: tag('生产出库-电阻'),
      items: [{ materialId: pr9901, quantity: 200, brand: 'Yageo' }],
    },
    operatorId
  );
  confirmOutbound(out1.id, operatorId);
  console.log(`  出库确认: ${out1.orderNo}，PR9901 200pcs`);

  // 盘点调整 — 盘盈
  const adj1 = createAdjust(
    {
      adjustType: 'inventory_check',
      reason: '月度盘点',
      warehouseRemark: tag('盘点-电容盘盈'),
      items: [
        {
          materialId: pc9901,
          bookQuantity: 5000,
          actualQuantity: 5150,
          locationRemark: 'C',
          remark: '实盘多于账面',
        },
      ],
    },
    operatorId
  );
  confirmAdjust(adj1.id, operatorId);
  console.log(`  盘点确认: ${adj1.orderNo}，PC9901 5000→5150`);

  return {
    inboundForCorrection: in1.orderNo,
    draftInbound: inDraft.orderNo,
  };
}

function main() {
  const fresh = process.argv.includes('--fresh');

  bootstrapDatabase();
  const db = getDb();

  const admin = db.prepare(`SELECT id FROM users WHERE username = 'admin' AND status = 1`).get();
  if (!admin) {
    console.error('未找到 admin 用户，请先启动一次服务完成初始化');
    closeDatabase();
    process.exit(1);
  }
  const operatorId = admin.id;

  if (fresh) {
    console.log('[seed] --fresh：清空业务数据…');
    wipeBizData(db);
  } else if (hasDemoData(db)) {
    console.log('[seed] 演示数据已存在（入库单备注含 [DEMO]），跳过。');
    console.log('      若要重建：node scripts/seed-demo-data.js --fresh');
    closeDatabase();
    process.exit(0);
  }

  console.log('[seed] 创建演示物料…');
  const ids = {};
  for (const def of DEMO_MATERIALS) {
    const key = def.materialCode.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
    ids[key] = getOrCreateMaterial(db, def);
  }

  console.log('[seed] 创建演示单据…');
  const result = seedOrders(
    {
      pr9901: ids.pr9901,
      pr9902: ids.pr9902,
      pc9901: ids.pc9901,
      plx9901: ids.plx9901,
      sit9901: ids.sit9901,
      ck9901: ids.ck9901,
    },
    operatorId
  );

  const inv = db
    .prepare(
      `SELECT m.material_code, IFNULL(i.quantity,0) AS qty
       FROM materials m
       LEFT JOIN inventory i ON i.material_id = m.id
       WHERE m.material_code IN ('PR9901','PR9902','PC9901','PL-X9901','SI-T9901','CK9901')
       ORDER BY m.material_code`
    )
    .all();

  console.log('\n[seed] 完成。当前演示物料库存：');
  for (const row of inv) {
    console.log(`  ${row.material_code}: ${row.qty}`);
  }
  console.log('\n可测试：');
  console.log(`  · 入库列表 → ${result.inboundForCorrection} 上试「补录 / 冲减」`);
  console.log(`  · 入库列表 → 多行单点「看明细」；草稿 ${result.draftInbound} 可编辑`);
  console.log('  · 库存总览 → 表头筛选型号/规格/库位/分类；批次抽屉筛品牌/供应商');
  console.log('  · 物料档案 → 表头筛选；盘点/出库列表数量列');
  console.log('\n登录: admin / admin123');

  closeDatabase();
}

main();
