import Workspace from '../workspace/Workspace';
import { useState } from 'react';
import {
  DatabaseOutlined,
  LogoutOutlined,
  HomeOutlined,
  AppstoreOutlined,
  InboxOutlined,
  ExportOutlined,
  UnorderedListOutlined,
  AccountBookOutlined,
  DiffOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  FolderOutlined,
  TeamOutlined,
  ArrowLeftOutlined,
  SwapOutlined,
  ShoppingCartOutlined,
  ToolOutlined,
  DashboardOutlined,
  FileTextOutlined,
  ClusterOutlined,
  HourglassOutlined,
} from '@ant-design/icons';
import { Button, Layout, Menu, Space, Typography, theme } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { PAGE_HEADER_HEIGHT } from '../constants/layout';
import GlobalSearch from '../components/GlobalSearch';

const { Header, Sider, Content } = Layout;
const { Text } = Typography;

const SIDEBAR_COLLAPSED_KEY = 'inventory_sidebar_collapsed';

const roleLabel = {
  admin: '管理员',
  warehouse: '仓管',
  viewer: '只读',
};

function resolveSelected(pathname) {
  if (pathname.startsWith('/subcontract')) return pathname;
  if (pathname.startsWith('/loose-materials')) return 'loose-materials-menu';
  if (pathname.startsWith('/materials')) return '/materials';
  if (pathname.startsWith('/users')) return '/users';
  if (pathname.startsWith('/products')) return '/products';
  if (pathname.startsWith('/boms')) return '/boms';
  if (pathname.startsWith('/production/returns')) return '/production/returns';
  if (pathname.startsWith('/production')) return '/production';
  if (pathname.startsWith('/purchases/suppliers')) return '/purchases/suppliers';
  if (pathname.startsWith('/purchases')) return '/purchases';
  if (pathname.startsWith('/kits')) return '/kits';
  if (pathname.startsWith('/dashboard')) return '/dashboard';
  if (pathname.startsWith('/pending-stock/production')) return '/pending-stock/production';
  if (pathname.startsWith('/pending-stock')) return '/pending-stock/purchase';
  if (pathname.startsWith('/inventory')) return '/inventory';
  if (pathname.startsWith('/inbounds')) return '/inbounds';
  if (pathname.startsWith('/outbounds')) return '/outbounds';
  if (pathname.startsWith('/adjusts')) return '/adjusts';
  if (pathname.startsWith('/material-convert')) return '/material-convert';
  if (pathname.startsWith('/stock-transactions')) return '/inventory';
  if (pathname.startsWith('/home')) return '/home';
  return pathname;
}

function readCollapsed() {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export default function AppLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = theme.useToken();
  const selected = resolveSelected(location.pathname);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const isAdmin = user?.role === 'admin';

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  const menuItems = [
    {
      key: '/home',
      icon: <HomeOutlined />,
      label: '工作台',
      onClick: () => navigate('/home'),
    },
    {
      key: '/dashboard',
      icon: <DashboardOutlined />,
      label: '生产看板',
      onClick: () => navigate('/dashboard'),
    },
  ];

  const archiveChildren = [
    {
      key: '/products',
      icon: <ClusterOutlined />,
      label: '产品档案',
      onClick: () => navigate('/products'),
    },
    {
      key: '/boms',
      icon: <FileTextOutlined />,
      label: 'BOM 资料',
      onClick: () => navigate('/boms'),
    },
  ];
  if (isAdmin) {
    archiveChildren.push(
      {
        key: '/materials',
        icon: <AppstoreOutlined />,
        label: '物料档案',
        onClick: () => navigate('/materials'),
      },
      {
        key: '/users',
        icon: <TeamOutlined />,
        label: '用户档案',
        onClick: () => navigate('/users'),
      }
    );
  }

  menuItems.push(
    {
      key: 'archive',
      className: 'nav-section nav-section-archive',
      icon: <FolderOutlined />,
      label: '档案管理',
      children: archiveChildren,
    },
    {
      key: 'production-group',
      className: 'nav-section nav-section-production',
      icon: <ToolOutlined />,
      label: '生产管理',
      children: [
        {
          key: '/production',
          icon: <ToolOutlined />,
          label: '生产单',
          onClick: () => navigate('/production'),
        },
        {
          key: '/production/returns',
          icon: <HourglassOutlined />,
          label: '批量贴回',
          onClick: () => navigate('/production/returns'),
        },
        {
          key: '/kits',
          icon: <ExportOutlined />,
          label: '配料单',
          onClick: () => navigate('/kits'),
        },
      ],
    },
    {
      key: 'purchases',
      className: 'nav-section nav-section-purchase',
      icon: <ShoppingCartOutlined />,
      label: '采购管理',
      children: [
        {
          key: '/purchases',
          label: '采购单',
          onClick: () => navigate('/purchases'),
        },
        {
          key: '/purchases/suppliers',
          label: '供应商',
          onClick: () => navigate('/purchases/suppliers'),
        },
      ],
    },
    {
      key: 'subcontract-menu',
      className: 'nav-section nav-section-subcontract',
      label: '外协仓库',
      children: [
        {key:'/subcontract',label:'库存总览',onClick:()=>navigate('/subcontract')},
        {key:'/subcontract/imports',label:'基准导入与记录',onClick:()=>navigate('/subcontract/imports')},
        {key:'/subcontract/compare',label:'库存对照台',onClick:()=>navigate('/subcontract/compare')},
        {key:'/subcontract/factories',label:'工厂管理',onClick:()=>navigate('/subcontract/factories')},
      ],
    },
    {
      key: 'loose-materials-menu',
      label: '散料',
      onClick: () => navigate('/loose-materials'),
    },
    {
      key: 'stock',
      className: 'nav-section nav-section-stock',
      icon: <AccountBookOutlined />,
      label: '库存业务',
      children: [
        {
          key: '/inventory',
          icon: <UnorderedListOutlined />,
          label: '库存总览',
          onClick: () => navigate('/inventory'),
        },
        {
          key: 'pending-stock',
          icon: <HourglassOutlined />,
          label: '待入库',
          children: [
            {
              key: '/pending-stock/purchase',
              label: '采购待入库',
              onClick: () => navigate('/pending-stock/purchase'),
            },
            {
              key: '/pending-stock/production',
              label: '生产待入库',
              onClick: () => navigate('/pending-stock/production'),
            },
          ],
        },
        {
          key: 'io-orders',
          icon: <InboxOutlined />,
          label: '出入库单',
          children: [
            {
              key: '/inbounds',
              label: '入库单',
              onClick: () => navigate('/inbounds'),
            },
            {
              key: '/outbounds',
              label: '出库单',
              onClick: () => navigate('/outbounds'),
            },
          ],
        },
        {
          key: 'adjust-group',
          icon: <DiffOutlined />,
          label: '盘点调整',
          children: [
            {
              key: '/adjusts',
              label: '盘点单',
              onClick: () => navigate('/adjusts'),
            },
            {
              key: '/material-convert',
              icon: <SwapOutlined />,
              label: '物料转换',
              onClick: () => navigate('/material-convert'),
            },
          ],
        },
      ],
    }
  );

  return (
    <Layout className="erp-shell" style={{ minHeight: '100vh' }}>
      <Sider
        collapsible
        collapsed={collapsed}
        onCollapse={(value) => {
          setCollapsed(value);
          try {
            localStorage.setItem(SIDEBAR_COLLAPSED_KEY, value ? '1' : '0');
          } catch {
            /* ignore */
          }
        }}
        breakpoint="lg"
        collapsedWidth={64}
        theme="light"
        width={220}
        trigger={null}
        className="app-sider"
        style={{
          borderRight: `1px solid ${token.colorBorderSecondary}`,
          position: 'sticky',
          top: 0,
          height: '100vh',
          overflow: 'auto',
          zIndex: 101,
        }}
      >
        <div
          style={{
            height: 56,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: collapsed ? '0 20px' : '0 16px',
            fontWeight: 600,
            color: token.colorText,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          }}
        >
          <DatabaseOutlined />
          {!collapsed ? <span>SMT 物料系统</span> : null}
        </div>
        <Menu
          mode="inline"
          inlineCollapsed={collapsed}
          selectedKeys={[selected === '/' ? '/home' : selected]}
          defaultOpenKeys={
            collapsed
              ? []
              : ['archive', 'stock', 'production-group', 'pending-stock', 'io-orders', 'adjust-group', 'purchases']
          }
          items={menuItems}
        />
      </Sider>
      <Layout style={{ minWidth: 0 }}>
        <Header
          className="app-page-header"
          style={{
            height: PAGE_HEADER_HEIGHT,
            lineHeight: `${PAGE_HEADER_HEIGHT}px`,
            background: token.colorBgContainer,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingInline: 16,
            position: 'sticky',
            top: 0,
            zIndex: 100,
          }}
        >
          <Space>
            <Button
              type="text"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={toggleCollapsed}
              aria-label={collapsed ? '展开导航' : '折叠导航'}
            />
            <Button
              type="text"
              icon={<ArrowLeftOutlined />}
              onClick={() => {
                if (window.history.length > 1) navigate(-1);
                else navigate('/home');
              }}
            >
              返回上一步
            </Button>
          </Space>
          <div className="app-header-search">
            <GlobalSearch />
          </div>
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
          <Workspace />
        </Content>
      </Layout>
    </Layout>
  );
}
