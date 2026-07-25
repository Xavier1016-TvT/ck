import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import {
  createMaterial,
  fetchMaterials,
  updateMaterial,
  updateMaterialStatus,
} from '../../api/materials';
import { fetchCategories } from '../../api/meta';
import { useAuth } from '../../auth/AuthContext';

const { Title } = Typography;

const UNIT_OPTIONS = ['PCS', 'REEL', 'BAG', 'BOX', 'SET'].map((u) => ({
  value: u,
  label: u,
}));

export default function MaterialListPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';

  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [filters, setFilters] = useState({ code: '', name: '', category: undefined, status: undefined });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();

  const categoryOptions = useMemo(
    () => categories.map((c) => ({ value: c.code, label: c.label })),
    [categories]
  );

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
        code: f.code,
        name: f.name,
        category: f.category,
        status: f.status,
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
    form.setFieldsValue({ unit: 'PCS', minStock: 0 });
    setModalOpen(true);
  }

  function openEdit(record) {
    setEditing(record);
    form.setFieldsValue({
      materialCode: record.materialCode,
      materialName: record.materialName,
      spec: record.spec,
      category: record.category,
      subcategory: record.subcategory,
      unit: record.unit,
      manufacturer: record.manufacturer,
      mpn: record.mpn,
      minStock: record.minStock,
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

  async function toggleStatus(record) {
    const next = record.status === 1 ? 0 : 1;
    try {
      await updateMaterialStatus(record.id, next);
      message.success(next === 1 ? '已启用' : '已停用');
      loadData();
    } catch (err) {
      message.error(err.message || '操作失败');
    }
  }

  const columns = [
    { title: '料号', dataIndex: 'materialCode', width: 140 },
    { title: '名称', dataIndex: 'materialName', width: 160 },
    { title: '规格型号', dataIndex: 'spec', ellipsis: true },
    {
      title: '分类',
      dataIndex: 'categoryLabel',
      width: 120,
      render: (text, row) => (
        <span>
          {text}
          {row.subcategory ? ` / ${row.subcategory}` : ''}
        </span>
      ),
    },
    { title: '单位', dataIndex: 'unit', width: 70 },
    { title: '厂家', dataIndex: 'manufacturer', width: 120, ellipsis: true },
    { title: '厂家料号', dataIndex: 'mpn', width: 120, ellipsis: true },
    { title: '安全库存', dataIndex: 'minStock', width: 90 },
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      render: (v) => (v === 1 ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
    },
    {
      title: '操作',
      key: 'action',
      width: 160,
      fixed: 'right',
      render: (_, record) =>
        canEdit ? (
          <Space>
            <Button type="link" size="small" onClick={() => openEdit(record)}>
              编辑
            </Button>
            <Popconfirm
              title={record.status === 1 ? '确认停用该物料？' : '确认启用该物料？'}
              onConfirm={() => toggleStatus(record)}
            >
              <Button type="link" size="small">
                {record.status === 1 ? '停用' : '启用'}
              </Button>
            </Popconfirm>
          </Space>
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
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              新建物料
            </Button>
          ) : null}
        </Space>
      </div>

      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="料号"
          style={{ width: 160 }}
          value={filters.code}
          onChange={(e) => setFilters((f) => ({ ...f, code: e.target.value }))}
          onPressEnter={() => loadData({ page: 1, filters })}
        />
        <Input
          allowClear
          placeholder="名称"
          style={{ width: 160 }}
          value={filters.name}
          onChange={(e) => setFilters((f) => ({ ...f, name: e.target.value }))}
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
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 120 }}
          options={[
            { value: 1, label: '启用' },
            { value: 0, label: '停用' },
          ]}
          value={filters.status}
          onChange={(v) => setFilters((f) => ({ ...f, status: v }))}
        />
        <Button
          type="primary"
          icon={<SearchOutlined />}
          onClick={() => loadData({ page: 1, filters })}
        >
          查询
        </Button>
      </Space>

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={list}
        scroll={{ x: 1200 }}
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
              label="料号"
              rules={[{ required: true, message: '请输入料号' }]}
              style={{ flex: 1, minWidth: 200 }}
            >
              <Input placeholder="企业内部唯一料号" />
            </Form.Item>
            <Form.Item
              name="materialName"
              label="物料名称"
              rules={[{ required: true, message: '请输入名称' }]}
              style={{ flex: 1, minWidth: 200 }}
            >
              <Input placeholder="如：贴片电阻" />
            </Form.Item>
          </Space>

          <Form.Item name="spec" label="规格型号">
            <Input placeholder="如：0402 10K 1%" />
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

          <Space size="middle" style={{ display: 'flex' }} align="start">
            <Form.Item name="unit" label="单位" rules={[{ required: true }]} style={{ flex: 1 }}>
              <Select options={UNIT_OPTIONS} />
            </Form.Item>
            <Form.Item name="minStock" label="安全库存" style={{ flex: 1 }}>
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
          </Space>

          <Space size="middle" style={{ display: 'flex' }} align="start">
            <Form.Item name="manufacturer" label="厂家" style={{ flex: 1 }}>
              <Input />
            </Form.Item>
            <Form.Item name="mpn" label="厂家料号" style={{ flex: 1 }}>
              <Input />
            </Form.Item>
          </Space>

          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
