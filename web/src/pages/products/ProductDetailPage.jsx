import { useEffect, useState } from 'react';
import { Button, Card, Form, Input, Space, Typography, Upload, message } from 'antd';
import { useNavigate, useParams } from 'react-router-dom';
import { fetchProduct, updateProductKnowledge } from '../../api/products';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text, Paragraph } = Typography;

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function ProductDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [product, setProduct] = useState(null);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const data = await fetchProduct(id);
      setProduct(data);
      form.setFieldsValue(data.knowledge || {});
    } catch (e) {
      message.error(e.message || '加载失败');
    }
  }

  useEffect(() => {
    load();
  }, [id]);

  async function saveKnowledge() {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const updated = await updateProductKnowledge(id, values);
      setProduct(updated);
      message.success('知识卡已保存');
    } catch (e) {
      message.error(e.message || '保存失败');
    } finally {
      setSaving(false);
    }
  }

  if (!product) return null;

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Button onClick={() => navigate('/products')}>返回列表</Button>
        <Title level={3} style={{ margin: 0 }}>
          {product.productCode} · {product.productName}
        </Title>
      </Space>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Paragraph style={{ marginBottom: 0 }}>
          型号：{product.model || '-'}　规格：{product.spec || '-'}　封装：
          {product.package || '-'}　品牌：{product.brand || '-'}　关联物料：
          {product.materialCode || '-'}
        </Paragraph>
      </Card>
      <Card title="产品知识卡">
        <Form form={form} layout="vertical" disabled={!canEdit}>
          <Form.Item name="description" label="产品说明">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Form.Item name="alternateParts" label="替代料">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="notes" label="注意事项">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="applications" label="应用场景">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item label="Datasheet">
            {product.knowledge?.datasheetPath ? (
              <div style={{ marginBottom: 8 }}>
                <a href={`/${product.knowledge.datasheetPath}`} target="_blank" rel="noreferrer">
                  查看已上传文件
                </a>
              </div>
            ) : (
              <Text type="secondary">尚未上传</Text>
            )}
            {canEdit ? (
              <Upload
                maxCount={1}
                beforeUpload={async (file) => {
                  const b64 = await fileToBase64(file);
                  setSaving(true);
                  try {
                    const updated = await updateProductKnowledge(id, {
                      ...form.getFieldsValue(),
                      datasheetFileName: file.name,
                      datasheetBase64: b64,
                    });
                    setProduct(updated);
                    message.success('Datasheet 已上传');
                  } catch (e) {
                    message.error(e.message);
                  } finally {
                    setSaving(false);
                  }
                  return false;
                }}
                showUploadList={false}
              >
                <Button loading={saving}>上传 Datasheet</Button>
              </Upload>
            ) : null}
          </Form.Item>
          {canEdit ? (
            <Button type="primary" loading={saving} onClick={saveKnowledge}>
              保存知识卡
            </Button>
          ) : null}
        </Form>
      </Card>
    </div>
  );
}
