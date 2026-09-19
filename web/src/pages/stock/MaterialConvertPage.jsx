import { useState } from 'react';
import { useDataRefresh } from '../../workspace/useDataRefresh';
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Space,
  Typography,
  message,
} from 'antd';
import { SwapOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import MaterialSelect from '../../components/MaterialSelect';
import { convertMaterial, fetchInventory } from '../../api/stock';
import { fetchMaterial } from '../../api/materials';
import { useAuth } from '../../auth/AuthContext';

const { Title, Paragraph, Text } = Typography;

export default function MaterialConvertPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [fromQty, setFromQty] = useState(null);
  const [fromLabel, setFromLabel] = useState('');
  const [toLabel, setToLabel] = useState('');
  const fromMaterialId = Form.useWatch('fromMaterialId', form);
  useDataRefresh(['inventory'], async (canApply) => {
    const material = await fetchMaterial(fromMaterialId);
    if (!canApply()) return false;
    // Update the reference balance only; retain the user's conversion quantity.
    setFromQty(Number(material.quantity) || 0);
  }, { enabled: !!fromMaterialId && !submitting, protectDraft: false, scope: fromMaterialId });

  async function loadFromQty(materialId, material) {
    setFromLabel(material ? `${material.materialCode} | ${material.materialName}` : '');
    if (!materialId) {
      setFromQty(null);
      return;
    }
    try {
      const inv = await fetchInventory({
        q: material?.materialCode || '',
        page: 1,
        pageSize: 10,
      });
      const hit = (inv.list || []).find((x) => x.materialId === materialId);
      const qty = hit ? Number(hit.quantity) : 0;
      setFromQty(qty);
      form.setFieldValue('quantity', qty > 0 ? qty : undefined);
    } catch {
      setFromQty(0);
    }
  }

  async function handleSubmit() {
    if (!canEdit) {
      message.error('无权限');
      return;
    }
    const values = await form.validateFields();
    if (values.fromMaterialId === values.toMaterialId) {
      message.warning('源物料与目标物料不能相同');
      return;
    }
    setSubmitting(true);
    try {
      const data = await convertMaterial({
        fromMaterialId: values.fromMaterialId,
        toMaterialId: values.toMaterialId,
        quantity: values.quantity,
        remark: values.remark,
      });
      message.success(
        `已转换 ${data.quantity}：${data.from.materialCode} → ${data.to.materialCode}`
      );
      form.resetFields();
      setFromQty(null);
      setFromLabel('');
      setToLabel('');
    } catch (err) {
      message.error(err.message || '转换失败');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <Space style={{ marginBottom: 16, width: '100%', justifyContent: 'space-between' }}>
        <div>
          <Title level={3} style={{ margin: 0 }}>
            物料转换
          </Title>
          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
            登错编码时，把库存从错误物料转到正确物料（源物料 FIFO 扣减，目标物料增加）。
          </Paragraph>
        </div>
        <Button onClick={() => navigate('/adjusts')}>返回盘点调整</Button>
      </Space>

      <Card style={{ maxWidth: 640 }}>
        <Form form={form} layout="vertical" disabled={!canEdit}>
          <Form.Item
            name="fromMaterialId"
            label="错误编码（源物料）"
            rules={[{ required: true, message: '请选择源物料' }]}
          >
            <MaterialSelect
              onChange={(id, material) => {
                form.setFieldValue('fromMaterialId', id);
                loadFromQty(id, material);
              }}
            />
          </Form.Item>
          {fromLabel ? (
            <Text type="secondary" style={{ display: 'block', marginTop: -12, marginBottom: 12 }}>
              当前库存：{fromQty == null ? '-' : fromQty}
              {fromQty === 0 ? '（无库存可转）' : ''}
            </Text>
          ) : null}

          <Form.Item
            name="toMaterialId"
            label="正确编码（目标物料）"
            rules={[{ required: true, message: '请选择目标物料' }]}
          >
            <MaterialSelect
              onChange={(id, material) => {
                form.setFieldValue('toMaterialId', id);
                setToLabel(material ? `${material.materialCode} | ${material.materialName}` : '');
              }}
            />
          </Form.Item>
          {toLabel ? (
            <Text type="secondary" style={{ display: 'block', marginTop: -12, marginBottom: 12 }}>
              {toLabel}
            </Text>
          ) : null}

          <Form.Item
            name="quantity"
            label="转换数量"
            rules={[{ required: true, message: '请填写数量' }]}
          >
            <InputNumber min={0.0001} style={{ width: '100%' }} placeholder="默认填入源物料全部库存" />
          </Form.Item>

          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} placeholder="可选，如：编码登错纠正" />
          </Form.Item>

          <Button
            type="primary"
            icon={<SwapOutlined />}
            loading={submitting}
            disabled={!canEdit}
            onClick={handleSubmit}
          >
            确认转换
          </Button>
        </Form>
      </Card>
    </div>
  );
}
