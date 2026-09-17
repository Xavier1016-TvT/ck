import { summary as looseSummary } from './looseMaterialService.js';
import { LOCATION_EXPR } from './stockQueryService.js';
import { getDb } from '../db/index.js';
import { COCKPIT_STATUS_LABEL, cockpitStatusExpr } from '../constants/production.js';
import { PRODUCT_KIND_LABEL } from '../constants/products.js';

const LIMIT = 5;
const MIN_LEN = 1;

const PO_STATUS_LABEL = {
  pending: '待采购',
  ordering: '采购中',
  partial: '部分到货',
  done: '采购完成',
  cancelled: '已取消',
};

function trimQ(q) {
  return String(q || '').trim();
}

function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, '\\$&');
}

function likeAll(q) {
  return `%${escapeLike(q)}%`;
}

function likePrefix(q) {
  return `${escapeLike(q)}%`;
}

function cockpitLabel(row) {
  const key = row.cockpit_status || 'draft';
  return COCKPIT_STATUS_LABEL[key] || key;
}

function purchaseStatusLabel(row) {
  if (Number(row.cancelled) === 1) return PO_STATUS_LABEL.cancelled;
  if (row.status === 'done') return PO_STATUS_LABEL.done;
  const ordered = Number(row.ordered_qty) || 0;
  const received = Number(row.received_qty) || 0;
  if (row.status === 'ordering' && received > 0 && received + 1e-9 < ordered) {
    return PO_STATUS_LABEL.partial;
  }
  return PO_STATUS_LABEL[row.status] || row.status;
}

function mapProduction(row) {
  const plan = Number(row.plan_qty) || 0;
  return {
    id: row.id,
    orderNo: row.order_no,
    title: row.order_no,
    subtitle: `${row.product_name || '-'} · 需求 ${plan} · ${cockpitLabel(row)}`,
    href: `/production/${row.id}`,
    score: Number(row.score) || 2,
  };
}

function mapPurchase(row) {
  const status = purchaseStatusLabel(row);
  const hint = row.hint_label ? `${row.hint_label} · ` : '';
  return {
    id: row.id,
    orderNo: row.order_no,
    title: row.order_no,
    subtitle: `${hint}${status}${row.supplier_name ? ` · ${row.supplier_name}` : ''}`.trim(),
    href: `/purchases/${row.id}`,
    score: Number(row.score) || 2,
  };
}

function mapMaterial(row) {
  const brand = row.manufacturer || null;
  const pkg = row.package || null;
  const qty = row.quantity != null ? Number(row.quantity) : null;
  const sub = [
    row.spec || null,
    brand,
    pkg,

  ].filter(Boolean);
  return {
    id: row.id,
    materialCode: row.material_code,
    formalStock: { quantity: qty, unit: row.unit || 'PCS', location: row.location || '' },
    looseMaterials: looseSummary(row.id),
    title: row.material_code,
    subtitle: sub.join(' · ') || '-',
    href: `/materials?openId=${row.id}`,
    score: Number(row.score) || 2,
  };
}

function mapProduct(row, kind) {
  const kindLabel = PRODUCT_KIND_LABEL[kind] || kind;
  const bomPart = row.bom_count > 0 ? ` · BOM ${row.bom_count}` : '';
  return {
    id: row.id,
    productCode: row.product_code,
    title: row.product_name || row.product_code,
    subtitle: `${kindLabel}${row.product_code ? ` · ${row.product_code}` : ''}${bomPart}`,
    href: `/products/${row.id}`,
    score: Number(row.score) || 2,
  };
}

function mapSupplier(row) {
  return {
    id: row.id,
    name: row.name,
    title: row.name,
    subtitle: row.remark || '供应商',
    href: `/purchases/suppliers?q=${encodeURIComponent(row.name)}`,
    score: Number(row.score) || 2,
  };
}

function searchProduction(db, q) {
  const fuzzy = likeAll(q);
  const prefix = likePrefix(q);
  return db
    .prepare(
      `SELECT wo.id, wo.order_no, wo.plan_qty, p.product_name,
              ${cockpitStatusExpr()} AS cockpit_status,
              CASE
                WHEN wo.order_no = ? THEN 0
                WHEN wo.order_no LIKE ? ESCAPE '\\' THEN 1
                WHEN p.product_code = ? THEN 2
                WHEN p.product_code LIKE ? ESCAPE '\\' THEN 3
                ELSE 4
              END AS score
       FROM work_orders wo
       JOIN products p ON p.id = wo.product_id
       WHERE wo.order_no LIKE ? ESCAPE '\\'
          OR p.product_name LIKE ? ESCAPE '\\'
          OR p.product_code LIKE ? ESCAPE '\\'
          OR IFNULL(wo.customer_project, '') LIKE ? ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM work_order_items i
            LEFT JOIN products a ON a.id = i.assembly_id
            WHERE i.work_order_id = wo.id
              AND (
                i.name LIKE ? ESCAPE '\\'
                OR IFNULL(a.product_name, '') LIKE ? ESCAPE '\\'
                OR IFNULL(a.product_code, '') LIKE ? ESCAPE '\\'
              )
          )
       ORDER BY score ASC, wo.id DESC
       LIMIT ?`
    )
    .all(q, prefix, q, prefix, fuzzy, fuzzy, fuzzy, fuzzy, fuzzy, fuzzy, fuzzy, LIMIT)
    .map(mapProduction);
}

function searchPurchases(db, q) {
  const fuzzy = likeAll(q);
  const prefix = likePrefix(q);
  return db
    .prepare(
      `SELECT po.id, po.order_no, po.supplier_name, po.status, po.cancelled,
              IFNULL(SUM(pi.quantity), 0) AS ordered_qty,
              IFNULL(SUM(pi.received_qty), 0) AS received_qty,
              CASE
                WHEN po.order_no = ? THEN 0
                WHEN po.order_no LIKE ? ESCAPE '\\' THEN 1
                ELSE 2
              END AS score,
              (
                SELECT COALESCE(m.material_name, m.material_code)
                FROM purchase_items pi2
                JOIN materials m ON m.id = pi2.material_id
                WHERE pi2.purchase_order_id = po.id
                  AND (
                    m.material_code LIKE ? ESCAPE '\\'
                    OR m.material_name LIKE ? ESCAPE '\\'
                    OR IFNULL(m.spec, '') LIKE ? ESCAPE '\\'
                  )
                LIMIT 1
              ) AS hint_label
       FROM purchase_orders po
       LEFT JOIN purchase_items pi ON pi.purchase_order_id = po.id
       WHERE po.order_no LIKE ? ESCAPE '\\'
          OR IFNULL(po.supplier_name, '') LIKE ? ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM purchase_items pi3
            JOIN materials m ON m.id = pi3.material_id
            WHERE pi3.purchase_order_id = po.id
              AND (
                m.material_code LIKE ? ESCAPE '\\'
                OR m.material_name LIKE ? ESCAPE '\\'
                OR IFNULL(m.spec, '') LIKE ? ESCAPE '\\'
              )
          )
       GROUP BY po.id
       ORDER BY score ASC, po.id DESC
       LIMIT ?`
    )
    .all(q, prefix, fuzzy, fuzzy, fuzzy, fuzzy, fuzzy, fuzzy, fuzzy, fuzzy, LIMIT)
    .map(mapPurchase);
}

function searchMaterials(db, q) {
  const fuzzy = likeAll(q);
  const prefix = likePrefix(q);
  return db
    .prepare(
      `SELECT m.id, m.material_code, m.material_name, m.spec, m.package, m.manufacturer,m.unit, ${LOCATION_EXPR} AS location,
              IFNULL((SELECT i.quantity FROM inventory i WHERE i.material_id = m.id), 0) AS quantity,
              CASE
                WHEN m.material_code = ? THEN 0
                WHEN m.material_code LIKE ? ESCAPE '\\' THEN 1
                ELSE 2
              END AS score
       FROM materials m
       WHERE m.status = 1
         AND (
           m.material_code LIKE ? ESCAPE '\\'
           OR m.material_name LIKE ? ESCAPE '\\'
           OR IFNULL(m.spec, '') LIKE ? ESCAPE '\\'
           OR IFNULL(m.package, '') LIKE ? ESCAPE '\\'
           OR IFNULL(m.manufacturer, '') LIKE ? ESCAPE '\\'
           OR IFNULL(m.subcategory, '') LIKE ? ESCAPE '\\'
         )
       ORDER BY score ASC, m.material_code COLLATE NOCASE ASC
       LIMIT ?`
    )
    .all(q, prefix, fuzzy, fuzzy, fuzzy, fuzzy, fuzzy, fuzzy, LIMIT)
    .map(mapMaterial);
}

function searchProductsByKind(db, q, kind) {
  const fuzzy = likeAll(q);
  const prefix = likePrefix(q);
  return db
    .prepare(
      `SELECT p.id, p.product_code, p.product_name, p.kind,
              CASE
                WHEN p.product_code = ? THEN 0
                WHEN p.product_code LIKE ? ESCAPE '\\' THEN 1
                ELSE 2
              END AS score,
              (SELECT COUNT(*) FROM boms b WHERE b.product_id = p.id AND IFNULL(b.status, 1) = 1) AS bom_count
       FROM products p
       WHERE p.status = 1 AND p.kind = ?
         AND (
           p.product_code LIKE ? ESCAPE '\\'
           OR p.product_name LIKE ? ESCAPE '\\'
           OR IFNULL(p.model, '') LIKE ? ESCAPE '\\'
           OR IFNULL(p.brand, '') LIKE ? ESCAPE '\\'
         )
       ORDER BY score ASC, p.id DESC
       LIMIT ?`
    )
    .all(q, prefix, kind, fuzzy, fuzzy, fuzzy, fuzzy, LIMIT)
    .map((r) => mapProduct(r, kind));
}

function searchSuppliers(db, q) {
  const fuzzy = likeAll(q);
  const prefix = likePrefix(q);
  return db
    .prepare(
      `SELECT s.id, s.name, s.remark,
              CASE
                WHEN s.name = ? THEN 0
                WHEN s.name LIKE ? ESCAPE '\\' THEN 1
                ELSE 2
              END AS score
       FROM suppliers s
       WHERE s.status = 1 AND s.name LIKE ? ESCAPE '\\'
       ORDER BY score ASC, s.name COLLATE NOCASE ASC
       LIMIT ?`
    )
    .all(q, prefix, fuzzy, LIMIT)
    .map(mapSupplier);
}

export function globalSearch(query = {}) {
  const q = trimQ(query.q);
  const empty = {
    q,
    production: [],
    purchases: [],
    materials: [],
    products: [],
    projects: [],
    suppliers: [],
  };
  if (q.length < MIN_LEN) return empty;

  const db = getDb();
  return {
    q,
    production: searchProduction(db, q),
    purchases: searchPurchases(db, q),
    materials: searchMaterials(db, q),
    products: [
      ...searchProductsByKind(db, q, 'assembly'),
      ...searchProductsByKind(db, q, 'semi'),
    ],
    projects: searchProductsByKind(db, q, 'project'),
    suppliers: searchSuppliers(db, q),
  };
}
