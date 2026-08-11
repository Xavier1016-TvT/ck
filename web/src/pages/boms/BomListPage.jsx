import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import { PlusOutlined, ReloadOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import * as XLSX from 'xlsx';
import { useNavigate } from 'react-router-dom';
import { createBom, deleteBom, fetchBoms, previewBomMatch } from '../../api/boms';
import { createMaterial, suggestMaterialCode } from '../../api/materials';
import { fetchCategories } from '../../api/meta';
import { fetchProducts } from '../../api/products';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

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
  'quantity',
  'qty',
  '用量',
  '数量',
  'comment',
  'designator',
  'footprint',
  '型号',
  '规格型号',
  '料号',
  '位号',
  '封装',
  '物料名称',
  'manufacturerpartnumber',
  'partnumber',
];

function cellText(v) {
  return String(v ?? '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/**
 * 自动找表头行（支持第 1 行是文件名/标题，第 2 行才是 Quantity/Comment…）
 * @returns {{ headerRowIndex: number, rows: object[] }}
 */
function readBomSheetRows(sheet) {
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

/** 解析 BOM：料号可选；型号/品牌/封装/名称用于匹配；用量必填 */
function parseBomItems(rows) {
  return rows
    .map((raw, idx) => {
      const r = normalizeRow(raw);
      const quantity = parseQuantity(
        pickLoose(r, ['用量', '数量', 'Qty', 'Quantity', 'quantity', 'Qty.'])
      );
      if (!(quantity > 0)) return null;
      const materialCode = pickLoose(r, [
        '新料号',
        '料号',
        '编码',
        '物料编码',
        'materialCode',
        'PartNumber',
        'ManufacturerPartNumber',
        'ManufacturerPartNumber1',
      ]);
      const spec = pickLoose(r, [
        '规格型号',
        '型号',
        '料号型号',
        '规格',
        'Comment',
        'Value',
        'spec',
        'model',
        'MPN',
        'Part',
      ]);
      const materialName = pickLoose(r, [
        '物料名称',
        '名称',
        '器件名称',
        'Description',
        'Desc',
        'materialName',
      ]);
      const brand = pickLoose(r, [
        '品牌',
        '厂家',
        '制造商',
        'Manufacturer',
        'brand',
        '厂商',
      ]);
      const pkg = pickLoose(r, ['封装', 'package', 'Footprint', 'Package', '封装形式']);
      // Comment/型号 与 名称 可能重复，优先作型号
      const finalSpec = spec || materialName || undefined;
      const finalName = materialName || spec || undefined;
      if (!materialCode && !finalSpec && !finalName) return null;
      return {
        lineNo: idx + 1,
        materialCode: materialCode || undefined,
        materialName: finalName || undefined,
        spec: finalSpec || undefined,
        brand: brand || undefined,
        package: pkg || undefined,
        quantity,
        designator: pickLoose(r, ['位号', 'Designator', 'designator', 'RefDes']) || undefined,
        remark: pickLoose(r, ['备注', 'remark', 'Note']) || undefined,
      };
    })
    .filter(Boolean);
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
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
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

  useEffect(() => {
    fetchProducts({ page: 1, pageSize: 100 })
      .then((d) => setProducts(d.list || []))
      .catch(() => {});
    fetchCategories()
      .then(setCategories)
      .catch(() => {});
  }, []);

  const categoryOptions = useMemo(
    () => (categories || []).map((c) => ({ value: c.code, label: c.label })),
    [categories]
  );

  const watchCreateCategory = Form.useWatch('category', createForm);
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
          `未解析到有效明细（表头识别在第 ${headerRowIndex + 1} 行，命中 ${headerScore} 个字段）。请确认有 Quantity/用量 与 Comment/型号。当前表头：${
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
      message.success(
        `已从第 ${headerRowIndex + 1} 行识别表头，解析 ${items.length} 行，可点击「解析并匹配物料」`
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
      const lines = (result.lines || []).map((line) => ({
        ...line,
        key: `${line.lineNo}-${line.bomSpec || ''}-${line.materialCodeIn || ''}`,
        uiStatus: line.status,
        selectedMaterialId: line.selectedMaterialId,
        selectedMaterialCode: line.selectedMaterialCode,
      }));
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
              uiStatus: 'resolved',
            }
          : l
      )
    );
  }

  function openCreateForLine(line) {
    setCreateLineKey(line.key);
    createForm.resetFields();
    createForm.setFieldsValue({
      materialName: line.bomName || '未命名物料',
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
        const sug = await suggestMaterialCode({
          category: values.category,
          subcategory: values.subcategory,
          brand: values.brand,
        });
        materialCode = sug.materialCode;
      }
      const created = await createMaterial({
        ...values,
        materialCode,
        forceConfirm: true,
      });
      setMatchLines((prev) =>
        prev.map((l) =>
          l.key === createLineKey
            ? {
                ...l,
                selectedMaterialId: created.id,
                selectedMaterialCode: created.materialCode,
                uiStatus: 'created',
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
    const unresolved = matchLines.filter((l) => !l.selectedMaterialId || !l.selectedMaterialCode);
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
        quantity: l.quantity,
        designator: l.designator,
        remark: l.remark,
        materialId: l.selectedMaterialId,
        materialCode: l.selectedMaterialCode,
        bomName: l.bomName,
        bomSpec: l.bomSpec,
        bomBrand: l.bomBrand,
        bomPackage: l.bomPackage,
        saveAlias: true,
      }));
      const created = await createBom({
        bomName: meta.bomName,
        version: meta.version,
        productId: meta.productId || undefined,
        remark: meta.remark,
        items,
        confirmedMatch: true,
        sourceFileName: current.fileName,
        sourceFileBase64: current.base64,
      });
      message.success('BOM 已保存，匹配关系已写入别名表');
      setMatchOpen(false);
      setOpen(false);
      navigate(`/boms/${created.id}`);
    } catch (e) {
      message.error(e.message || '保存失败');
    } finally {
      setSaving(false);
    }
  }

  const pendingCount = matchLines.filter((l) => !l.selectedMaterialId).length;

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        BOM 资料
      </Title>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="名称/版本/产品"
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
            onClick={() => {
              form.resetFields();
              form.setFieldsValue({ version: 'V1' });
              const empty = { items: [], fileName: '', base64: '', meta: null };
              parsedRef.current = empty;
              setParsed(empty);
              setFileList([]);
              setMatchLines([]);
              setOpen(true);
            }}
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
          { title: '版本', dataIndex: 'version', width: 100 },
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
            width: 160,
            render: (_, row) => (
              <Space>
                <Button type="link" onClick={() => navigate(`/boms/${row.id}`)}>
                  明细
                </Button>
                {canEdit ? (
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
                ) : null}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        title="导入 BOM — 上传文件"
        open={open}
        onCancel={() => setOpen(false)}
        width={640}
        destroyOnHidden
        footer={[
          <Button key="cancel" onClick={() => setOpen(false)}>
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
          <Form.Item name="bomName" label="BOM 名称" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="version" label="版本" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="productId" label="关联产品（可选）">
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="选择产品"
              options={products.map((p) => ({
                value: p.id,
                label: `${p.productCode} ${p.productName || ''}`,
              }))}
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
            表头不必在第 1 行：若第 1 行是文件名，第 2 行是 Quantity / Comment / Footprint /
            Designator 也可自动识别。需含用量与型号（Comment）类字段。
          </Text>
        </Form>
      </Modal>

      <Modal
        title="导入 BOM — 匹配结果确认"
        open={matchOpen}
        onCancel={() => setMatchOpen(false)}
        width={1100}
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
            确认保存 BOM{pendingCount ? `（剩 ${pendingCount} 行待处理）` : ''}
          </Button>,
        ]}
      >
        {matchSummary ? (
          <Space style={{ marginBottom: 12 }} wrap>
            <Tag>合计 {matchSummary.total}</Tag>
            <Tag color="green">自动匹配 {matchSummary.auto}</Tag>
            <Tag color="orange">多个候选 {matchSummary.multiple}</Tag>
            <Tag color="red">未找到 {matchSummary.notFound}</Tag>
            <Text type="secondary">自动匹配直接采用；多候选请选择；未找到请新建编码。</Text>
          </Space>
        ) : null}
        <Table
          size="small"
          rowKey="key"
          scroll={{ y: 420, x: 1000 }}
          dataSource={matchLines}
          pagination={false}
          columns={[
            { title: '行', dataIndex: 'lineNo', width: 50 },
            {
              title: 'BOM 型号/名称',
              width: 160,
              render: (_, r) => r.bomSpec || r.bomName || r.materialCodeIn || '-',
            },
            { title: '品牌', dataIndex: 'bomBrand', width: 90, render: (v) => v || '-' },
            { title: '封装', dataIndex: 'bomPackage', width: 90, render: (v) => v || '-' },
            { title: '用量', dataIndex: 'quantity', width: 70 },
            {
              title: '状态',
              width: 100,
              render: (_, r) => statusTag(r.uiStatus || r.status),
            },
            {
              title: '匹配原因',
              dataIndex: 'matchReason',
              width: 130,
              ellipsis: true,
            },
            {
              title: '系统编码',
              width: 140,
              render: (_, r) => r.selectedMaterialCode || '-',
            },
            {
              title: '操作',
              width: 220,
              fixed: 'right',
              render: (_, r) => {
                if (r.status === 'auto' && r.selectedMaterialId) {
                  return <Text type="secondary">已自动采用</Text>;
                }
                if (r.status === 'multiple' || (r.candidates || []).length > 1) {
                  return (
                    <Select
                      style={{ width: 200 }}
                      placeholder="选择候选"
                      value={r.selectedMaterialId || undefined}
                      options={(r.candidates || []).map((c) => ({
                        value: c.id,
                        label: `${c.materialCode}｜${c.spec || '-'}｜${c.brand || '-'}`,
                      }))}
                      onChange={(id) => {
                        const c = (r.candidates || []).find((x) => x.id === id);
                        if (c) selectCandidate(r.key, c);
                      }}
                    />
                  );
                }
                if (!r.selectedMaterialId) {
                  return (
                    <Button type="link" size="small" onClick={() => openCreateForLine(r)}>
                      创建新物料编码
                    </Button>
                  );
                }
                return <Text type="success">{r.selectedMaterialCode}</Text>;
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
          创建后自动绑定到当前 BOM 行，并写入 MaterialAlias 别名表。
        </Text>
        <Form form={createForm} layout="vertical">
          <Form.Item name="category" label="分类" rules={[{ required: true }]}>
            <Select
              options={categoryOptions}
              onChange={() => createForm.setFieldValue('subcategory', undefined)}
            />
          </Form.Item>
          <Form.Item name="subcategory" label="子分类" rules={[{ required: true }]}>
            <Select options={subcategoryOptions} />
          </Form.Item>
          <Form.Item name="brand" label="品牌" rules={[{ required: true, message: '生成编码需要品牌' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="materialName" label="名称" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="spec" label="型号" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="package" label="封装" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="materialCode" label="编码（可空，空则自动生成）">
            <Input placeholder="留空则自动生成" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
