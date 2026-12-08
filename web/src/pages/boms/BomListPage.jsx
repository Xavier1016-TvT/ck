import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from 'antd';
import { PlusOutlined, ReloadOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import * as XLSX from 'xlsx';
import { useNavigate, useLocation } from 'react-router-dom';
import Table from '../../components/StickyTable';
import { createBom, deleteBom, fetchBoms, previewBomMatch, reimportBom } from '../../api/boms';
import { createMaterial, fetchMaterials, suggestMaterialCode, checkSimilarMaterial } from '../../api/materials';
import { confirmMaterialUniqueness } from '../../components/SimilarMaterialAlert';
import { fetchCategories } from '../../api/meta';
import { fetchProducts } from '../../api/products';
import { packOptionsForSubcategory } from '../../constants/materialCodePack';
import { productBindOptions } from '../../constants/productKinds';
import { useAuth } from '../../auth/AuthContext';
import { isDnpBomLine } from '../../utils/bomDnp';
import { countDesignators, resolveBomQuantity } from '../../utils/bomDesignator';

const { Title, Text } = Typography;

/** 操作列：按编码/型号/名称搜索物料并手动对料 */
function MaterialSearchSelect({ value, label, onSelect, placeholder = '搜索编码/型号对料' }) {
  const [options, setOptions] = useState([]);
  const [fetching, setFetching] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  async function doSearch(keyword) {
    const q = String(keyword || '').trim();
    if (!q) {
      setOptions([]);
      return;
    }
    setFetching(true);
    try {
      const data = await fetchMaterials({ q, pageSize: 40 });
      const list = data?.list || [];
      setOptions(
        list.map((m) => ({
          value: m.id,
          label: `${m.materialCode}｜${m.spec || '-'}｜${m.package || '-'}｜${m.brand || '-'}`,
          spec: m.spec,
          package: m.package,
          brand: m.brand,
          code: m.materialCode,
          material: m,
        }))
      );
    } catch {
      setOptions([]);
    } finally {
      setFetching(false);
    }
  }

  const mergedOptions =
    value && label && !options.some((o) => o.value === value)
      ? [{ value, label, code: String(label).split('｜')[0] }, ...options]
      : options;

  return (
    <Select
      showSearch
      allowClear
      filterOption={false}
      placeholder={placeholder}
      style={{ width: '100%' }}
      popupMatchSelectWidth={false}
      listHeight={360}
      optionLabelProp="code"
      value={value || undefined}
      options={mergedOptions}
      optionRender={(ori) => {
        const m = ori.data?.material;
        return (
          <div style={{ lineHeight: 1.35, whiteSpace: 'normal', padding: '2px 0', userSelect: 'text' }}>
            <div style={{ fontWeight: 600 }}>{m?.materialCode || ori.data?.code || ori.data?.label}</div>
            <div style={{ color: 'rgba(0,0,0,0.55)', fontSize: 12, wordBreak: 'break-all' }}>
              型号 {m?.spec || ori.data?.spec || '-'}
            </div>
            <div style={{ color: 'rgba(0,0,0,0.55)', fontSize: 12, wordBreak: 'break-all' }}>
              规格 {m?.package || ori.data?.package || '-'}
              {' · '}
              品牌 {m?.brand || ori.data?.brand || '-'}
            </div>
          </div>
        );
      }}
      styles={{ popup: { root: { minWidth: 480, maxWidth: 720 } } }}
      notFoundContent={fetching ? '搜索中…' : '输入关键字搜索物料库'}
      onSearch={(kw) => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => doSearch(kw), 280);
      }}
      onChange={(id, opt) => {
        if (!id) return;
        const mat = opt?.material || { id, materialCode: String(opt?.label || '').split('｜')[0] };
        onSelect?.(mat);
      }}
    />
  );
}

function pick(row, keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return String(row[key]).trim();
    }
  }
  return '';
}

/** 表头模糊匹配（去空格、忽略大小写、包含关键字） */
function pickLoose(row, keys) {
  const hit = pick(row, keys);
  if (hit) return hit;
  const entries = Object.entries(row || {});
  for (const want of keys) {
    const w = String(want).replace(/\s+/g, '').toLowerCase();
    for (const [k, v] of entries) {
      if (v === undefined || v === null || String(v).trim() === '') continue;
      const nk = String(k).replace(/\s+/g, '').toLowerCase();
      if (nk === w || nk.includes(w) || w.includes(nk)) {
        return String(v).trim();
      }
    }
  }
  return '';
}

function normalizeRow(row) {
  const out = {};
  for (const [k, v] of Object.entries(row || {})) {
    out[String(k).replace(/\s+/g, '').trim()] = v;
  }
  return out;
}

function parseQuantity(raw) {
  if (raw === undefined || raw === null || raw === '') return 0;
  if (typeof raw === 'number') return raw;
  const s = String(raw).replace(/,/g, '').trim();
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

const HEADER_HINTS = [
  '用量',
  '数量',
  'quantity',
  'qty',
  '编码',
  '料号',
  '物料编码',
  '型号',
  '规格',
  '封装',
  '位号',
  'designator',
  'comment',
  'description',
  'footprint',
  'partnumber',
];

function cellText(v) {
  return String(v ?? '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/**
 * 自动找表头行（支持第 1 行是文件名/标题，第 2 行才是表头）
 * 标准表头：编码 / 型号 / 规格 / 用量 / 位号
 */
export function readBomSheetRows(sheet) {
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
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
    // 至少命中 2 个典型表头字段才认作表头行
    if (score > bestScore && score >= 2) {
      bestScore = score;
      headerRowIndex = i;
    }
  }

  // 从识别到的表头行开始转对象
  const rows = XLSX.utils.sheet_to_json(sheet, {
    defval: '',
    range: headerRowIndex,
  });
  return { headerRowIndex, rows, headerScore: bestScore };
}

/** 只认「用量」列；避开「需求量/需求数量」（那是生产套数×用量，不是 BOM） */
function pickBomQtyRaw(row) {
  const exact = pick(row, ['用量', 'Qty', 'Quantity', 'quantity', 'Qty.']);
  if (exact) return exact;
  const entries = Object.entries(row || {});
  for (const want of ['用量', 'qty', 'quantity']) {
    const w = String(want).replace(/\s+/g, '').toLowerCase();
    for (const [k, v] of entries) {
      if (v === undefined || v === null || String(v).trim() === '') continue;
      const nk = String(k).replace(/\s+/g, '').toLowerCase();
      if (nk.includes('需求') || nk.includes('demand') || nk.includes('required')) continue;
      // 「数量」仅精确匹配，避免误吃「需求数量」
      if (want === '用量' || want === 'quantity') {
        if (nk === w || nk === '数量') return String(v).trim();
      } else if (nk === w) {
        return String(v).trim();
      }
    }
  }
  return '';
}

/**
 * 解析 BOM 明细
 * 表头约定：编码、型号、规格、用量、位号
 * - 型号 = 物料档案「型号」(spec)
 * - 规格 = 物料档案「封装」(package)
 * - 用量 = 位号个数（有位号时强制以此为准；不是生产需求量）
 * 兼容旧 Altium：Comment→型号，Footprint→规格
 */
export function parseBomItems(rows) {
  return rows
    .map((raw, idx) => {
      const r = normalizeRow(raw);
      const qtyRaw = pickBomQtyRaw(r);
      const qtyFromCol = parseQuantity(qtyRaw);
      const materialCode = pickLoose(r, [
        '编码',
        '料号',
        '新料号',
        '物料编码',
        'materialCode',
        'PartNumber',
        'Manufacturer Part Number',
        'ManufacturerPartNumber',
        'ManufacturerPartNumber1',
      ]);

      const model = pickLoose(r, [
        '型号',
        '规格型号',
        '料号型号',
        'Comment',
        'Value',
        'MPN',
        'model',
        'Part',
      ]);

      const pkg =
        pick(r, ['规格', '封装', '封装形式', 'Footprint', 'Package', 'package']) ||
        pickLoose(r, ['Footprint', 'Package', '封装形式', '封装']) ||
        // Description is a fallback only; existing explicit specifications and
        // footprints retain their established priority.
        String(Object.entries(r).find(([key]) => cellText(key) === 'description')?.[1] ?? '').trim();

      const brand = pickLoose(r, ['品牌', '厂家', '制造商', 'Manufacturer', 'brand', '厂商']);
      const designator = pickLoose(r, ['位号', 'Designator', 'designator', 'RefDes']);
      const remark = pickLoose(r, ['备注', 'remark', 'Note']) || undefined;
      const fitted = pickLoose(r, ['Fitted', '贴装', '装配', '是否贴装', 'Populate', '装配与否']);
      const dnp = isDnpBomLine({
        quantityRaw: qtyRaw,
        materialCode,
        spec: model,
        materialName: model,
        remark,
        fitted,
      });

      const refCount = countDesignators(designator);
      const quantity = resolveBomQuantity({
        designator,
        quantity: qtyFromCol,
        dnp,
      });

      if (!dnp && !(quantity > 0)) return null;
      if (!materialCode && !model && !pkg && !dnp) return null;

      return {
        lineNo: idx + 1,
        materialCode: materialCode || undefined,
        spec: model || undefined,
        package: pkg || undefined,
        brand: brand || undefined,
        quantity: quantity ?? 0,
        quantityRaw: qtyRaw,
        quantityFromColumn: qtyFromCol || undefined,
        quantityFromDesignator: refCount || undefined,
        designator: designator || undefined,
        remark: remark || (dnp ? '不贴' : undefined),
        fitted: fitted || undefined,
        dnp,
      };
    })
    .filter(Boolean);
}

export function parseBomMatrix(matrix) {
  const parsed = readBomSheetRows(XLSX.utils.aoa_to_sheet(matrix));
  return { headerRowIndex: parsed.headerRowIndex, items: parseBomItems(parsed.rows) };
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function statusTag(status) {
  if (status === 'nc') return <Tag>不贴</Tag>;
  if (status === 'auto') return <Tag color="green">自动匹配</Tag>;
  if (status === 'multiple') return <Tag color="orange">多个候选</Tag>;
  if (status === 'resolved') return <Tag color="blue">已选定</Tag>;
  if (status === 'created') return <Tag color="cyan">新建编码</Tag>;
  return <Tag color="red">未找到</Tag>;
}

export default function BomListPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const navigate = useNavigate();
  const location = useLocation();
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [reimportTarget, setReimportTarget] = useState(null);
  const [matchOpen, setMatchOpen] = useState(false);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [parsed, setParsed] = useState({ items: [], fileName: '', base64: '', meta: null });
  const parsedRef = useRef(parsed);
  parsedRef.current = parsed;
  const [fileList, setFileList] = useState([]);
  const [matchLines, setMatchLines] = useState([]);
  const [matchSummary, setMatchSummary] = useState(null);
  const [matching, setMatching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const [createOpen, setCreateOpen] = useState(false);
  const [createLineKey, setCreateLineKey] = useState(null);
  const [createForm] = Form.useForm();
  const [creating, setCreating] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const data = await fetchBoms({ page, pageSize, q });
      setList(data.list || []);
      setTotal(data.total || 0);
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [page, pageSize]);

  function loadProducts() {
    fetchProducts({ page: 1, pageSize: 200 })
      .then((d) => setProducts(d.list || []))
      .catch(() => {});
  }

  useEffect(() => {
    loadProducts();
    fetchCategories()
      .then(setCategories)
      .catch(() => {});
  }, []);

  function resetImportState() {
    const empty = { items: [], fileName: '', base64: '', meta: null };
    parsedRef.current = empty;
    setParsed(empty);
    setFileList([]);
    setMatchLines([]);
    setMatchSummary(null);
  }

  function openCreateImport() {
    setReimportTarget(null);
    form.resetFields();
    resetImportState();
    loadProducts();
    setOpen(true);
  }

  function openReimport(row) {
    setReimportTarget(row);
    form.resetFields();
    form.setFieldsValue({
      bomName: row.bomName,
      productId: row.productId || undefined,
    });
    resetImportState();
    setOpen(true);
  }

  useEffect(() => {
    const row = location.state?.reimport;
    if (!row?.id) return;
    openReimport(row);
    navigate(location.pathname, { replace: true, state: {} });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const categoryOptions = useMemo(
    () => (categories || []).map((c) => ({ value: c.code, label: c.label })),
    [categories]
  );

  const watchCreateCategory = Form.useWatch('category', createForm);
  const watchCreateSubcategory = Form.useWatch('subcategory', createForm);
  const createPackOptions = packOptionsForSubcategory(watchCreateSubcategory);
  const subcategoryOptions = useMemo(() => {
    const cat = (categories || []).find((c) => c.code === watchCreateCategory);
    return (cat?.children || []).map((name) => ({ value: name, label: name }));
  }, [categories, watchCreateCategory]);

  async function onImportFile(file) {
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const { headerRowIndex, rows, headerScore } = readBomSheetRows(sheet);
      const headers = rows[0] ? Object.keys(rows[0]) : [];
      const items = parseBomItems(rows);
      if (!items.length) {
        setParsed((p) => ({ ...p, items: [], fileName: file.name, base64: '' }));
        setFileList([]);
        message.error(
          `未解析到有效明细（表头识别在第 ${headerRowIndex + 1} 行，命中 ${headerScore} 个字段）。请确认表头含：编码、型号、规格、用量、位号。当前表头：${
            headers.slice(0, 12).join('、') || '（空）'
          }`
        );
        return Upload.LIST_IGNORE;
      }
      const base64 = await fileToBase64(file);
      const next = { items, fileName: file.name, base64, meta: parsedRef.current.meta };
      parsedRef.current = next;
      setParsed(next);
      setFileList([
        {
          uid: String(Date.now()),
          name: file.name,
          status: 'done',
        },
      ]);
      form.setFieldsValue({
        bomName: form.getFieldValue('bomName') || file.name.replace(/\.[^.]+$/, ''),
      });
      const ncCount = items.filter((it) => it.dnp).length;
      message.success(
        `已从第 ${headerRowIndex + 1} 行识别表头，解析 ${items.length} 行${
          ncCount ? `，其中 ${ncCount} 行不贴(NC)` : ''
        }，可点击「解析并匹配物料」`
      );
    } catch (e) {
      setFileList([]);
      message.error(e.message || '文件解析失败');
      return Upload.LIST_IGNORE;
    }
    return false;
  }

  async function runMatchAndOpen() {
    const values = await form.validateFields();
    const current = parsedRef.current;
    if (!current?.items?.length) {
      message.error(
        '还没有解析成功的明细。请重新选择 Excel，等提示「已解析 N 行」后再点匹配（仅显示文件名不够）。'
      );
      return;
    }
    setMatching(true);
    try {
      const result = await previewBomMatch({ items: current.items });
      const lines = (result.lines || []).map((line) => {
        const cands = line.candidates || [];
        const selected =
          cands.find((c) => c.id === line.selectedMaterialId) ||
          (line.status === 'auto' ? cands[0] : null);
        return {
          ...line,
          key: `${line.lineNo}-${line.bomSpec || ''}-${line.materialCodeIn || ''}`,
          uiStatus: line.status,
          selectedMaterialId: line.selectedMaterialId,
          selectedMaterialCode: line.selectedMaterialCode,
          selectedSpec: selected?.spec || null,
          selectedPackage: selected?.package || null,
          reselecting: false,
        };
      });
      setMatchLines(lines);
      setMatchSummary(result.summary);
      const withMeta = { ...current, meta: values };
      parsedRef.current = withMeta;
      setParsed(withMeta);
      setMatchOpen(true);
    } catch (e) {
      message.error(e.message || '匹配失败');
    } finally {
      setMatching(false);
    }
  }

  function selectCandidate(lineKey, material) {
    setMatchLines((prev) =>
      prev.map((l) =>
        l.key === lineKey
          ? {
              ...l,
              selectedMaterialId: material.id,
              selectedMaterialCode: material.materialCode,
              selectedSpec: material.spec || null,
              selectedPackage: material.package || null,
              uiStatus: 'resolved',
              reselecting: false,
              matchReason: l.selectedMaterialId === material.id ? l.matchReason : '手动对料',
            }
          : l
      )
    );
  }

  function openCreateForLine(line) {
    setCreateLineKey(line.key);
    createForm.resetFields();
    createForm.setFieldsValue({
      materialName: 'IC',
      spec: line.bomSpec || '',
      brand: line.bomBrand || '',
      package: line.bomPackage || 'TBD',
      category: 'semiconductor',
      subcategory: 'IC',
    });
    setCreateOpen(true);
  }

  async function onCreateMaterial() {
    const values = await createForm.validateFields();
    setCreating(true);
    try {
      let materialCode = values.materialCode;
      if (!materialCode) {
        if (packOptionsForSubcategory(values.subcategory) && !values.pack) {
          message.warning('请先选择包装（小盘/大盘/托盘）');
          return;
        }
        const sug = await suggestMaterialCode({
          category: values.category,
          subcategory: values.subcategory,
          pack: values.pack,
        });
        materialCode = sug.materialCode;
      }

      let forceConfirm = false;
      try {
        const check = await checkSimilarMaterial({ ...values, excludeId: undefined });
        const hasHit = (check.duplicates?.length || 0) + (check.similar?.length || 0) > 0;
        if (hasHit) {
          const choice = await confirmMaterialUniqueness({
            check,
            input: check.input || values,
          });
          if (choice.action === 'modify') return;
          if (choice.action === 'use') {
            const picked = choice.material;
            if (picked?.id) {
              setMatchLines((prev) =>
                prev.map((l) =>
                  l.key === createLineKey
                    ? {
                        ...l,
                        selectedMaterialId: picked.id,
                        selectedMaterialCode: picked.materialCode,
                        selectedSpec: picked.spec || values.spec || null,
                        selectedPackage: picked.package || values.package || null,
                        uiStatus: 'resolved',
                        reselecting: false,
                      }
                    : l
                )
              );
              setCreateOpen(false);
              return;
            }
          }
          forceConfirm = true;
        }
      } catch (checkErr) {
        console.warn('check-similar failed', checkErr);
      }

      const created = await createMaterial({
        ...values,
        materialName: values.subcategory,
        materialCode,
        forceConfirm,
      });
      setMatchLines((prev) =>
        prev.map((l) =>
          l.key === createLineKey
            ? {
                ...l,
                selectedMaterialId: created.id,
                selectedMaterialCode: created.materialCode,
                selectedSpec: created.spec || values.spec || null,
                selectedPackage: created.package || values.package || null,
                uiStatus: 'created',
                reselecting: false,
              }
            : l
        )
      );
      message.success(`已创建物料 ${created.materialCode}`);
      setCreateOpen(false);
    } catch (e) {
      message.error(e.message || '创建物料失败');
    } finally {
      setCreating(false);
    }
  }

  async function confirmSaveBom() {
    const unresolved = matchLines.filter(
      (l) => !l.dnp && l.status !== 'nc' && (!l.selectedMaterialId || !l.selectedMaterialCode)
    );
    if (unresolved.length) {
      message.warning(`还有 ${unresolved.length} 行未选定物料（多个候选请选择，未找到请新建）`);
      return;
    }
    const current = parsedRef.current;
    const meta = current.meta || (await form.validateFields());
    setSaving(true);
    try {
      const items = matchLines.map((l) => ({
        lineNo: l.lineNo,
        quantity: l.dnp || l.status === 'nc' ? l.quantity || 1 : l.quantity,
        designator: l.designator,
        remark: l.remark,
        materialId: l.dnp || l.status === 'nc' ? null : l.selectedMaterialId,
        materialCode: l.dnp || l.status === 'nc' ? 'NC' : l.selectedMaterialCode,
        bomName: l.bomName,
        bomSpec: l.bomSpec,
        bomBrand: l.bomBrand,
        bomPackage: l.bomPackage,
        saveAlias: !(l.dnp || l.status === 'nc'),
        dnp: !!(l.dnp || l.status === 'nc'),
      }));
      const payload = {
        bomName: meta.bomName,
        productId: meta.productId || undefined,
        remark: meta.remark,
        items,
        confirmedMatch: true,
        sourceFileName: current.fileName,
        sourceFileBase64: current.base64,
      };
      const saved = reimportTarget?.id
        ? await reimportBom(reimportTarget.id, payload)
        : await createBom(payload);
      message.success(
        reimportTarget?.id
          ? '已重新导入，旧 BOM 已归档。已开的生产单仍用当时的快照。'
          : 'BOM 已保存，匹配关系已写入别名表'
      );
      setMatchOpen(false);
      setOpen(false);
      setReimportTarget(null);
      navigate(`/boms/${saved.id}`);
    } catch (e) {
      message.error(e.message || '保存失败');
    } finally {
      setSaving(false);
    }
  }

  const pendingCount = matchLines.filter(
    (l) => !l.dnp && l.status !== 'nc' && !l.selectedMaterialId
  ).length;

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        BOM 资料
      </Title>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="名称/产品"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={() => {
            setPage(1);
            load();
          }}
          style={{ width: 220 }}
        />
        <Button
          icon={<SearchOutlined />}
          onClick={() => {
            setPage(1);
            load();
          }}
        >
          查询
        </Button>
        <Button icon={<ReloadOutlined />} onClick={load}>
          刷新
        </Button>
        {canEdit ? (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={openCreateImport}
          >
            导入 BOM
          </Button>
        ) : null}
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={list}
        pagination={{
          current: page,
          pageSize,
          total,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
        columns={[
          { title: '名称', dataIndex: 'bomName' },
          {
            title: '录入日期',
            dataIndex: 'createdAt',
            width: 110,
            render: (v) => (v ? String(v).slice(0, 10) : '-'),
          },
          {
            title: '产品',
            render: (_, r) => (r.productCode ? `${r.productCode} ${r.productName || ''}` : '-'),
          },
          { title: '行数', dataIndex: 'itemCount', width: 80 },
          {
            title: '未匹配',
            dataIndex: 'unmatchedCount',
            width: 90,
            render: (v) => (v ? <Tag color="gold">{v}</Tag> : <Tag>0</Tag>),
          },
          {
            title: '状态',
            dataIndex: 'status',
            width: 90,
            render: (v) => (v === 'active' ? <Tag color="green">有效</Tag> : <Tag>归档</Tag>),
          },
          {
            title: '操作',
            width: 240,
            render: (_, row) => (
              <Space>
                <Button type="link" onClick={() => navigate(`/boms/${row.id}`)}>
                  明细
                </Button>
                {canEdit ? (
                  <>
                    <Button type="link" onClick={() => openReimport(row)}>
                      重新导入
                    </Button>
                    <Popconfirm
                      title="确认删除？"
                      onConfirm={async () => {
                        try {
                          await deleteBom(row.id);
                          message.success('已删除');
                          load();
                        } catch (e) {
                          message.error(e.message);
                        }
                      }}
                    >
                      <Button type="link" danger>
                        删除
                      </Button>
                    </Popconfirm>
                  </>
                ) : null}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title={reimportTarget ? `重新导入 BOM — ${reimportTarget.bomName}` : '导入 BOM — 上传文件'}
        open={open}
        onCancel={() => {
          setOpen(false);
          setReimportTarget(null);
        }}
        width={640}
        destroyOnHidden
        footer={[
          <Button
            key="cancel"
            onClick={() => {
              setOpen(false);
              setReimportTarget(null);
            }}
          >
            取消
          </Button>,
          <Button
            key="next"
            type="primary"
            loading={matching}
            disabled={!parsed.items.length}
            onClick={runMatchAndOpen}
          >
            解析并匹配物料
          </Button>,
        ]}
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="bomName"
            label="BOM 名称"
            rules={[{ required: true }]}
            extra={
              reimportTarget
                ? '重新导入会归档当前这份，另存一份。名称可改成带新版本的文件名（如 v0.6）。已开生产单仍用旧快照。'
                : undefined
            }
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="productId"
            label="关联单板 / 半成品（可选）"
            extra="只能选单板或半成品。若下拉里是灰的，说明该档案建的是项目。"
          >
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="选择单板或半成品"
              options={productBindOptions(products, { forBom: true })}
            />
          </Form.Item>
          <Form.Item label="Excel 文件" required>
            <Upload
              beforeUpload={onImportFile}
              maxCount={1}
              accept=".xlsx,.xls,.csv"
              fileList={fileList}
              onRemove={() => {
                const empty = { items: [], fileName: '', base64: '', meta: null };
                parsedRef.current = empty;
                setParsed(empty);
                setFileList([]);
              }}
            >
              <Button icon={<UploadOutlined />}>选择文件并解析</Button>
            </Upload>
            {parsed.items.length ? (
              <Text type="success" style={{ display: 'block', marginTop: 8 }}>
                ✓ 已解析 {parsed.items.length} 行（{parsed.fileName}），可以点下方「解析并匹配物料」
              </Text>
            ) : (
              <Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
                选择文件后需出现绿色「已解析 N 行」才算成功；仅有文件名不够。
              </Text>
            )}
          </Form.Item>
          <Text type="secondary">
            标准表头：编码、型号、规格、用量、位号。型号=档案型号，规格=封装。
            有位号时用量按位号个数计算（如 C1,C2,C3 → 3），不会把表格里的「需求量」当 BOM 用量。
            也兼容 Altium（Comment→型号，Footprint→规格）。
          </Text>
        </Form>
      </Modal>

      <Modal
        title={reimportTarget ? '重新导入 BOM — 匹配结果确认' : '导入 BOM — 匹配结果确认'}
        open={matchOpen}
        onCancel={() => setMatchOpen(false)}
        width="92vw"
        style={{ top: 24 }}
        styles={{ body: { maxHeight: 'calc(100vh - 180px)', overflow: 'hidden' } }}
        destroyOnHidden
        footer={[
          <Button key="back" onClick={() => setMatchOpen(false)}>
            返回修改
          </Button>,
          <Button
            key="ok"
            type="primary"
            loading={saving}
            disabled={pendingCount > 0}
            onClick={confirmSaveBom}
          >
            确认保存{reimportTarget ? '新 BOM' : ' BOM'}
            {pendingCount ? `（剩 ${pendingCount} 行待处理）` : ''}
          </Button>,
        ]}
      >
        {matchSummary ? (
          <Space style={{ marginBottom: 12 }} wrap>
            <Tag>合计 {matchSummary.total}</Tag>
            <Tag color="green">自动匹配 {matchSummary.auto}</Tag>
            <Tag color="orange">多个候选 {matchSummary.multiple}</Tag>
            <Tag color="red">未找到 {matchSummary.notFound}</Tag>
            {matchSummary.nc ? <Tag>不贴 {matchSummary.nc}</Tag> : null}
            <Text type="secondary">
              用量优先按位号个数（不是需求量）。以编码 / 型号 / 规格对料；NC / 不贴不算需求。可搜索物料库手动选定，或新建编码。
            </Text>
          </Space>
        ) : null}
        <Table
          size="small"
          rowKey="key"
          sticky={false}
          scroll={{ y: 'calc(100vh - 320px)', x: 1280 }}
          dataSource={matchLines}
          pagination={false}
          columns={[
            { title: '行', dataIndex: 'lineNo', width: 50 },
            {
              title: '编码',
              width: 120,
              ellipsis: true,
              render: (_, r) => r.materialCodeIn || r.selectedMaterialCode || '-',
            },
            {
              title: '型号',
              width: 160,
              ellipsis: true,
              render: (_, r) => r.bomSpec || '-',
            },
            {
              title: '规格',
              dataIndex: 'bomPackage',
              width: 120,
              ellipsis: true,
              render: (v) => v || '-',
            },
            {
              title: '用量',
              dataIndex: 'quantity',
              width: 88,
              render: (v, r) => {
                if (r.dnp || r.status === 'nc') return '不贴';
                const fromRef = countDesignators(r.designator);
                if (fromRef > 0) {
                  return (
                    <Tooltip title={`按位号计数：${fromRef}${r.quantityFromColumn && r.quantityFromColumn !== fromRef ? `（表内用量列 ${r.quantityFromColumn} 已忽略）` : ''}`}>
                      <span>{v}</span>
                    </Tooltip>
                  );
                }
                return v;
              },
            },
            {
              title: '位号',
              dataIndex: 'designator',
              width: 140,
              ellipsis: true,
              render: (v) => v || '-',
            },
            {
              title: '状态',
              width: 100,
              render: (_, r) => statusTag(r.uiStatus || r.status),
            },
            {
              title: '匹配原因',
              dataIndex: 'matchReason',
              width: 140,
              ellipsis: true,
            },
            {
              title: '系统编码',
              width: 120,
              ellipsis: true,
              render: (_, r) => {
                const code = r.selectedMaterialCode;
                if (!code) return '-';
                const hit = (r.candidates || []).find((c) => c.id === r.selectedMaterialId);
                const spec = r.selectedSpec || hit?.spec || '-';
                const pkg = r.selectedPackage || hit?.package || '-';
                return (
                  <Tooltip
                    placement="topLeft"
                    styles={{ root: { maxWidth: 420 } }}
                    title={
                      <div style={{ lineHeight: 1.5 }}>
                        <div>档案型号：{spec || '-'}</div>
                        <div>档案规格：{pkg || '-'}</div>
                      </div>
                    }
                  >
                    <span style={{ cursor: 'help' }}>{code}</span>
                  </Tooltip>
                );
              },
            },
            {
              title: '操作',
              width: 220,
              fixed: 'right',
              render: (_, r) => {
                if (r.dnp || r.status === 'nc') {
                  return <Text type="secondary">不贴，不备料</Text>;
                }
                const selected = Boolean(r.selectedMaterialId);
                const showCandidates =
                  !selected &&
                  (r.status === 'multiple' || (r.candidates || []).length > 1);

                if (selected && !r.reselecting) {
                  return (
                    <Button
                      type="link"
                      size="small"
                      style={{ padding: 0 }}
                      onClick={() =>
                        setMatchLines((prev) =>
                          prev.map((l) => (l.key === r.key ? { ...l, reselecting: true } : l))
                        )
                      }
                    >
                      改选
                    </Button>
                  );
                }

                return (
                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                  {showCandidates && (
                    <Select
                      style={{ width: '100%' }}
                      popupMatchSelectWidth={false}
                      listHeight={320}
                      placeholder="从候选中选择"
                      optionLabelProp="code"
                      value={
                        (r.candidates || []).some((c) => c.id === r.selectedMaterialId)
                          ? r.selectedMaterialId
                          : undefined
                      }
                      options={(r.candidates || []).map((c) => ({
                        value: c.id,
                        code: c.materialCode,
                        label: `${c.materialCode}｜${c.spec || '-'}｜${c.package || '-'}｜${c.brand || '-'}`,
                        spec: c.spec,
                        package: c.package,
                        brand: c.brand,
                        material: c,
                      }))}
                      optionRender={(ori) => (
                        <div style={{ lineHeight: 1.35, whiteSpace: 'normal', padding: '2px 0', userSelect: 'text' }}>
                          <div style={{ fontWeight: 600 }}>{ori.data?.code}</div>
                          <div style={{ color: 'rgba(0,0,0,0.55)', fontSize: 12, wordBreak: 'break-all' }}>
                            型号 {ori.data?.spec || '-'}
                          </div>
                          <div style={{ color: 'rgba(0,0,0,0.55)', fontSize: 12, wordBreak: 'break-all' }}>
                            规格 {ori.data?.package || '-'}
                            {' · '}
                            品牌 {ori.data?.brand || '-'}
                          </div>
                        </div>
                      )}
                      styles={{ popup: { root: { minWidth: 480, maxWidth: 720 } } }}
                      onChange={(id) => {
                        const c = (r.candidates || []).find((x) => x.id === id);
                        if (c) selectCandidate(r.key, c);
                      }}
                    />
                  )}
                  <MaterialSearchSelect
                    value={r.selectedMaterialId}
                    label={
                      r.selectedMaterialCode
                        ? `${r.selectedMaterialCode}｜${r.selectedSpec || '-'}｜${r.selectedPackage || '-'}`
                        : undefined
                    }
                    placeholder="手动搜索对料（编码/型号/规格）"
                    onSelect={(mat) => selectCandidate(r.key, mat)}
                  />
                  {!r.selectedMaterialId ? (
                    <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openCreateForLine(r)}>
                      创建新物料编码
                    </Button>
                  ) : null}
                </Space>
                );
              },
            },
          ]}
        />
      </Modal>

      <Modal
        title="创建新物料编码"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={onCreateMaterial}
        confirmLoading={creating}
        destroyOnHidden
        width={560}
      >
        <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
          创建后自动绑定到当前 BOM 行。编码自动补该前缀最小空号（IC 请先选托盘/小盘/大盘）。
        </Text>
        <Form form={createForm} layout="vertical">
          <Form.Item name="category" label="分类" rules={[{ required: true }]}>
            <Select
              options={categoryOptions}
              onChange={() => createForm.setFieldsValue({ subcategory: undefined, pack: undefined })}
            />
          </Form.Item>
          <Form.Item name="subcategory" label="子分类" rules={[{ required: true }]}>
            <Select
              options={subcategoryOptions}
              onChange={() => createForm.setFieldValue('pack', undefined)}
            />
          </Form.Item>
          {createPackOptions ? (
            <Form.Item
              name="pack"
              label="包装"
              extra="电感/二极管/MOS/IC 编码带小盘-X、大盘-D、托盘-T"
            >
              <Select options={createPackOptions} placeholder="请选择包装后再自动生成编码" />
            </Form.Item>
          ) : null}
          <Form.Item name="brand" label="属性">
            <Input placeholder="可选，不参与编码" />
          </Form.Item>
          <Form.Item name="materialName" label="名称" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="spec" label="型号" rules={[{ required: true }]}>
            <Input placeholder="对应 BOM「型号」" />
          </Form.Item>
          <Form.Item name="package" label="规格封装" rules={[{ required: true }]}>
            <Input placeholder="对应 BOM「规格」" />
          </Form.Item>
          <Form.Item name="materialCode" label="编码（可空，空则自动生成）">
            <Input placeholder="留空则自动补最小空号，如 SI-T0001" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
