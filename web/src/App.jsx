import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ConfigProvider, App as AntApp } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { AuthProvider } from './auth/AuthContext';
import { RequireAuth } from './auth/RequireAuth';
import AppLayout from './layouts/AppLayout';
import LoginPage from './pages/LoginPage';
import HomePage from './pages/HomePage';
import MaterialListPage from './pages/materials/MaterialListPage';
import InventoryPage from './pages/stock/InventoryPage';
import StockTxnPage from './pages/stock/StockTxnPage';
import InboundListPage from './pages/stock/InboundListPage';
import InboundEditPage from './pages/stock/InboundEditPage';
import OutboundListPage from './pages/stock/OutboundListPage';
import OutboundEditPage from './pages/stock/OutboundEditPage';
import AdjustListPage from './pages/stock/AdjustListPage';
import AdjustEditPage from './pages/stock/AdjustEditPage';
import UserListPage from './pages/users/UserListPage';

export default function App() {
  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        token: {
          colorPrimary: '#1f4e79',
          borderRadius: 6,
        },
      }}
    >
      <AntApp>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route element={<RequireAuth />}>
                <Route element={<AppLayout />}>
                  <Route path="/" element={<Navigate to="/home" replace />} />
                  <Route path="/home" element={<HomePage />} />
                  <Route path="/materials" element={<MaterialListPage />} />
                  <Route path="/users" element={<UserListPage />} />
                  <Route path="/inventory" element={<InventoryPage />} />
                  <Route path="/inbounds" element={<InboundListPage />} />
                  <Route path="/inbounds/:id" element={<InboundEditPage />} />
                  <Route path="/outbounds" element={<OutboundListPage />} />
                  <Route path="/outbounds/:id" element={<OutboundEditPage />} />
                  <Route path="/adjusts" element={<AdjustListPage />} />
                  <Route path="/adjusts/:id" element={<AdjustEditPage />} />
                  <Route path="/stock-transactions" element={<StockTxnPage />} />
                </Route>
              </Route>
              <Route path="*" element={<Navigate to="/home" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </AntApp>
    </ConfigProvider>
  );
}
