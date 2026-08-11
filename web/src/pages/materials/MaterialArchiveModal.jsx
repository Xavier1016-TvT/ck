import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Descriptions,
  Form,
  Image,
  Input,
  Modal,
  Popconfirm,
  Space,
  Table,
  Typography,
  Upload,
  message,
} from 'antd';
import { useNavigate } from 'react-router-dom';
import { fetchMaterial, updateMaterialKnowledge } from '../../api/materials';
import { useAuth } from '../../auth/AuthContext';
import { compressImageForUpload } from '../../utils/compressImage';

const { Text } = Typography;

/**
 * 物料档案弹窗：基本情况 / 包装容量 / 图片 / 替代料 / BOM 引用
 * 图片支持：粘贴（Ctrl+V）/ 拖拽 / 选文件，粘贴后直接上传无需先存盘
 */
export default function MaterialArchiveModal({ open, materialId, onClose, onSaved }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [material, setMaterial] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pasteHover, setPasteHover] = useState(false);
  const [form] = Form.useForm();
  const pasteZoneRef = useRef(null);
  const uploadingRef = useRef(false);

  async function load() {
    if (!materialId) return;
    setLoading(true);
    try {
      const data = await fetchMaterial(materialId);
      setMaterial(data);
      form.setFieldsValue({
        packQty: data.knowledge?.packQty || '',
        alternateParts: data.knowledge?.alternateParts || '',
        description: data.knowledge?.description || '',
      });
    } catch (e) {
      message.error(e.message || '加载档案失败');
      onClose?.();
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open && materialId) {
      load();
    } else if (!open) {
      setMaterial(null);
      form.resetFields();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, materialId]);

  async function saveArchive() {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const updated = await updateMaterialKnowledge(materialId, values);
      setMaterial(updated);
      message.success('档案已保存');
      onSaved?.(updated);
    } catch (e) {
      message.error(e.message || '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function uploadImage(file) {
    if (!file || !materialId || uploadingRef.current) return false;
    uploadingRef.current = true;
    setSaving(true);
    try {
      const compressed = await compressImageForUpload(file);
      const updated = await updateMaterialKnowledge(materialId, {
        ...form.getFieldsValue(),
        imageFileName: compressed.fileName,
        imageBase64: compressed.dataUrl,
      });
      setMaterial(updated);
      message.success(compressed.compressed ? '图片已自动压缩并保存' : '图片已保存');
      onSaved?.(updated);
    } catch (e) {
      message.error(e.message || '上传失败');
    } finally {
      setSaving(false);
      uploadingRef.current = false;
    }
    return false;
  }

  async function removeImage() {
    if (!materialId || uploadingRef.current) return;
    uploadingRef.current = true;
    setSaving(true);
    try {
      const updated = await updateMaterialKnowledge(materialId, {
        ...form.getFieldsValue(),
        imagePath: null,
      });
      setMaterial(updated);
      message.success('已删除图片，可重新粘贴');
      onSaved?.(updated);
    } catch (e) {
      message.error(e.message || '删除失败');
    } finally {
      setSaving(false);
      uploadingRef.current = false;
    }
  }

  function takeImageFromClipboard(clipboardData) {
    const items = clipboardData?.items;
    if (!items) return null;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type && item.type.startsWith('image/')) {
        return item.getAsFile();
      }
    }
    return null;
  }

  // 弹窗打开时可直接 Ctrl+V 贴图（截图/复制的图片）
  useEffect(() => {
    if (!open || !canEdit || !materialId) return undefined;

    const onPaste = (e) => {
      const file = takeImageFromClipboard(e.clipboardData);
      if (!file) return;

      const tag = (e.target?.tagName || '').toUpperCase();
      const typing =
        tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable;
      const hasText = [...(e.clipboardData?.items || [])].some(
        (it) => it.type === 'text/plain'
      );
      // 在输入框粘贴文字时不抢剪贴板
      if (typing && hasText) return;

      e.preventDefault();
      uploadImage(file);
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, canEdit, materialId]);

  const bomRefs = material?.bomRefs || [];
  const imageUrl = material?.knowledge?.imagePath
    ? `/${material.knowledge.imagePath}`
    : null;

  return (
    <Modal
      title={material ? `物料档案 · ${material.materialCode}` : '物料档案'}
      open={open}
      onCancel={onClose}
      width={820}
      destroyOnHidden
      confirmLoading={saving}
      footer={
        <Space>
          <Button onClick={onClose}>关闭</Button>
          {canEdit ? (
            <Button type="primary" loading={saving} onClick={saveArchive}>
              保存档案
            </Button>
          ) : null}
        </Space>
      }
    >
      {loading || !material ? (
        <Text type="secondary">加载中…</Text>
      ) : (
        <>
          <Descriptions
            size="small"
            bordered
            column={2}
            style={{ marginBottom: 16 }}
            title="基本情况"
          >
            <Descriptions.Item label="编码">{material.materialCode}</Descriptions.Item>
            <Descriptions.Item label="名称">{material.materialName}</Descriptions.Item>
            <Descriptions.Item label="型号">{material.spec || '-'}</Descriptions.Item>
            <Descriptions.Item label="封装">{material.package || '-'}</Descriptions.Item>
            <Descriptions.Item label="品牌">{material.brand || '-'}</Descriptions.Item>
            <Descriptions.Item label="分类">
              {material.categoryLabel || material.category || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="子分类">{material.subcategory || '-'}</Descriptions.Item>
            <Descriptions.Item label="备注" span={2}>
              {material.remark || '-'}
            </Descriptions.Item>
          </Descriptions>

          <Form form={form} layout="vertical" disabled={!canEdit}>
            <Form.Item name="packQty" label="包装容量">
              <Input placeholder="如：5000/卷、1000pcs/盘" />
            </Form.Item>

            <Form.Item
              label="物料图片"
              extra={
                canEdit
                  ? '可直接 Ctrl+V 粘贴截图/图片，或拖到虚线框里；大图会自动压缩后保存，不用先改尺寸。'
                  : undefined
              }
            >
              <div
                ref={pasteZoneRef}
                tabIndex={0}
                onClick={() => pasteZoneRef.current?.focus()}
                onPaste={(e) => {
                  if (!canEdit) return;
                  const file = takeImageFromClipboard(e.clipboardData);
                  if (!file) return;
                  e.preventDefault();
                  e.stopPropagation();
                  uploadImage(file);
                }}
                onDragOver={(e) => {
                  if (!canEdit) return;
                  e.preventDefault();
                  setPasteHover(true);
                }}
                onDragLeave={() => setPasteHover(false)}
                onDrop={(e) => {
                  if (!canEdit) return;
                  e.preventDefault();
                  setPasteHover(false);
                  const file = e.dataTransfer?.files?.[0];
                  if (file && file.type.startsWith('image/')) {
                    uploadImage(file);
                  } else {
                    message.warning('请拖入图片文件');
                  }
                }}
                style={{
                  display: 'flex',
                  gap: 16,
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  padding: 12,
                  borderRadius: 8,
                  border: `1px dashed ${pasteHover ? '#1f4e79' : '#d9d9d9'}`,
                  background: pasteHover ? '#f0f5fa' : '#fafafa',
                  outline: 'none',
                  cursor: canEdit ? 'pointer' : 'default',
                }}
              >
                {imageUrl ? (
                  <Image
                    src={imageUrl}
                    width={140}
                    height={140}
                    style={{ objectFit: 'contain', background: '#fff', borderRadius: 4 }}
                  />
                ) : (
                  <div
                    style={{
                      width: 140,
                      height: 140,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: '#fff',
                      borderRadius: 4,
                      color: '#999',
                      fontSize: 13,
                      textAlign: 'center',
                      padding: 8,
                    }}
                  >
                    {canEdit ? '点击此处后 Ctrl+V 粘贴' : '暂无图片'}
                  </div>
                )}
                {canEdit ? (
                  <Space direction="vertical" size={8}>
                    <Text type="secondary">Win+Shift+S 截图后，在这里 Ctrl+V</Text>
                    <Space wrap>
                      <Upload
                        accept="image/*"
                        maxCount={1}
                        showUploadList={false}
                        beforeUpload={uploadImage}
                      >
                        <Button loading={saving} size="small">
                          {imageUrl ? '更换图片' : '选择文件'}
                        </Button>
                      </Upload>
                      {imageUrl ? (
                        <Popconfirm
                          title="删除这张图片？"
                          description="贴错了可以删，删后可再粘贴"
                          okText="删除"
                          okButtonProps={{ danger: true }}
                          onConfirm={removeImage}
                        >
                          <Button danger size="small" loading={saving}>
                            删除图片
                          </Button>
                        </Popconfirm>
                      ) : null}
                    </Space>
                  </Space>
                ) : null}
              </div>
            </Form.Item>

            <Form.Item name="alternateParts" label="替代料">
              <Input.TextArea rows={2} placeholder="可互换料号/型号及兼容条件" />
            </Form.Item>

            <Form.Item name="description" label="说明">
              <Input.TextArea rows={2} placeholder="可选：用途或其它补充说明" />
            </Form.Item>
          </Form>

          <div style={{ marginTop: 8, marginBottom: 8 }}>
            <Text strong>BOM 引用</Text>
            <Text type="secondary" style={{ marginLeft: 8 }}>
              点击 BOM 名称可打开具体 BOM
            </Text>
          </div>
          <Table
            size="small"
            rowKey="bomItemId"
            pagination={bomRefs.length > 8 ? { pageSize: 8 } : false}
            dataSource={bomRefs}
            locale={{ emptyText: '暂无产品 BOM 引用此物料' }}
            columns={[
              {
                title: '产品名称',
                dataIndex: 'productName',
                ellipsis: true,
              },
              {
                title: 'BOM',
                dataIndex: 'bomName',
                render: (v, row) => (
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0 }}
                    onClick={() => {
                      onClose?.();
                      navigate(`/boms/${row.bomId}`);
                    }}
                  >
                    {v || `BOM#${row.bomId}`}
                  </Button>
                ),
              },
              { title: '版本', dataIndex: 'version', width: 80 },
              { title: '用量', dataIndex: 'quantity', width: 70 },
              {
                title: '位号',
                dataIndex: 'designator',
                ellipsis: true,
                render: (v) => v || '-',
              },
            ]}
          />
        </>
      )}
    </Modal>
  );
}
