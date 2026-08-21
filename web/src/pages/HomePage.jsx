import { Card, Col, Row, Typography, Button } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

const { Title, Paragraph } = Typography;

export default function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === 'admin';

  return (
    <div>
      <Title level={3} style={{ marginTop: 0 }}>
        工作台
      </Title>
      <Paragraph type="secondary">
        你好，{user?.displayName || user?.username}。二期雏形已挂上产品/BOM/生产/采购，本地跑即可。
      </Paragraph>

      <Row gutter={[16, 16]}>
        <Col xs={24} md={8}>
          <Card
            title="生产看板"
            extra={
              <Button type="link" onClick={() => navigate('/dashboard')}>
                进入
              </Button>
            }
          >
            未下单 / 生产中 / 已结单 / 已中止。看板看数量，不看出货。
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card
            title="档案管理"
            extra={
              <Button type="link" onClick={() => navigate('/products')}>
                进入
              </Button>
            }
          >
            产品档案、BOM 资料{isAdmin ? '、物料/用户' : ''}
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card
            title="生产 / 采购"
            extra={
              <Button type="link" onClick={() => navigate('/production')}>
                进入
              </Button>
            }
          >
            生产单、配料单、采购单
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
            查当前库存、库存流水，快捷出入库
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card
            title="待入库"
            extra={
              <Button type="link" onClick={() => navigate('/pending-stock/purchase')}>
                进入
              </Button>
            }
          >
            采购待入库 / 生产待入库
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card
            title="出入库单"
            extra={
              <Button type="link" onClick={() => navigate('/inbounds')}>
                进入
              </Button>
            }
          >
            入库单、出库单、盘点调整
          </Card>
        </Col>
      </Row>
    </div>
  );
}
