import { useEffect, useState } from 'react';
import { Button, Card, Popconfirm, Space, Tag, Typography, message } from 'antd';
import Table from '../../components/StickyTable';
import { useNavigate, useParams } from 'react-router-dom';
import { cancelKit, fetchKit, issueKit } from '../../api/kits';
import { useAuth } from '../../auth/AuthContext';

const { Title, Text } = Typography;

export default function KitDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEdit = user?.role === 'admin' || user?.role === 'warehouse';
  const [kit, setKit] = useState(null);

  async function load() {
    try {
      setKit(await fetchKit(id));
    } catch (e) {
      message.error(e.message || '加载失败');
    }
  }

  useEffect(() => {
    load();
  }, [id]);

  if (!kit) return null;

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Button onClick={() => navigate('/kits')}>返回列表</Button>
        <Title level={3} style={{ margin: 0 }}>
          {kit.orderNo}
        </Title>
        <Tag>{kit.status}</Tag>
      </Space>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Text>
          生产单：{kit.workOrderNo}　出库单ID：{kit.outboundOrderId || '-'}　发料时间：
          {kit.issuedAt || '-'}
        </Text>
        {canEdit && kit.status === 'draft' ? (
          <div style={{ marginTop: 12 }}>
            <Space>
              <Popconfirm
                title="确认发料并扣减库存？"
                onConfirm={async () => {
                  try {
                    setKit(await issueKit(id));
                    message.success('已发料扣库');
                  } catch (e) {
                    message.error(e.message);
                  }
                }}
              >
                <Button type="primary">确认发料</Button>
              </Popconfirm>
              <Button
                danger
                onClick={async () => {
                  try {
                    setKit(await cancelKit(id));
                    message.success('已取消');
                  } catch (e) {
                    message.error(e.message);
                  }
                }}
              >
                取消
              </Button>
            </Space>
          </div>
        ) : null}
      </Card>
      <Table
        rowKey="id"
        dataSource={kit.items || []}
        pagination={false}
        columns={[
          { title: '料号', dataIndex: 'materialCode' },
          { title: '名称', dataIndex: 'materialName' },
          { title: '规格', dataIndex: 'spec' },
          { title: '数量', dataIndex: 'quantity' },
          { title: '备注', dataIndex: 'remark' },
        ]}
      />
    </div>
  );
}
