import { useEffect, useState } from 'react';
import { Alert, Button, Card, Descriptions, Form, Image, InputNumber, Select, Space, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { useNavigate, useParams } from 'react-router-dom';
import { fetchBoms, updateBom } from '../../api/boms';
import { fetchProduct, fetchProducts, updateProductComponents } from '../../api/products';
import { useAuth } from '../../auth/AuthContext';
import MaterialArchiveModal from '../materials/MaterialArchiveModal';
import { productKindTag } from '../../constants/productKinds';

const { Title, Text } = Typography;

function stockImageUrl(path) {
  if (!path) return null;
  return `/${String(path).replace(/^\/+/, '')}`;
}

/**
 * 产品详情：成品信息、库存照片、关联 BOM
 */
export default function ProductDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [product, setProduct] = useState(null);
  const [boms, setBoms] = useState([]);
  const [assemblies, setAssemblies] = useState([]);
  const [unboundBoms, setUnboundBoms] = useState([]);
  const [bindBomId, setBindBomId] = useState();
  const [loading, setLoading] = useState(false);
  const [archiveId, setArchiveId] = useState(null);
  const [compForm] = Form.useForm();

  async function load() {
    setLoading(true);
    try {
      const data = await fetchProduct(id);
      setProduct(data);
      if (data.kind === 'project') {
        compForm.setFieldsValue({
          items: (data.components || []).map((c) => ({
            assemblyId: c.assemblyId,
            qtyPer: c.qtyPer || 1,
          })),
        });
        const asm = await fetchProducts({ kind: 'board', page: 1, pageSize: 200 });
        setAssemblies(asm.list || []);
        setBoms([]);
        setUnboundBoms([]);
        setBindBomId();
      } else {
        const [bomData, unbound] = await Promise.all([
          fetchBoms({ productId: id, page: 1, pageSize: 50 }),
          fetchBoms({ unbound: 1, status: 'active', page: 1, pageSize: 100 }),
        ]);
        setBoms(bomData.list || []);
        setUnboundBoms(unbound.list || []);
      }
    } catch (e) {
      message.error(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [id]);

  if (!product) return null;

  const photo = stockImageUrl(product.stockImagePath);
  const stockKind = product.kind === 'semi' ? '半成品' : 'PCBA';

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Button onClick={() => navigate('/products')}>返回列表</Button>
        <Title level={3} style={{ margin: 0 }}>
          {product.productCode} · {product.productName}
        </Title>
        <Text type="secondary">{product.kindLabel || '单板'}</Text>
      </Space>

      <Card size="small" title="产品信息" style={{ marginBottom: 16 }} loading={loading}>
        {product.kind === 'project' ? (
          <Descriptions column={2} size="small">
            <Descriptions.Item label="产品编码">{product.productCode}</Descriptions.Item>
            <Descriptions.Item label="产品名称">{product.productName}</Descriptions.Item>
            <Descriptions.Item label="分类">{product.category || '-'}</Descriptions.Item>
            <Descriptions.Item label="单位">{product.unit || '-'}</Descriptions.Item>
            <Descriptions.Item label="备注" span={2}>
              {product.remark || '-'}
            </Descriptions.Item>
          </Descriptions>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '220px 1fr',
              gap: 16,
              alignItems: 'start',
            }}
          >
            <div>
              {photo ? (
                <Image
                  src={photo}
                  width={220}
                  height={160}
                  style={{ objectFit: 'contain', background: '#fafafa', borderRadius: 6 }}
                />
              ) : (
                <div
                  style={{
                    width: 220,
                    height: 160,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: '#fafafa',
                    border: '1px dashed #d9d9d9',
                    borderRadius: 6,
                    color: '#999',
                    fontSize: 13,
                    textAlign: 'center',
                    padding: 12,
                  }}
                >
                  还没有成品照片
                </div>
              )}
              <Text type="secondary" style={{ display: 'block', marginTop: 8, fontSize: 12 }}>
                照片来自{stockKind}库存{product.stockMaterialCode ? ` ${product.stockMaterialCode}` : ''}
              </Text>
              {product.stockMaterialId ? (
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0, height: 'auto' }}
                  onClick={() => setArchiveId(product.stockMaterialId)}
                >
                  打开{stockKind}档案
                </Button>
              ) : (
                <Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                  保存产品后会自动生成同编码{stockKind}
                </Text>
              )}
            </div>
            <div>
              <Descriptions column={2} size="small">
                <Descriptions.Item label="产品编码">{product.productCode}</Descriptions.Item>
                <Descriptions.Item label="产品名称">{product.productName}</Descriptions.Item>
                <Descriptions.Item label="分类">{product.category || '-'}</Descriptions.Item>
                <Descriptions.Item label="单位">{product.unit || '-'}</Descriptions.Item>
                <Descriptions.Item label="关联 PCB">
                  {product.materialCode
                    ? `${product.materialCode}${product.materialSpec ? ` / ${product.materialSpec}` : ''}`
                    : '未关联空板，请编辑产品选择同名 PCB'}
                </Descriptions.Item>
                <Descriptions.Item label="成品库存">
                  {product.stockMaterialCode || '（保存产品后自动生成同编码成品库存）'}
                </Descriptions.Item>
                <Descriptions.Item label="备注" span={2}>
                  {product.remark || '-'}
                </Descriptions.Item>
              </Descriptions>
              <Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
                锁单匹配 = BOM 零件 + 关联的 PCB 空板。贴回入库走同编码成品库存，不占用空板编码。
              </Text>
            </div>
          </div>
        )}
      </Card>

      {product.kind === 'project' ? (
        <Card
          title="组成清单"
          extra={
            canEdit ? (
              <Button
                type="primary"
                onClick={async () => {
                  const values = await compForm.validateFields();
                  try {
                    setProduct(
                      await updateProductComponents(id, {
                        items: (values.items || []).filter((it) => it?.assemblyId),
                      })
                    );
                    message.success('组成清单已保存');
                  } catch (e) {
                    message.error(e.message || '保存失败');
                  }
                }}
              >
                保存清单
              </Button>
            ) : null
          }
        >
          <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
            引用已有单板或半成品，不复制 BOM。底板用单板，核心板用半成品。同一块可被多个项目使用。
          </Text>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="这里选单板或半成品，不是 BOM。"
            description="底板建「单板」，核心板建「半成品」，再挂 BOM。项目只负责把它们组成一套。"
          />
          <Form form={compForm} disabled={!canEdit}>
            <Form.List name="items">
              {(fields, { add, remove }) => (
                <>
                  {fields.map((field) => (
                    <Space key={field.key} style={{ display: 'flex', marginBottom: 8 }} align="baseline">
                      <Form.Item
                        {...field}
                        name={[field.name, 'assemblyId']}
                        rules={[{ required: true, message: '请选择单板或半成品' }]}
                      >
                        <Select
                          showSearch
                          optionFilterProp="label"
                          placeholder="单板 / 半成品"
                          style={{ width: 360 }}
                          options={assemblies.map((a) => ({
                            value: a.id,
                            label: `[${productKindTag(a.kind)}] ${a.productCode} ${a.productName}`,
                          }))}
                        />
                      </Form.Item>
                      <Form.Item {...field} name={[field.name, 'qtyPer']} initialValue={1}>
                        <InputNumber min={1} addonBefore="每套" />
                      </Form.Item>
                      {canEdit ? (
                        <Button type="link" onClick={() => remove(field.name)}>
                          删除
                        </Button>
                      ) : null}
                    </Space>
                  ))}
                  {canEdit ? (
                    <Button type="dashed" onClick={() => add({ qtyPer: 1 })}>
                      增加单板 / 半成品
                    </Button>
                  ) : null}
                </>
              )}
            </Form.List>
          </Form>
        </Card>
      ) : (
        <Card
          title="关联 BOM"
          extra={
            canEdit && unboundBoms.length ? (
              <Space>
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder="绑定未关联的 BOM"
                  style={{ width: 280 }}
                  value={bindBomId}
                  onChange={setBindBomId}
                  options={unboundBoms.map((b) => ({
                    value: b.id,
                    label: b.bomName,
                  }))}
                />
                <Button
                  disabled={!bindBomId}
                  onClick={async () => {
                    try {
                      await updateBom(bindBomId, { productId: Number(id) });
                      message.success('已绑定 BOM');
                      setBindBomId();
                      load();
                    } catch (e) {
                      message.error(e.message || '绑定失败');
                    }
                  }}
                >
                  绑定
                </Button>
              </Space>
            ) : null
          }
        >
          <Table
            size="small"
            rowKey="id"
            loading={loading}
            dataSource={boms}
            pagination={false}
            locale={{ emptyText: '暂无关联 BOM，请在 BOM 资料中导入并绑定' }}
            columns={[
              { title: 'BOM 名称', dataIndex: 'bomName' },
              {
                title: '录入日期',
                dataIndex: 'createdAt',
                width: 110,
                render: (v) => (v ? String(v).slice(0, 10) : '-'),
              },
              { title: '行数', dataIndex: 'itemCount', width: 80 },
              {
                title: '未匹配',
                dataIndex: 'unmatchedCount',
                width: 90,
                render: (v) => v || 0,
              },
              {
                title: '操作',
                width: 100,
                render: (_, row) => (
                  <Button type="link" onClick={() => navigate(`/boms/${row.id}`)}>
                    查看
                  </Button>
                ),
              },
            ]}
          />
        </Card>
      )}

      <MaterialArchiveModal
        open={Boolean(archiveId)}
        materialId={archiveId}
        onClose={() => setArchiveId(null)}
        onSaved={() => load()}
        onDeleted={() => {
          setArchiveId(null);
          load();
        }}
      />
    </div>
  );
}
