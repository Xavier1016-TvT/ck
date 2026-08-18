import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import * as inboundService from './inboundService.js';

const PCB_SNAPSHOT_REMARK = '产品关联PCB空板';

const STATUS_LABEL = {
  draft: '未下单',
  preparing: '备料中',
  in_production: '生产中',
  partial_shipped: '已贴回',
  closed: '已结单',
};

function ensureMilestones(workOrderId) {
  const db = getDb();
  const row = db
    .prepare('SELECT id FROM work_order_milestones WHERE work_order_id = ?')
    .get(Number(workOrderId));
  if (!row) {
    db.prepare('INSERT INTO work_order_milestones (work_order_id) VALUES (?)').run(
      Number(workOrderId)
    );
  }
}

function mapMilestones(m) {
  if (!m) return null;
  return {
    prepDone: !!m.prep_done,
    prepAt: m.prep_at,
    prepRemark: m.prep_remark,
    shipFactory: !!m.ship_factory,
    shipAt: m.ship_at,
    shipExpressNo: m.ship_express_no,
    shipRemark: m.ship_remark,
    factoryRecv: !!m.factory_recv,
    factoryRecvAt: m.factory_recv_at,
    factoryRecvRemark: m.factory_recv_remark,
    factoryReady: !!m.factory_ready,
    factoryReadyAt: m.factory_ready_at,
    factoryReadyRemark: m.factory_ready_remark,
  };
}

function loadSnapshot(workOrderId) {
  return getDb()
    .prepare(
      `SELECT * FROM work_order_bom_snapshot WHERE work_order_id = ? ORDER BY line_no, id`
    )
    .all(Number(workOrderId));
}

function loadShipments(workOrderId) {
  return getDb()
    .prepare(
      `SELECT s.*, u.display_name AS operator_name
       FROM work_order_shipments s
       LEFT JOIN users u ON u.id = s.operator_id
       WHERE s.work_order_id = ?
       ORDER BY s.ship_date ASC, s.id ASC`
    )
    .all(Number(workOrderId));
}

export function computeMatch(workOrderId) {
  ensurePcbSnapshotLine(workOrderId);
  const snap = loadSnapshot(workOrderId);
  const db = getDb();
  let shortageCount = 0;
  const lines = snap.map((it) => {
    const stock = it.material_id
      ? db
          .prepare('SELECT IFNULL(quantity,0) AS q FROM inventory WHERE material_id = ?')
          .get(it.material_id)?.q || 0
      : 0;
    const required = Number(it.required_qty);
    const available = Math.min(stock, required);
    const shortage = Math.max(0, required - stock);
    if (shortage > 0 || !it.material_id) shortageCount += 1;
    return {
      id: it.id,
      lineNo: it.line_no,
      materialId: it.material_id,
      materialCode: it.material_code,
      materialName: it.material_name,
      spec: it.spec,
      package: it.package,
      qtyPer: it.qty_per,
      requiredQty: required,
      stockQty: stock,
      availableQty: available,
      shortageQty: shortage,
      designator: it.designator,
      unmatched: !it.material_id,
      isPcb: it.remark === PCB_SNAPSHOT_REMARK || String(it.designator || '').toUpperCase() === 'PCB',
    };
  });
  const materialReady = lines.length === 0 ? '未知' : shortageCount === 0 ? '料齐' : '备料中';
  return { materialReady, shortageCount, lines };
}

function mapOrder(row, extra = {}) {
  if (!row) return null;
  return {
    id: row.id,
    orderNo: row.order_no,
    customerProject: row.customer_project,
    productId: row.product_id,
    productCode: row.product_code,
    productName: row.product_name,
    pcbMaterialId: row.pcb_material_id,
    stockMaterialId: row.stock_material_id,
    materialId: row.stock_material_id,
    bomId: row.bom_id,
    bomName: row.bom_name,
    bomVersion: row.bom_version,
    planQty: row.plan_qty,
    dueDate: row.due_date,
    status: row.status,
    statusLabel: STATUS_LABEL[row.status] || row.status,
    materialReady: row.material_ready,
    stopShip: !!row.stop_ship,
    stopShipReason: row.stop_ship_reason,
    remark: row.remark,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...extra,
  };
}

function getOrderRow(id) {
  return getDb()
    .prepare(
      `SELECT wo.*, p.product_code, p.product_name,
              p.material_id AS pcb_material_id, p.stock_material_id,
              b.bom_name, b.version AS bom_version
       FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       LEFT JOIN boms b ON b.id = wo.bom_id
       WHERE wo.id = ?`
    )
    .get(Number(id));
}

export function listWorkOrders(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = ['1=1'];
  const params = [];
  if (query.status) {
    where.push('wo.status = ?');
    params.push(query.status);
  }
  const q = String(query.q || '').trim();
  if (q) {
    where.push(
      `(wo.order_no LIKE ? OR IFNULL(wo.customer_project,'') LIKE ? OR p.product_code LIKE ? OR p.product_name LIKE ?)`
    );
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const db = getDb();
  const total = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       ${whereSql}`
    )
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT wo.*, p.product_code, p.product_name,
              p.material_id AS pcb_material_id, p.stock_material_id,
              b.bom_name, b.version AS bom_version
       FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       LEFT JOIN boms b ON b.id = wo.bom_id
       ${whereSql}
       ORDER BY wo.created_at DESC, wo.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);
  return {
    list: rows.map((r) => mapOrder(r)),
    total,
    page,
    pageSize,
  };
}

export function getWorkOrder(id) {
  const row = getOrderRow(id);
  if (!row) throw new AppError('生产单不存在', 404);
  ensureMilestones(id);
  const milestones = getDb()
    .prepare('SELECT * FROM work_order_milestones WHERE work_order_id = ?')
    .get(Number(id));
  const match = computeMatch(id);
  // 刷新料齐状态缓存
  getDb()
    .prepare(
      `UPDATE work_orders SET material_ready = ?, updated_at=datetime('now','localtime') WHERE id=?`
    )
    .run(match.materialReady, Number(id));
  row.material_ready = match.materialReady;

  const shippedQty = loadShipments(id).reduce((s, x) => s + Number(x.quantity), 0);
  return mapOrder(row, {
    milestones: mapMilestones(milestones),
    match,
    snapshot: match.lines,
    shipments: loadShipments(id).map((s) => ({
      id: s.id,
      shipDate: s.ship_date,
      quantity: s.quantity,
      expressNo: s.express_no,
      remark: s.remark,
      outboundOrderId: s.outbound_order_id,
      stocked: !!s.stocked,
      operatorName: s.operator_name,
      createdAt: s.created_at,
    })),
    shippedQty,
  });
}

function insertSnapshotFromBom(workOrderId, bomId, planQty) {
  const db = getDb();
  const items = db
    .prepare(
      `SELECT bi.*, m.material_name, m.spec, m.package
       FROM bom_items bi
       LEFT JOIN materials m ON m.id = bi.material_id
       WHERE bi.bom_id = ?
       ORDER BY bi.line_no, bi.id`
    )
    .all(Number(bomId));
  if (!items.length) throw new AppError('BOM 无明细，无法建单', 400);
  const insert = db.prepare(
    `INSERT INTO work_order_bom_snapshot (
      work_order_id, line_no, material_id, material_code, material_name, spec, package,
      qty_per, required_qty, designator, remark
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const it of items) {
    const qtyPer = Number(it.quantity);
    insert.run(
      Number(workOrderId),
      it.line_no,
      it.material_id,
      it.material_code,
      it.material_name || null,
      it.spec || null,
      it.package || null,
      qtyPer,
      qtyPer * Number(planQty),
      it.designator,
      it.remark
    );
  }
  ensurePcbSnapshotLine(workOrderId);
}

function ensurePcbSnapshotLine(workOrderId) {
  const db = getDb();
  const wo = db
    .prepare(
      `SELECT wo.plan_qty, wo.status, p.material_id AS pcb_material_id
       FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       WHERE wo.id = ?`
    )
    .get(Number(workOrderId));
  if (!wo?.pcb_material_id) return;
  if (wo.status === 'closed') return;

  const exists = db
    .prepare(
      `SELECT id FROM work_order_bom_snapshot
       WHERE work_order_id = ? AND material_id = ?`
    )
    .get(Number(workOrderId), wo.pcb_material_id);
  if (exists) return;

  const mat = db.prepare('SELECT * FROM materials WHERE id = ?').get(wo.pcb_material_id);
  if (!mat || String(mat.category || '').toLowerCase() !== 'pcb') return;

  const maxLine =
    db
      .prepare(
        `SELECT IFNULL(MAX(line_no), 0) AS n FROM work_order_bom_snapshot WHERE work_order_id = ?`
      )
      .get(Number(workOrderId))?.n || 0;
  const planQty = Number(wo.plan_qty);
  db.prepare(
    `INSERT INTO work_order_bom_snapshot (
      work_order_id, line_no, material_id, material_code, material_name, spec, package,
      qty_per, required_qty, designator, remark
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    Number(workOrderId),
    maxLine + 1,
    mat.id,
    mat.material_code,
    mat.material_name || null,
    mat.spec || null,
    mat.package || null,
    1,
    planQty,
    'PCB',
    PCB_SNAPSHOT_REMARK
  );
}

export function createWorkOrder(body, userId) {
  const productId = Number(body.productId);
  const planQty = Number(body.planQty);
  if (!productId) throw new AppError('请选择产品', 400);
  if (!Number.isFinite(planQty) || planQty <= 0) throw new AppError('计划数量必须大于 0', 400);

  const db = getDb();
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product || product.status !== 1) throw new AppError('产品无效或已停用', 400);
  const pcb = product.material_id
    ? db.prepare('SELECT id, category FROM materials WHERE id = ?').get(product.material_id)
    : null;
  if (!pcb || String(pcb.category || '').toLowerCase() !== 'pcb') {
    throw new AppError(
      '该产品尚未关联 PCB 空板。请先在产品档案选择同名/相近的空板，再下生产单（BOM 通常不含 PCB）',
      400
    );
  }

  let bomId = body.bomId != null && body.bomId !== '' ? Number(body.bomId) : null;
  if (!bomId) {
    const latest = db
      .prepare(
        `SELECT id FROM boms WHERE product_id = ? AND status='active' ORDER BY id DESC LIMIT 1`
      )
      .get(productId);
    bomId = latest?.id || null;
  }
  if (!bomId) throw new AppError('请关联 BOM（产品下暂无可用 BOM）', 400);
  const bom = db.prepare('SELECT * FROM boms WHERE id = ?').get(bomId);
  if (!bom) throw new AppError('BOM 不存在', 400);

  db.exec('BEGIN');
  try {
    const orderNo = nextBizNo('WO', 'WO', 3);
    const result = db
      .prepare(
        `INSERT INTO work_orders (
          order_no, customer_project, product_id, bom_id, plan_qty, due_date,
          status, remark, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`
      )
      .run(
        orderNo,
        body.customerProject ? String(body.customerProject).trim() : null,
        productId,
        bomId,
        planQty,
        body.dueDate || null,
        body.remark ? String(body.remark).trim() : null,
        userId || null
      );
    const id = Number(result.lastInsertRowid);
    insertSnapshotFromBom(id, bomId, planQty);
    db.prepare('INSERT INTO work_order_milestones (work_order_id) VALUES (?)').run(id);
    const match = computeMatch(id);
    db.prepare('UPDATE work_orders SET material_ready = ? WHERE id = ?').run(
      match.materialReady,
      id
    );
    db.exec('COMMIT');
    return getWorkOrder(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateWorkOrder(id, body) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.status === 'closed') throw new AppError('已结单不可编辑', 400);

  db.prepare(
    `UPDATE work_orders SET
      customer_project = ?,
      due_date = ?,
      remark = ?,
      updated_at = datetime('now','localtime')
     WHERE id = ?`
  ).run(
    body.customerProject !== undefined
      ? body.customerProject
        ? String(body.customerProject).trim()
        : null
      : current.customer_project,
    body.dueDate !== undefined ? body.dueDate || null : current.due_date,
    body.remark !== undefined
      ? body.remark
        ? String(body.remark).trim()
        : null
      : current.remark,
    Number(id)
  );
  return getWorkOrder(id);
}

export function updateMilestones(id, body = {}) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.status === 'closed') throw new AppError('已结单', 400);
  ensureMilestones(id);
  const m = db
    .prepare('SELECT * FROM work_order_milestones WHERE work_order_id = ?')
    .get(Number(id));

  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const next = {
    prep_done: body.prepDone != null ? (body.prepDone ? 1 : 0) : m.prep_done,
    prep_at: body.prepDone ? body.prepAt || m.prep_at || now : body.prepDone === false ? null : m.prep_at,
    prep_remark: body.prepRemark !== undefined ? body.prepRemark : m.prep_remark,
    ship_factory: body.shipFactory != null ? (body.shipFactory ? 1 : 0) : m.ship_factory,
    ship_at: body.shipFactory
      ? body.shipAt || m.ship_at || now
      : body.shipFactory === false
        ? null
        : m.ship_at,
    ship_express_no:
      body.shipExpressNo !== undefined ? body.shipExpressNo : m.ship_express_no,
    ship_remark: body.shipRemark !== undefined ? body.shipRemark : m.ship_remark,
    factory_recv: body.factoryRecv != null ? (body.factoryRecv ? 1 : 0) : m.factory_recv,
    factory_recv_at: body.factoryRecv
      ? body.factoryRecvAt || m.factory_recv_at || now
      : body.factoryRecv === false
        ? null
        : m.factory_recv_at,
    factory_recv_remark:
      body.factoryRecvRemark !== undefined ? body.factoryRecvRemark : m.factory_recv_remark,
    factory_ready: body.factoryReady != null ? (body.factoryReady ? 1 : 0) : m.factory_ready,
    factory_ready_at: body.factoryReady
      ? body.factoryReadyAt || m.factory_ready_at || now
      : body.factoryReady === false
        ? null
        : m.factory_ready_at,
    factory_ready_remark:
      body.factoryReadyRemark !== undefined
        ? body.factoryReadyRemark
        : m.factory_ready_remark,
  };

  db.prepare(
    `UPDATE work_order_milestones SET
      prep_done=?, prep_at=?, prep_remark=?,
      ship_factory=?, ship_at=?, ship_express_no=?, ship_remark=?,
      factory_recv=?, factory_recv_at=?, factory_recv_remark=?,
      factory_ready=?, factory_ready_at=?, factory_ready_remark=?,
      updated_at=datetime('now','localtime')
     WHERE work_order_id=?`
  ).run(
    next.prep_done,
    next.prep_at,
    next.prep_remark,
    next.ship_factory,
    next.ship_at,
    next.ship_express_no,
    next.ship_remark,
    next.factory_recv,
    next.factory_recv_at,
    next.factory_recv_remark,
    next.factory_ready,
    next.factory_ready_at,
    next.factory_ready_remark,
    Number(id)
  );

  // 有备料动作时进入 preparing
  if (next.prep_done && current.status === 'draft') {
    db.prepare(
      `UPDATE work_orders SET status='preparing', updated_at=datetime('now','localtime') WHERE id=?`
    ).run(Number(id));
  }

  return getWorkOrder(id);
}

export function startProduction(id) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.status === 'closed') throw new AppError('已结单', 400);
  ensureMilestones(id);
  const m = db
    .prepare('SELECT * FROM work_order_milestones WHERE work_order_id = ?')
    .get(Number(id));
  if (!m?.factory_ready) throw new AppError('需先勾选「工厂齐料」才能进入生产中', 400);
  db.prepare(
    `UPDATE work_orders SET status='in_production', updated_at=datetime('now','localtime') WHERE id=?`
  ).run(Number(id));
  return getWorkOrder(id);
}

export function addShipment(id, body, userId) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.status === 'closed') throw new AppError('已结单', 400);
  if (!['in_production', 'partial_shipped', 'preparing'].includes(current.status)) {
    throw new AppError('当前状态不可贴回', 400);
  }
  const quantity = Number(body.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) throw new AppError('贴回数量必须大于 0', 400);
  const shipDate = body.shipDate || new Date().toISOString().slice(0, 10);

  db.prepare(
    `INSERT INTO work_order_shipments (
      work_order_id, ship_date, quantity, express_no, remark, operator_id, stocked
    ) VALUES (?, ?, ?, ?, ?, ?, 0)`
  ).run(
    Number(id),
    shipDate,
    quantity,
    body.expressNo ? String(body.expressNo).trim() : null,
    body.remark ? String(body.remark).trim() : null,
    userId || null
  );
  db.prepare(
    `UPDATE work_orders SET status='partial_shipped', updated_at=datetime('now','localtime') WHERE id=?`
  ).run(Number(id));
  return getWorkOrder(id);
}

export function closeWorkOrder(id, body = {}) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.status === 'closed') throw new AppError('已结单', 400);

  const shippedQty = loadShipments(id).reduce((s, x) => s + Number(x.quantity), 0);
  const planQty = Number(current.plan_qty);
  const stopShip = !!body.stopShip;
  if (shippedQty < planQty && !stopShip) {
    throw new AppError('出货未满计划数量，请勾选「不再出货」并填写原因后结单', 400);
  }
  if (stopShip && shippedQty < planQty && !String(body.stopShipReason || '').trim()) {
    throw new AppError('未出满结单需填写原因', 400);
  }

  db.prepare(
    `UPDATE work_orders SET
      status='closed',
      stop_ship = ?,
      stop_ship_reason = ?,
      updated_at=datetime('now','localtime')
     WHERE id=?`
  ).run(
    stopShip ? 1 : 0,
    stopShip ? String(body.stopShipReason || '').trim() : null,
    Number(id)
  );
  return getWorkOrder(id);
}

/** 将贴回未入库成品转入库（需产品已关联物料） */
export function stockShipment(workOrderId, shipmentId, userId) {
  const db = getDb();
  const wo = getOrderRow(workOrderId);
  if (!wo) throw new AppError('生产单不存在', 404);
  if (!wo.stock_material_id) {
    throw new AppError(
      '产品尚未生成成品 PCBA 库存编码，无法入库。请打开产品档案保存一次',
      400
    );
  }
  const ship = db
    .prepare('SELECT * FROM work_order_shipments WHERE id = ? AND work_order_id = ?')
    .get(Number(shipmentId), Number(workOrderId));
  if (!ship) throw new AppError('贴回记录不存在', 404);
  if (ship.stocked) throw new AppError('该批次已入库', 400);

  const inbound = inboundService.createInbound(
    {
      inboundType: 'other',
      warehouseRemark: `生产贴回入库 ${wo.order_no}`,
      items: [
        {
          materialId: wo.stock_material_id,
          quantity: ship.quantity,
          lotNo: `${wo.order_no}-${ship.id}`,
          remark: ship.remark || '生产待入库转正',
        },
      ],
    },
    userId
  );
  inboundService.confirmInbound(inbound.id, userId);
  db.prepare('UPDATE work_order_shipments SET stocked = 1 WHERE id = ?').run(Number(shipmentId));
  return getWorkOrder(workOrderId);
}

export function deleteWorkOrder(id) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM work_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('生产单不存在', 404);
  if (current.status !== 'draft') throw new AppError('仅未下单可删除', 400);
  const kit = db.prepare('SELECT id FROM kit_orders WHERE work_order_id=? LIMIT 1').get(Number(id));
  if (kit) throw new AppError('已有配料单，不能删除', 400);
  db.prepare('DELETE FROM work_orders WHERE id = ?').run(Number(id));
  return { id: Number(id) };
}
