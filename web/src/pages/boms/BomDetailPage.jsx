import { useEffect, useState } from 'react';
import { Button, Card, Form, Input, Select, Space, Tag, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { useNavigate, useParams } from 'react-router-dom';
import { fetchBom, updateBom } from '../../api/boms';
import { fetchProducts } from '../../api/products';
import { useAuth } from '../../auth/AuthContext';
import { productBindOptions } from '../../constants/productKinds';

const { Title, Text } = Typography;

export default function BomDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [bom, setBom] = useState(null);
  const [products, setProducts] = useState([]);
  const [form] = Form.useForm();

  async function load() {
    try {
      const data = await fetchBom(id);
      setBom(data);
      form.setFieldsValue({
        bomName: data.bomName,
        version: data.version,
        productId: data.productId || undefined,
        remark: data.remark,
      });
    } catch (e) {
      message.error(e.message || '加载失败');
    }
  }

  useEffect(() => {
    load();
    fetchProducts({ page: 1, pageSize: 200 })
      .then((d) => setProducts(d.list || []))
      .catch(() => {});
  }, [id]);

  if (!bom) return null;

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Button onClick={() => navigate('/boms')}>返回列表</Button>
        {canEdit ? (
          <Button
            onClick={() =>
              navigate('/boms', {
                state: {
                  reimport: {
                    id: bom.id,
                    bomName: bom.bomName,
                    version: bom.version,
                    productId: bom.productId,
                  },
                },
              })
            }
          >
            重新导入
          </Button>
        ) : null}
        <Title level={3} style={{ margin: 0 }}>
          {bom.bomName} / {bom.version}
        </Title>
        {bom.status === 'active' ? <Tag color="green">有效</Tag> : <Tag>归档</Tag>}
      </Space>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Text>
          单板：{bom.productCode || '未绑定'} {bom.productName || ''}　录入：
          {bom.createdAt ? String(bom.createdAt).slice(0, 16) : '-'}　源文件：
          {bom.sourceFileName || '-'}
          {bom.sourceFilePath ? (
            <>
              {' '}
              <a href={`/${bom.sourceFilePath}`} target="_blank" rel="noreferrer">
                下载
              </a>
            </>
          ) : null}
        </Text>
        {canEdit ? (
          <Form
            form={form}
            layout="inline"
            style={{ marginTop: 12 }}
            onFinish={async (values) => {
              try {
                const updated = await updateBom(id, {
                  ...values,
                  productId: values.productId || null,
                });
                setBom(updated);
                message.success('已保存');
              } catch (e) {
                message.error(e.message);
              }
            }}
          >
            <Form.Item name="bomName" label="名称">
              <Input />
            </Form.Item>
            <Form.Item name="version" label="版本">
              <Input style={{ width: 100 }} />
            </Form.Item>
            <Form.Item
              name="productId"
              label="关联单板"
              extra="项目不能挂 BOM，下拉里会显示为灰色。"
            >
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="选择单板"
                style={{ width: 360 }}
                options={productBindOptions(products, { forBom: true })}
              />
            </Form.Item>
            <Button type="primary" htmlType="submit">
              保存
            </Button>
          </Form>
        ) : null}
      </Card>
      <Table
        rowKey="id"
        dataSource={bom.items || []}
        pagination={false}
        columns={[
          { title: '行', dataIndex: 'lineNo', width: 60 },
          { title: '编码', dataIndex: 'materialCode', width: 140 },
          { title: '型号', dataIndex: 'spec', width: 180, ellipsis: true },
          { title: '规格', dataIndex: 'package', width: 140, ellipsis: true },
          { title: '用量', dataIndex: 'quantity', width: 80, render: (v, r) => (r.dnp ? '不贴' : v) },
          { title: '位号', dataIndex: 'designator', ellipsis: true },
          {
            title: '匹配',
            dataIndex: 'matchStatus',
            width: 90,
            render: (v, r) =>
              r.dnp ? (
                <Tag>不贴</Tag>
              ) : v === 'matched' ? (
                <Tag color="green">已匹配</Tag>
              ) : (
                <Tag color="gold">待建档</Tag>
              ),
          },
        ]}
      />
    </div>
  );
}

