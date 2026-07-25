import { Card, Col, Row, Typography, Button } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

const { Title, Paragraph } = Typography;

export default function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        工作台
      </Title>
      <Paragraph type="secondary">
        你好，{user?.displayName || user?.username}。可从左侧菜单进入各功能模块。
      </Paragraph>

      <Row gutter={[16, 16]}>
        <Col xs={24} md={8}>
          <Card
            title="物料管理"
            extra={
              <Button type="link" onClick={() => navigate('/materials')}>
                进入
              </Button>
            }
          >
            维护料号、分类、规格与安全库存
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card title="入库 / 出库">待开发</Card>
        </Col>
        <Col xs={24} md={8}>
          <Card title="库存查询">待开发</Card>
        </Col>
      </Row>
    </div>
  );
}
