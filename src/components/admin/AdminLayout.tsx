import { useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Spinner } from '@/components/ui/Common';
import '@/styles/base.css';
import '@/styles/admin.css';

const NAV = [
  ['/admin', 'Overview'], ['/admin/cms', 'Website CMS'], ['/admin/products', 'Products'], ['/admin/orders', 'Orders'], ['/admin/inventory', 'Inventory'],
  ['/admin/customers', 'Customers'], ['/admin/collections', 'Collections'], ['/admin/discounts', 'Discounts'],
  ['/admin/analytics', 'Analytics'], ['/admin/settings', 'Settings'],
] as const;

export default function AdminLayout() {
  const { user, ready, isAdmin, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  if (!ready) return <div className="center" style={{ padding: 120 }}><Spinner /></div>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  if (!isAdmin) return (
    <div className="container center" style={{ padding: '120px 20px' }}>
      <h1 className="h1">Access restricted</h1><p className="muted mt-16">This area is for ELYON VOSS studio staff.</p><Link to="/" className="btn mt-32">Return to store</Link>
    </div>
  );
  return (
    <div className="adm">
      <aside className={`adm__side ${open ? 'open' : ''}`}>
        <div className="adm__brand">ELYON VOSS<small>Studio admin</small></div>
        <nav className="adm__nav" aria-label="Admin" onClick={() => setOpen(false)}>
          {NAV.map(([to, label]) => <NavLink key={to} to={to} end={to === '/admin'} className={({ isActive }) => (isActive ? 'active' : '')}>{label}</NavLink>)}
        </nav>
        <div style={{ marginTop: 'auto' }} className="stack gap-8">
          <Link to="/" style={{ fontSize: 11, letterSpacing: '0.18em', textTransform: 'uppercase', opacity: 0.7 }}>View storefront ↗</Link>
        </div>
      </aside>
      <div className="adm__main">
        <div className="adm__top">
          <button className="iconbtn adm__menu-btn" onClick={() => setOpen((o) => !o)} aria-label="Toggle navigation">Menu</button>
          <span className="muted">Signed in as {user.email}</span>
          <button className="textbtn" onClick={() => logout()}>Sign out</button>
        </div>
        <div className="adm__content"><Outlet /></div>
      </div>
    </div>
  );
}
