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
  Typography,
  Upload,
  message,
} from 'antd';
import { useNavigate } from 'react-router-dom';
import Table from '../../components/StickyTable';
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
  const watchSubcategory = Form.useWatch('subcategory', form);
  const watchSpec = Form.useWatch('spec', form);
  const watchPackage = Form.useWatch('package', form);
  const watchName = Form.useWatch('materialName', form);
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
  const categoryLabel =
    categories.find((c) => c.code === (watchCategory || material?.category))?.label || '';
  const identitySpec = watchSpec || material?.spec || '-';
  const identityPkg = watchPackage || material?.package || '-';
  const identityName =
    watchName || watchSubcategory || material?.materialName || material?.subcategory || '-';
  const itemGap = { marginBottom: 8 };

  return (
    <Modal
      title={
        material ? (
          <div style={{ paddingRight: 28, minWidth: 0 }}>
            <div style={{ fontSize: 16, lineHeight: 1.3 }}>
              {material.materialCode}
              <Text type="secondary" style={{ fontWeight: 400, marginLeft: 8, fontSize: 13 }}>
                物料档案
              </Text>
            </div>
            <div
              style={{
                marginTop: 2,
                fontSize: 13,
                fontWeight: 400,
                color: 'rgba(0,0,0,0.65)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={`${identityName}  ${identitySpec}  ${identityPkg}`}
            >
              {identityName}
              {' ｜ '}
              {identitySpec}
              {' ｜ '}
              {identityPkg}
              {categoryLabel
                ? ` ｜ ${categoryLabel}/${watchSubcategory || material.subcategory || ''}`
                : ''}
            </div>
          </div>
        ) : (
          '物料档案'
        )
      }
      open={open}
      onCancel={onClose}
      width={960}
      centered
      destroyOnHidden
      confirmLoading={saving}
      styles={{
        header: { marginBottom: 0, paddingBottom: 8 },
        body: { paddingTop: 10, maxHeight: 'calc(100vh - 168px)', overflow: 'auto' },
      }}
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
        <Form form={form} layout="vertical" size="small" disabled={!canEdit}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr 1fr',
              columnGap: 12,
            }}
          >
            <Form.Item
              name="category"
              label="分类"
              rules={[{ required: true, message: '请选择分类' }]}
              style={itemGap}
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
              style={itemGap}
            >
              <Select options={subcategoryOptions} />
            </Form.Item>
            <Form.Item name="materialName" label="物料名称" style={itemGap}>
              <Input placeholder="可改；不填则跟子分类" />
            </Form.Item>
            <Form.Item
              name="spec"
              label="型号"
              rules={[{ required: true, message: '请输入型号' }]}
              style={itemGap}
            >
              <Input />
            </Form.Item>
            <Form.Item name="package" label="规格" style={itemGap}>
              <Input placeholder="可选。PCB 可留空" />
            </Form.Item>
            <Form.Item name="brand" label="属性" style={itemGap}>
              <Input placeholder="可选" />
            </Form.Item>
            <Form.Item name="remark" label="备注" style={{ ...itemGap, gridColumn: '1 / 3' }}>
              <Input placeholder="可选" />
            </Form.Item>
            <Form.Item name="packQty" label="包装容量" style={itemGap}>
              <Input placeholder="如：5000/卷" />
            </Form.Item>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '168px 1fr',
              gap: 12,
              alignItems: 'start',
              marginBottom: 8,
            }}
          >
            <Form.Item label="图片" style={itemGap}>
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
                  padding: 8,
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
                    width={148}
                    height={100}
                    style={{
                      objectFit: 'contain',
                      background: '#fff',
                      borderRadius: 4,
                      display: 'block',
                    }}
                  />
                ) : (
                  <div
                    style={{
                      width: 148,
                      height: 100,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: '#fff',
                      borderRadius: 4,
                      color: '#999',
                      fontSize: 12,
                      textAlign: 'center',
                      padding: 6,
                    }}
                  >
                    {canEdit ? 'Ctrl+V 粘贴' : '暂无图片'}
                  </div>
                )}
                {canEdit ? (
                  <Space size={6} wrap style={{ marginTop: 6 }}>
                    <Upload
                      accept="image/*"
                      maxCount={1}
                      showUploadList={false}
                      beforeUpload={uploadImage}
                    >
                      <Button loading={saving} size="small">
                        {imageUrl ? '更换' : '选择'}
                      </Button>
                    </Upload>
                    {imageUrl ? (
                      <Popconfirm
                        title="删除这张图片？"
                        okText="删除"
                        okButtonProps={{ danger: true }}
                        onConfirm={removeImage}
                      >
                        <Button danger size="small" loading={saving}>
                          删除
                        </Button>
                      </Popconfirm>
                    ) : null}
                  </Space>
                ) : null}
              </div>
            </Form.Item>
            <div>
              <Form.Item name="alternateParts" label="替代料" style={itemGap}>
                <Input.TextArea rows={2} placeholder="可互换料号/型号及兼容条件" />
              </Form.Item>
              <Form.Item name="description" label="说明（用途 / 外观）" style={itemGap}>
                <Input.TextArea rows={2} placeholder="这个料是什么、有什么用、长什么样" />
              </Form.Item>
            </div>
          </div>

          <div style={{ marginBottom: 4 }}>
            <Text strong>BOM 引用</Text>
            <Text type="secondary" style={{ marginLeft: 8 }}>
              点 BOM 名称可打开
            </Text>
          </div>
          <Table
            size="small"
            rowKey="bomItemId"
            sticky={false}
            pagination={false}
            scroll={{ y: 128 }}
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
              { title: '版本', dataIndex: 'version', width: 72 },
              { title: '用量', dataIndex: 'quantity', width: 64 },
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
