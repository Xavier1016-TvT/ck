/**
 * 出入库：匹配确认后生成草稿单据
 */
import { AppError } from '../utils/AppError.js';
import { getDb } from '../db/index.js';
import { upsertMaterialAlias } from './bomMatchService.js';
import { createInbound } from './inboundService.js';
import { createOutbound } from './outboundService.js';
import { getInventoryQty } from './inventoryService.js';

function resolveMatchedItems(rawItems, { requireStock = false } = {}) {
  if (!Array.isArray(rawItems) || !rawItems.length) {
    throw new AppError('明细不能为空', 400);
  }
  const db = getDb();
  return rawItems.map((it, idx) => {
    const lineNo = Number(it.lineNo) || idx + 1;
    const quantity = Number(it.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new AppError(`第 ${lineNo} 行数量必须大于 0`, 400);
    }

    let materialId = it.materialId != null ? Number(it.materialId) : null;
    let materialCode = String(it.materialCode || it.selectedMaterialCode || '').trim();

    if (materialId) {
      const mat = db
        .prepare(
          `SELECT id, material_code, manufacturer, status FROM materials WHERE id = ?`
        )
        .get(materialId);
      if (!mat) throw new AppError(`第 ${lineNo} 行所选物料不存在`, 400);
      if (mat.status !== 1) throw new AppError(`第 ${lineNo} 行物料已停用`, 400);
      materialId = mat.id;
      materialCode = mat.material_code;
    } else if (materialCode) {
      const mat = db
        .prepare(
          `SELECT id, material_code, manufacturer, status FROM materials WHERE UPPER(material_code) = UPPER(?)`
        )
        .get(materialCode);
      if (!mat) throw new AppError(`第 ${lineNo} 行编码不存在：${materialCode}`, 400);
      if (mat.status !== 1) throw new AppError(`第 ${lineNo} 行物料已停用`, 400);
      materialId = mat.id;
      materialCode = mat.material_code;
    } else {
      throw new AppError(`第 ${lineNo} 行尚未选定物料编码`, 400);
    }

    if (requireStock) {
      const stock = getInventoryQty(materialId);
      if (stock + 1e-9 < quantity) {
        throw new AppError(
          `第 ${lineNo} 行库存不足（${materialCode} 当前 ${stock}，出库 ${quantity}）`,
          400
        );
      }
    }

    const brand =
      (it.brand != null ? String(it.brand).trim() : '') ||
      (it.brandIn != null ? String(it.brandIn).trim() : '') ||
      null;
    const supplierName =
      (it.supplierName != null ? String(it.supplierName).trim() : '') || null;
    const expressNo = (it.expressNo != null ? String(it.expressNo).trim() : '') || null;
    const locationRemark =
      (it.locationRemark != null ? String(it.locationRemark).trim() : '') || null;
    const remark = (it.remark != null ? String(it.remark).trim() : '') || null;
    const department =
      (it.department != null ? String(it.department).trim() : '') ||
      (it.recipient != null ? String(it.recipient).trim() : '') ||
      null;

    return {
      lineNo,
      materialId,
      materialCode,
      quantity,
      brand,
      supplierName,
      expressNo,
      locationRemark,
      remark,
      department,
      saveAlias: it.saveAlias !== false,
      bomName: it.bomName || it.materialName || null,
      bomSpec: it.bomSpec || it.spec || null,
      bomBrand: it.bomBrand || brand || null,
      bomPackage: it.bomPackage || it.package || null,
    };
  });
}

function saveAliases(items) {
  for (const it of items) {
    if (!it.saveAlias || !it.materialId) continue;
    if (!it.bomSpec && !it.bomName) continue;
    upsertMaterialAlias({
      bomName: it.bomName,
      bomSpec: it.bomSpec,
      bomBrand: it.bomBrand,
      bomPackage: it.bomPackage,
      materialId: it.materialId,
      materialCode: it.materialCode,
    });
  }
}

/** 匹配确认 → 入库草稿（不直接确认库存） */
export function createInboundFromMatch(body = {}, operatorId) {
  const resolved = resolveMatchedItems(body.items);
  saveAliases(resolved);

  const locSet = [...new Set(resolved.map((it) => it.locationRemark).filter(Boolean))];
  const order = createInbound(
    {
      inboundType: body.inboundType || 'purchase',
      warehouseRemark:
        (body.warehouseRemark ? String(body.warehouseRemark).trim() : '') ||
        (locSet.length === 1 ? locSet[0] : '') ||
        '表格导入匹配',
      items: resolved.map((it) => ({
        materialId: it.materialId,
        quantity: it.quantity,
        supplierName: it.supplierName,
        brand: it.brand,
        expressNo: it.expressNo,
        locationRemark: it.locationRemark,
        remark: it.remark,
      })),
    },
    operatorId
  );

  return { order, imported: resolved.length };
}

/** 匹配确认 → 出库草稿（不直接确认扣库存；确认时再校验库存） */
export function createOutboundFromMatch(body = {}, operatorId) {
  const resolved = resolveMatchedItems(body.items, { requireStock: false });
  saveAliases(resolved);

  const firstDept = resolved.map((r) => r.department).find(Boolean);
  const order = createOutbound(
    {
      outboundType: body.outboundType || 'other',
      department: body.department || firstDept || null,
      expressNo: body.expressNo || null,
      warehouseRemark: body.warehouseRemark || '表格导入匹配',
      items: resolved.map((it) => ({
        materialId: it.materialId,
        quantity: it.quantity,
        brand: it.brand,
        remark: it.remark,
      })),
    },
    operatorId
  );

  return { order, imported: resolved.length };
}
