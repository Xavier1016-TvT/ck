import * as XLSX from 'xlsx';

function pick(row, keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return String(row[key]).trim();
    }
  }
  return '';
}

/** 表头模糊匹配：去空格、忽略大小写、包含关键字 */
function pickLoose(row, keys, { skipIfIncludes = [] } = {}) {
  const hit = pick(row, keys);
  if (hit) return hit;
  const entries = Object.entries(row || {});
  for (const want of keys) {
    const w = String(want).replace(/\s+/g, '').toLowerCase();
    for (const [k, v] of entries) {
      if (v === undefined || v === null || String(v).trim() === '') continue;
      const nk = String(k).replace(/\s+/g, '').toLowerCase();
      if (skipIfIncludes.some((s) => nk.includes(String(s).toLowerCase()))) continue;
      if (nk === w || nk.includes(w)) {
        return String(v).trim();
      }
    }
  }
  return '';
}

/**
 * 解析数量：9000 / 9,000 / 9，000 / 6,000pcs / 3kpcs / 4k
 */
function parseQuantity(raw) {
  if (raw === undefined || raw === null || raw === '') return NaN;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  let s = String(raw).trim().replace(/[,，\s]/g, '');
  if (!s) return NaN;
  let mul = 1;
  if (/k(pcs|pc|p)?$/i.test(s)) {
    mul = 1000;
    s = s.replace(/k(pcs|pc|p)?$/i, '');
  } else {
    s = s.replace(/(pcs|pc|ea|只|个|片|支|套|卷)$/i, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n * mul : NaN;
}

function normalizeHeaderKey(key) {
  return String(key || '')
    .replace(/^\uFEFF/, '')
    .replace(/\s+/g, '')
    .trim();
}

function normalizeRowKeys(row) {
  const next = {};
  for (const [k, v] of Object.entries(row)) {
    next[normalizeHeaderKey(k)] = v;
  }
  return next;
}

const HEADER_HINTS = [
  '型号',
  '规格',
  '数量',
  '编码',
  '料号',
  '新料号',
  '品牌',
  '封装',
  '供应商',
  '送货单号',
  '备注',
  'qty',
  'quantity',
  'spec',
  'model',
];

function cellText(v) {
  return String(v ?? '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function findHeaderRowIndex(matrix) {
  let headerRowIndex = 0;
  let bestScore = 0;
  const scanLimit = Math.min(matrix.length, 30);
  for (let i = 0; i < scanLimit; i += 1) {
    const row = matrix[i] || [];
    let score = 0;
    const seen = new Set();
    for (const cell of row) {
      const t = cellText(cell);
      if (!t) continue;
      for (const hint of HEADER_HINTS) {
        if (t === hint || t.includes(hint)) {
          if (!seen.has(hint)) {
            seen.add(hint);
            score += 1;
          }
          break;
        }
      }
    }
    if (score > bestScore && score >= 2) {
      bestScore = score;
      headerRowIndex = i;
    }
  }
  return { headerRowIndex, headerScore: bestScore };
}

function mapRow(row, idx) {
  const materialCode = pickLoose(row, ['编码', '料号', '新料号', '物料编码', 'materialCode', 'code']);
  const hasModelCol = Boolean(pickLoose(row, ['型号', '规格型号', 'spec', 'model']));
  const spec =
    pickLoose(row, ['型号', '规格型号', 'spec', 'model']) ||
    (!hasModelCol && pickLoose(row, ['规格']) && pickLoose(row, ['封装'])
      ? pickLoose(row, ['规格'])
      : '') ||
    undefined;
  const pkg = hasModelCol
    ? pickLoose(row, ['规格', '封装', 'package'])
    : pickLoose(row, ['封装', '规格', 'package']);
  const quantity = parseQuantity(
    pickLoose(row, ['数量', '入库数量', '出库数量', '实收数量', '实收', 'qty', 'quantity'], {
      skipIfIncludes: ['需求'],
    })
  );
  const brand = pickLoose(row, ['品牌', '厂家', '属性', 'brand', 'manufacturer']) || undefined;
  const supplierName =
    pickLoose(row, ['供应商', '供货商', 'supplier', 'supplierName']) || undefined;
  const expressNo =
    pickLoose(row, ['送货单号', '快递单号', '快递单', '物流单号', 'expressNo', 'deliveryNoteNo']) ||
    undefined;
  const recipient =
    pickLoose(row, ['领用', '领用人', '部门', '产线', '出库对象', 'department', 'recipient']) ||
    undefined;
  const remark = pickLoose(row, ['备注', 'remark']) || undefined;
  const locationRemark =
    pickLoose(row, ['库位备注', '库位', '货位', '建议货位', 'location', 'locationRemark']) ||
    undefined;

  return {
    lineNo: idx + 1,
    materialCode: materialCode || undefined,
    spec: spec || undefined,
    package: pkg || undefined,
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : undefined,
    brand,
    supplierName,
    expressNo,
    recipient,
    department: recipient,
    remark,
    locationRemark,
  };
}

/**
 * 表头识别失败时按列序兜底：
 * 入库 7 列：型号, 规格, 数量, 品牌, 供应商, 备注, 送货单号
 * 出库 6 列：型号, 规格, 数量, 品牌, 备注, 部门
 */
function mapRowByPosition(cells, idx) {
  const c = (i) => {
    const v = cells[i];
    if (v === undefined || v === null) return '';
    return String(v).trim();
  };
  const quantity = parseQuantity(c(2));
  const wide = cells.length >= 7;
  return {
    lineNo: idx + 1,
    materialCode: undefined,
    spec: c(0) || undefined,
    package: c(1) || undefined,
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : undefined,
    brand: c(3) || undefined,
    supplierName: wide ? c(4) || undefined : undefined,
    remark: wide ? c(5) || undefined : c(4) || undefined,
    expressNo: wide ? c(6) || undefined : undefined,
    recipient: wide ? undefined : c(5) || undefined,
    department: wide ? undefined : c(5) || undefined,
    locationRemark: undefined,
  };
}

function isValidItem(it) {
  return Boolean(it.materialCode || it.spec || it.package) && Number.isFinite(it.quantity) && it.quantity > 0;
}

function parseSheet(sheet) {
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  const { headerRowIndex, headerScore } = findHeaderRowIndex(matrix);
  const rows = XLSX.utils
    .sheet_to_json(sheet, { defval: '', range: headerRowIndex })
    .map(normalizeRowKeys);
  let items = rows.map((row, idx) => mapRow(row, idx)).filter(isValidItem);
  if (!items.length) {
    items = matrix
      .slice(headerScore >= 2 ? headerRowIndex + 1 : 1)
      .map((cells, idx) => mapRowByPosition(cells, idx))
      .filter(isValidItem);
  }
  return items;
}

function hasReadableHeaders(sheet) {
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  const { headerRowIndex, headerScore } = findHeaderRowIndex(matrix);
  if (headerScore >= 2) return true;
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '', range: headerRowIndex });
  if (!rows.length) return false;
  const keys = Object.keys(rows[0]).map(normalizeHeaderKey).join('|');
  return /型号|规格|数量|编码|料号|品牌|封装/.test(keys);
}

/**
 * 解析出入库导入表
 * 推荐表头：型号、规格、数量、品牌、供应商、备注、送货单号（入库）
 * 出库可用：型号、规格、数量、品牌、备注、部门/领用
 * 仍兼容：编码（有编码时优先精确匹配）；数量可写 6000 / 6,000pcs
 */
export function parseStockImportFile(file) {
  return file.arrayBuffer().then((buffer) => {
    const data = new Uint8Array(buffer);
    // 先按 UTF-8 读；表头乱码时再按简体中文 Excel 常用 codepage 936 重试
    const attempts = [{}, { codepage: 936 }];
    let best = { items: [], readable: false };
    for (const opts of attempts) {
      try {
        const workbook = XLSX.read(data, { type: 'array', ...opts });
        for (const name of workbook.SheetNames || []) {
          const sheet = workbook.Sheets[name];
          if (!sheet) continue;
          const items = parseSheet(sheet);
          const readable = hasReadableHeaders(sheet);
          if (readable && items.length) return items;
          if (
            items.length > best.items.length ||
            (items.length === best.items.length && readable && !best.readable)
          ) {
            best = { items, readable };
          }
        }
      } catch {
        /* try next encoding */
      }
    }
    return best.items;
  });
}
