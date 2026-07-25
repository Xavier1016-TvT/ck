import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Form,
  Input,
  Modal,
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
  UploadOutlined,
} from '@ant-design/icons';
import * as XLSX from 'xlsx';
import {
  createMaterial,
  fetchMaterials,
  importMaterials,
  updateMaterial,
} from '../../api/materials';
import { fetchCategories } from '../../api/meta';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

/** 兼容对照表 / 标准模板表头 */
function pick(row, keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return String(row[key]).trim();
    }
  }
  return '';
}

function mapImportRow(row) {
  const category =
    pick(row, ['大类代码', '分类代码', 'category']) || pick(row, ['大类', '分类']);

  return {
    materialCode: pick(row, ['新料号', '编码', '料号', 'materialCode']),
    materialName: pick(row, ['物料名称', '名称', 'materialName']),
    spec: pick(row, ['规格型号', '规格', 'spec']),
    package: pick(row, ['封装', 'package']),
    category,
    subcategory: pick(row, ['子类', '子分类', 'subcategory']) || undefined,
    brand: pick(row, ['品牌', 'brand']) || undefined,
    remark: pick(row, ['备注', 'remark']) || undefined,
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
  const [pageSize, setPageSize] = useState(20);
  const [filters, setFilters] = useState({
    q: '',
    category: undefined,
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [form] = Form.useForm();

  const categoryOptions = useMemo(
    () => categories.map((c) => ({ value: c.code, label: c.label })),
    [categories]
  );

  const categoryLabelToCode = useMemo(() => {
    const map = {};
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
    setLoading(true);
    try {
      const data = await fetchMaterials({
        page: p,
        pageSize: ps,
        q: f.q,
        category: f.category,
      });
      setList(data.list);
      setTotal(data.total);
      setPage(data.page);
      setPageSize(data.pageSize);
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
      materialName: record.materialName,
      spec: record.spec,
      package: record.package,
      category: record.category,
      subcategory: record.subcategory,
      brand: record.brand,
      remark: record.remark,
    });
    setModalOpen(true);
  }

  async function handleSubmit() {
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      if (editing) {
        await updateMaterial(editing.id, values);
        message.success('保存成功');
      } else {
        await createMaterial(values);
        message.success('创建成功');
      }
      setModalOpen(false);
      loadData({ page: editing ? page : 1 });
    } catch (err) {
      message.error(err.message || '保存失败');
    } finally {
      setSubmitting(false);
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
        }))
        .filter((item) => item.materialCode && item.materialName && item.category);

      if (!items.length) {
        message.error('未识别到有效行，请确认表头含：新料号/编码、物料名称/名称、大类代码/分类');
        return false;
      }

      const result = await importMaterials(items);
      const failHint =
        result.failed?.length > 0
          ? `，失败 ${result.failed.length} 条（如 ${result.failed[0].materialCode}: ${result.failed[0].message}）`
          : '';
      message.success(
        `导入完成：新增 ${result.created}，跳过已存在 ${result.skipped}${failHint}`
      );
      loadData({ page: 1 });
    } catch (err) {
      message.error(err.message || '导入失败');
    } finally {
      setImporting(false);
    }
    return false;
  }

  const columns = [
    { title: '编码', dataIndex: 'materialCode', width: 110 },
    { title: '名称', dataIndex: 'materialName', width: 120 },
    { title: '规格型号', dataIndex: 'spec', ellipsis: true },
    { title: '封装', dataIndex: 'package', width: 120, ellipsis: true },
    { title: '分类', dataIndex: 'categoryLabel', width: 120 },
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
      title: '备注',
      dataIndex: 'remark',
      ellipsis: true,
      render: (v) => v || '-',
    },
    {
      title: '操作',
      key: 'action',
      width: 80,
      fixed: 'right',
      render: (_, record) =>
        canEdit ? (
          <Button type="link" size="small" onClick={() => openEdit(record)}>
            编辑
          </Button>
        ) : (
          '-'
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
          placeholder="搜索编码 / 名称 / 规格型号 / 封装"
          style={{ width: 320 }}
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
          onPressEnter={() => loadData({ page: 1, filters })}
        />
        <Select
          allowClear
          placeholder="分类"
          style={{ width: 180 }}
          options={categoryOptions}
          value={filters.category}
          onChange={(v) => setFilters((f) => ({ ...f, category: v }))}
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
          导入支持《物料编码对照表-新6位.xlsx》或含「编码/名称/规格型号/封装/分类…」的表格；已存在编码会自动跳过。
        </Text>
      </div>

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 1100 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 条`,
          onChange: (p, ps) => loadData({ page: p, pageSize: ps }),
        }}
      />

      <Modal
        title={editing ? '编辑物料' : '新建物料'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={handleSubmit}
        confirmLoading={submitting}
        destroyOnHidden
        width={720}
      >
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Space size="middle" style={{ display: 'flex' }} align="start">
            <Form.Item
              name="materialCode"
              label="编码"
              rules={[{ required: true, message: '请输入编码' }]}
              style={{ flex: 1, minWidth: 200 }}
            >
              <Input placeholder="如 PR0001" />
            </Form.Item>
            <Form.Item
              name="materialName"
              label="名称"
              rules={[{ required: true, message: '请输入名称' }]}
              style={{ flex: 1, minWidth: 200 }}
            >
              <Input placeholder="如：贴片电阻" />
            </Form.Item>
          </Space>

          <Form.Item name="spec" label="规格型号">
            <Input placeholder="如：10K 1%" />
          </Form.Item>

          <Form.Item name="package" label="封装">
            <Input placeholder="如：0402 / SOT-23" />
          </Form.Item>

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
                onChange={() => form.setFieldValue('subcategory', undefined)}
              />
            </Form.Item>
            <Form.Item name="subcategory" label="子分类" style={{ flex: 1, minWidth: 200 }}>
              <Select
                allowClear
                options={subcategoryOptions}
                placeholder="可选"
                disabled={!watchCategory}
              />
            </Form.Item>
          </Space>

          <Form.Item name="brand" label="品牌">
            <Input placeholder="可选" />
          </Form.Item>

          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
