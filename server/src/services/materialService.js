import { summary as looseSummary } from './looseMaterialService.js';
import { correctionAvailable } from '../db/materialCorrectionSchema.js';
import { getDb } from '../db/index.js';
import { AppError } from '../utils/AppError.js';
import {
  CATEGORY_LETTER,
  SUBCATEGORY_LETTER,
  getCategoryLabel,
  isValidCategory,
  isValidSubcategory,
  normalizeSubcategory,
  packOptionsFor,
  resolveCategoryCode,
  resolveMaterialCodePrefix,
  resolvePackLetter,
} from '../constants/categories.js';
import { saveBase64File } from './uploadService.js';
import { nextSerialFromCodes } from '../utils/codeSerial.js';

function mapMaterial(row) {
  if (!row) return null;
  return {
    id: row.id,
    correctionRevision: row.correction_revision ?? null,
    correctionEnabled: row.correction_revision != null,
    materialCode: row.material_code,
    materialName: row.material_name,
    spec: row.spec,
    package: row.package ?? null,
    category: row.category,
    categoryLabel: getCategoryLabel(row.category),
    subcategory: row.subcategory,
    brand: row.manufacturer ?? null,
    funcType: row.func_type ?? null,
    remark: row.remark,
    unit: row.unit,
    minStock: row.min_stock,
    status: row.status,
    quantity: row.quantity != null ? Number(row.quantity) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    bomRefCount: row.bom_ref_count != null ? Number(row.bom_ref_count) : undefined,
    prodUseCount: row.prod_use_count != null ? Number(row.prod_use_count) : undefined,
    usageScore: row.usage_score != null ? Number(row.usage_score) : undefined,
  };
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

function mapKnowledge(row) {
  if (!row) {
    return {
      description: '',
      datasheetPath: null,
      alternateParts: '',
      notes: '',
      applications: '',
      packQty: '',
      imagePath: null,
      extraImages: [],
      updatedAt: null,
    };
  }
  return {
    description: row.description || '',
    datasheetPath: row.datasheet_path || null,
    alternateParts: row.alternate_parts || '',
    notes: row.notes || '',
    applications: row.applications || '',
    packQty: row.pack_qty || '',
    imagePath: row.image_path || null,
    extraImages: parseExtraImages(row.extra_images),
    updatedAt: row.updated_at || null,
  };
}

function loadKnowledge(materialId) {
  return getDb()
    .prepare('SELECT * FROM material_knowledge WHERE material_id = ?')
    .get(Number(materialId));
}

function ensureKnowledgeRow(materialId) {
  const db = getDb();
  const mid = Number(materialId);
  const exists = db
    .prepare('SELECT id FROM material_knowledge WHERE material_id = ?')
    .get(mid);
  if (!exists) {
    db.prepare(
      `INSERT INTO material_knowledge (material_id, description, alternate_parts, notes, applications)
       VALUES (?, '', '', '', '')`
    ).run(mid);
  }
}

/** BOM 引用明细 */
export function listMaterialBomRefs(materialId) {
  const db = getDb();
  const mat = db.prepare('SELECT id, material_code FROM materials WHERE id = ?').get(Number(materialId));
  if (!mat) throw new AppError('物料不存在', 404);
  const rows = db
    .prepare(
      `SELECT bi.id AS bom_item_id, bi.quantity, bi.designator, bi.line_no,
              b.id AS bom_id, b.bom_name, b.version, b.status AS bom_status,
              p.id AS product_id, p.product_code, p.product_name
       FROM bom_items bi
       JOIN boms b ON b.id = bi.bom_id
       LEFT JOIN products p ON p.id = b.product_id
       WHERE bi.material_id = ?
          OR UPPER(bi.material_code) = UPPER(?)
       ORDER BY IFNULL(p.product_name, b.bom_name) ASC, b.version ASC, bi.line_no ASC`
    )
    .all(mat.id, mat.material_code);

  return rows.map((r) => ({
    bomItemId: r.bom_item_id,
    bomId: r.bom_id,
    bomName: r.bom_name,
    version: r.version,
    bomStatus: r.bom_status,
    productId: r.product_id,
    productCode: r.product_code,
    productName: r.product_name || '(未绑定产品)',
    quantity: r.quantity,
    designator: r.designator || '',
    lineNo: r.line_no,
  }));
}

function usageStatsForMaterial(materialId, materialCode) {
  const db = getDb();
  const mid = Number(materialId);
  const bomRefCount = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM bom_items
       WHERE material_id = ? OR UPPER(material_code) = UPPER(?)`
    )
    .get(mid, materialCode).cnt;

  const kitUse = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM kit_items ki
       JOIN kit_orders ko ON ko.id = ki.kit_order_id
       WHERE ki.material_id = ? AND ko.status = 'issued'`
    )
    .get(mid).cnt;

  const snapUse = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM work_order_bom_snapshot
       WHERE material_id = ? OR UPPER(material_code) = UPPER(?)`
    )
    .get(mid, materialCode).cnt;

  const prodUseCount = Number(kitUse) + Number(snapUse);
  const usageScore = Number(bomRefCount) * 10 + prodUseCount;
  return { bomRefCount: Number(bomRefCount), prodUseCount, usageScore };
}

function normalizePayload(body, { partial = false } = {}) {
  const data = {};

  if (!partial || body.materialCode !== undefined) {
    data.material_code = String(body.materialCode || '').trim();
  }
  if (!partial || body.materialName !== undefined) {
    data.material_name = String(body.materialName || '').trim();
  }
  if (!partial || body.spec !== undefined) {
    const spec = body.spec != null ? String(body.spec).trim() : '';
    data.spec = spec || null;
  }
  if (!partial || body.package !== undefined) {
    const pkg = body.package != null ? String(body.package).trim() : '';
    data.package = pkg || null;
  }
  if (!partial || body.category !== undefined) {
    data.category = resolveCategoryCode(body.category);
  }
  if (!partial || body.subcategory !== undefined) {
    const rawSub =
      body.subcategory != null && body.subcategory !== ''
        ? String(body.subcategory).trim()
        : null;
    const catForSub =
      data.category ||
      (body.category != null ? resolveCategoryCode(body.category) : null);
    data.subcategory = rawSub ? normalizeSubcategory(catForSub, rawSub) || rawSub : null;
  }
  // 名称不再单独录入：有子分类时名称跟子分类走
  if (data.subcategory && (!data.material_name || body.materialName === undefined || body.materialName === '')) {
    data.material_name = data.subcategory;
  }
  // 品牌：兼容 brand / manufacturer
  if (!partial || body.brand !== undefined || body.manufacturer !== undefined) {
    const brand = body.brand !== undefined ? body.brand : body.manufacturer;
    data.manufacturer = brand != null && brand !== '' ? String(brand).trim() : null;
  }
  if (!partial || body.funcType !== undefined || body.func_type !== undefined) {
    const raw = body.funcType !== undefined ? body.funcType : body.func_type;
    data.func_type = raw != null && String(raw).trim() !== '' ? String(raw).trim() : null;
  }
  if (!partial || body.remark !== undefined) {
    data.remark = body.remark != null ? String(body.remark).trim() : null;
  }

  // 内部默认值（界面不展示）
  if (!partial) {
    data.unit = 'PCS';
    data.mpn = null;
    data.min_stock = 0;
  }

  return data;
}

function validateMaterialData(data, { requireAll = true } = {}) {
  if (requireAll || data.material_code !== undefined) {
    if (!data.material_code) throw new AppError('编码不能为空', 400);
    if (data.material_code.length > 80) throw new AppError('编码过长', 400);
  }
  // 名称已取消录入：与子分类一致，空则用子分类回填
  if (!data.material_name && data.subcategory) {
    data.material_name = String(data.subcategory).trim();
  }
  if (requireAll || data.material_name !== undefined) {
    if (!data.material_name) throw new AppError('子分类不能为空', 400);
  }
  // 必填：编码、分类/子分类、型号。规格、属性选填（PCB 常无规格）
  if (requireAll || data.spec !== undefined) {
    if (requireAll && (!data.spec || !String(data.spec).trim())) {
      throw new AppError('型号不能为空', 400);
    }
  }
  if (requireAll || data.category !== undefined) {
    if (!data.category || !isValidCategory(data.category)) {
      throw new AppError('分类无效', 400);
    }
  }
  if (requireAll || data.subcategory !== undefined) {
    if (requireAll && (!data.subcategory || !String(data.subcategory).trim())) {
      throw new AppError('子分类不能为空', 400);
    }
  }
  if (data.category !== undefined || data.subcategory !== undefined) {
    const category = data.category;
    const subcategory = data.subcategory;
    if (category && subcategory && !isValidSubcategory(category, subcategory)) {
      throw new AppError('子分类与分类不匹配', 400);
    }
  }
}

/** 比对用：去空白/常见标点，小写 */
function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[（）()[\]【】\-_/\\.,，。:：;；%％*×]/gi, '');
}

/**
 * 型号主干：去掉末尾版本后缀，便于 TPS7A7002 / TPS7A7002A / TPS7A7002B 判相似
 * 例：tps7a7002a → tps7a7002
 */
function modelStem(s) {
  let t = normText(s);
  if (!t) return '';
  // 去常见后缀：-A / A / B / A1 / V2 等（保留主体数字）
  t = t.replace(/[-_]?[a-z]\d{0,2}$/i, '');
  // 若剥完过短则退回原串
  if (t.length < 4) return normText(s);
  return t;
}

function briefMaterial(row) {
  return {
    id: row.id,
    materialCode: row.material_code,
    materialName: row.material_name,
    spec: row.spec,
    package: row.package,
    brand: row.manufacturer ?? null,
    remark: row.remark ?? null,
    category: row.category,
    subcategory: row.subcategory,
  };
}

/** 型号/料号相似：完全相同、互相包含、或主干相同 */
function modelSimilar(aRaw, bRaw) {
  const a = normText(aRaw);
  const b = normText(bRaw);
  if (!a || !b) return false;
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length >= 4 && longer.includes(shorter)) return true;
  const sa = modelStem(aRaw);
  const sb = modelStem(bRaw);
  if (sa && sb && sa.length >= 4 && sa === sb) return true;
  return false;
}

function textsSimilar(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length < 2 || b.length < 2) return false;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length >= 3 && longer.includes(shorter)) return true;
  return false;
}

/**
 * 查重复 / 类似物料（字段优先级：型号 > 品牌 > 封装 > 规格/名称 > 描述）
 * - duplicates(强重复): 型号 + 品牌 + 封装 完全一致
 * - similar(模糊): 型号相似（如 TPS7A7002 / TPS7A7002A），或品牌+封装相同且型号空等辅助命中
 */
export function findDuplicateOrSimilar(data, { excludeId = null } = {}) {
  const db = getDb();
  const specN = normText(data.spec);
  const brandN = normText(data.manufacturer ?? data.brand);
  const pkgN = normText(data.package);
  const nameN = normText(data.material_name);
  const remarkN = normText(data.remark);
  const codeN = String(data.material_code || '').trim().toUpperCase();

  let rows;
  if (data.category) {
    rows = db
      .prepare(
        `SELECT id, material_code, material_name, spec, package, manufacturer, remark,
                category, subcategory
         FROM materials WHERE status = 1 AND category = ?`
      )
      .all(data.category);
  } else {
    rows = db
      .prepare(
        `SELECT id, material_code, material_name, spec, package, manufacturer, remark,
                category, subcategory
         FROM materials WHERE status = 1`
      )
      .all();
  }

  const duplicates = [];
  const similar = [];

  for (const row of rows) {
    if (excludeId != null && Number(row.id) === Number(excludeId)) continue;
    if (String(row.material_code || '').trim().toUpperCase() === codeN) continue;

    const rSpec = normText(row.spec);
    const rBrand = normText(row.manufacturer);
    const rPkg = normText(row.package);
    const rName = normText(row.material_name);
    const rRemark = normText(row.remark);

    // 强重复：型号相同，且属性、规格都一致（空也算一致，便于 PCB 只填型号）
    const strongDup =
      specN && specN === rSpec && brandN === rBrand && pkgN === rPkg;

    if (strongDup) {
      duplicates.push({
        ...briefMaterial(row),
        matchLevel: 'strong',
        matchReason: '型号+属性+规格一致',
      });
      continue;
    }

    const reasons = [];
    if (specN && rSpec && modelSimilar(data.spec, row.spec)) {
      reasons.push(specN === rSpec ? '型号相同' : '型号相似');
    }
    if (brandN && rBrand && brandN === rBrand) reasons.push('属性相同');
    if (pkgN && rPkg && pkgN === rPkg) reasons.push('规格相同');
    // 优先级4：规格/名称
    if (nameN && rName && textsSimilar(nameN, rName)) {
      reasons.push(nameN === rName ? '名称相同' : '名称相近');
    }
    // 优先级5：描述
    if (remarkN && rRemark && remarkN.length >= 4 && textsSimilar(remarkN, rRemark)) {
      reasons.push('描述相近');
    }

    // 模糊命中门槛：必须有「型号相似/相同」，或（品牌+封装都相同且型号一侧为空）
    const hasModelHit = reasons.some((r) => r.startsWith('型号'));
    const brandPkgFallback =
      !specN &&
      brandN &&
      pkgN &&
      brandN === rBrand &&
      pkgN === rPkg;
    if (!hasModelHit && !brandPkgFallback) continue;
    if (!reasons.length && brandPkgFallback) {
      reasons.push('品牌+封装相同（当前无型号）');
    }

    similar.push({
      ...briefMaterial(row),
      matchLevel: 'fuzzy',
      matchReason: reasons.join('、'),
    });
  }

  const rank = (item) => {
    if (item.matchLevel === 'strong') return 0;
    if (String(item.matchReason || '').includes('型号相同')) return 1;
    if (String(item.matchReason || '').includes('型号相似')) return 2;
    return 3;
  };
  duplicates.sort((a, b) => String(a.materialCode).localeCompare(String(b.materialCode)));
  similar.sort(
    (a, b) =>
      rank(a) - rank(b) || String(a.materialCode).localeCompare(String(b.materialCode))
  );

  const dupSlice = duplicates.slice(0, 20);
  const simSlice = similar.slice(0, 20);
  return {
    duplicates: dupSlice,
    similar: simSlice,
    matchLevel: dupSlice.length ? 'strong' : simSlice.length ? 'fuzzy' : 'none',
    input: {
      materialCode: data.material_code || null,
      materialName: data.material_name || null,
      spec: data.spec || null,
      brand: data.manufacturer ?? data.brand ?? null,
      package: data.package || null,
      remark: data.remark || null,
    },
  };
}

function assertNoDuplicateContent(data, { excludeId = null, force = false } = {}) {
  const hit = findDuplicateOrSimilar(data, { excludeId });
  const { duplicates, similar } = hit;
  if ((duplicates.length || similar.length) && !force) {
    const level = duplicates.length ? 'strong' : 'fuzzy';
    const list = duplicates.length ? duplicates : similar;
    const sample = list
      .slice(0, 3)
      .map((d) => `${d.materialCode}（${d.matchReason}）`)
      .join('；');
    throw new AppError(
      level === 'strong'
        ? `强重复：型号+品牌+封装与已有档案一致。${sample}`
        : `发现相似物料（型号相近等）：${sample}`,
      409,
      40901,
      {
        duplicates,
        similar,
        needConfirm: true,
        matchLevel: level,
        input: hit.input,
      }
    );
  }
  return hit;
}

/**
 * 建议编码（与属性无关）：同一前缀取最小空流水，如已有 PR0009 而没有 PR0001 则给 PR0001。
 * 大类字母 + 子类字母 + 4 位流水，如 PR0001 / PC0001 / B10001 / MD0001。
 * 电感、二极管、MOS、IC 中间加包装：PL-X0001、SI-T0001。
 */
export function suggestMaterialCode(body = {}) {
  const category = resolveCategoryCode(body.category);
  const subcategory = normalizeSubcategory(
    category,
    body.subcategory != null && body.subcategory !== ''
      ? String(body.subcategory).trim()
      : null
  );
  if (!category || !isValidCategory(category)) {
    throw new AppError('请先选择有效分类', 400);
  }
  if (!subcategory) {
    throw new AppError('请先选择子分类后再生成编码', 400);
  }
  if (!isValidSubcategory(category, subcategory)) {
    throw new AppError('子分类与分类不匹配', 400);
  }

  const packOptions = packOptionsFor(category, subcategory);
  const packLetter = resolvePackLetter(body.pack ?? body.packLetter ?? body.packing);
  if (packOptions && !packLetter) {
    const labels = packOptions.map((o) => o.label).join('/');
    throw new AppError(`请先选择包装（${labels}）后再生成编码`, 400);
  }
  if (packLetter && packOptions && !packOptions.some((o) => o.value === packLetter)) {
    throw new AppError('该子类不支持此包装', 400);
  }

  const prefix = resolveMaterialCodePrefix(category, subcategory, packLetter);
  if (!prefix) throw new AppError('无法识别编码前缀，请选择分类/子类', 400);

  const serial = nextSerialForCodePrefix(prefix, { alsoProducts: prefix === 'A1' });
  const materialCode = `${prefix}${String(serial).padStart(4, '0')}`;
  const letter1 = CATEGORY_LETTER[category];
  const letter2 = SUBCATEGORY_LETTER[`${category}:${subcategory}`];

  return {
    materialCode,
    typeCode: prefix,
    serial,
    prefix,
    pack: packLetter || null,
    rule: packLetter
      ? `大类+子类+包装+流水（${letter1}${letter2}-${packLetter}）`
      : `大类+子类+流水（${letter1}${letter2}）`,
    example: materialCode,
  };
}

function nextSerialForCodePrefix(prefix, { alsoProducts = false } = {}) {
  const db = getDb();
  const like = `${prefix.replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
  const rows = db
    .prepare(
      `SELECT material_code AS code FROM materials
       WHERE material_code LIKE ? ESCAPE '\\'`
    )
    .all(like);
  if (alsoProducts) {
    const productRows = db
      .prepare(
        `SELECT product_code AS code FROM products
         WHERE product_code LIKE ? ESCAPE '\\'`
      )
      .all(like);
    rows.push(...productRows);
  }
  if (correctionAvailable(db)) rows.push(...db.prepare('SELECT code FROM material_code_registry').all());
  return nextSerialFromCodes(
    rows.map((row) => row.code),
    prefix
  );
}

/** 编码是否已存在（唯一 ID 校验） */
export function checkMaterialCode(body = {}) {
  const code = String(body.materialCode || body.material_code || '').trim();
  if (!code) throw new AppError('编码不能为空', 400);
  const excludeId = body.excludeId != null ? Number(body.excludeId) : null;
  const db = getDb();
  if (correctionAvailable(db)) {
    const reserved = db.prepare('SELECT material_id FROM material_code_registry WHERE code=? COLLATE NOCASE').get(code);
    if (reserved && reserved.material_id !== excludeId) return { exists: true, historicalReserved: true, material: { id: reserved.material_id, materialCode: code } };
  }
  const row = db
    .prepare(
      `SELECT id, material_code, material_name, spec, package, manufacturer, remark,
              category, subcategory
       FROM materials
       WHERE UPPER(material_code) = UPPER(?)`
    )
    .get(code);

  if (!row || (excludeId != null && Number(row.id) === excludeId)) {
    return { exists: false, material: null };
  }
  return {
    exists: true,
    material: briefMaterial(row),
  };
}

export function listMaterials(query = {}, db = getDb()) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 50));
  const offset = (page - 1) * pageSize;
  const sort = String(query.sort || 'code').toLowerCase();

  const where = [query.archive === 'inactive' ? 'm.status = 0' : 'm.status = 1'];
  const params = [];

  const keyword = String(query.q || query.keyword || '').trim();
  if (keyword) {
    where.push(
      `(m.material_code LIKE ? OR m.material_name LIKE ? OR IFNULL(m.spec,'') LIKE ? OR IFNULL(m.package,'') LIKE ? OR IFNULL(m.manufacturer,'') LIKE ? OR IFNULL(m.subcategory,'') LIKE ? OR IFNULL(m.func_type,'') LIKE ? OR IFNULL(m.remark,'') LIKE ? ${correctionAvailable(db) ? 'OR EXISTS(SELECT 1 FROM material_code_registry cr WHERE cr.material_id=m.id AND cr.code LIKE ?)' : ''})`
    );
    const like = `%${keyword}%`;
    params.push(like, like, like, like, like, like, like, like);
    if (correctionAvailable(db)) params.push(like);
  }
  const categoryVals = parseFilterList(query.category).map((c) => resolveCategoryCode(c));
  if (categoryVals.length) {
    where.push(`m.category IN (${categoryVals.map(() => '?').join(',')})`);
    params.push(...categoryVals);
  }

  const packageVals = parseFilterList(query.package);
  if (packageVals.length) {
    where.push(`IFNULL(TRIM(m.package), '') IN (${packageVals.map(() => '?').join(',')})`);
    params.push(...packageVals);
  }
  const specVals = parseFilterList(query.spec);
  if (specVals.length) {
    where.push(`IFNULL(TRIM(m.spec), '') IN (${specVals.map(() => '?').join(',')})`);
    params.push(...specVals);
  }
  const subVals = parseFilterList(query.subcategory);
  if (subVals.length) {
    where.push(`IFNULL(TRIM(m.subcategory), '') IN (${subVals.map(() => '?').join(',')})`);
    params.push(...subVals);
  }
  const brandVals = parseFilterList(query.brand || query.manufacturer);
  if (brandVals.length) {
    where.push(`IFNULL(TRIM(m.manufacturer), '') IN (${brandVals.map(() => '?').join(',')})`);
    params.push(...brandVals);
  }
  const funcVals = parseFilterList(query.funcType || query.func_type);
  if (funcVals.length) {
    where.push(`IFNULL(TRIM(m.func_type), '') IN (${funcVals.map(() => '?').join(',')})`);
    params.push(...funcVals);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = db
    .prepare(`SELECT COUNT(*) AS cnt FROM materials m ${whereSql}`)
    .get(...params).cnt;

  let orderSql = 'ORDER BY m.material_code ASC';
  if (sort === 'recent' || sort === 'newest') {
    orderSql = 'ORDER BY m.created_at DESC, m.id DESC';
  } else if (sort === 'usage' || sort === 'frequent' || sort === 'hot') {
    orderSql = 'ORDER BY usage_score DESC, m.material_code ASC';
  }

  const rows = db
    .prepare(
      `SELECT m.*,
         IFNULL((SELECT i.quantity FROM inventory i WHERE i.material_id = m.id), 0) AS quantity,
         (SELECT COUNT(*) FROM bom_items bi
           WHERE bi.material_id = m.id OR UPPER(bi.material_code) = UPPER(m.material_code)
         ) AS bom_ref_count,
         (
           (SELECT COUNT(*) FROM kit_items ki
             JOIN kit_orders ko ON ko.id = ki.kit_order_id
             WHERE ki.material_id = m.id AND ko.status = 'issued')
           +
           (SELECT COUNT(*) FROM work_order_bom_snapshot ws
             WHERE ws.material_id = m.id OR UPPER(ws.material_code) = UPPER(m.material_code))
         ) AS prod_use_count,
         (
           (SELECT COUNT(*) FROM bom_items bi
             WHERE bi.material_id = m.id OR UPPER(bi.material_code) = UPPER(m.material_code)) * 10
           +
           (SELECT COUNT(*) FROM kit_items ki
             JOIN kit_orders ko ON ko.id = ki.kit_order_id
             WHERE ki.material_id = m.id AND ko.status = 'issued')
           +
           (SELECT COUNT(*) FROM work_order_bom_snapshot ws
             WHERE ws.material_id = m.id OR UPPER(ws.material_code) = UPPER(m.material_code))
         ) AS usage_score
       FROM materials m
       ${whereSql}
       ${orderSql}
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);

  return {
    list: rows.map(mapMaterial),
    total,
    page,
    pageSize,
    sort: sort === 'recent' || sort === 'newest'
      ? 'recent'
      : sort === 'usage' || sort === 'frequent' || sort === 'hot'
        ? 'usage'
        : 'code',
  };
}

function parseFilterList(raw) {
  if (raw == null || raw === '') return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(',');
  return [...new Set(arr.map((v) => String(v).trim()).filter(Boolean))];
}

/** 档案表头筛选项（去重） */
export function listMaterialFilterOptions(query = {}) {
  const db = getDb();
  const where = [];
  const params = [];
  if (query.category) {
    where.push('category = ?');
    params.push(resolveCategoryCode(query.category));
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const packages = db
    .prepare(
      `SELECT DISTINCT TRIM(package) AS v FROM materials
       ${whereSql ? `${whereSql} AND` : 'WHERE'} IFNULL(TRIM(package), '') != ''
       ORDER BY v COLLATE NOCASE LIMIT 800`
    )
    .all(...params)
    .map((r) => r.v);
  const specs = db
    .prepare(
      `SELECT DISTINCT TRIM(spec) AS v FROM materials
       ${whereSql ? `${whereSql} AND` : 'WHERE'} IFNULL(TRIM(spec), '') != ''
       ORDER BY v COLLATE NOCASE LIMIT 800`
    )
    .all(...params)
    .map((r) => r.v);
  const subcategories = db
    .prepare(
      `SELECT DISTINCT TRIM(subcategory) AS v FROM materials
       ${whereSql ? `${whereSql} AND` : 'WHERE'} IFNULL(TRIM(subcategory), '') != ''
       ORDER BY v COLLATE NOCASE LIMIT 400`
    )
    .all(...params)
    .map((r) => r.v);
  const brands = db
    .prepare(
      `SELECT DISTINCT TRIM(manufacturer) AS v FROM materials
       ${whereSql ? `${whereSql} AND` : 'WHERE'} IFNULL(TRIM(manufacturer), '') != ''
       ORDER BY v COLLATE NOCASE LIMIT 400`
    )
    .all(...params)
    .map((r) => r.v);
  const funcTypes = db
    .prepare(
      `SELECT DISTINCT TRIM(func_type) AS v FROM materials
       ${whereSql ? `${whereSql} AND` : 'WHERE'} IFNULL(TRIM(func_type), '') != ''
       ORDER BY v COLLATE NOCASE LIMIT 400`
    )
    .all(...params)
    .map((r) => r.v);

  return { packages, specs, subcategories, brands, funcTypes };
}

export function getMaterialById(id) {
  const row = getDb()
    .prepare(
      `SELECT m.*,
         IFNULL((SELECT i.quantity FROM inventory i WHERE i.material_id = m.id), 0) AS quantity
       FROM materials m WHERE m.id = ?`
    )
    .get(Number(id));
  if (!row) throw new AppError('物料不存在', 404);
  ensureKnowledgeRow(row.id);
  const base = mapMaterial(row);
  const stats = usageStatsForMaterial(row.id, row.material_code);
  const bomRefs = listMaterialBomRefs(row.id);
  return {
    ...base,
    looseMaterials: looseSummary(row.id),
    ...stats,
    bomRefs,
    knowledge: mapKnowledge(loadKnowledge(row.id)),
  };
}

export function updateMaterialKnowledge(id, body = {}) {
  const mid = Number(id);
  const current = getDb().prepare('SELECT id FROM materials WHERE id = ?').get(mid);
  if (!current) throw new AppError('物料不存在', 404);
  ensureKnowledgeRow(mid);

  let datasheetPath = body.datasheetPath;
  if (body.datasheetBase64) {
    datasheetPath = saveBase64File(
      'datasheet',
      body.datasheetFileName || 'datasheet.pdf',
      body.datasheetBase64
    );
  }

  let imagePath = body.imagePath;
  if (body.imageBase64) {
    imagePath = saveBase64File(
      'material-images',
      body.imageFileName || 'material.jpg',
      body.imageBase64
    );
  }

  const kn = loadKnowledge(mid);
  let extras = parseExtraImages(kn.extra_images);
  if (Array.isArray(body.extraImages)) {
    extras = parseExtraImages(JSON.stringify(body.extraImages));
  }
  if (body.extraImageBase64) {
    if (extras.length >= 2) throw new AppError('最多再加 2 张图片', 400);
    const saved = saveBase64File(
      'material-images',
      body.extraImageFileName || 'material.jpg',
      body.extraImageBase64
    );
    if (saved) extras.push(saved);
  }

  getDb()
    .prepare(
      `UPDATE material_knowledge SET
        description = ?,
        datasheet_path = ?,
        alternate_parts = ?,
        notes = ?,
        applications = ?,
        pack_qty = ?,
        image_path = ?,
        extra_images = ?,
        updated_at = datetime('now', 'localtime')
       WHERE material_id = ?`
    )
    .run(
      body.description !== undefined ? body.description : kn.description,
      datasheetPath !== undefined ? datasheetPath : kn.datasheet_path,
      body.alternateParts !== undefined ? body.alternateParts : kn.alternate_parts,
      body.notes !== undefined ? body.notes : kn.notes,
      body.applications !== undefined ? body.applications : kn.applications,
      body.packQty !== undefined ? (body.packQty != null ? String(body.packQty).trim() : null) : kn.pack_qty,
      imagePath !== undefined ? imagePath : kn.image_path,
      JSON.stringify(extras),
      mid
    );
  return getMaterialById(mid);
}

export function prepareMaterialCreation(body, db) {
  const data = normalizePayload(body, { partial: false });
  validateMaterialData(data, { requireAll: true });

  const exists = db
    .prepare('SELECT id FROM materials WHERE UPPER(material_code) = UPPER(?)')
    .get(data.material_code);
  if (exists) {
    throw new AppError('编码已存在', 409, 40902, {
      needConfirm: false,
      codeExists: true,
      material: briefMaterial(
        db
          .prepare(
            `SELECT id, material_code, material_name, spec, package, manufacturer, remark,
                    category, subcategory FROM materials WHERE UPPER(material_code) = UPPER(?)`
          )
          .get(data.material_code)
      ),
    });
  }

  if (correctionAvailable(db) && db.prepare('SELECT 1 FROM material_code_registry WHERE code=? COLLATE NOCASE').get(data.material_code)) {
    throw new AppError('编码已被当前或历史物料永久占用', 409);
  }
  return data;
}

export function insertMaterial(db, data) {
  const result = db
    .prepare(
      `INSERT INTO materials (
        material_code, material_name, spec, package, category, subcategory,
        unit, manufacturer, func_type, mpn, min_stock, remark, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(
      data.material_code,
      data.material_name,
      data.spec ?? null,
      data.package ?? null,
      data.category,
      data.subcategory ?? null,
      data.unit || 'PCS',
      data.manufacturer ?? null,
      data.func_type ?? null,
      data.mpn ?? null,
      data.min_stock ?? 0,
      data.remark ?? null
    );

  const materialId = Number(result.lastInsertRowid);
  db.prepare(`INSERT INTO inventory (material_id, quantity) VALUES (?, 0)`).run(materialId);
  db.prepare(
    `INSERT INTO material_knowledge (material_id, description, alternate_parts, notes, applications)
     VALUES (?, '', '', '', '')`
  ).run(materialId);

  return materialId;
}

export function createMaterial(body) {
  const db = getDb();
  const data = prepareMaterialCreation(body, db);
  assertNoDuplicateContent(data, { force: !!body.forceConfirm });
  db.exec("BEGIN");
  let materialId;
  try {
    materialId = insertMaterial(db, data);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return getMaterialById(materialId);
}

export function updateMaterial(id, body) {
  const current = getDb()
    .prepare('SELECT * FROM materials WHERE id = ?')
    .get(Number(id));
  if (!current) throw new AppError('物料不存在', 404);
  if (correctionAvailable(getDb()) && (body.correctionRevision == null || Number(body.correctionRevision) !== current.correction_revision)) throw new AppError('档案已变化或版本信息缺失，请重新打开后保存', 409);

  const data = normalizePayload(body, { partial: true });
  const merged = {
    material_code: data.material_code ?? current.material_code,
    material_name: data.material_name ?? current.material_name,
    spec: data.spec !== undefined ? data.spec : current.spec,
    package: data.package !== undefined ? data.package : current.package,
    category: data.category ?? current.category,
    subcategory: data.subcategory !== undefined ? data.subcategory : current.subcategory,
    unit: current.unit || 'PCS',
    manufacturer: data.manufacturer !== undefined ? data.manufacturer : current.manufacturer,
    func_type: data.func_type !== undefined ? data.func_type : current.func_type,
    mpn: current.mpn,
    min_stock: current.min_stock ?? 0,
    remark: data.remark !== undefined ? data.remark : current.remark,
  };
  validateMaterialData(merged, { requireAll: true });

  if (String(merged.material_code).toUpperCase() !== String(current.material_code).toUpperCase()) {
    const exists = getDb()
      .prepare(
        'SELECT id FROM materials WHERE UPPER(material_code) = UPPER(?) AND id != ?'
      )
      .get(merged.material_code, Number(id));
    if (exists) {
      throw new AppError('编码已存在', 409, 40902, {
        needConfirm: false,
        codeExists: true,
        material: briefMaterial(
          getDb()
            .prepare(
              `SELECT id, material_code, material_name, spec, package, manufacturer, remark,
                      category, subcategory FROM materials
               WHERE UPPER(material_code) = UPPER(?) AND id != ?`
            )
            .get(merged.material_code, Number(id))
        ),
      });
    }
  }

  assertNoDuplicateContent(merged, {
    excludeId: Number(id),
    force: !!body.forceConfirm,
  });

  getDb()
    .prepare(
      `UPDATE materials SET
        material_code = ?, material_name = ?, spec = ?, package = ?, category = ?, subcategory = ?,
        unit = ?, manufacturer = ?, func_type = ?, mpn = ?, min_stock = ?, remark = ?,
        updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    )
    .run(
      merged.material_code,
      merged.material_name,
      merged.spec,
      merged.package,
      merged.category,
      merged.subcategory,
      merged.unit,
      merged.manufacturer,
      merged.func_type,
      merged.mpn,
      merged.min_stock,
      merged.remark,
      Number(id)
    );

  return getMaterialById(id);
}

export function updateMaterialStatus(id, status) {
  const statusNum = Number(status);
  if (![0, 1].includes(statusNum)) {
    throw new AppError('状态值无效', 400);
  }

  const current = getDb()
    .prepare('SELECT id FROM materials WHERE id = ?')
    .get(Number(id));
  if (!current) throw new AppError('物料不存在', 404);

  getDb()
    .prepare(
      `UPDATE materials SET status = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    )
    .run(statusNum, Number(id));

  return getMaterialById(id);
}

function tableHasColumn(db, table, column) {
  try {
    return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  } catch {
    return false;
  }
}

function countByMaterial(db, table, mid) {
  try {
    return Number(db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE material_id = ?`).get(mid)?.c || 0);
  } catch {
    return 0;
  }
}

/**
 * 删除物料档案（导入/手工新建均可）
 * 有库存、批次或业务单据引用时不允许删；档案附属（知识卡/别名/零库存行）一并清掉
 */
export function deleteMaterial(id) {
  const db = getDb();
  const mid = Number(id);
  const current = db.prepare('SELECT id, material_code FROM materials WHERE id = ?').get(mid);
  if (!current) throw new AppError('物料不存在', 404);

  if (db.prepare('SELECT id FROM loose_material_records WHERE material_id=? LIMIT 1').get(mid)) throw new AppError('物料已有散料登记，不能删除（可改停用）', 400);

  const qty = Number(
    db.prepare('SELECT IFNULL(quantity, 0) AS q FROM inventory WHERE material_id = ?').get(mid)
      ?.q || 0
  );
  if (qty > 0) {
    throw new AppError(`物料 ${current.material_code} 仍有库存 ${qty}，不能删除`, 400);
  }

  const batchCnt = countByMaterial(db, 'inventory_batches', mid);
  if (batchCnt > 0) {
    throw new AppError(`物料 ${current.material_code} 仍有批次记录，不能删除`, 400);
  }

  const inboundCnt = countByMaterial(db, 'inbound_items', mid);
  const outboundCnt = countByMaterial(db, 'outbound_items', mid);
  const adjustCnt = countByMaterial(db, 'adjust_items', mid);
  if (inboundCnt + outboundCnt + adjustCnt > 0) {
    throw new AppError(
      `物料 ${current.material_code} 已有入出库/盘点单据，不能删除（可改停用）`,
      400
    );
  }

  const bomCnt = countByMaterial(db, 'bom_items', mid);
  if (bomCnt > 0) {
    throw new AppError(
      `物料 ${current.material_code} 已被 ${bomCnt} 条 BOM 明细引用，请先从 BOM 里去掉再删`,
      400
    );
  }

  const woSnapCnt = countByMaterial(db, 'work_order_bom_snapshot', mid);
  if (woSnapCnt > 0) {
    throw new AppError(`物料 ${current.material_code} 已用于生产单，不能删除`, 400);
  }

  const purchaseCnt = countByMaterial(db, 'purchase_items', mid);
  if (purchaseCnt > 0) {
    throw new AppError(`物料 ${current.material_code} 已有采购单，不能删除`, 400);
  }

  const kitCnt = countByMaterial(db, 'kit_items', mid);
  if (kitCnt > 0) {
    throw new AppError(`物料 ${current.material_code} 已有配料单，不能删除`, 400);
  }

  const txnCnt = countByMaterial(db, 'stock_transactions', mid);
  if (txnCnt > 0) {
    throw new AppError(`物料 ${current.material_code} 已有库存流水，不能删除`, 400);
  }

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM inventory WHERE material_id = ?').run(mid);
    if (tableHasColumn(db, 'material_knowledge', 'material_id')) {
      db.prepare('DELETE FROM material_knowledge WHERE material_id = ?').run(mid);
    }
    if (tableHasColumn(db, 'material_aliases', 'material_id')) {
      db.prepare('DELETE FROM material_aliases WHERE material_id = ?').run(mid);
    }
    if (tableHasColumn(db, 'products', 'material_id')) {
      db.prepare('UPDATE products SET material_id = NULL WHERE material_id = ?').run(mid);
    }
    if (tableHasColumn(db, 'products', 'stock_material_id')) {
      db.prepare('UPDATE products SET stock_material_id = NULL WHERE stock_material_id = ?').run(mid);
    }
    if (tableHasColumn(db, 'products', 'stock_material_id')) {
      db.prepare('UPDATE products SET stock_material_id = NULL WHERE stock_material_id = ?').run(
        mid
      );
    }
    db.prepare('DELETE FROM materials WHERE id = ?').run(mid);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    if (String(err.message || '').toLowerCase().includes('foreign key')) {
      throw new AppError(
        `物料 ${current.material_code} 仍被其他资料引用，不能删除`,
        400
      );
    }
    throw err;
  }

  return { id: mid, materialCode: current.material_code };
}

/**
 * 批量导入编码
 * 已存在编码跳过；返回统计
 */
export function importMaterials(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('没有可导入的数据', 400);
  }

  const result = {
    total: items.length,
    created: 0,
    skipped: 0,
    updated: 0,
    failed: [],
    similarWarnings: [],
  };

  const db = getDb();
  const findStmt = db.prepare(
    `SELECT id, material_name, spec, package, subcategory, manufacturer, remark
     FROM materials WHERE material_code = ?`
  );
  const insertMaterial = db.prepare(
    `INSERT INTO materials (
      material_code, material_name, spec, package, category, subcategory,
      unit, manufacturer, func_type, mpn, min_stock, remark, status
    ) VALUES (?, ?, ?, ?, ?, ?, 'PCS', ?, ?, NULL, 0, ?, 1)`
  );
  const insertInventory = db.prepare(
    `INSERT INTO inventory (material_id, quantity) VALUES (?, 0)`
  );
  const patchEmpty = db.prepare(
    `UPDATE materials SET
      material_name = CASE WHEN IFNULL(TRIM(material_name),'') = '' THEN ? ELSE material_name END,
      spec = CASE WHEN IFNULL(TRIM(spec),'') = '' THEN ? ELSE spec END,
      package = CASE WHEN IFNULL(TRIM(package),'') = '' THEN ? ELSE package END,
      subcategory = CASE WHEN IFNULL(TRIM(subcategory),'') = '' THEN ? ELSE subcategory END,
      manufacturer = CASE WHEN IFNULL(TRIM(manufacturer),'') = '' THEN ? ELSE manufacturer END,
      remark = CASE WHEN IFNULL(TRIM(remark),'') = '' THEN ? ELSE remark END,
      updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  );

  const seenCodes = new Set();
  const seenContent = new Map(); // norm(name|spec|pkg) -> materialCode

  db.exec('BEGIN');
  try {
    for (let i = 0; i < items.length; i += 1) {
      const row = items[i] || {};
      const line = i + 1;
      try {
        const data = normalizePayload(row, { partial: false });
        validateMaterialData(data, { requireAll: true });
        const codeKey = String(data.material_code).trim().toUpperCase();
        if (seenCodes.has(codeKey)) {
          result.failed.push({
            line,
            materialCode: data.material_code,
            message: '导入文件内编码重复',
          });
          continue;
        }

        const existing = findStmt.get(data.material_code);
        if (existing) {
          const beforeEmpty =
            !existing.spec ||
            !String(existing.spec).trim() ||
            !existing.package ||
            !String(existing.package).trim() ||
            !existing.manufacturer ||
            !String(existing.manufacturer).trim();
          const hasFill =
            (data.spec && String(data.spec).trim()) ||
            (data.package && String(data.package).trim()) ||
            (data.manufacturer && String(data.manufacturer).trim()) ||
            (data.subcategory && String(data.subcategory).trim()) ||
            (data.remark && String(data.remark).trim());

          if (beforeEmpty && hasFill) {
            patchEmpty.run(
              data.material_name || existing.material_name,
              data.spec ?? null,
              data.package ?? null,
              data.subcategory ?? null,
              data.manufacturer ?? null,
              data.remark ?? null,
              existing.id
            );
            result.updated += 1;
          } else {
            result.skipped += 1;
          }
          seenCodes.add(codeKey);
          continue;
        }

        // 导入内强重复键：型号+属性+规格
        const contentKey = `${normText(data.spec)}|${normText(data.manufacturer)}|${normText(data.package)}`;
        if (contentKey !== '||' && seenContent.has(contentKey)) {
          result.failed.push({
            line,
            materialCode: data.material_code,
            message: `与导入文件内 ${seenContent.get(contentKey)} 强重复（型号+属性+规格）`,
          });
          continue;
        }

        const { duplicates, similar } = findDuplicateOrSimilar(data);
        if (duplicates.length) {
          result.failed.push({
            line,
            materialCode: data.material_code,
            message: `与已有物料强重复：${duplicates
              .slice(0, 2)
              .map((d) => d.materialCode)
              .join('、')}（型号+属性+规格）`,
          });
          continue;
        }
        if (similar.length) {
          result.similarWarnings.push({
            line,
            materialCode: data.material_code,
            materialName: data.material_name,
            similar: similar.slice(0, 5),
          });
        }

        const inserted = insertMaterial.run(
          data.material_code,
          data.material_name,
          data.spec ?? null,
          data.package ?? null,
          data.category,
          data.subcategory ?? null,
          data.manufacturer ?? null,
          data.func_type ?? null,
          data.remark ?? null
        );
        insertInventory.run(Number(inserted.lastInsertRowid));
        seenCodes.add(codeKey);
        if (contentKey !== '||') seenContent.set(contentKey, data.material_code);
        result.created += 1;
      } catch (err) {
        result.failed.push({
          line,
          materialCode: row.materialCode || row.material_code || '',
          message: err.message || '导入失败',
        });
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return result;
}
