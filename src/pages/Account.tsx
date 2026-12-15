import { useState, type FormEvent } from 'react';
import { Link, NavLink, Navigate, Outlet, useNavigate, useParams } from 'react-router-dom';
import { services } from '@/services';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { useAsync } from '@/hooks/useAsync';
import { EmptyState, ErrorState, Field, Spinner, StatusPill, TextInput } from '@/components/ui/Common';
import { COUNTRIES, formatDate, formatMoney } from '@/utils/format';
import type { Address } from '@/types/models';

export function AccountLayout() {
  const { user, ready, logout } = useAuth();
  const nav = useNavigate();
  if (!ready) return <div className="page container section center"><Spinner /></div>;
  if (!user) return <Navigate to="/login?next=/account" replace />;
  return (
    <div className="page">
      <div className="shop-head" style={{ paddingBottom: 24 }}>
        <p className="eyebrow muted">My account</p>
        <h1 className="h1 mt-8">Hello, <span className="italic">{user.firstName}</span></h1>
      </div>
      <div className="container" style={{ paddingBottom: 120 }}>
        <nav className="account-nav" aria-label="Account">
          <NavLink to="/account" end className={({ isActive }) => (isActive ? 'active' : '')}>Profile</NavLink>
          <NavLink to="/account/orders" className={({ isActive }) => (isActive ? 'active' : '')}>Order history</NavLink>
          <NavLink to="/account/addresses" className={({ isActive }) => (isActive ? 'active' : '')}>Addresses</NavLink>
          {user.role === 'admin' && <Link to="/admin">Studio admin</Link>}
          <button onClick={async () => { await logout(); nav('/'); }}>Sign out</button>
        </nav>
        <Outlet />
      </div>
    </div>
  );
}

export function Profile() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ firstName: user!.firstName, lastName: user!.lastName, phone: user!.phone ?? '', marketingOptIn: user!.marketingOptIn });
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { setUser(await services.auth.updateProfile(f)); toast.success('Profile updated'); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Unable to save'); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="stack gap-24" style={{ maxWidth: 640 }}>
      <div className="form-grid">
        <TextInput label="First name" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} />
        <TextInput label="Last name" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} />
        <div className="full"><TextInput label="Email" value={user!.email} disabled readOnly /></div>
        <div className="full"><TextInput label="Phone" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
      </div>
      <label className="check"><input type="checkbox" checked={f.marketingOptIn} onChange={(e) => setF({ ...f, marketingOptIn: e.target.checked })} />Receive news about new releases</label>
      <div><button className="btn" disabled={busy}>{busy ? <Spinner /> : 'Save changes'}</button></div>
    </form>
  );
}

export function OrderHistory() {
  const { data, loading, error, reload } = useAsync(() => services.orders.listMine(), []);
  if (loading) return <div className="skeleton" style={{ height: 240 }} />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data || data.length === 0) return <EmptyState title="No orders yet" text="Your orders will appear here." to="/shop" cta="Start shopping" />;
  return (
    <div>
      <div className="order-row eyebrow muted hide-mobile"><span>Order</span><span>Date</span><span>Status</span><span>Total</span><span /></div>
      {data.map((o) => (
        <div className="order-row" key={o.id}>
          <div className="row gap-16"><img src={o.lines[0].image.url} alt="" style={{ width: 52, aspectRatio: '3/4', objectFit: 'cover' }} /><div><div className="card__name">{o.number}</div><div className="muted" style={{ fontSize: 12 }}>{o.lines.reduce((s, l) => s + l.quantity, 0)} items</div></div></div>
          <span>{formatDate(o.placedAt)}</span>
          <span><StatusPill value={o.paymentStatus === 'unpaid' ? 'awaiting payment' : o.status} /></span>
          <span>{formatMoney(o.total)}</span>
          <Link to={`/account/orders/${o.id}`} className="link">Details</Link>
        </div>
      ))}
    </div>
  );
}

export function OrderDetail() {
  const { id = '' } = useParams();
  const { data: o, loading, error, reload } = useAsync(() => services.orders.getMine(id), [id]);
  if (loading) return <div className="skeleton" style={{ height: 240 }} />;
  if (error || !o) return <ErrorState message={error ?? 'Not found'} onRetry={reload} />;
  return (
    <div className="stack gap-32" style={{ maxWidth: 800 }}>
      <Link to="/account/orders" className="textbtn" style={{ alignSelf: 'flex-start' }}>← All orders</Link>
      <div><p className="eyebrow muted">Placed {formatDate(o.placedAt)}</p><h2 className="h1 mt-8">{o.number}</h2><div className="row gap-8 mt-16"><StatusPill value={o.status} /><StatusPill value={o.paymentStatus} /></div></div>
      <div>{o.lines.map((l, i) => (
        <div className="line" key={i} style={{ gridTemplateColumns: '80px 1fr auto' }}><img className="line__img" style={{ width: 80 }} src={l.image.url} alt={l.image.alt} /><div><div className="card__name">{l.name}</div><div className="muted" style={{ fontSize: 12 }}>{l.color} · {l.size} · Qty {l.quantity}</div></div><div className="price">{formatMoney({ amount: l.unitPrice.amount * l.quantity, currency: 'USD' })}</div></div>
      ))}</div>
      <div className="form-grid">
        <div><p className="eyebrow muted">Shipping to</p><p className="mt-8">{o.shippingAddress.firstName} {o.shippingAddress.lastName}<br />{o.shippingAddress.line1}<br />{o.shippingAddress.city} {o.shippingAddress.postalCode}<br />{COUNTRIES.find((c) => c.code === o.shippingAddress.country)?.name ?? o.shippingAddress.country}</p></div>
        <div><p className="eyebrow muted">Delivery</p><p className="mt-8">{o.shippingMethod}{o.trackingNumber && <><br />Tracking: {o.trackingNumber}</>}</p></div>
      </div>
      <div style={{ maxWidth: 360, marginLeft: 'auto', width: '100%' }}>
        <div className="sum-row"><span>Subtotal</span><span>{formatMoney(o.subtotal)}</span></div>
        {o.discount.amount > 0 && <div className="sum-row"><span>Discount</span><span>−{formatMoney(o.discount)}</span></div>}
        <div className="sum-row"><span>Shipping</span><span>{formatMoney(o.shipping)}</span></div>
        <div className="sum-row"><span>Tax</span><span>{formatMoney(o.tax)}</span></div>
        <div className="sum-row sum-row--total"><span>Total</span><span>{formatMoney(o.total)}</span></div>
      </div>
      <Link to="/contact" className="link" style={{ alignSelf: 'flex-start' }}>Need help with this order?</Link>
    </div>
  );
}

const blank: Address = { firstName: '', lastName: '', line1: '', city: '', region: '', postalCode: '', country: 'US' };

export function Addresses() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [edit, setEdit] = useState<Address | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault(); if (!edit) return; setBusy(true);
    try { setUser(await services.auth.saveAddress(edit)); setEdit(null); toast.success('Address saved'); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Unable to save'); }
    finally { setBusy(false); }
  };
  const del = async (id: string) => { try { setUser(await services.auth.deleteAddress(id)); toast.success('Address removed'); } catch (err) { toast.error(err instanceof Error ? err.message : 'Unable to remove'); } };
  const s = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setEdit((a) => ({ ...a!, [k]: e.target.value }));

  if (edit) return (
    <form onSubmit={save} className="stack gap-16" style={{ maxWidth: 640 }}>
      <div className="form-grid">
        <TextInput label="First name" required value={edit.firstName} onChange={s('firstName')} />
        <TextInput label="Last name" required value={edit.lastName} onChange={s('lastName')} />
        <div className="full"><TextInput label="Address" required value={edit.line1} onChange={s('line1')} /></div>
        <TextInput label="City" required value={edit.city} onChange={s('city')} />
        <TextInput label="State / region" value={edit.region} onChange={s('region')} />
        <TextInput label="Postal code" required value={edit.postalCode} onChange={s('postalCode')} />
        <Field label="Country"><select className="input" value={edit.country} onChange={s('country')}>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field>
      </div>
      <div className="row gap-16"><button className="btn" disabled={busy}>{busy ? <Spinner /> : 'Save address'}</button><button type="button" className="btn btn--ghost" onClick={() => setEdit(null)}>Cancel</button></div>
    </form>
  );
  return (
    <div className="stack gap-24">
      <div className="grid grid--3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
        {user!.addresses.map((a) => (
          <div key={a.id} className="notice stack gap-8"><strong style={{ fontWeight: 400 }}>{a.firstName} {a.lastName}</strong><span className="muted">{a.line1}<br />{a.city} {a.postalCode}<br />{COUNTRIES.find((c) => c.code === a.country)?.name}</span><div className="row gap-16 mt-8"><button className="textbtn" onClick={() => setEdit(a)}>Edit</button><button className="textbtn" onClick={() => del(a.id!)}>Delete</button></div></div>
        ))}
      </div>
      {user!.addresses.length === 0 && <p className="muted">No saved addresses.</p>}
      <div><button className="btn btn--ghost" onClick={() => setEdit({ ...blank, firstName: user!.firstName, lastName: user!.lastName })}>Add address</button></div>
    </div>
  );
}
