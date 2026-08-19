import { useEffect, useState } from 'react';
import { Button, Card, Descriptions, Image, Space, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { useNavigate, useParams } from 'react-router-dom';
import { fetchBoms } from '../../api/boms';
import { fetchProduct } from '../../api/products';
import MaterialArchiveModal from '../materials/MaterialArchiveModal';

const { Title, Text } = Typography;

function stockImageUrl(path) {
  if (!path) return null;
  return `/${String(path).replace(/^\/+/, '')}`;
}

/**
 * 产品详情：成品信息、关联 PCBA 照片、关联 BOM
 */
export default function ProductDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [product, setProduct] = useState(null);
  const [boms, setBoms] = useState([]);
  const [loading, setLoading] = useState(false);
  const [archiveId, setArchiveId] = useState(null);

  async function load() {
    setLoading(true);
    try {
      const data = await fetchProduct(id);
      setProduct(data);
      const bomData = await fetchBoms({ productId: id, page: 1, pageSize: 50 });
      setBoms(bomData.list || []);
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

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Button onClick={() => navigate('/products')}>返回列表</Button>
        <Title level={3} style={{ margin: 0 }}>
          {product.productCode} · {product.productName}
        </Title>
      </Space>

      <Card size="small" title="产品信息" style={{ marginBottom: 16 }} loading={loading}>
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
              照片来自成品 PCBA{product.stockMaterialCode ? ` ${product.stockMaterialCode}` : ''}
            </Text>
            {product.stockMaterialId ? (
              <Button
                type="link"
                size="small"
                style={{ padding: 0, height: 'auto' }}
                onClick={() => setArchiveId(product.stockMaterialId)}
              >
                打开 PCBA 档案
              </Button>
            ) : (
              <Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
                保存产品后会自动生成同编码 PCBA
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
                {product.stockMaterialCode || '（保存产品后自动生成同编码 PCBA）'}
              </Descriptions.Item>
              <Descriptions.Item label="备注" span={2}>
                {product.remark || '-'}
              </Descriptions.Item>
            </Descriptions>
            <Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
              锁单匹配 = BOM 零件 + 关联的 PCB 空板。成品贴回入库走同编码 PCBA，不占用空板库存编码。
            </Text>
          </div>
        </div>
      </Card>

      <Card title="关联 BOM">
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={boms}
          pagination={false}
          locale={{ emptyText: '暂无关联 BOM，请在 BOM 资料中导入并绑定本产品' }}
          columns={[
            { title: 'BOM 名称', dataIndex: 'bomName' },
            { title: '版本', dataIndex: 'version', width: 80 },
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
