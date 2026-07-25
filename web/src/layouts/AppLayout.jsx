import {
  DatabaseOutlined,
  LogoutOutlined,
  HomeOutlined,
  AppstoreOutlined,
} from '@ant-design/icons';
import { Button, Layout, Menu, Space, Typography, theme } from 'antd';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

const { Header, Sider, Content } = Layout;
const { Text } = Typography;

const roleLabel = {
  admin: '管理员',
  warehouse: '仓管',
  viewer: '只读',
};

export default function AppLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = theme.useToken();

  const selected = location.pathname.startsWith('/materials')
    ? '/materials'
    : location.pathname.startsWith('/home')
      ? '/home'
      : location.pathname;

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider breakpoint="lg" collapsedWidth={64} theme="light" style={{ borderRight: `1px solid ${token.colorBorderSecondary}` }}>
        <div
          style={{
            height: 56,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '0 16px',
            fontWeight: 600,
            color: token.colorText,
          }}
        >
          <DatabaseOutlined />
          <span>库存系统</span>
        </div>
        <Menu
          mode="inline"
          selectedKeys={[selected === '/' ? '/home' : selected]}
          items={[
            {
              key: '/home',
              icon: <HomeOutlined />,
              label: '工作台',
              onClick: () => navigate('/home'),
            },
            {
              key: '/materials',
              icon: <AppstoreOutlined />,
              label: '物料档案',
              onClick: () => navigate('/materials'),
            },
          ]}
        />
      </Sider>
      <Layout>
        <Header
          style={{
            background: token.colorBgContainer,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            paddingInline: 20,
          }}
        >
          <Space>
            <Text>
              {user?.displayName || user?.username}
              <Text type="secondary">（{roleLabel[user?.role] || user?.role}）</Text>
            </Text>
            <Button
              icon={<LogoutOutlined />}
              onClick={() => {
                logout();
                navigate('/login', { replace: true });
              }}
            >
              退出
            </Button>
          </Space>
        </Header>
        <Content style={{ margin: 20 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
