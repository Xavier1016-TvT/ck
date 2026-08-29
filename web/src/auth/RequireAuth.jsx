import { Navigate, Outlet } from 'react-router-dom';
import { Button, Spin, Typography } from 'antd';
import { useAuth } from './AuthContext';
import { getToken } from '../api/client';

const { Text } = Typography;

/** 未登录跳转登录页；后端短暂重启时保留登录态并重试 */
export function RequireAuth() {
  const { user, loading, bootError } = useAuth();

  if (loading) {
    return (
      <div style={{ height: '100vh', display: 'grid', placeItems: 'center' }}>
        <Spin size="large" tip="加载中..." />
      </div>
    );
  }

  if (!user && getToken() && bootError) {
    return (
      <div
        style={{
          height: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          textAlign: 'center',
        }}
      >
        <div>
          <Text>{bootError}</Text>
          <div style={{ marginTop: 16 }}>
            <Button type="primary" onClick={() => window.location.reload()}>
              刷新重试
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <Outlet />;
}
