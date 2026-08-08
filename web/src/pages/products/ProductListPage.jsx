import { useEffect, useState } from 'react';
import {
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Space,
  Table,
  Typography,
  message,
} from 'antd';
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import {
  createProduct,
  deleteProduct,
  fetchProducts,
  updateProduct,
} from '../../api/products';
import { useAuth } from '../../auth/AuthContext';

const { Title } = Typography;

export default function ProductListPage() {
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
  const [editing, setEditing] = useState(null);
  const [form] = Form.useForm();

  async function load() {
    setLoading(true);
    try {
      const data = await fetchProducts({ page, pageSize, q });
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

  function openCreate() {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ unit: 'PCS' });
    setOpen(true);
  }

  function openEdit(row) {
    setEditing(row);
    form.setFieldsValue(row);
    setOpen(true);
  }

  async function onSubmit() {
    const values = await form.validateFields();
    try {
      if (editing) {
        await updateProduct(editing.id, values);
        message.success('已保存');
      } else {
        const created = await createProduct(values);
        message.success('已创建');
        setOpen(false);
        navigate(`/products/${created.id}`);
        return;
      }
      setOpen(false);
      load();
    } catch (e) {
      message.error(e.message || '保存失败');
    }
  }

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        产品档案
      </Title>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="编码/名称/型号"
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
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            新建产品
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
          { title: '产品编码', dataIndex: 'productCode', width: 140 },
          { title: '名称', dataIndex: 'productName' },
          { title: '型号', dataIndex: 'model', width: 140 },
          { title: '分类', dataIndex: 'category', width: 100 },
          { title: '关联物料', dataIndex: 'materialCode', width: 120 },
          {
            title: '操作',
            width: 200,
            render: (_, row) => (
              <Space>
                <Button type="link" onClick={() => navigate(`/products/${row.id}`)}>
                  详情
                </Button>
                {canEdit ? (
                  <>
                    <Button type="link" onClick={() => openEdit(row)}>
                      编辑
                    </Button>
                    <Popconfirm
                      title="确认删除？"
                      onConfirm={async () => {
                        try {
                          await deleteProduct(row.id);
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
        title={editing ? '编辑产品' : '新建产品'}
        open={open}
        onOk={onSubmit}
        onCancel={() => setOpen(false)}
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Form.Item name="productCode" label="产品编码" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="productName" label="产品名称" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="category" label="分类">
            <Input placeholder="如 PCBA" />
          </Form.Item>
          <Form.Item name="model" label="型号">
            <Input />
          </Form.Item>
          <Form.Item name="spec" label="规格">
            <Input />
          </Form.Item>
          <Form.Item name="package" label="封装">
            <Input />
          </Form.Item>
          <Form.Item name="unit" label="单位">
            <Input />
          </Form.Item>
          <Form.Item name="brand" label="品牌">
            <Input />
          </Form.Item>
          <Form.Item name="materialId" label="关联物料 ID（PCBA，可选）">
            <Input placeholder="物料档案里的 id" />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
