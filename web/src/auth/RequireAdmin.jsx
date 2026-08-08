import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from './AuthContext';

/** 仅管理员可进入档案管理相关页面 */
export function RequireAdmin() {
  const { user } = useAuth();

  if (user?.role !== 'admin') {
    return <Navigate to="/home" replace />;
  }

  return <Outlet />;
}
