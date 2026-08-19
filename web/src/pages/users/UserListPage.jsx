import { useEffect, useState } from 'react';
import {
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Typography,
  message,
} from 'antd';
import { PlusOutlined, SearchOutlined } from '@ant-design/icons';
import Table from '../../components/StickyTable';
import { createUser, deleteUser, fetchUsers, resetUserPassword, updateUser } from '../../api/users';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

const ROLE_OPTIONS = [
  { value: 'admin', label: '管理员' },
  { value: 'warehouse', label: '仓管' },
  { value: 'viewer', label: '只读' },
];

const ROLE_COLOR = {
  admin: 'red',
  warehouse: 'blue',
  viewer: 'default',
};

export default function UserListPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [filters, setFilters] = useState({ q: '', role: undefined, status: undefined });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm();

  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdUser, setPwdUser] = useState(null);
  const [pwdSubmitting, setPwdSubmitting] = useState(false);
  const [pwdForm] = Form.useForm();

  async function loadData(next = {}) {
    if (!isAdmin) return;
    const p = next.page ?? page;
    const ps = next.pageSize ?? pageSize;
    const f = next.filters ?? filters;
    setLoading(true);
    try {
      const data = await fetchUsers({
        page: p,
        pageSize: ps,
        q: f.q,
        role: f.role,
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
    form.setFieldsValue({ role: 'warehouse', status: 1 });
    setModalOpen(true);
  }

  function openEdit(record) {
    setEditing(record);
    form.setFieldsValue({
      username: record.username,
      displayName: record.displayName,
      role: record.role,
      status: record.status,
    });
    setModalOpen(true);
  }

  async function handleSubmit() {
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      if (editing) {
        await updateUser(editing.id, {
          displayName: values.displayName,
          role: values.role,
          status: values.status,
        });
        message.success('已保存');
      } else {
        await createUser(values);
        message.success('已创建');
      }
      setModalOpen(false);
      loadData({ page: editing ? page : 1 });
    } catch (err) {
      message.error(err.message || '保存失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResetPwd() {
    const values = await pwdForm.validateFields();
    setPwdSubmitting(true);
    try {
      await resetUserPassword(pwdUser.id, { password: values.password });
      message.success('密码已重置');
      setPwdOpen(false);
    } catch (err) {
      message.error(err.message || '重置失败');
    } finally {
      setPwdSubmitting(false);
    }
  }

  async function handleDelete(record) {
    try {
      await deleteUser(record.id);
      message.success(`已删除用户：${record.displayName || record.username}`);
      loadData({ page: list.length <= 1 && page > 1 ? page - 1 : page });
    } catch (err) {
      message.error(err.message || '删除失败');
    }
  }

  if (!isAdmin) {
    return (
      <div>
        <Title level={3} style={{ marginTop: 0 }}>
          用户档案
        </Title>
        <Text type="secondary">仅管理员可管理用户账号。</Text>
      </div>
    );
  }

  const columns = [
    { title: '用户名', dataIndex: 'username', width: 140 },
    { title: '姓名', dataIndex: 'displayName', width: 140 },
    {
      title: '角色',
      dataIndex: 'role',
      width: 100,
      render: (v) => (
        <Tag color={ROLE_COLOR[v]}>{ROLE_OPTIONS.find((r) => r.value === v)?.label || v}</Tag>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v) => (v === 1 ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
    },
    { title: '创建时间', dataIndex: 'createdAt', width: 160 },
    {
      title: '操作',
      width: 220,
      render: (_, row) => (
        <Space>
          <Button type="link" size="small" onClick={() => openEdit(row)}>
            编辑
          </Button>
          <Button
            type="link"
            size="small"
            onClick={() => {
              setPwdUser(row);
              pwdForm.resetFields();
              setPwdOpen(true);
            }}
          >
            重置密码
          </Button>
          {row.id !== user?.id ? (
            <Popconfirm
              title={`确定删除用户「${row.displayName || row.username}」？`}
              description="删除后不可恢复"
              okText="删除"
              okType="danger"
              cancelText="取消"
              onConfirm={() => handleDelete(row)}
            >
              <Button type="link" size="small" danger>
                删除
              </Button>
            </Popconfirm>
          ) : null}
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
        <Title level={3} style={{ margin: 0 }}>
          用户档案
        </Title>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
          新建用户
        </Button>
      </div>

      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="用户名 / 姓名"
          style={{ width: 220 }}
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
          onPressEnter={() => loadData({ page: 1, filters })}
        />
        <Select
          allowClear
          placeholder="角色"
          style={{ width: 120 }}
          options={ROLE_OPTIONS}
          value={filters.role}
          onChange={(v) => setFilters((f) => ({ ...f, role: v }))}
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
        <Button type="primary" icon={<SearchOutlined />} onClick={() => loadData({ page: 1, filters })}>
          查询
        </Button>
      </Space>

      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={list}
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
        title={editing ? '编辑用户' : '新建用户'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={handleSubmit}
        confirmLoading={submitting}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="username"
            label="用户名"
            rules={[{ required: true, message: '请填写用户名' }]}
          >
            <Input disabled={!!editing} placeholder="登录账号" />
          </Form.Item>
          <Form.Item
            name="displayName"
            label="姓名"
            rules={[{ required: true, message: '请填写姓名' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item name="role" label="角色" rules={[{ required: true }]}>
            <Select options={ROLE_OPTIONS} />
          </Form.Item>
          {editing ? (
            <Form.Item name="status" label="状态" rules={[{ required: true }]}>
              <Select
                options={[
                  { value: 1, label: '启用' },
                  { value: 0, label: '停用' },
                ]}
              />
            </Form.Item>
          ) : (
            <Form.Item
              name="password"
              label="初始密码"
              rules={[
                { required: true, message: '请填写密码' },
                { min: 6, message: '至少 6 位' },
              ]}
            >
              <Input.Password />
            </Form.Item>
          )}
        </Form>
      </Modal>

      <Modal
        title={pwdUser ? `重置密码：${pwdUser.username}` : '重置密码'}
        open={pwdOpen}
        onCancel={() => setPwdOpen(false)}
        onOk={handleResetPwd}
        confirmLoading={pwdSubmitting}
        destroyOnClose
      >
        <Form form={pwdForm} layout="vertical">
          <Form.Item
            name="password"
            label="新密码"
            rules={[
              { required: true, message: '请填写新密码' },
              { min: 6, message: '至少 6 位' },
            ]}
          >
            <Input.Password />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
