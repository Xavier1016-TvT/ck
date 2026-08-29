import { useEffect, useState } from 'react';
import {
  Button,
  Form,
  Image,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Typography,
  message,
} from 'antd';
import Table from '../../components/StickyTable';
import {
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import {
  createProduct,
  deleteProduct,
  fetchProducts,
  suggestPcbMaterial,
  suggestProductCode,
  updateProduct,
} from '../../api/products';
import { useAuth } from '../../auth/AuthContext';
import MaterialSelect from '../../components/MaterialSelect';
import { PRODUCT_KIND_LABEL, PRODUCT_KIND_OPTIONS } from '../../constants/productKinds';

const { Title, Text } = Typography;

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
  const [kind, setKind] = useState(undefined);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [form] = Form.useForm();
  const kindWatch = Form.useWatch('kind', form);

  async function load() {
    setLoading(true);
    try {
      const data = await fetchProducts({ page, pageSize, q, kind });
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
  }, [page, pageSize, kind]);

  function openCreate() {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ unit: 'PCS', category: 'PCBA', kind: 'assembly' });
    setOpen(true);
  }

  function openEdit(row) {
    setEditing(row);
    form.setFieldsValue(row);
    setOpen(true);
  }

  async function handleSuggestCode() {
    setGeneratingCode(true);
    try {
      const category = form.getFieldValue('kind') === 'semi' ? '半成品' : 'PCBA';
      const data = await suggestProductCode({
        kind: form.getFieldValue('kind'),
        category,
      });
      form.setFieldsValue({
        productCode: data.productCode,
        category: data.category || category,
      });
      message.success(`已生成产品编码 ${data.productCode}（可手改）`);
    } catch (e) {
      message.error(e.message || '生成编码失败');
    } finally {
      setGeneratingCode(false);
    }
  }

  async function onSubmit() {
    const values = await form.validateFields();
    if (values.kind === 'project') values.materialId = null;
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
      <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
        单板是底板这类要贴片的板（挂 BOM / PCB）。半成品一般是核心板，同样挂 BOM。项目是整机，引用单板和半成品，不复制 BOM。
      </Text>
      <Space wrap style={{ marginBottom: 16 }}>
        <Select
          allowClear
          placeholder="类型"
          value={kind}
          onChange={(v) => {
            setKind(v);
            setPage(1);
          }}
          style={{ width: 140 }}
          options={[
            { value: 'assembly', label: '单板' },
            { value: 'semi', label: '半成品' },
            { value: 'project', label: '项目' },
          ]}
        />
        <Input
          allowClear
          placeholder="编码/名称"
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
          {
            title: '照片',
            width: 72,
            render: (_, row) =>
              row.stockImagePath ? (
                <Image
                  src={`/${String(row.stockImagePath).replace(/^\/+/, '')}`}
                  width={48}
                  height={48}
                  style={{ objectFit: 'cover', borderRadius: 4 }}
                />
              ) : (
                <Text type="secondary">—</Text>
              ),
          },
          { title: '产品编码', dataIndex: 'productCode', width: 140 },
          {
            title: '类型',
            dataIndex: 'kind',
            width: 80,
            render: (v) => PRODUCT_KIND_LABEL[v] || PRODUCT_KIND_LABEL.assembly,
          },
          { title: '名称', dataIndex: 'productName' },
          { title: '分类', dataIndex: 'category', width: 100 },
          { title: '关联 PCB', dataIndex: 'materialCode', width: 140, render: (v, row) => v || row.materialSpec || '-' },
          { title: '成品库存', dataIndex: 'stockMaterialCode', width: 120, render: (v) => v || '-' },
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
          <Form.Item
            name="kind"
            label="类型"
            rules={[{ required: true, message: '请选择类型' }]}
            extra="底板选「单板」。核心板 / 模块选「半成品」。整机才选「项目」。"
          >
            <Select
              options={PRODUCT_KIND_OPTIONS}
              onChange={async (v) => {
                const category = v === 'semi' ? '半成品' : 'PCBA';
                form.setFieldsValue({ category });
                if (v === 'project') return;
                const code = String(form.getFieldValue('productCode') || '');
                const prefixOk =
                  (v === 'semi' && /^MD/i.test(code)) || (v === 'assembly' && /^A1/i.test(code));
                if (prefixOk) return;
                try {
                  const data = await suggestProductCode({ kind: v, category });
                  form.setFieldsValue({
                    productCode: data.productCode,
                    category: data.category || category,
                  });
                  if (code) {
                    message.info(
                      `已换成${v === 'semi' ? '半成品' : '单板'}编码 ${data.productCode}（可手改）`
                    );
                  }
                } catch {
                  /* 编码可稍后手动点生成 */
                }
              }}
            />
          </Form.Item>
          <Form.Item
            name="category"
            label="分类"
            extra={kindWatch === 'semi' ? '半成品固定为 MOD，编码 MD0001…' : '单板固定为 PCBA，编码 A10001…'}
          >
            <Select
              disabled
              options={
                kindWatch === 'semi'
                  ? [{ value: '半成品', label: '半成品（MOD）' }]
                  : [{ value: 'PCBA', label: 'PCBA' }]
              }
            />
          </Form.Item>
          <Form.Item
            label="产品编码"
            required
            extra={kindWatch === 'semi' ? '半成品用 MD 编码，可自动生成后手改' : '可采用自动生成（A10001…），也可手改'}
          >
            <Space.Compact style={{ width: '100%' }}>
              <Form.Item
                name="productCode"
                noStyle
                rules={[{ required: true, message: '请输入或生成产品编码' }]}
              >
                <Input placeholder={kindWatch === 'semi' ? '如 MD0002' : '如 A10001'} />
              </Form.Item>
              <Button
                type="primary"
                icon={<ThunderboltOutlined />}
                loading={generatingCode}
                onClick={handleSuggestCode}
              >
                自动生成编码
              </Button>
            </Space.Compact>
          </Form.Item>
          <Form.Item name="productName" label="产品名称" rules={[{ required: true }]}>
            <Input
              onBlur={async (e) => {
                const name = String(e.target.value || '').trim();
                if (!name || form.getFieldValue('materialId') || form.getFieldValue('kind') === 'project') return;
                try {
                  const data = await suggestPcbMaterial({ productName: name });
                  if (data.material) {
                    form.setFieldsValue({ materialId: data.material.id });
                    message.success(`已自动关联 PCB ${data.material.materialCode}`);
                  } else if ((data.candidates || []).length > 1) {
                    message.info('找到多个相近 PCB，请手动选择空板');
                  }
                } catch {
                  /* ignore */
                }
              }}
            />
          </Form.Item>
          {kindWatch !== 'project' ? (
            <Form.Item
              name="materialId"
              label="关联 PCB（空板）"
              extra="BOM 一般不含空板。单板/半成品下单时会把这块 PCB 和 BOM 零件一起匹配库存。"
            >
              <MaterialSelect
                category="pcb"
                placeholder="搜索 PCB 编码 / 型号 / 规格"
                compact={false}
              />
            </Form.Item>
          ) : (
            <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
              项目本身没有 BOM / PCB。请到详情页维护它包含哪些单板、半成品。
            </Text>
          )}
          <Form.Item name="unit" label="单位">
            <Input />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
          {!editing && kindWatch !== 'project' ? (
            <Text type="secondary">
              保存后会生成同编码成品库存物料：单板是 PCBA，半成品是 MOD。关联空板请选 PCB。
            </Text>
          ) : null}
        </Form>
      </Modal>
    </div>
  );
}
