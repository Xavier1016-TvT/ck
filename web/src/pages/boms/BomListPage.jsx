import { useEffect, useState } from 'react';
import {
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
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
import { createBom, deleteBom, fetchBoms } from '../../api/boms';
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

function normalizeRow(row) {
  const out = {};
  for (const [k, v] of Object.entries(row || {})) {
    out[String(k).replace(/\s+/g, '').trim()] = v;
  }
  return out;
}

function parseBomItems(rows) {
  return rows
    .map((raw, idx) => {
      const r = normalizeRow(raw);
      const materialCode = pick(r, ['新料号', '料号', '编码', '物料编码', 'materialCode']);
      const quantity = Number(pick(r, ['用量', '数量', 'Qty', 'quantity']) || 0);
      if (!materialCode || !(quantity > 0)) return null;
      return {
        lineNo: idx + 1,
        materialCode,
        quantity,
        designator: pick(r, ['位号', 'Designator', 'designator']) || undefined,
        remark: pick(r, ['备注', 'remark']) || undefined,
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
  const [products, setProducts] = useState([]);
  const [parsed, setParsed] = useState({ items: [], fileName: '', base64: '' });
  const [form] = Form.useForm();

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
    fetchProducts({ page: 1, pageSize: 100 }).then((d) => setProducts(d.list || [])).catch(() => {});
  }, []);

  async function onImportFile(file) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    const items = parseBomItems(rows);
    if (!items.length) {
      message.error('未解析到有效明细（需料号+用量）');
      return false;
    }
    const base64 = await fileToBase64(file);
    setParsed({ items, fileName: file.name, base64 });
    form.setFieldsValue({
      bomName: form.getFieldValue('bomName') || file.name.replace(/\.[^.]+$/, ''),
    });
    message.success(`已解析 ${items.length} 行`);
    return false;
  }

  async function onSubmit() {
    const values = await form.validateFields();
    if (!parsed.items.length) {
      message.error('请先上传 Excel');
      return;
    }
    try {
      const created = await createBom({
        ...values,
        productId: values.productId || undefined,
        items: parsed.items,
        sourceFileName: parsed.fileName,
        sourceFileBase64: parsed.base64,
      });
      message.success('BOM 已创建');
      setOpen(false);
      navigate(`/boms/${created.id}`);
    } catch (e) {
      message.error(e.message || '创建失败');
    }
  }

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
              setParsed({ items: [], fileName: '', base64: '' });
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
        title="导入 BOM"
        open={open}
        onOk={onSubmit}
        onCancel={() => setOpen(false)}
        width={640}
        destroyOnHidden
      >
        <Form form={form} layout="vertical">
          <Form.Item name="bomName" label="BOM 名称" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="version" label="版本" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="productId" label="关联产品（可选）">
            <Input placeholder="产品 ID，也可稍后在详情绑定" />
          </Form.Item>
          <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
            可选产品：
            {products
              .slice(0, 5)
              .map((p) => `${p.id}:${p.productCode}`)
              .join('；') || '暂无'}
          </Text>
          <Form.Item label="Excel 文件" required>
            <Upload beforeUpload={onImportFile} maxCount={1} accept=".xlsx,.xls,.csv">
              <Button icon={<UploadOutlined />}>选择文件并解析</Button>
            </Upload>
            {parsed.items.length ? (
              <Text type="success">已解析 {parsed.items.length} 行（{parsed.fileName}）</Text>
            ) : null}
          </Form.Item>
          <Text type="secondary">表头支持：料号/新料号、用量/数量、位号、备注</Text>
        </Form>
      </Modal>
    </div>
  );
}
