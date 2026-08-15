import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  ThunderboltOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import * as XLSX from 'xlsx';
import {
  checkMaterialCode,
  checkSimilarMaterial,
  createMaterial,
  deleteMaterial,
  fetchMaterials,
  importMaterials,
  suggestMaterialCode,
  updateMaterial,
} from '../../api/materials';
import { fetchCategories } from '../../api/meta';
import { useAuth } from '../../auth/AuthContext';
import MaterialArchiveModal from './MaterialArchiveModal';

const { Title, Text, Paragraph } = Typography;

/**
 * 编码已存在（唯一 ID 冲突）——不可继续用同一编码新增
 */
function openCodeExistsModal({ code, material, input = {} }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const instance = Modal.confirm({
      title: '编码已存在',
      width: 640,
      icon: null,
      closable: true,
      maskClosable: false,
      content: (
        <div>
          <Paragraph type="danger" style={{ marginBottom: 8 }}>
            编码 <Text code>{code}</Text> 已被占用，编码是唯一 ID，不能重复新增。
          </Paragraph>
          <Paragraph type="secondary" style={{ marginBottom: 4 }}>
            当前录入：型号 {input.spec || '-'}　品牌 {input.brand || '-'}　规格封装{' '}
            {input.package || '-'}　子分类 {input.subcategory || input.materialName || '-'}
          </Paragraph>
          <Paragraph style={{ marginBottom: 0 }}>
            已有档案：编码 <Text strong>{material?.materialCode || code}</Text>
            　子分类 {material?.subcategory || material?.materialName || '-'}　型号 {material?.spec || '-'}　品牌{' '}
            {material?.brand || '-'}　规格封装 {material?.package || '-'}
          </Paragraph>
        </div>
      ),
      footer: () => (
        <Space style={{ width: '100%', justifyContent: 'flex-end' }}>
          <Button
            onClick={() => {
              instance.destroy();
              finish({ action: 'modify' });
            }}
          >
            修改当前信息
          </Button>
          <Button
            type="primary"
            onClick={() => {
              instance.destroy();
              finish({ action: 'use', material: material || null });
            }}
          >
            使用已有编码
          </Button>
        </Space>
      ),
      onCancel: () => finish({ action: 'modify' }),
    });
  });
}

/**
 * 保存前重复/相似检测弹窗
 * @returns {Promise<{ action: 'use'|'modify'|'continue', material?: object|null }>}
 */
function openDuplicateDetectModal({ matchLevel, duplicates = [], similar = [], input = {} }) {
  const hits = [...(duplicates || []), ...(similar || [])];
  const isStrong = matchLevel === 'strong' || (duplicates && duplicates.length > 0);
  let selectedKey = hits[0]?.id;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const instance = Modal.confirm({
      title: isStrong ? '强重复提醒：型号+品牌+规格封装一致' : '发现相似物料（型号相近等）',
      width: 720,
      icon: null,
      closable: true,
      maskClosable: false,
      content: (
        <div>
          <Paragraph type={isStrong ? 'danger' : 'warning'} style={{ marginBottom: 8 }}>
            {isStrong
              ? '当前录入与已有档案在「型号 + 品牌 + 规格封装」上完全一致，建议使用已有编码，避免重复建档。'
              : '当前录入的型号与已有档案相近（如 TPS7A7002 / TPS7A7002A），请核对后选择。'}
          </Paragraph>
          <Paragraph type="secondary" style={{ marginBottom: 8 }}>
            当前录入：型号 {input.spec || '-'}　品牌 {input.brand || '-'}　规格封装{' '}
            {input.package || '-'}　子分类 {input.subcategory || input.materialName || '-'}
            {input.remark ? `　备注 ${input.remark}` : ''}
          </Paragraph>
          <Table
            size="small"
            rowKey="id"
            pagination={false}
            scroll={{ y: 240 }}
            dataSource={hits}
            rowSelection={{
              type: 'radio',
              defaultSelectedRowKeys: hits[0] ? [hits[0].id] : [],
              onChange: (keys) => {
                selectedKey = keys[0];
              },
            }}
            columns={[
              { title: '已有编码', dataIndex: 'materialCode', width: 110 },
              { title: '子分类', dataIndex: 'subcategory', width: 100, ellipsis: true, render: (v, r) => v || r.materialName || '-' },
              { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true },
              { title: '品牌', dataIndex: 'brand', width: 90, ellipsis: true, render: (v) => v || '-' },
              { title: '规格封装', dataIndex: 'package', width: 100, ellipsis: true, render: (v) => v || '-' },
              { title: '原因', dataIndex: 'matchReason', width: 140, ellipsis: true },
            ]}
          />
        </div>
      ),
      footer: () => (
        <Space style={{ width: '100%', justifyContent: 'flex-end' }}>
          <Button
            onClick={() => {
              instance.destroy();
              finish({ action: 'modify' });
            }}
          >
            回去修改
          </Button>
          <Button
            type="primary"
            ghost
            disabled={!hits.length}
            onClick={() => {
              const hit = hits.find((h) => h.id === selectedKey) || hits[0];
              instance.destroy();
              finish({ action: 'use', material: hit || null });
            }}
          >
            使用已有编码
          </Button>
          <Button
            type="primary"
            danger={isStrong}
            onClick={() => {
              instance.destroy();
              finish({ action: 'continue' });
            }}
          >
            继续新增
          </Button>
        </Space>
      ),
      onCancel: () => finish({ action: 'modify' }),
    });
  });
}

/** 兼容对照表 / 标准模板表头（去掉空格再匹配） */
function pick(row, keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return String(row[key]).trim();
    }
  }
  return '';
}

/** Excel 表头常带空格/换行，统一去掉空白再取字段 */
function normalizeImportRowKeys(row) {
  const out = {};
  for (const [k, v] of Object.entries(row || {})) {
    const key = String(k).replace(/\s+/g, '').trim();
    if (!key) continue;
    out[key] = v;
  }
  return out;
}

function mapImportRow(row) {
  const r = normalizeImportRowKeys(row);
  const category =
    pick(r, ['大类代码', '分类代码', 'category']) || pick(r, ['大类', '分类']);

  // 界面：型号=spec，规格封装=package；名称取消，跟子分类
  // 旧表习惯：「规格」=规格封装
  return {
    materialCode: pick(r, ['新料号', '编码', '料号', 'materialCode']),
    materialName: pick(r, ['子分类', '子类', '物料名称', '名称', 'materialName', 'subcategory']),
    spec: pick(r, ['规格型号', '型号', 'spec', 'model']),
    package: pick(r, ['规格封装', '封装', '规格', 'package']),
    category,
    subcategory: pick(r, ['子类', '子分类', 'subcategory']) || undefined,
    brand: pick(r, ['品牌', '厂家', 'brand']) || undefined,
    remark: pick(r, ['备注', 'remark']) || undefined,
  };
}

export default function MaterialListPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';

  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sort, setSort] = useState('code');
  const [filters, setFilters] = useState({
    q: '',
    category: undefined,
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [importing, setImporting] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveId, setArchiveId] = useState(null);
  const [form] = Form.useForm();

  function openArchive(record) {
    setArchiveId(record.id);
    setArchiveOpen(true);
  }

  const categoryOptions = useMemo(
    () => categories.map((c) => ({ value: c.code, label: c.label })),
    [categories]
  );

  const categoryLabelToCode = useMemo(() => {
    const map = {
      无源元器件: 'passive',
      半导体器件: 'semiconductor',
      连接器: 'connector',
      '开关、保险丝': 'switch_fuse',
      开关保险丝: 'switch_fuse',
      PCB: 'pcb',
      MOD: 'mod',
      'MOD 模块': 'mod',
    };
    categories.forEach((c) => {
      map[c.label] = c.code;
      map[c.code] = c.code;
    });
    return map;
  }, [categories]);

  const watchCategory = Form.useWatch('category', form);
  const subcategoryOptions = useMemo(() => {
    const cat = categories.find((c) => c.code === watchCategory);
    return (cat?.children || []).map((name) => ({ value: name, label: name }));
  }, [categories, watchCategory]);

  useEffect(() => {
    fetchCategories()
      .then(setCategories)
      .catch((err) => message.error(err.message || '加载分类失败'));
  }, []);

  async function loadData(next = {}) {
    const p = next.page ?? page;
    const ps = next.pageSize ?? pageSize;
    const f = next.filters ?? filters;
    const s = next.sort ?? sort;
    setLoading(true);
    try {
      const data = await fetchMaterials({
        page: p,
        pageSize: ps,
        q: f.q,
        category: f.category,
        sort: s,
      });
      setList(data.list);
      setTotal(data.total);
      setPage(data.page);
      setPageSize(data.pageSize);
      if (data.sort) setSort(data.sort);
    } catch (err) {
      message.error(err.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openCreate() {
    setEditing(null);
    form.resetFields();
    setModalOpen(true);
  }

  function openEdit(record) {
    setEditing(record);
    form.setFieldsValue({
      materialCode: record.materialCode,
      spec: record.spec,
      package: record.package,
      category: record.category,
      subcategory: record.subcategory,
      brand: record.brand,
      remark: record.remark,
    });
    setModalOpen(true);
  }

  function applyExistingMaterial(hit, fallback = {}) {
    if (!hit) return;
    openEdit({
      id: hit.id,
      materialCode: hit.materialCode,
      materialName: hit.materialName,
      spec: hit.spec,
      package: hit.package,
      category: hit.category ?? fallback.category,
      subcategory: hit.subcategory ?? fallback.subcategory,
      brand: hit.brand,
      remark: hit.remark,
    });
    message.info(`已选用已有编码 ${hit.materialCode}，可直接查看或修改该档案`);
  }

  async function handleSuggestCode() {
    const category = form.getFieldValue('category');
    const subcategory = form.getFieldValue('subcategory');
    const brand = form.getFieldValue('brand');
    if (!category) {
      message.warning('请先选择分类');
      return;
    }
    if (!subcategory) {
      message.warning('请先选择子分类');
      return;
    }
    if (category !== 'mod' && (!brand || !String(brand).trim())) {
      message.warning('请先填写品牌（编码规则：类别-品牌-流水号）');
      return;
    }
    setGeneratingCode(true);
    try {
      const data = await suggestMaterialCode({ category, subcategory, brand });
      form.setFieldsValue({ materialCode: data.materialCode });
      message.success(`已生成建议编码 ${data.materialCode}，可直接采用或手动修改`);
    } catch (err) {
      message.error(err.message || '生成编码失败');
    } finally {
      setGeneratingCode(false);
    }
  }

  async function handleSubmit() {
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      const inputSnap = {
        materialName: values.subcategory,
        subcategory: values.subcategory,
        spec: values.spec,
        brand: values.brand,
        package: values.package,
        remark: values.remark,
      };

      const payload = {
        ...values,
        materialName: values.subcategory,
      };
      const save = (forceConfirm = false) =>
        editing
          ? updateMaterial(editing.id, { ...payload, forceConfirm })
          : createMaterial({ ...payload, forceConfirm });

      // 校验1：编码是否已存在
      try {
        const codeHit = await checkMaterialCode({
          materialCode: values.materialCode,
          excludeId: editing?.id,
        });
        if (codeHit.exists) {
          const choice = await openCodeExistsModal({
            code: values.materialCode,
            material: codeHit.material,
            input: inputSnap,
          });
          if (choice.action === 'use') {
            applyExistingMaterial(choice.material || codeHit.material, values);
            return;
          }
          return; // 修改当前信息
        }
      } catch (codeErr) {
        console.warn('check-code failed', codeErr);
      }

      // 校验2：物料信息重复 / 高度相似
      let forceConfirm = false;
      try {
        const check = await checkSimilarMaterial({
          ...values,
          excludeId: editing?.id,
        });
        const hasHit = (check.duplicates?.length || 0) + (check.similar?.length || 0) > 0;
        if (hasHit) {
          const choice = await openDuplicateDetectModal({
            matchLevel: check.duplicates?.length ? 'strong' : check.matchLevel || 'fuzzy',
            duplicates: check.duplicates || [],
            similar: check.similar || [],
            input: check.input || inputSnap,
          });
          if (choice.action === 'modify') return;
          if (choice.action === 'use') {
            applyExistingMaterial(choice.material, values);
            return;
          }
          forceConfirm = true;
        }
      } catch (checkErr) {
        console.warn('check-similar failed', checkErr);
      }

      try {
        await save(forceConfirm);
      } catch (err) {
        if (err.code === 40902 || err.data?.codeExists) {
          const choice = await openCodeExistsModal({
            code: values.materialCode,
            material: err.data?.material,
            input: inputSnap,
          });
          if (choice.action === 'use') {
            applyExistingMaterial(choice.material || err.data?.material, values);
          }
          return;
        }
        if (err.code === 40901 || (err.status === 409 && err.data?.needConfirm)) {
          const choice = await openDuplicateDetectModal({
            matchLevel: err.data?.matchLevel || (err.data?.duplicates?.length ? 'strong' : 'fuzzy'),
            duplicates: err.data?.duplicates || [],
            similar: err.data?.similar || [],
            input: err.data?.input || inputSnap,
          });
          if (choice.action === 'modify') return;
          if (choice.action === 'use') {
            applyExistingMaterial(choice.material, values);
            return;
          }
          await save(true);
        } else {
          throw err;
        }
      }
      message.success(editing ? '保存成功' : '创建成功');
      setModalOpen(false);
      loadData({ page: editing ? page : 1 });
    } catch (err) {
      message.error(err.message || '保存失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(record) {
    try {
      await deleteMaterial(record.id);
      message.success(`已删除 ${record.materialCode}`);
      setModalOpen(false);
      loadData({ page });
    } catch (err) {
      message.error(err.message || '删除失败');
    }
  }

  async function handleImportFile(file) {
    setImporting(true);
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const sheetName =
        workbook.SheetNames.find((n) => n.includes('编码对照') || n.includes('对照')) ||
        workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      if (!rows.length) {
        message.warning('文件没有数据');
        return false;
      }

      const items = rows
        .map(mapImportRow)
        .map((item) => ({
          ...item,
          category: categoryLabelToCode[item.category] || item.category,
          materialName: item.subcategory || item.materialName,
        }))
        .filter((item) => item.materialCode && item.category && (item.subcategory || item.materialName));

      if (!items.length) {
        message.error('未识别到有效行，请确认表头含：编码、分类、子分类、型号、规格封装');
        return false;
      }

      const result = await importMaterials(items);
      const failHint =
        result.failed?.length > 0
          ? `，失败 ${result.failed.length} 条（如 ${result.failed[0].materialCode}: ${result.failed[0].message}）`
          : '';
      const similarCount = result.similarWarnings?.length || 0;
      message.success(
        `导入完成：新增 ${result.created}，补全 ${result.updated || 0}，跳过 ${result.skipped}${failHint}`
      );
      if (similarCount > 0) {
        const samples = result.similarWarnings
          .slice(0, 5)
          .map((w) => {
            const hit = (w.similar || [])
              .slice(0, 2)
              .map((s) => s.materialCode)
              .join('/');
            return `${w.materialCode}≈${hit || '?'}`;
          })
          .join('；');
        Modal.warning({
          title: `有 ${similarCount} 条导入物料型号与已有档案类似`,
          width: 560,
          content: (
            <div>
              <Paragraph>
                已创建，但请核对是否重复建档。示例：{samples}
                {similarCount > 5 ? ' …' : ''}
              </Paragraph>
              <Paragraph type="secondary" style={{ marginBottom: 0 }}>
                完全相同（型号+品牌+规格封装）的会直接失败拦截，不会入库。
              </Paragraph>
            </div>
          ),
        });
      }
      loadData({ page: 1 });
    } catch (err) {
      message.error(err.message || '导入失败');
    } finally {
      setImporting(false);
    }
    return false;
  }

  const columns = [
    {
      title: '编码',
      dataIndex: 'materialCode',
      width: 160,
      ellipsis: true,
      render: (v, record) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openArchive(record)}>
          {v}
        </Button>
      ),
    },
    { title: '型号', dataIndex: 'spec', width: 140, ellipsis: true },
    { title: '规格封装', dataIndex: 'package', width: 110, ellipsis: true },
    { title: '分类', dataIndex: 'categoryLabel', width: 110 },
    {
      title: '子分类',
      dataIndex: 'subcategory',
      width: 110,
      render: (v) => v || '-',
    },
    {
      title: '品牌',
      dataIndex: 'brand',
      width: 100,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: 'BOM引用',
      dataIndex: 'bomRefCount',
      width: 90,
      render: (v, record) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => openArchive(record)}>
          {v ?? 0}
        </Button>
      ),
    },
    {
      title: '备注',
      dataIndex: 'remark',
      width: 120,
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '操作',
      key: 'action',
      width: 180,
      fixed: 'right',
      render: (_, record) => (
        <Space size={0}>
          <Button type="link" size="small" onClick={() => openArchive(record)}>
            档案
          </Button>
          {canEdit ? (
            <>
              <Button type="link" size="small" onClick={() => openEdit(record)}>
                编辑
              </Button>
              <Popconfirm
                title={`确定删除编码 ${record.materialCode}？`}
                description="有库存或业务单据时无法删除"
                okText="删除"
                okButtonProps={{ danger: true }}
                onConfirm={() => handleDelete(record)}
              >
                <Button type="link" size="small" danger>
                  删除
                </Button>
              </Popconfirm>
            </>
          ) : null}
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
        <Title level={3} style={{ margin: 0 }}>
          物料档案
        </Title>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => loadData()}>
            刷新
          </Button>
          {canEdit ? (
            <>
              <Upload
                accept=".xlsx,.xls,.csv"
                showUploadList={false}
                beforeUpload={handleImportFile}
                disabled={importing || categories.length === 0}
              >
                <Button icon={<UploadOutlined />} loading={importing}>
                  导入编码
                </Button>
              </Upload>
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                新建物料
              </Button>
            </>
          ) : null}
        </Space>
      </div>

      <Space wrap style={{ marginBottom: 12 }}>
        <Input
          allowClear
          placeholder="搜索编码 / 型号 / 规格封装 / 子分类"
          style={{ width: 320 }}
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
          onPressEnter={() => loadData({ page: 1, filters })}
        />
        <Select
          allowClear
          placeholder="分类"
          style={{ width: 160 }}
          options={categoryOptions}
          value={filters.category}
          onChange={(v) => {
            const next = { ...filters, category: v };
            setFilters(next);
            loadData({ page: 1, filters: next });
          }}
        />
        <Select
          style={{ width: 150 }}
          value={sort}
          options={[
            { value: 'code', label: '编码顺序' },
            { value: 'usage', label: '常用物料' },
            { value: 'recent', label: '最近新增' },
          ]}
          onChange={(v) => {
            setSort(v);
            loadData({ page: 1, sort: v });
          }}
        />
        <Button
          type="primary"
          icon={<SearchOutlined />}
          onClick={() => loadData({ page: 1, filters })}
        >
          查询
        </Button>
      </Space>
      <div style={{ marginBottom: 12 }}>
        <Text type="secondary">
          新建编码建议：类别-品牌-流水（如 IC-TI-000001）。导入仍支持对照表旧 6 位号。
          已存在编码会跳过/拦截；型号+品牌+规格封装相同或型号相近会弹窗核对。
        </Text>
      </div>

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 1280 }}
        tableLayout="fixed"
        locale={{
          emptyText: filters.category ? '该分类暂无物料' : '暂无数据',
        }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          pageSizeOptions: [20, 50, 100, 200],
          showTotal: (t) => `共 ${t} 条`,
          onChange: (p, ps) => loadData({ page: p, pageSize: ps }),
        }}
      />

      <Modal
        title={editing ? '编辑物料' : '新建物料'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        confirmLoading={submitting}
        destroyOnHidden
        width={720}
        footer={[
          editing && canEdit ? (
            <Popconfirm
              key="delete"
              title={`确定删除编码 ${editing.materialCode}？`}
              description="有库存或业务单据时无法删除"
              okText="删除"
              okButtonProps={{ danger: true }}
              onConfirm={() => handleDelete(editing)}
            >
              <Button danger>删除</Button>
            </Popconfirm>
          ) : null,
          <Button key="cancel" onClick={() => setModalOpen(false)}>
            取消
          </Button>,
          <Button key="ok" type="primary" loading={submitting} onClick={handleSubmit}>
            确定
          </Button>,
        ].filter(Boolean)}
      >
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
            必填：编码、型号、规格封装、子分类。名称已取消（与子分类相同）。半成品/MOD 建议码如
            MD0001；其它类可为类别-品牌-流水（如 IC-TI-000001）。
          </Text>

          <Space size="middle" style={{ display: 'flex' }} align="start">
            <Form.Item
              name="category"
              label="分类"
              rules={[{ required: true, message: '请选择分类' }]}
              style={{ flex: 1, minWidth: 200 }}
            >
              <Select
                options={categoryOptions}
                placeholder="选择分类"
                onChange={(v) => {
                  form.setFieldValue('subcategory', undefined);
                  if (v === 'mod') form.setFieldValue('subcategory', 'MOD');
                }}
              />
            </Form.Item>
            <Form.Item
              name="subcategory"
              label="子分类"
              rules={[{ required: true, message: '请选择子分类' }]}
              style={{ flex: 1, minWidth: 200 }}
            >
              <Select
                options={subcategoryOptions}
                placeholder="请选择子分类"
                disabled={!watchCategory}
              />
            </Form.Item>
          </Space>

          <Form.Item name="brand" label="品牌">
            <Input placeholder="可选；非半成品自动生成编码时需要" />
          </Form.Item>

          <Form.Item
            name="spec"
            label="型号"
            rules={[{ required: true, message: '请输入型号' }]}
          >
            <Input placeholder="如：TPS7A7002 / 10K 1%" />
          </Form.Item>

          <Form.Item
            name="package"
            label="规格封装"
            rules={[{ required: true, message: '请输入规格封装' }]}
          >
            <Input placeholder="如：0402 / SOT-23" />
          </Form.Item>

          <Form.Item
            label="编码（唯一 ID）"
            required
            extra={!editing ? '可采用系统建议编码，也可手动修改' : undefined}
          >
            <Space.Compact style={{ width: '100%' }}>
              <Form.Item
                name="materialCode"
                noStyle
                rules={[{ required: true, message: '请生成或输入编码' }]}
              >
                <Input placeholder="如 MD0001 / IC-TI-000001" />
              </Form.Item>
              {!editing ? (
                <Button
                  type="primary"
                  icon={<ThunderboltOutlined />}
                  loading={generatingCode}
                  onClick={handleSuggestCode}
                >
                  自动生成编码
                </Button>
              ) : null}
            </Space.Compact>
          </Form.Item>

          <Form.Item name="remark" label="备注 / 描述">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      <MaterialArchiveModal
        open={archiveOpen}
        materialId={archiveId}
        onClose={() => {
          setArchiveOpen(false);
          setArchiveId(null);
        }}
        onSaved={() => loadData()}
      />
    </div>
  );
}
