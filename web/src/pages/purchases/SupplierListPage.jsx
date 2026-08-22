import { useEffect, useState } from 'react';
import { Button, Form, Input, Modal, Space, Switch, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import { createSupplier, fetchSuppliers, updateSupplier } from '../../api/suppliers';
import { useAuth } from '../../auth/AuthContext';

const { Title } = Typography;

export default function SupplierListPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState([]);
  const [q, setQ] = useState(() => searchParams.get('q') || '');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form] = Form.useForm();

  async function load() {
    setLoading(true);
    try {
      const data = await fetchSuppliers({ q });
      setList(data.list || []);
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    const urlQ = searchParams.get('q');
    if (urlQ) {
      const next = new URLSearchParams(searchParams);
      next.delete('q');
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openEdit(row) {
    setEditing(row);
    form.setFieldsValue({
      name: row?.name || '',
      remark: row?.remark || '',
      status: row ? row.status !== 0 : true,
    });
    setOpen(true);
  }

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        供应商
      </Title>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          placeholder="名称"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPressEnter={load}
          style={{ width: 200 }}
        />
        <Button icon={<ReloadOutlined />} onClick={load}>
          查询
        </Button>
        {canEdit ? (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)}>
            新增
          </Button>
        ) : null}
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={list}
        pagination={false}
        columns={[
          { title: '名称', dataIndex: 'name' },
          { title: '备注', dataIndex: 'remark', render: (v) => v || '-' },
          {
            title: '状态',
            dataIndex: 'status',
            width: 90,
            render: (v) => (v === 0 ? '停用' : '启用'),
          },
          canEdit
            ? {
                title: '操作',
                width: 90,
                render: (_, row) => (
                  <Button type="link" onClick={() => openEdit(row)}>
                    编辑
                  </Button>
                ),
              }
            : null,
        ].filter(Boolean)}
      />
      <Modal
        title={editing ? '编辑供应商' : '新增供应商'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={async () => {
          try {
            const values = await form.validateFields();
            const payload = {
              name: values.name,
              remark: values.remark,
              status: values.status ? 1 : 0,
            };
            if (editing) await updateSupplier(editing.id, payload);
            else await createSupplier(payload);
            message.success('已保存');
            setOpen(false);
            load();
          } catch (e) {
            if (e?.errorFields) return;
            message.error(e.message || '保存失败');
          }
        }}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '请填写名称' }]}>
            <Input />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input />
          </Form.Item>
          <Form.Item name="status" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
