import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import {
  PRODUCT_CATEGORY_PCBA,
  PRODUCT_CATEGORY_SEMI,
  PRODUCT_KIND,
  PRODUCT_KIND_LABEL,
  normalizeProductKind,
  isBoardKind,
  categoryForKind,
  resolveProductCodePrefix,
} from '../constants/products.js';
import { saveBase64File } from './uploadService.js';
import { nextSerialFromCodes } from '../utils/codeSerial.js';

function mapProduct(row, knowledge = null) {
  if (!row) return null;
  return {
    id: row.id,
    productCode: row.product_code,
    category: row.category,
    productName: row.product_name,
    model: row.model,
    spec: row.spec,
    package: row.package,
    unit: row.unit,
    brand: row.brand,
    materialId: row.material_id,
    materialCode: row.material_code || null,
    materialSpec: row.pcb_spec || null,
    stockMaterialId: row.stock_material_id || null,
    stockMaterialCode: row.stock_material_code || null,
    stockImagePath: row.stock_image_path || null,
    kind: row.kind || PRODUCT_KIND.assembly,
    kindLabel:
      PRODUCT_KIND_LABEL[normalizeProductKind(row.kind)] || PRODUCT_KIND_LABEL.assembly,
    remark: row.remark,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    knowledge: knowledge
      ? {
          description: knowledge.description,
          datasheetPath: knowledge.datasheet_path,
          alternateParts: knowledge.alternate_parts,
          notes: knowledge.notes,
          applications: knowledge.applications,
          extraImages: parseExtraImages(knowledge.extra_images),
          updatedAt: knowledge.updated_at,
        }
      : null,
    extraImages: knowledge ? parseExtraImages(knowledge.extra_images) : [],
  };
}

function isPcbMaterial(id) {
  if (!id) return false;
  const mat = getDb().prepare('SELECT category FROM materials WHERE id = ?').get(Number(id));
  return !!mat && String(mat.category || '').toLowerCase() === 'pcb';
}

function loadKnowledge(productId) {
  return getDb()
    .prepare('SELECT * FROM product_knowledge WHERE product_id = ?')
    .get(Number(productId));
}

function parseExtraImages(raw) {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
    return Array.isArray(v)
      ? v.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 2)
      : [];
  } catch {
    return [];
  }
}

export function listProducts(query = {}) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const offset = (page - 1) * pageSize;
  const where = ['1=1'];
  const params = [];
  const q = String(query.q || '').trim();
  if (q) {
    where.push(
      `(p.product_code LIKE ? OR p.product_name LIKE ? OR IFNULL(p.brand,'') LIKE ? OR IFNULL(p.remark,'') LIKE ?)`
    );
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (query.kind === 'board' || query.kind === 'component') {
    where.push(`IFNULL(p.kind, 'assembly') IN (?, ?)`);
    params.push(PRODUCT_KIND.assembly, PRODUCT_KIND.semi);
  } else if (query.kind) {
    where.push('p.kind = ?');
    params.push(normalizeProductKind(query.kind));
  }
  if (query.status !== undefined && query.status !== '') {
    where.push('p.status = ?');
    params.push(Number(query.status));
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const db = getDb();
  const total = db
    .prepare(`SELECT COUNT(*) AS cnt FROM products p ${whereSql}`)
    .get(...params).cnt;
  const rows = db
    .prepare(
      `SELECT p.*,
              pcb.material_code AS material_code,
              pcb.spec AS pcb_spec,
              stock.material_code AS stock_material_code,
              kn.image_path AS stock_image_path
       FROM products p
       LEFT JOIN materials pcb ON pcb.id = p.material_id
       LEFT JOIN materials stock ON stock.id = p.stock_material_id
       LEFT JOIN material_knowledge kn ON kn.material_id = p.stock_material_id
       ${whereSql}
       ORDER BY p.product_code ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);
  return {
    list: rows.map((r) => mapProduct(r)),
    total,
    page,
    pageSize,
  };
}

function loadComponents(projectId) {
  return getDb()
    .prepare(
      `SELECT c.*, a.product_code AS assembly_code, a.product_name AS assembly_name,
              a.material_id AS pcb_material_id, a.stock_material_id,
              (SELECT b.id FROM boms b
                WHERE b.product_id = a.id AND b.status='active'
                ORDER BY b.id DESC LIMIT 1) AS latest_bom_id
       FROM product_components c
       JOIN products a ON a.id = c.assembly_id
       WHERE c.project_id = ?
       ORDER BY c.sort_no ASC, c.id ASC`
    )
    .all(Number(projectId))
    .map((r) => ({
      id: r.id,
      assemblyId: r.assembly_id,
      assemblyCode: r.assembly_code,
      assemblyName: r.assembly_name,
      qtyPer: Number(r.qty_per) || 1,
      sortNo: r.sort_no,
      remark: r.remark || null,
      latestBomId: r.latest_bom_id || null,
    }));
}

export function getProduct(id) {
  const row = getDb()
    .prepare(
      `SELECT p.*,
              pcb.material_code AS material_code,
              pcb.spec AS pcb_spec,
              stock.material_code AS stock_material_code,
              kn.image_path AS stock_image_path
       FROM products p
       LEFT JOIN materials pcb ON pcb.id = p.material_id
       LEFT JOIN materials stock ON stock.id = p.stock_material_id
       LEFT JOIN material_knowledge kn ON kn.material_id = p.stock_material_id
       WHERE p.id = ?`
    )
    .get(Number(id));
  if (!row) throw new AppError('产品不存在', 404);
  const mapped = mapProduct(row, loadKnowledge(id));
  if (mapped.kind === PRODUCT_KIND.project) {
    mapped.components = loadComponents(id);
  }
  return mapped;
}

function validateBody(body, requireAll = true) {
  const productCode = String(body.productCode || '').trim();
  const productName = String(body.productName || '').trim();
  if (requireAll || body.productCode !== undefined) {
    if (!productCode) throw new AppError('产品编码不能为空', 400);
  }
  if (requireAll || body.productName !== undefined) {
    if (!productName) throw new AppError('产品名称不能为空', 400);
  }
  let materialId = null;
  if (body.materialId != null && String(body.materialId).trim() !== '') {
    materialId = Number(body.materialId);
    if (!Number.isFinite(materialId)) throw new AppError('关联 PCB 无效', 400);
    const mat = getDb()
      .prepare('SELECT id, category FROM materials WHERE id = ?')
      .get(materialId);
    if (!mat) throw new AppError('关联 PCB 不存在', 400);
    if (String(mat.category || '').toLowerCase() !== 'pcb') {
      throw new AppError('关联物料必须是 PCB 空板，不能选成品 PCBA', 400);
    }
  }
  const categoryRaw =
    body.category !== undefined && body.category !== null && String(body.category).trim() !== ''
      ? String(body.category).trim()
      : PRODUCT_CATEGORY_PCBA;
  const kind = normalizeProductKind(body.kind, PRODUCT_KIND.assembly);
  const category =
    kind === PRODUCT_KIND.semi
      ? PRODUCT_CATEGORY_SEMI
      : kind === PRODUCT_KIND.project
        ? categoryRaw || PRODUCT_CATEGORY_PCBA
        : PRODUCT_CATEGORY_PCBA;
  return {
    productCode,
    productName,
    category,
    kind,
    model: body.model ? String(body.model).trim() : null,
    spec: body.spec ? String(body.spec).trim() : null,
    package: body.package ? String(body.package).trim() : null,
    unit: body.unit ? String(body.unit).trim() : 'PCS',
    brand: body.brand ? String(body.brand).trim() : null,
    materialId: kind === PRODUCT_KIND.project ? null : materialId,
    remark: body.remark ? String(body.remark).trim() : null,
  };
}

/**
 * 产品编码建议：沿用原 PCBA 物料规则 A + 1 + 4位流水 → A10001
 */
export function suggestProductCode(body = {}) {
  const kind = normalizeProductKind(
    body.kind,
    String(body.category || '') === PRODUCT_CATEGORY_SEMI ? PRODUCT_KIND.semi : PRODUCT_KIND.assembly
  );
  const category = categoryForKind(kind);
  const prefix = resolveProductCodePrefix(category, kind);
  const serial = nextProductSerial(prefix);
  const productCode = `${prefix}${String(serial).padStart(4, '0')}`;
  return {
    productCode,
    category,
    prefix,
    serial,
    rule:
      kind === PRODUCT_KIND.semi
        ? '半成品 MOD：大类M+子类D+4位流水'
        : 'PCBA：大类A+子类1+4位流水',
    example: kind === PRODUCT_KIND.semi ? 'MD0001' : 'A10001',
  };
}

function nextProductSerial(prefix) {
  const db = getDb();
  const like = `${String(prefix).replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
  const productRows = db
    .prepare(`SELECT product_code AS code FROM products WHERE product_code LIKE ? ESCAPE '\\'`)
    .all(like);
  const materialRows = db
    .prepare(`SELECT material_code AS code FROM materials WHERE material_code LIKE ? ESCAPE '\\'`)
    .all(like);
  return nextSerialFromCodes(
    [...productRows, ...materialRows].map((row) => row.code),
    prefix
  );
}

function normalizeBoardKey(text) {
  return String(text || '')
    .toUpperCase()
    .replace(/PCBA/g, '')
    .replace(/PCB/g, '')
    .replace(/成品/g, '')
    .replace(/裸板/g, '')
    .replace(/空板/g, '')
    .replace(/已贴片/g, '')
    .replace(/[\s\-_/\\().,，。·]/g, '')
    .replace(/（/g, '')
    .replace(/）/g, '')
    .replace(/【/g, '')
    .replace(/】/g, '')
    .replace(/\[/g, '')
    .replace(/\]/g, '');
}

function briefPcb(row, score = 0) {
  if (!row) return null;
  return {
    id: row.id,
    materialCode: row.material_code,
    materialName: row.material_name,
    spec: row.spec,
    package: row.package,
    category: row.category,
    score,
  };
}

/** 按产品名称/型号找同名或相近的 PCB 空板 */
export function findPcbCandidates({ productName, model, spec } = {}) {
  const keys = [productName, model, spec]
    .map(normalizeBoardKey)
    .filter((k) => k.length >= 2);
  if (!keys.length) return [];
  const db = getDb();
  const pcbs = db
    .prepare(
      `SELECT * FROM materials
       WHERE status = 1 AND LOWER(IFNULL(category, '')) = 'pcb'`
    )
    .all();
  const scored = [];
  for (const m of pcbs) {
    const fields = [m.spec, m.material_name, m.material_code, m.package, m.remark]
      .map(normalizeBoardKey)
      .filter(Boolean);
    let best = 0;
    for (const k of keys) {
      for (const f of fields) {
        if (f === k) best = Math.max(best, 100);
        else if (f.includes(k) || k.includes(f)) best = Math.max(best, 70);
      }
    }
    if (best > 0) scored.push(briefPcb(m, best));
  }
  scored.sort((a, b) => b.score - a.score || String(a.materialCode).localeCompare(b.materialCode));
  return scored;
}

export function pickUniquePcb(query = {}) {
  const list = findPcbCandidates(query);
  const exact = list.filter((x) => x.score >= 100);
  if (exact.length === 1) return exact[0];
  if (exact.length === 0 && list.length === 1 && list[0].score >= 70) return list[0];
  return null;
}

export function suggestPcbMaterial(body = {}) {
  const candidates = findPcbCandidates(body).slice(0, 8);
  return {
    material: pickUniquePcb(body),
    candidates,
  };
}

function resolvePcbMaterialId(data) {
  if (data.materialId) return data.materialId;
  return pickUniquePcb({
    productName: data.productName,
    model: data.model,
    spec: data.spec,
  })?.id || null;
}

/**
 * 为产品建立/复用成品库存物料（同产品编码），贴回入库用。
 * 单板 → PCBA；半成品 → MOD。不占用 PCB 空板物料。
 */
function stockMetaForKind(kind) {
  if (normalizeProductKind(kind) === PRODUCT_KIND.semi) {
    return { category: 'mod', subcategory: 'MOD', package: 'MOD' };
  }
  return { category: 'pcba', subcategory: '已贴片', package: 'PCBA' };
}

function ensureProductStockMaterial(data, { existingStockId = null } = {}) {
  const db = getDb();
  const meta = stockMetaForKind(data.kind);
  const code = String(data.productCode).trim();

  function applyTo(id) {
    const taken = db
      .prepare('SELECT id FROM materials WHERE UPPER(material_code) = UPPER(?) AND id != ?')
      .get(code, Number(id));
    if (taken) throw new AppError('库存物料编码已被占用，无法改产品编码', 400);
    db.prepare(
      `UPDATE materials SET
         material_code = ?,
         material_name = ?,
         package = ?,
         manufacturer = COALESCE(?, manufacturer),
         unit = ?,
         category = ?,
         subcategory = ?,
         updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      code,
      data.productName,
      meta.package,
      data.brand || null,
      data.unit || 'PCS',
      meta.category,
      meta.subcategory,
      Number(id)
    );
    return Number(id);
  }

  if (existingStockId) {
    const mat = db
      .prepare('SELECT id, category FROM materials WHERE id = ?')
      .get(Number(existingStockId));
    if (mat && String(mat.category || '').toLowerCase() !== 'pcb') {
      return applyTo(mat.id);
    }
  }

  const existing = db
    .prepare('SELECT id, category FROM materials WHERE UPPER(material_code) = UPPER(?)')
    .get(code);
  if (existing) {
    if (String(existing.category || '').toLowerCase() === 'pcb') {
      return null;
    }
    return applyTo(existing.id);
  }

  const result = db
    .prepare(
      `INSERT INTO materials (
         material_code, material_name, spec, package, category, subcategory,
         unit, manufacturer, mpn, min_stock, remark, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, 1)`
    )
    .run(
      code,
      data.productName,
      data.productName,
      meta.package,
      meta.category,
      meta.subcategory,
      data.unit || 'PCS',
      data.brand || null,
      data.remark ? `产品库存：${data.remark}` : '产品成品库存物料'
    );
  const materialId = Number(result.lastInsertRowid);
  db.prepare(`INSERT INTO inventory (material_id, quantity) VALUES (?, 0)`).run(materialId);
  db.prepare(
    `INSERT INTO material_knowledge (material_id, description, alternate_parts, notes, applications)
     VALUES (?, '', '', '', '')`
  ).run(materialId);
  return materialId;
}

/** 启动时：把误挂的 PCBA 挪到成品库存，并按名称补关联 PCB 空板 */
export function relinkProductBoardMaterials() {
  const db = getDb();
  if (!db.prepare(`PRAGMA table_info(products)`).all().some((c) => c.name === 'stock_material_id')) {
    return 0;
  }
  const products = db.prepare('SELECT * FROM products').all();
  let linked = 0;
  for (const p of products) {
    if ((p.kind || PRODUCT_KIND.assembly) === PRODUCT_KIND.project) continue;
    let pcbId = p.material_id || null;
    let stockId = p.stock_material_id || null;
    if (pcbId) {
      const mat = db.prepare('SELECT id, category FROM materials WHERE id = ?').get(pcbId);
      if (mat && String(mat.category || '').toLowerCase() === 'pcba') {
        if (!stockId) stockId = pcbId;
        pcbId = null;
      }
    }
    if (!pcbId) {
      const hit = pickUniquePcb({
        productName: p.product_name,
        model: p.model,
        spec: p.spec,
      });
      if (hit) {
        pcbId = hit.id;
        linked += 1;
      }
    }
    if (!stockId) {
      stockId = ensureProductStockMaterial(
        {
          productCode: p.product_code,
          productName: p.product_name,
          brand: p.brand,
          unit: p.unit,
          remark: p.remark,
          kind: p.kind,
        },
        { existingStockId: stockId }
      );
    }
    if (pcbId !== p.material_id || stockId !== p.stock_material_id) {
      db.prepare(
        `UPDATE products SET material_id = ?, stock_material_id = ?,
         updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(pcbId, stockId, p.id);
    }
  }
  return linked;
}

export function createProduct(body) {
  const data = validateBody(body, true);
  const db = getDb();
  const exists = db
    .prepare('SELECT id FROM products WHERE product_code = ?')
    .get(data.productCode);
  if (exists) throw new AppError('产品编码已存在', 400);

  db.exec('BEGIN');
  try {
    const isProject = data.kind === PRODUCT_KIND.project;
    const pcbId = isProject ? data.materialId : resolvePcbMaterialId(data);
    const stockId = isProject ? null : ensureProductStockMaterial(data, {});
    const result = db
      .prepare(
        `INSERT INTO products (
          product_code, category, product_name, model, spec, package, unit, brand,
          material_id, stock_material_id, kind, remark
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.productCode,
        data.category,
        data.productName,
        data.model,
        data.spec,
        data.package,
        data.unit,
        data.brand,
        pcbId,
        stockId,
        data.kind,
        data.remark
      );
    const id = Number(result.lastInsertRowid);
    db.prepare(
      `INSERT INTO product_knowledge (product_id, description, alternate_parts, notes, applications)
       VALUES (?, '', '', '', '')`
    ).run(id);
    db.exec('COMMIT');
    return getProduct(id);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function assertKindChange(db, current, nextKind) {
  const from = normalizeProductKind(current.kind, PRODUCT_KIND.assembly);
  if (from === nextKind) return;
  if (nextKind === PRODUCT_KIND.project) {
    const bom = db.prepare('SELECT id FROM boms WHERE product_id = ? LIMIT 1').get(current.id);
    if (bom) throw new AppError('该产品已有 BOM，不能改成项目。BOM 要留在单板或半成品上。', 400);
    const usedAsAsm = db
      .prepare('SELECT id FROM product_components WHERE assembly_id = ? LIMIT 1')
      .get(current.id);
    if (usedAsAsm) throw new AppError('该产品已被项目引用，不能改成项目', 400);
    const usedItem = db
      .prepare('SELECT id FROM work_order_items WHERE assembly_id = ? LIMIT 1')
      .get(current.id);
    if (usedItem) throw new AppError('该产品已用于生产单，不能改成项目', 400);
  } else {
    const comps = db
      .prepare('SELECT id FROM product_components WHERE project_id = ? LIMIT 1')
      .get(current.id);
    if (comps) throw new AppError('请先清空组成清单，再改成单板或半成品', 400);
  }
}

export function updateProduct(id, body) {
  const current = getDb().prepare('SELECT * FROM products WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('产品不存在', 404);
  const data = validateBody(
    {
      productCode: body.productCode ?? current.product_code,
      productName: body.productName ?? current.product_name,
      category: body.category !== undefined ? body.category : current.category,
      kind: body.kind !== undefined ? body.kind : current.kind,
      model: body.model !== undefined ? body.model : current.model,
      spec: body.spec !== undefined ? body.spec : current.spec,
      package: body.package !== undefined ? body.package : current.package,
      unit: body.unit !== undefined ? body.unit : current.unit,
      brand: body.brand !== undefined ? body.brand : current.brand,
      materialId:
        body.materialId !== undefined
          ? body.materialId
          : isPcbMaterial(current.material_id)
            ? current.material_id
            : null,
      remark: body.remark !== undefined ? body.remark : current.remark,
    },
    true
  );
  const dup = getDb()
    .prepare('SELECT id FROM products WHERE product_code = ? AND id != ?')
    .get(data.productCode, Number(id));
  if (dup) throw new AppError('产品编码已存在', 400);

  const db = getDb();
  assertKindChange(db, current, data.kind);
  db.exec('BEGIN');
  try {
    const isProject = data.kind === PRODUCT_KIND.project;
    const pcbId = isProject
      ? data.materialId
      : body.materialId !== undefined
        ? data.materialId
        : data.materialId || resolvePcbMaterialId(data);
    const stockId = isProject
      ? null
      : ensureProductStockMaterial(data, {
          existingStockId: current.stock_material_id,
        });

    db.prepare(
      `UPDATE products SET
        product_code=?, category=?, product_name=?, model=?, spec=?, package=?,
        unit=?, brand=?, material_id=?, stock_material_id=?, kind=?, remark=?,
        updated_at=datetime('now','localtime')
       WHERE id=?`
    ).run(
      data.productCode,
      data.category,
      data.productName,
      data.model,
      data.spec,
      data.package,
      data.unit,
      data.brand,
      pcbId,
      stockId,
      data.kind,
      data.remark,
      Number(id)
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getProduct(id);
}

export function updateKnowledge(id, body = {}) {
  const current = getDb().prepare('SELECT id FROM products WHERE id = ?').get(Number(id));
  if (!current) throw new AppError('产品不存在', 404);

  let datasheetPath = body.datasheetPath;
  if (body.datasheetBase64) {
    datasheetPath = saveBase64File(
      'datasheet',
      body.datasheetFileName || 'datasheet.pdf',
      body.datasheetBase64
    );
  }

  let kn = loadKnowledge(id);
  if (!kn) {
    getDb()
      .prepare(
        `INSERT INTO product_knowledge (
          product_id, description, datasheet_path, alternate_parts, notes, applications, extra_images
        ) VALUES (?, '', NULL, '', '', '', '[]')`
      )
      .run(Number(id));
    kn = loadKnowledge(id);
  }

  let extras = parseExtraImages(kn.extra_images);
  if (Array.isArray(body.extraImages)) {
    extras = parseExtraImages(JSON.stringify(body.extraImages));
  }
  if (body.extraImageBase64) {
    if (extras.length >= 2) throw new AppError('最多再加 2 张图片', 400);
    const saved = saveBase64File(
      'product-images',
      body.extraImageFileName || 'product.jpg',
      body.extraImageBase64
    );
    if (saved) extras.push(saved);
  }

  getDb()
    .prepare(
      `UPDATE product_knowledge SET
        description = ?,
        datasheet_path = ?,
        alternate_parts = ?,
        notes = ?,
        applications = ?,
        extra_images = ?,
        updated_at = datetime('now','localtime')
       WHERE product_id = ?`
    )
    .run(
      body.description !== undefined ? body.description : kn.description,
      datasheetPath !== undefined ? datasheetPath : kn.datasheet_path,
      body.alternateParts !== undefined ? body.alternateParts : kn.alternate_parts,
      body.notes !== undefined ? body.notes : kn.notes,
      body.applications !== undefined ? body.applications : kn.applications,
      JSON.stringify(extras),
      Number(id)
    );
  return getProduct(id);
}

export function setProductComponents(id, body = {}) {
  const db = getDb();
  const project = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(id));
  if (!project) throw new AppError('产品不存在', 404);
  if ((project.kind || PRODUCT_KIND.assembly) !== PRODUCT_KIND.project) {
    throw new AppError('只有项目才能维护组成清单', 400);
  }
  const items = Array.isArray(body.items) ? body.items : [];
  const seen = new Set();
  const normalized = items.map((it, idx) => {
    const assemblyId = Number(it.assemblyId);
    if (!assemblyId) throw new AppError(`第 ${idx + 1} 行请选择单板或半成品`, 400);
    if (assemblyId === Number(id)) throw new AppError('项目不能引用自己', 400);
    if (seen.has(assemblyId)) throw new AppError('同一块板不能重复添加', 400);
    seen.add(assemblyId);
    const asm = db.prepare('SELECT id, kind, product_name FROM products WHERE id = ?').get(assemblyId);
    if (!asm) throw new AppError('所选产品不存在', 400);
    if (!isBoardKind(asm.kind)) {
      throw new AppError(`${asm.product_name} 不是单板或半成品，不能加入项目`, 400);
    }
    const qtyPer = it.qtyPer != null && it.qtyPer !== '' ? Number(it.qtyPer) : 1;
    if (!Number.isFinite(qtyPer) || qtyPer <= 0) {
      throw new AppError(`${asm.product_name} 每套数量必须大于 0`, 400);
    }
    return {
      assemblyId,
      qtyPer,
      sortNo: Number(it.sortNo) || idx + 1,
      remark: it.remark ? String(it.remark).trim() : null,
    };
  });

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM product_components WHERE project_id = ?').run(Number(id));
    const ins = db.prepare(
      `INSERT INTO product_components (project_id, assembly_id, qty_per, sort_no, remark)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const it of normalized) {
      ins.run(Number(id), it.assemblyId, it.qtyPer, it.sortNo, it.remark);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getProduct(id);
}

export function deleteProduct(id) {
  const db = getDb();
  const row = db.prepare('SELECT id FROM products WHERE id = ?').get(Number(id));
  if (!row) throw new AppError('产品不存在', 404);
  const used = db
    .prepare('SELECT id FROM work_orders WHERE product_id = ? LIMIT 1')
    .get(Number(id));
  if (used) throw new AppError('产品已关联生产单，不能删除', 400);
  const bom = db.prepare('SELECT id FROM boms WHERE product_id = ? LIMIT 1').get(Number(id));
  if (bom) throw new AppError('产品已关联 BOM，请先处理 BOM', 400);
  const usedItem = db
    .prepare('SELECT id FROM work_order_items WHERE assembly_id = ? LIMIT 1')
    .get(Number(id));
  if (usedItem) throw new AppError('单板已用于生产单，不能删除', 400);
  const usedComp = db
    .prepare(
      'SELECT id FROM product_components WHERE project_id = ? OR assembly_id = ? LIMIT 1'
    )
    .get(Number(id), Number(id));
  if (usedComp) throw new AppError('已在项目单板清单中使用，不能删除', 400);
  db.prepare('DELETE FROM products WHERE id = ?').run(Number(id));
  return { id: Number(id) };
}
