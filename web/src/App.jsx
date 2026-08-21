import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ConfigProvider, App as AntApp } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { AuthProvider } from './auth/AuthContext';
import { RequireAuth } from './auth/RequireAuth';
import { RequireAdmin } from './auth/RequireAdmin';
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
import MaterialConvertPage from './pages/stock/MaterialConvertPage';
import PendingStockPage from './pages/stock/PendingStockPage';
import UserListPage from './pages/users/UserListPage';
import ProductListPage from './pages/products/ProductListPage';
import ProductDetailPage from './pages/products/ProductDetailPage';
import BomListPage from './pages/boms/BomListPage';
import BomDetailPage from './pages/boms/BomDetailPage';
import WorkOrderListPage from './pages/production/WorkOrderListPage';
import WorkOrderDetailPage from './pages/production/WorkOrderDetailPage';
import PrepListPage from './pages/production/PrepListPage';
import PrepListPrintPage from './pages/production/PrepListPrintPage';
import BatchReturnPage from './pages/production/BatchReturnPage';
import PurchaseListPage from './pages/purchases/PurchaseListPage';
import PurchaseDetailPage from './pages/purchases/PurchaseDetailPage';
import PurchaseRequestPage from './pages/purchases/PurchaseRequestPage';
import SupplierListPage from './pages/purchases/SupplierListPage';
import KitListPage from './pages/kits/KitListPage';
import DashboardPage from './pages/dashboard/DashboardPage';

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
                <Route path="/production/:id/prep/print" element={<PrepListPrintPage />} />
                <Route element={<AppLayout />}>
                  <Route path="/" element={<Navigate to="/home" replace />} />
                  <Route path="/home" element={<HomePage />} />
                  <Route path="/dashboard" element={<DashboardPage />} />
                  <Route element={<RequireAdmin />}>
                    <Route path="/materials" element={<MaterialListPage />} />
                    <Route path="/users" element={<UserListPage />} />
                  </Route>
                  <Route path="/products" element={<ProductListPage />} />
                  <Route path="/products/:id" element={<ProductDetailPage />} />
                  <Route path="/boms" element={<BomListPage />} />
                  <Route path="/boms/:id" element={<BomDetailPage />} />
                  <Route path="/production" element={<WorkOrderListPage />} />
                  <Route path="/production/returns" element={<BatchReturnPage />} />
                  <Route path="/production/:id" element={<WorkOrderDetailPage />} />
                  <Route path="/production/:id/prep" element={<PrepListPage />} />
                  <Route path="/purchases" element={<PurchaseListPage />} />
                  <Route path="/purchases/suppliers" element={<SupplierListPage />} />
                  <Route path="/purchases/requests/:id" element={<PurchaseRequestPage />} />
                  <Route path="/purchases/:id" element={<PurchaseDetailPage />} />
                  <Route path="/kits" element={<KitListPage />} />
                  <Route path="/kits/:id" element={<PrepListPage />} />
                  <Route path="/inventory" element={<InventoryPage />} />
                  <Route path="/pending-stock" element={<Navigate to="/pending-stock/purchase" replace />} />
                  <Route path="/pending-stock/:type" element={<PendingStockPage />} />
                  <Route path="/inbounds" element={<InboundListPage />} />
                  <Route path="/inbounds/:id" element={<InboundEditPage />} />
                  <Route path="/outbounds" element={<OutboundListPage />} />
                  <Route path="/outbounds/:id" element={<OutboundEditPage />} />
                  <Route path="/adjusts" element={<AdjustListPage />} />
                  <Route path="/adjusts/:id" element={<AdjustEditPage />} />
                  <Route path="/material-convert" element={<MaterialConvertPage />} />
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
