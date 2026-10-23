import MaterialCorrectionModal from './MaterialCorrectionModal';
import { useDataRefresh } from '../../workspace/useDataRefresh';
import LooseMaterialSummary from '../../components/LooseMaterialSummary';
import { useDraftGuard, useWorkspaceActive } from '../../workspace/WorkspaceContext';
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
import { FuncTypeField } from '../../components/FuncTypeField';
import { confirmMaterialUniqueness } from '../../components/SimilarMaterialAlert';
import MaterialConfusionPanel from '../../components/MaterialConfusionPanel';
import { PlusOutlined } from '@ant-design/icons';

const { Text } = Typography;

const MAX_EXTRA_IMAGES = 2;
const THUMB = { width: 112, height: 84 };

function fileUrl(path) {
  if (!path) return null;
  return `/${String(path).replace(/^\/+/, '')}`;
}

/**
 * 物料档案：改分类/型号/规格/属性/功能，以及图片、用途、替代料；也可删除。
 */
export default function MaterialArchiveModal({ open, materialId, onClose, onSaved, onDeleted }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [material, setMaterial] = useState(null);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  useEffect(() => { if (!open) setCorrectionOpen(false); }, [open]);
  const [pasteHover, setPasteHover] = useState(false);
  const [form] = Form.useForm();
  const workspaceActive = useWorkspaceActive();
  const markArchiveSaved = useDraftGuard({ form, ready: open && !!material && !loading, enabled: canEdit, resetKey: materialId });
  const pasteZoneRef = useRef(null);
  const plusZoneRef = useRef(null);
  const uploadingRef = useRef(false);
  const materialRef = useRef(null);

  const watchCategory = Form.useWatch('category', form);
  const watchSubcategory = Form.useWatch('subcategory', form);
  const watchSpec = Form.useWatch('spec', form);
  const watchPackage = Form.useWatch('package', form);
  const watchBrand = Form.useWatch('brand', form);
  const categoryOptions = useMemo(
    () => categories.map((c) => ({ value: c.code, label: c.label })),
    [categories]
  );
  const subcategoryOptions = useMemo(() => {
    const cat = categories.find((c) => c.code === watchCategory);
    return (cat?.children || []).map((name) => ({ value: name, label: name }));
  }, [categories, watchCategory]);

  useDataRefresh(['inventory'], async (canApply) => {
    const fresh = await fetchMaterial(materialId);
    if (!canApply()) return false;
    setMaterial((current) => current ? { ...current, quantity: fresh.quantity } : current);
    if (materialRef.current) materialRef.current = { ...materialRef.current, quantity: fresh.quantity };
  }, { enabled: open && !!material && !saving, protectDraft: false });

  async function load() {
    if (!materialId) return;
    setLoading(true);
    try {
      const data = await fetchMaterial(materialId);
      setMaterial(data);
      materialRef.current = data;
      form.setFieldsValue({
        category: data.category,
        subcategory: data.subcategory,
        spec: data.spec,
        package: data.package,
        brand: data.brand,
        funcType: data.funcType,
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
      materialRef.current = null;
      form.resetFields();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, materialId]);

  async function saveArchive() {
    const values = await form.validateFields();
    const payload = {
      correctionRevision: material?.correctionRevision,
      materialName: values.subcategory,
      category: values.category,
      subcategory: values.subcategory,
      spec: values.spec,
      package: values.package || null,
      brand: values.brand || null,
      funcType: values.funcType || null,
      remark: values.remark || null,
    };
    const inputSnap = {
      spec: values.spec,
      brand: values.brand,
      package: values.package,
      subcategory: values.subcategory,
      materialName: values.subcategory,
      remark: values.remark,
    };

    async function persist(forceConfirm = false) {
      const updated = await updateMaterial(materialId, { ...payload, forceConfirm });
      const withKn = await updateMaterialKnowledge(materialId, {
        packQty: values.packQty,
        alternateParts: values.alternateParts,
        description: values.description,
      });
      setMaterial(withKn || updated);
      materialRef.current = withKn || updated;
      markArchiveSaved();
      message.success('档案已保存');
      onSaved?.(withKn || updated);
    }

    setSaving(true);
    try {
      await persist(false);
    } catch (e) {
      if (e.code === 40901 || (e.status === 409 && e.data?.needConfirm)) {
        const choice = await confirmMaterialUniqueness({
          check: {
            matchLevel: e.data?.matchLevel,
            duplicates: e.data?.duplicates || [],
            similar: e.data?.similar || [],
            input: e.data?.input || inputSnap,
          },
          input: e.data?.input || inputSnap,
          intent: 'update',
        });
        if (choice.action === 'continue') {
          try {
            await persist(true);
          } catch (err2) {
            message.error(err2.message || '保存失败');
          }
        }
        return;
      }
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

  function knowledgeFields() {
    return {
      packQty: form.getFieldValue('packQty'),
      alternateParts: form.getFieldValue('alternateParts'),
      description: form.getFieldValue('description'),
    };
  }

  async function persistKnowledge(patch) {
    const updated = await updateMaterialKnowledge(materialId, {
      ...knowledgeFields(),
      ...patch,
    });
    setMaterial(updated);
    materialRef.current = updated;
    onSaved?.(updated);
    return updated;
  }

  async function uploadImage(file, asExtra = false) {
    if (!file || !materialId || uploadingRef.current) return false;
    const current = materialRef.current;
    const extras = current?.knowledge?.extraImages || [];
    const hasMain = !!current?.knowledge?.imagePath;
    const addExtra = asExtra || hasMain;
    if (addExtra && extras.length >= MAX_EXTRA_IMAGES) {
      message.warning('最多再加 2 张');
      return false;
    }
    uploadingRef.current = true;
    setSaving(true);
    try {
      const compressed = await compressImageForUpload(file);
      if (addExtra) {
        await persistKnowledge({
          extraImages: extras,
          extraImageFileName: compressed.fileName,
          extraImageBase64: compressed.dataUrl,
        });
        message.success(compressed.compressed ? '已压缩并添加图片' : '已添加图片');
      } else {
        await persistKnowledge({
          imageFileName: compressed.fileName,
          imageBase64: compressed.dataUrl,
        });
        message.success(compressed.compressed ? '图片已自动压缩并保存' : '图片已保存');
      }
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
      await persistKnowledge({ imagePath: null });
      message.success('已删除图片，可重新粘贴');
    } catch (e) {
      message.error(e.message || '删除失败');
    } finally {
      setSaving(false);
      uploadingRef.current = false;
    }
  }

  async function removeExtra(path) {
    if (!materialId || uploadingRef.current) return;
    const extras = materialRef.current?.knowledge?.extraImages || [];
    uploadingRef.current = true;
    setSaving(true);
    try {
      await persistKnowledge({ extraImages: extras.filter((p) => p !== path) });
      message.success('已删除');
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
  const identitySub = watchSubcategory || material?.subcategory || '-';
  const identityBrand = watchBrand || material?.brand || '';
  const identityStock = material?.quantity;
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
              title={[
                categoryLabel ? `${categoryLabel}/${identitySub}` : identitySub,
                identitySpec,
                identityPkg,
                identityBrand,
                identityStock != null ? `库存 ${identityStock}` : '',
              ]
                .filter(Boolean)
                .join(' ｜ ')}
            >
              {categoryLabel ? `${categoryLabel}/${identitySub}` : identitySub}
              {' ｜ '}
              {identitySpec}
              {' ｜ '}
              {identityPkg}
              {identityBrand ? ` ｜ ${identityBrand}` : ''}
              {identityStock != null ? ` ｜ 库存 ${identityStock}` : ''}
            </div>
          </div>
        ) : (
          '物料档案'
        )
      }
      open={open && workspaceActive}
      onCancel={onClose}
      width={960}
      centered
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
            {canEdit && <Button disabled={saving || !material} onClick={() => {
              const values = form.getFieldsValue();
              const clean = (v) => String(v ?? '');
              if (['category','subcategory','spec','package','remark','funcType'].some((key) => clean(values[key]) !== clean(material?.[key])) || clean(values.brand) !== clean(material?.brand) || ['packQty','alternateParts','description'].some((key) => clean(values[key]) !== clean(material?.knowledge?.[key]))) {
                message.warning('请先保存或取消档案中的未保存修改，再进行分类/编码纠正'); return;
              }
              setCorrectionOpen(true);
            }}>分类/编码纠正</Button>}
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
      <MaterialCorrectionModal open={correctionOpen && open} visible={workspaceActive} materialId={materialId} onClose={() => setCorrectionOpen(false)} onSaved={() => { load(); onSaved?.(); }} />
      <LooseMaterialSummary materialId={materialId} open={open} />
      {loading || !material ? (
        <Text type="secondary">加载中…</Text>
      ) : (
        <Form name="material-archive" form={form} layout="vertical" size="small" disabled={!canEdit}>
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
                disabled={material?.correctionEnabled}
                options={categoryOptions}
                onChange={(v) => {
                  form.setFieldValue('subcategory', undefined);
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
              <Select disabled={material?.correctionEnabled} options={subcategoryOptions} />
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
            <FuncTypeField subcategory={watchSubcategory} style={itemGap} extra="不显示在列表，搜 LDO / LED 能找到" />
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
              gridTemplateColumns: 'auto minmax(140px, 1fr) minmax(140px, 1fr)',
              gap: 10,
              alignItems: 'start',
              marginBottom: 8,
            }}
          >
            <Form.Item label="图片" style={itemGap}>
              <Image.PreviewGroup>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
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
                    uploadImage(file, false);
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
                      uploadImage(file, false);
                    } else {
                      message.warning('请拖入图片文件');
                    }
                  }}
                  style={{
                    padding: 6,
                    borderRadius: 8,
                    border: `1px dashed ${pasteHover ? '#1f4e79' : '#d9d9d9'}`,
                    background: pasteHover ? '#f0f5fa' : '#fafafa',
                    outline: 'none',
                    cursor: canEdit ? 'pointer' : 'default',
                  }}
                >
                  {imageUrl ? (
                    <div style={{ position: 'relative' }}>
                      <Image
                        src={imageUrl}
                        width={THUMB.width}
                        height={THUMB.height}
                        style={{
                          objectFit: 'contain',
                          background: '#fff',
                          borderRadius: 4,
                          display: 'block',
                        }}
                      />
                      {canEdit ? (
                        <Popconfirm
                          title="删除这张图片？"
                          okText="删除"
                          okButtonProps={{ danger: true }}
                          onConfirm={removeImage}
                        >
                          <Button
                            danger
                            size="small"
                            loading={saving}
                            style={{ position: 'absolute', right: 2, top: 2, padding: '0 6px' }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            删
                          </Button>
                        </Popconfirm>
                      ) : null}
                    </div>
                  ) : (
                    <Upload
                      accept="image/*"
                      maxCount={1}
                      showUploadList={false}
                      beforeUpload={(file) => uploadImage(file, false)}
                      disabled={!canEdit}
                    >
                      <div
                        style={{
                          width: THUMB.width,
                          height: THUMB.height,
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
                    </Upload>
                  )}
                </div>
                  {(material.knowledge?.extraImages || []).map((p) => (
                    <div key={p} style={{ position: 'relative' }}>
                      <Image
                        src={fileUrl(p)}
                        width={THUMB.width}
                        height={THUMB.height}
                        style={{
                          objectFit: 'contain',
                          background: '#fafafa',
                          border: '1px solid #f0f0f0',
                          borderRadius: 8,
                          display: 'block',
                        }}
                      />
                      {canEdit ? (
                        <Popconfirm
                          title="删除这张图片？"
                          okText="删除"
                          okButtonProps={{ danger: true }}
                          onConfirm={() => removeExtra(p)}
                        >
                          <Button
                            danger
                            size="small"
                            loading={saving}
                            style={{ position: 'absolute', right: 2, top: 2, padding: '0 6px' }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            删
                          </Button>
                        </Popconfirm>
                      ) : null}
                    </div>
                  ))}
                {canEdit && imageUrl && (material.knowledge?.extraImages || []).length < MAX_EXTRA_IMAGES ? (
                  <Upload
                    accept="image/*"
                    maxCount={1}
                    showUploadList={false}
                    beforeUpload={(file) => uploadImage(file, true)}
                  >
                    <div
                      ref={plusZoneRef}
                      tabIndex={0}
                      role="button"
                      title="粘贴或点击再加一张"
                      onPaste={(e) => {
                        const file = takeImageFromClipboard(e.clipboardData);
                        if (!file) return;
                        e.preventDefault();
                        e.stopPropagation();
                        uploadImage(file, true);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const file = e.dataTransfer?.files?.[0];
                        if (file && file.type.startsWith('image/')) {
                          uploadImage(file, true);
                        }
                      }}
                      style={{
                        width: THUMB.width,
                        height: THUMB.height,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        border: '1px dashed #bfbfbf',
                        borderRadius: 8,
                        background: '#fafafa',
                        color: '#8c8c8c',
                        cursor: 'pointer',
                        outline: 'none',
                      }}
                    >
                      <PlusOutlined style={{ fontSize: 22 }} />
                      <span style={{ fontSize: 11 }}>粘贴</span>
                    </div>
                  </Upload>
                ) : null}
              </div>
              </Image.PreviewGroup>
            </Form.Item>
            <Form.Item name="alternateParts" label="替代料" style={itemGap}>
              <Input.TextArea rows={5} placeholder="可互换料号/型号及兼容条件" />
            </Form.Item>
            <Form.Item name="description" label="说明（用途 / 外观）" style={itemGap}>
              <Input.TextArea rows={5} placeholder="这个料是什么、有什么用、长什么样" />
            </Form.Item>
          </div>

          {materialId ? (
            <MaterialConfusionPanel
              materialId={materialId}
              current={{
                materialCode: material.materialCode,
                materialName: watchSubcategory || material.subcategory || material.materialName,
                spec: watchSpec || material.spec,
                brand: watchBrand || material.brand,
                package: watchPackage || material.package,
              }}
              canEdit={canEdit}
            />
          ) : null}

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
                      navigate(`/boms/${row.bomId}`);
                    }}
                  >
                    {v || `BOM#${row.bomId}`}
                  </Button>
                ),
              },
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
