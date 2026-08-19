import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';

function parseOptionalId(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function assertConfirmed(row, label) {
  if (!row) throw new AppError(`关联的原${label}不存在`, 400);
  if (row.status !== 'confirmed') throw new AppError(`只能关联已确认的${label}`, 400);
}

function emptyRef() {
  return { refInboundOrderId: null, refOutboundOrderId: null, correctionType: null };
}

function parsePair(body) {
  const refIn = parseOptionalId(body.refInboundOrderId);
  const refOut = parseOptionalId(body.refOutboundOrderId);
  const type = body.correctionType ? String(body.correctionType).trim() : null;
  if (!refIn && !refOut && !type) return { empty: true };
  if (refIn && refOut) throw new AppError('补录/冲减不能同时关联入库和出库原单', 400);
  if (!type || (!refIn && !refOut)) {
    throw new AppError('补录/冲减须同时指定关联原单与类型', 400);
  }
  return { refIn, refOut, type, empty: false };
}

/** 入库单：补录入库原单，或冲减出库原单（多出退回） */
export function validateInboundCorrectionRef(db, body) {
  const parsed = parsePair(body);
  if (parsed.empty) return emptyRef();
  const { refIn, refOut, type } = parsed;
  if (refIn) {
    if (type !== 'add') throw new AppError('关联入库原单时类型须为补录', 400);
    assertConfirmed(
      db.prepare('SELECT id, status FROM inbound_orders WHERE id = ?').get(refIn),
      '入库单'
    );
    return { refInboundOrderId: refIn, refOutboundOrderId: null, correctionType: 'add' };
  }
  if (type !== 'cut') throw new AppError('关联出库原单时类型须为冲减', 400);
  assertConfirmed(
    db.prepare('SELECT id, status FROM outbound_orders WHERE id = ?').get(refOut),
    '出库单'
  );
  return { refInboundOrderId: null, refOutboundOrderId: refOut, correctionType: 'cut' };
}

/** 出库单：冲减入库原单，或补录出库原单（少出再出） */
export function validateOutboundCorrectionRef(db, body) {
  const parsed = parsePair(body);
  if (parsed.empty) return emptyRef();
  const { refIn, refOut, type } = parsed;
  if (refIn) {
    if (type !== 'cut') throw new AppError('关联入库原单时类型须为冲减', 400);
    assertConfirmed(
      db.prepare('SELECT id, status FROM inbound_orders WHERE id = ?').get(refIn),
      '入库单'
    );
    return { refInboundOrderId: refIn, refOutboundOrderId: null, correctionType: 'cut' };
  }
  if (type !== 'add') throw new AppError('关联出库原单时类型须为补录', 400);
  assertConfirmed(
    db.prepare('SELECT id, status FROM outbound_orders WHERE id = ?').get(refOut),
    '出库单'
  );
  return { refInboundOrderId: null, refOutboundOrderId: refOut, correctionType: 'add' };
}

export function mapCorrectionRow(r, kind) {
  return {
    kind,
    orderId: r.order_id,
    orderNo: r.order_no,
    status: r.status,
    quantity: r.quantity,
    materialCode: r.material_code,
    materialName: r.material_name,
    spec: r.spec,
    createdAt: r.created_at,
  };
}

export function loadCorrectionsForInbound(orderId) {
  const db = getDb();
  const adds = db
    .prepare(
      `SELECT o.id AS order_id, o.order_no, o.status, o.created_at,
              ii.quantity, m.material_code, m.material_name, m.spec
       FROM inbound_orders o
       JOIN inbound_items ii ON ii.inbound_order_id = o.id
       JOIN materials m ON m.id = ii.material_id
       WHERE o.ref_inbound_order_id = ? AND o.correction_type = 'add'
       ORDER BY o.id DESC`
    )
    .all(Number(orderId))
    .map((r) => mapCorrectionRow(r, 'add'));

  const cuts = db
    .prepare(
      `SELECT o.id AS order_id, o.order_no, o.status, o.created_at,
              oi.quantity, m.material_code, m.material_name, m.spec
       FROM outbound_orders o
       JOIN outbound_items oi ON oi.outbound_order_id = o.id
       JOIN materials m ON m.id = oi.material_id
       WHERE o.ref_inbound_order_id = ? AND o.correction_type = 'cut'
       ORDER BY o.id DESC`
    )
    .all(Number(orderId))
    .map((r) => mapCorrectionRow(r, 'cut'));

  return { adds, cuts, all: [...adds, ...cuts].sort((a, b) => (b.orderId || 0) - (a.orderId || 0)) };
}

export function loadCorrectionsForOutbound(orderId) {
  const db = getDb();
  const adds = db
    .prepare(
      `SELECT o.id AS order_id, o.order_no, o.status, o.created_at,
              oi.quantity, m.material_code, m.material_name, m.spec
       FROM outbound_orders o
       JOIN outbound_items oi ON oi.outbound_order_id = o.id
       JOIN materials m ON m.id = oi.material_id
       WHERE o.ref_outbound_order_id = ? AND o.correction_type = 'add'
       ORDER BY o.id DESC`
    )
    .all(Number(orderId))
    .map((r) => mapCorrectionRow(r, 'add'));

  const cuts = db
    .prepare(
      `SELECT o.id AS order_id, o.order_no, o.status, o.created_at,
              ii.quantity, m.material_code, m.material_name, m.spec
       FROM inbound_orders o
       JOIN inbound_items ii ON ii.inbound_order_id = o.id
       JOIN materials m ON m.id = ii.material_id
       WHERE o.ref_outbound_order_id = ? AND o.correction_type = 'cut'
       ORDER BY o.id DESC`
    )
    .all(Number(orderId))
    .map((r) => mapCorrectionRow(r, 'cut'));

  return { adds, cuts, all: [...adds, ...cuts].sort((a, b) => (b.orderId || 0) - (a.orderId || 0)) };
}

export function optionalItemRefId(v) {
  return parseOptionalId(v);
}
