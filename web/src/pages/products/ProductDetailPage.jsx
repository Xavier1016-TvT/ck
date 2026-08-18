import { useEffect, useState } from 'react';
import { Button, Card, Descriptions, Space, Table, Typography, message } from 'antd';
import { useNavigate, useParams } from 'react-router-dom';
import { fetchBoms } from '../../api/boms';
import { fetchProduct } from '../../api/products';

const { Title, Text } = Typography;

/**
 * 产品详情：只展示成品基本信息与关联 BOM（知识卡在物料档案）
 */
export default function ProductDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [product, setProduct] = useState(null);
  const [boms, setBoms] = useState([]);
  const [loading, setLoading] = useState(false);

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

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Button onClick={() => navigate('/products')}>返回列表</Button>
        <Title level={3} style={{ margin: 0 }}>
          {product.productCode} · {product.productName}
        </Title>
      </Space>

      <Card size="small" title="产品信息" style={{ marginBottom: 16 }} loading={loading}>
        <Descriptions column={2} size="small">
          <Descriptions.Item label="产品编码">{product.productCode}</Descriptions.Item>
          <Descriptions.Item label="产品名称">{product.productName}</Descriptions.Item>
          <Descriptions.Item label="分类">{product.category || '-'}</Descriptions.Item>
          <Descriptions.Item label="单位">{product.unit || '-'}</Descriptions.Item>
          <Descriptions.Item label="厂家">{product.brand || '-'}</Descriptions.Item>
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
            { title: '版本', dataIndex: 'version', width: 100 },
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
    </div>
  );
}
