import { Component, lazy, Suspense, type ReactNode } from 'react';
import { Route, Routes } from 'react-router-dom';
import StoreLayout from '@/components/layout/StoreLayout';
import Home from '@/pages/Home';
import Shop from '@/pages/Shop';
import { Collections, CollectionDetail } from '@/pages/Collections';
import ProductPage from '@/pages/Product';
import SearchPage from '@/pages/Search';
import CartPage from '@/pages/Cart';
import Checkout, { CheckoutStatus } from '@/pages/Checkout';
import { Login, Register } from '@/pages/Auth';
import { AccountLayout, Profile, OrderHistory, OrderDetail, Addresses } from '@/pages/Account';
import { About, Contact, PolicyPage, NotFound } from '@/pages/Content';
import { ErrorState, Spinner } from '@/components/ui/Common';

const AdminLayout = lazy(() => import('@/components/admin/AdminLayout'));
const adminPages = {
  Overview: lazy(() => import('@/pages/admin/AdminCatalog').then((m) => ({ default: m.AdminOverview }))),
  Cms: lazy(() => import('@/pages/admin/AdminCms').then((m) => ({ default: m.AdminCms }))),
  Products: lazy(() => import('@/pages/admin/AdminCatalog').then((m) => ({ default: m.AdminProducts }))),
  Orders: lazy(() => import('@/pages/admin/AdminCatalog').then((m) => ({ default: m.AdminOrders }))),
  Inventory: lazy(() => import('@/pages/admin/AdminOps').then((m) => ({ default: m.AdminInventory }))),
  Customers: lazy(() => import('@/pages/admin/AdminOps').then((m) => ({ default: m.AdminCustomers }))),
  Collections: lazy(() => import('@/pages/admin/AdminOps').then((m) => ({ default: m.AdminCollections }))),
  Discounts: lazy(() => import('@/pages/admin/AdminOps').then((m) => ({ default: m.AdminDiscounts }))),
  Analytics: lazy(() => import('@/pages/admin/AdminOps').then((m) => ({ default: m.AdminAnalytics }))),
  Settings: lazy(() => import('@/pages/admin/AdminOps').then((m) => ({ default: m.AdminSettings }))),
};

class AppErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; message: string }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'An unexpected error occurred.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="page container section">
          <ErrorState
            message={this.state.message}
            onRetry={() => this.setState({ hasError: false, message: '' })}
          />
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <Suspense fallback={<div className="center" style={{ padding: 120 }}><Spinner /></div>}>
        <Routes>
          <Route element={<StoreLayout />}>
            <Route index element={<Home />} />
            <Route path="shop" element={<Shop />} />
            <Route path="collections" element={<Collections />} />
            <Route path="collections/:slug" element={<CollectionDetail />} />
            <Route path="product/:slug" element={<ProductPage />} />
            <Route path="search" element={<SearchPage />} />
            <Route path="cart" element={<CartPage />} />
            <Route path="checkout" element={<Checkout />} />
            <Route path="checkout/status/:orderId" element={<CheckoutStatus />} />
            <Route path="login" element={<Login />} />
            <Route path="register" element={<Register />} />
            <Route path="account" element={<AccountLayout />}>
              <Route index element={<Profile />} />
              <Route path="orders" element={<OrderHistory />} />
              <Route path="orders/:id" element={<OrderDetail />} />
              <Route path="addresses" element={<Addresses />} />
            </Route>
            <Route path="about" element={<About />} />
            <Route path="contact" element={<Contact />} />
            <Route path="shipping" element={<PolicyPage slug="shipping" />} />
            <Route path="returns" element={<PolicyPage slug="returns" />} />
            <Route path="privacy" element={<PolicyPage slug="privacy" />} />
            <Route path="terms" element={<PolicyPage slug="terms" />} />
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route path="admin" element={<AdminLayout />}>
            <Route index element={<adminPages.Overview />} />
            <Route path="cms" element={<adminPages.Cms />} />
            <Route path="products" element={<adminPages.Products />} />
            <Route path="orders" element={<adminPages.Orders />} />
            <Route path="inventory" element={<adminPages.Inventory />} />
            <Route path="customers" element={<adminPages.Customers />} />
            <Route path="collections" element={<adminPages.Collections />} />
            <Route path="discounts" element={<adminPages.Discounts />} />
            <Route path="analytics" element={<adminPages.Analytics />} />
            <Route path="settings" element={<adminPages.Settings />} />
          </Route>
        </Routes>
      </Suspense>
    </AppErrorBoundary>
  );
}
