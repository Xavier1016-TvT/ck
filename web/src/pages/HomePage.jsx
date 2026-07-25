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
        你好，{user?.displayName || user?.username}。可从左侧「库存业务」进入出入库与流水。
      </Paragraph>

      <Row gutter={[16, 16]}>
        <Col xs={24} md={8}>
          <Card
            title="物料档案"
            extra={
              <Button type="link" onClick={() => navigate('/materials')}>
                进入
              </Button>
            }
          >
            维护编码、规格、封装与分类
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card
            title="库存总览"
            extra={
              <Button type="link" onClick={() => navigate('/inventory')}>
                进入
              </Button>
            }
          >
            查当前库存，快捷入库/出库/看流水
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card
            title="库存流水"
            extra={
              <Button type="link" onClick={() => navigate('/stock-transactions')}>
                进入
              </Button>
            }
          >
            追溯每一笔入出库与盘点调整
          </Card>
        </Col>
      </Row>
    </div>
  );
}
