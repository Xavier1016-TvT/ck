import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import { nextBizNo } from './sequenceService.js';
import { applyInboundToBatch, getInventoryQty } from './inventoryService.js';

const TYPE_LABEL = { purchase: '采购入', return: '退料入', other: '其他入' };

function mapOrder(row, items = []) {
  if (!row) return null;
  const mappedItems = items.map((it) => ({
    id: it.id,
    materialId: it.material_id,
    materialCode: it.material_code,
    materialName: it.material_name,
    spec: it.spec,
    package: it.package,
    quantity: it.quantity,
    lotNo: it.lot_no,
    supplierName: it.supplier_name,
    brand: it.brand,
    expressNo: it.express_no,
    remark: it.remark,
    currentQty: it.current_qty,
  }));
  // 列表展示：明细供应商汇总；兼容旧单头字段
  const supplierFromItems = [
    ...new Set(mappedItems.map((it) => it.supplierName).filter(Boolean)),
  ].join('、');
  return {
    id: row.id,
    orderNo: row.order_no,
    inboundType: row.inbound_type,
    inboundTypeLabel: TYPE_LABEL[row.inbound_type] || row.inbound_type,
    supplierName: supplierFromItems || row.supplier_name || null,
    warehouseRemark: row.warehouse_remark,
    status: row.status,
    operatorId: row.operator_id,
    operatorName: row.operator_name || null,
    confirmedAt: row.confirmed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: mappedItems,
  };
}

function loadItems(orderId) {
  return getDb()
    .prepare(
      `SELECT ii.*, m.material_code, m.material_name, m.spec, m.package,
              IFNULL(inv.quantity, 0) AS current_qty
       FROM inbound_items ii
       JOIN materials m ON m.id = ii.material_id
       LEFT JOIN inventory inv ON inv.material_id = m.id
       WHERE ii.inbound_order_id = ?
       ORDER BY ii.id ASC`
    )
    .all(Number(orderId));
}

function validateItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('请至少添加一条明细', 400);
  }
  const normalized = items.map((it, idx) => {
    const materialId = Number(it.materialId);
    const quantity = Number(it.quantity);
    if (!materialId) throw new AppError(`第 ${idx + 1} 行请选择物料`, 400);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError(`第 ${idx + 1} 行数量必须大于 0`, 400);
    }
    const mat = getDb().prepare('SELECT id, status FROM materials WHERE id = ?').get(materialId);
    if (!mat || mat.status !== 1) throw new AppError(`第 ${idx + 1} 行物料无效或已停用`, 400);
    return {
      materialId,
      quantity,
      lotNo: it.lotNo ? String(it.lotNo).trim() : null,
      supplierName: it.supplierName ? String(it.supplierName).trim() : null,
      brand: it.brand ? String(it.brand).trim() : null,
      expressNo: it.expressNo ? String(it.expressNo).trim() : null,
      remark: it.remark ? String(it.remark).trim() : null,
    };
  });
  return normalized;
}

export function listInbounds(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = [];
  const params = [];

  if (query.status) {
    where.push('o.status = ?');
    params.push(query.status);
  }
  if (query.inboundType) {
    where.push('o.inbound_type = ?');
    params.push(query.inboundType);
  }
  const q = String(query.q || '').trim();
  if (q) {
    where.push(
      `EXISTS (
        SELECT 1 FROM inbound_items ii2
        JOIN materials m2 ON m2.id = ii2.material_id
        WHERE ii2.inbound_order_id = o.id
          AND (
            m2.material_code LIKE ?
            OR m2.material_name LIKE ?
            OR IFNULL(m2.spec,'') LIKE ?
            OR IFNULL(m2.package,'') LIKE ?
            OR IFNULL(ii2.supplier_name,'') LIKE ?
            OR IFNULL(ii2.brand,'') LIKE ?
            OR IFNULL(ii2.express_no,'') LIKE ?
          )
      )`
    );
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db
    .prepare(`SELECT COUNT(*) AS cnt FROM inbound_orders o ${whereSql}`)
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT o.id AS order_id, o.order_no, o.status, o.inbound_type, o.created_at,
              cnt.item_count,
              ii.id AS item_id, ii.quantity, ii.supplier_name, ii.brand, ii.express_no, ii.remark,
              m.material_code, m.material_name, m.spec, m.package
       FROM inbound_orders o
       LEFT JOIN (
         SELECT inbound_order_id, COUNT(*) AS item_count
         FROM inbound_items
         GROUP BY inbound_order_id
       ) cnt ON cnt.inbound_order_id = o.id
       LEFT JOIN inbound_items ii
         ON ii.inbound_order_id = o.id AND IFNULL(cnt.item_count, 0) = 1
       LEFT JOIN materials m ON m.id = ii.material_id
       ${whereSql}
       ORDER BY o.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  return {
    list: rows.map((r) => {
      const itemCount = Number(r.item_count || 0);
      const single = itemCount === 1;
      return {
        id: r.order_id,
        itemId: single ? r.item_id : null,
        itemCount,
        orderNo: r.order_no,
        status: r.status,
        inboundType: r.inbound_type,
        inboundTypeLabel: TYPE_LABEL[r.inbound_type] || r.inbound_type,
        materialCode: single ? r.material_code : null,
        materialName: single ? r.material_name : null,
        spec: single ? r.spec : null,
        package: single ? r.package : null,
        quantity: single ? r.quantity : null,
        supplierName: single ? r.supplier_name : null,
        brand: single ? r.brand : null,
        expressNo: single ? r.express_no : null,
        remark: single ? r.remark : null,
        createdAt: r.created_at,
      };
    }),
    total,
    page,
    pageSize,
  };
}

export function getInbound(id) {
  const row = getDb()
    .prepare(
      `SELECT o.*, u.display_name AS operator_name
       FROM inbound_orders o
       LEFT JOIN users u ON u.id = o.operator_id
       WHERE o.id = ?`
    )
    .get(Number(id));
  if (!row) throw new AppError('入库单不存在', 404);
  return mapOrder(row, loadItems(id));
}

export function createInbound(body, operatorId) {
  const inboundType = body.inboundType || 'purchase';
  if (!['purchase', 'return', 'other'].includes(inboundType)) {
    throw new AppError('入库类型无效', 400);
  }
  const items = validateItems(body.items || []);
  const db = getDb();

  db.exec('BEGIN');
  try {
    const orderNo = nextBizNo('IN', 'IN', 3);
    const result = db
      .prepare(
        `INSERT INTO inbound_orders (
          order_no, inbound_type, supplier_name, warehouse_remark, status, operator_id
        ) VALUES (?, ?, NULL, ?, 'draft', ?)`
      )
      .run(
        orderNo,
        inboundType,
        body.warehouseRemark ? String(body.warehouseRemark).trim() : null,
        operatorId || null
      );
    const orderId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(
      `INSERT INTO inbound_items (
         inbound_order_id, material_id, quantity, lot_no, supplier_name, brand, express_no, remark
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insertItem.run(
        orderId,
        it.materialId,
        it.quantity,
        it.lotNo,
        it.supplierName,
        it.brand,
        it.expressNo,
        it.remark
      );
    }
    db.exec('COMMIT');
    return getInbound(orderId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateInbound(id, body) {
  const db = getDb();
  const current = db.prepare('SELECT * FROM inbound_orders WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('入库单不存在', 404);
  if (current.status !== 'draft') throw new AppError('仅草稿可编辑', 400);

  const inboundType = body.inboundType || current.inbound_type;
  if (!['purchase', 'return', 'other'].includes(inboundType)) {
    throw new AppError('入库类型无效', 400);
  }
  const items = validateItems(body.items || []);

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE inbound_orders SET
        inbound_type = ?, supplier_name = NULL, warehouse_remark = ?,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      inboundType,
      body.warehouseRemark != null
        ? String(body.warehouseRemark).trim()
        : current.warehouse_remark,
      Number(id)
    );
    db.prepare('DELETE FROM inbound_items WHERE inbound_order_id = ?').run(Number(id));
    const insertItem = db.prepare(
      `INSERT INTO inbound_items (
         inbound_order_id, material_id, quantity, lot_no, supplier_name, brand, express_no, remark
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const it of items) {
      insertItem.run(
        Number(id),
        it.materialId,
        it.quantity,
        it.lotNo,
        it.supplierName,
        it.brand,
        it.expressNo,
        it.remark
      );
    }
    db.exec('COMMIT');
    return getInbound(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function confirmInbound(id, operatorId) {
  const db = getDb();
  db.exec('BEGIN');
  try {
    const order = db.prepare('SELECT * FROM inbound_orders WHERE id = ?').get(Number(id));
    if (!order) throw new AppError('入库单不存在', 404);
    if (order.status !== 'draft') throw new AppError('单据已确认或不可确认', 400);
    const items = db
      .prepare('SELECT * FROM inbound_items WHERE inbound_order_id = ?')
      .all(Number(id));
    if (!items.length) throw new AppError('明细为空，无法确认', 400);

    for (const it of items) {
      applyInboundToBatch({
        materialId: it.material_id,
        quantity: it.quantity,
        lotNo: it.lot_no,
        inboundItemId: it.id,
        sourceType: 'inbound',
        refType: 'inbound_order',
        refId: order.id,
        refNo: order.order_no,
        operatorId,
        remark: it.remark,
      });
    }

    db.prepare(
      `UPDATE inbound_orders SET
        status = 'confirmed', operator_id = ?, confirmed_at = datetime('now', 'localtime'),
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(operatorId || null, Number(id));

    db.exec('COMMIT');
    return getInbound(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function deleteInbound(id) {
  const db = getDb();
  const order = db.prepare('SELECT * FROM inbound_orders WHERE id = ?').get(Number(id));
  if (!order) throw new AppError('入库单不存在', 404);
  if (order.status !== 'draft') throw new AppError('仅草稿可删除', 400);
  db.prepare('DELETE FROM inbound_items WHERE inbound_order_id = ?').run(Number(id));
  db.prepare('DELETE FROM inbound_orders WHERE id = ?').run(Number(id));
  return true;
}

/**
 * 表格导入入库：按编码匹配物料，生成入库单并直接确认（库存增加）
 * rows: [{ materialCode, quantity, spec?, package?, recipient?, brand?, expressNo?, remark? }]
 */
export function importInbound(body, operatorId) {
  const rows = Array.isArray(body?.items) ? body.items : [];
  if (!rows.length) throw new AppError('没有可导入的数据', 400);

  const db = getDb();
  const findByCode = db.prepare(
    `SELECT id, material_code, material_name, spec, package, manufacturer, status
     FROM materials WHERE material_code = ?`
  );
  const resolved = [];
  const failed = [];

  rows.forEach((row, idx) => {
    const code = String(row.materialCode || row.material_code || '').trim();
    const quantity = Number(row.quantity);
    if (!code) {
      failed.push({ line: idx + 1, materialCode: code, message: '编码为空' });
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      failed.push({ line: idx + 1, materialCode: code, message: '数量必须大于 0' });
      return;
    }
    const mat = findByCode.get(code);
    if (!mat) {
      failed.push({ line: idx + 1, materialCode: code, message: '物料档案中不存在该编码' });
      return;
    }
    if (mat.status !== 1) {
      failed.push({ line: idx + 1, materialCode: code, message: '物料已停用' });
      return;
    }

    const tipSpec = row.spec != null ? String(row.spec).trim() : '';
    const tipPkg = row.package != null ? String(row.package).trim() : '';
    if (tipSpec && mat.spec && tipSpec !== String(mat.spec).trim()) {
      failed.push({
        line: idx + 1,
        materialCode: code,
        message: `规格不一致（表：${tipSpec}，档案：${mat.spec}）`,
      });
      return;
    }
    if (tipPkg && mat.package && tipPkg !== String(mat.package).trim()) {
      failed.push({
        line: idx + 1,
        materialCode: code,
        message: `封装不一致（表：${tipPkg}，档案：${mat.package}）`,
      });
      return;
    }

    const supplierName =
      (row.supplierName ? String(row.supplierName).trim() : '') ||
      (row.recipient ? String(row.recipient).trim() : '') ||
      null;
    const brand =
      (row.brand ? String(row.brand).trim() : '') ||
      (mat.manufacturer ? String(mat.manufacturer).trim() : '') ||
      null;
    const expressNo = row.expressNo ? String(row.expressNo).trim() : null;
    const remark = row.remark ? String(row.remark).trim() : null;

    resolved.push({
      materialId: mat.id,
      quantity,
      supplierName,
      brand,
      expressNo,
      remark,
    });
  });

  if (!resolved.length) {
    throw new AppError(
      `没有有效明细可导入${failed[0] ? `（如 ${failed[0].materialCode}: ${failed[0].message}）` : ''}`,
      400
    );
  }

  const order = createInbound(
    {
      inboundType: body.inboundType || 'purchase',
      warehouseRemark: body.warehouseRemark || '表格导入',
      items: resolved,
    },
    operatorId
  );

  const confirmed = confirmInbound(order.id, operatorId);
  return {
    order: confirmed,
    imported: resolved.length,
    failed,
  };
}

export function previewQty(materialId) {
  return getInventoryQty(materialId);
}
