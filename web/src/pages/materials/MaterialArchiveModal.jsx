import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Form,
  Image,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Typography,
  Upload,
  message,
} from 'antd';
import { useNavigate } from 'react-router-dom';
import {
  deleteMaterial,
  fetchMaterial,
  updateMaterial,
  updateMaterialKnowledge,
} from '../../api/materials';
import { fetchCategories } from '../../api/meta';
import { useAuth } from '../../auth/AuthContext';
import { compressImageForUpload } from '../../utils/compressImage';

const { Text } = Typography;

/**
 * 物料档案：改名称/分类/型号/规格/属性，以及图片、用途、替代料；也可删除。
 */
export default function MaterialArchiveModal({ open, materialId, onClose, onSaved, onDeleted }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [material, setMaterial] = useState(null);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pasteHover, setPasteHover] = useState(false);
  const [form] = Form.useForm();
  const pasteZoneRef = useRef(null);
  const uploadingRef = useRef(false);

  const watchCategory = Form.useWatch('category', form);
  const categoryOptions = useMemo(
    () => categories.map((c) => ({ value: c.code, label: c.label })),
    [categories]
  );
  const subcategoryOptions = useMemo(() => {
    const cat = categories.find((c) => c.code === watchCategory);
    return (cat?.children || []).map((name) => ({ value: name, label: name }));
  }, [categories, watchCategory]);

  async function load() {
    if (!materialId) return;
    setLoading(true);
    try {
      const data = await fetchMaterial(materialId);
      setMaterial(data);
      form.setFieldsValue({
        materialName: data.materialName || data.subcategory || '',
        category: data.category,
        subcategory: data.subcategory,
        spec: data.spec,
        package: data.package,
        brand: data.brand,
        remark: data.remark,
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
    if (open) {
      fetchCategories()
        .then(setCategories)
        .catch(() => {});
    }
  }, [open]);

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
      const updated = await updateMaterial(materialId, {
        materialName: values.materialName || values.subcategory,
        category: values.category,
        subcategory: values.subcategory,
        spec: values.spec,
        package: values.package || null,
        brand: values.brand || null,
        remark: values.remark || null,
      });
      const withKn = await updateMaterialKnowledge(materialId, {
        packQty: values.packQty,
        alternateParts: values.alternateParts,
        description: values.description,
      });
      setMaterial(withKn || updated);
      message.success('档案已保存');
      onSaved?.(withKn || updated);
    } catch (e) {
      message.error(e.message || '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    try {
      await deleteMaterial(materialId);
      message.success(`已删除 ${material?.materialCode || ''}`);
      onDeleted?.();
    } catch (e) {
      message.error(e.message || '删除失败');
    }
  }

  async function uploadImage(file) {
    if (!file || !materialId || uploadingRef.current) return false;
    uploadingRef.current = true;
    setSaving(true);
    try {
      const compressed = await compressImageForUpload(file);
      const updated = await updateMaterialKnowledge(materialId, {
        packQty: form.getFieldValue('packQty'),
        alternateParts: form.getFieldValue('alternateParts'),
        description: form.getFieldValue('description'),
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
        packQty: form.getFieldValue('packQty'),
        alternateParts: form.getFieldValue('alternateParts'),
        description: form.getFieldValue('description'),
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
        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
          {canEdit ? (
            <Popconfirm
              title={`确定删除编码 ${material?.materialCode || ''}？`}
              description="有库存、BOM 或业务单据时无法删除"
              okText="删除"
              okButtonProps={{ danger: true }}
              onConfirm={handleDelete}
            >
              <Button danger>删除物料</Button>
            </Popconfirm>
          ) : (
            <span />
          )}
          <Space>
            <Button onClick={onClose}>关闭</Button>
            {canEdit ? (
              <Button type="primary" loading={saving} onClick={saveArchive}>
                保存档案
              </Button>
            ) : null}
          </Space>
        </Space>
      }
    >
      {loading || !material ? (
        <Text type="secondary">加载中…</Text>
      ) : (
        <Form form={form} layout="vertical" disabled={!canEdit}>
          <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
            编码 {material.materialCode}（建档后不改）。名称、分类、型号、规格、属性在此修改。
          </Text>

          <Space size="middle" style={{ display: 'flex' }} align="start">
            <Form.Item
              name="category"
              label="分类"
              rules={[{ required: true, message: '请选择分类' }]}
              style={{ flex: 1 }}
            >
              <Select
                options={categoryOptions}
                onChange={(v) => {
                  form.setFieldValue('subcategory', undefined);
                  if (v === 'mod') form.setFieldValue('subcategory', 'MOD');
                  if (v === 'pcb') form.setFieldValue('subcategory', '裸板');
                  if (v === 'pcba') form.setFieldValue('subcategory', '已贴片');
                }}
              />
            </Form.Item>
            <Form.Item
              name="subcategory"
              label="子分类"
              rules={[{ required: true, message: '请选择子分类' }]}
              style={{ flex: 1 }}
            >
              <Select options={subcategoryOptions} />
            </Form.Item>
          </Space>

          <Form.Item name="materialName" label="物料名称">
            <Input placeholder="可改；不填则跟子分类" />
          </Form.Item>

          <Form.Item
            name="spec"
            label="型号"
            rules={[{ required: true, message: '请输入型号' }]}
          >
            <Input />
          </Form.Item>

          <Space size="middle" style={{ display: 'flex' }} align="start">
            <Form.Item name="package" label="规格" style={{ flex: 1 }}>
              <Input placeholder="可选。PCB 可留空" />
            </Form.Item>
            <Form.Item name="brand" label="属性" style={{ flex: 1 }}>
              <Input placeholder="可选" />
            </Form.Item>
          </Space>

          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>

          <Form.Item name="packQty" label="包装容量">
            <Input placeholder="如：5000/卷、1000pcs/盘" />
          </Form.Item>

          <Form.Item
            label="物料图片"
            extra={
              canEdit
                ? '可直接 Ctrl+V 粘贴截图/图片，或拖到虚线框里；大图会自动压缩后保存。'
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

          <Form.Item name="description" label="说明（用途 / 长什么样）">
            <Input.TextArea rows={2} placeholder="这个料是什么、有什么用、外观等" />
          </Form.Item>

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
        </Form>
      )}
    </Modal>
  );
}
