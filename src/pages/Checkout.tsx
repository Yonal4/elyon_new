import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { services, isMockMode } from '@/services';
import { useCart } from '@/context/CartContext';
import { useAuth } from '@/context/AuthContext';
import { useAsync } from '@/hooks/useAsync';
import { EmptyState, ErrorState, Field, Spinner, TextInput } from '@/components/ui/Common';
import { OrderSummary } from './Cart';
import { COUNTRIES, formatDate, formatMoney, isEmail } from '@/utils/format';
import type { Address, Order } from '@/types/models';
import { ApiError } from '@/services/api/http';

const blank: Address = { firstName: '', lastName: '', line1: '', line2: '', city: '', region: '', postalCode: '', country: 'US', phone: '' };

export default function Checkout() {
  const { cart, refresh } = useCart();
  const { user } = useAuth();
  const [email, setEmail] = useState(user?.email ?? '');
  const [addr, setAddr] = useState<Address>(user?.addresses[0] ?? blank);
  const [methodId, setMethodId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ order: Order; message: string } | null>(null);

  useEffect(() => { if (user) { setEmail((e) => e || user.email); if (user.addresses[0]) setAddr((a) => (a.line1 ? a : user.addresses[0])); } }, [user]);

  const methods = useAsync(() => services.cart.shippingMethods(addr.country), [addr.country]);
  useEffect(() => { if (methods.data && !methods.data.some((m) => m.id === methodId)) setMethodId(methods.data[0]?.id ?? ''); }, [methods.data, methodId]);

  if (!cart) return <div className="page container section"><div className="skeleton" style={{ height: 300 }} /></div>;
  if (cart.items.length === 0 && !problem) return <div className="page container"><EmptyState title="Your bag is empty" to="/shop" cta="Continue shopping" /></div>;

  const set = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setAddr((a) => ({ ...a, [k]: e.target.value }));

  const validate = () => {
    const er: Record<string, string> = {};
    if (!isEmail(email)) er.email = 'Enter a valid email address';
    (['firstName', 'lastName', 'line1', 'city', 'postalCode'] as const).forEach((k) => { if (!addr[k]?.trim()) er[k] = 'Required'; });
    if (!methodId) er.method = 'Choose a delivery method';
    setErrors(er);
    return Object.keys(er).length === 0;
  };

  const startPayment = async (order: Order) => {
    try {
      const session = await services.payments.createSession(order.id);
      if (session.redirectUrl) { window.location.assign(session.redirectUrl); return; }
      // Embedded PSP flows (clientSecret) must be integrated with the chosen provider SDK.
      setProblem({ order, message: 'The payment provider did not return a redirect URL. Embedded payment elements have not been integrated yet.' });
    } catch (e) {
      setProblem({ order, message: e instanceof ApiError || e instanceof Error ? e.message : 'We could not start the payment.' });
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setBusy(true);
    try {
      const order = await services.orders.createFromCart({ cartId: cart.id, email, shippingAddress: addr, billingAddress: addr, shippingMethodId: methodId });
      await refresh();
      await startPayment(order);
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : 'Unable to place your order.' });
    } finally { setBusy(false); }
  };

  if (problem) {
    return (
      <div className="page container section--tight" style={{ maxWidth: 760, marginInline: 'auto' }}>
        <p className="eyebrow muted">Order {problem.order.number}</p>
        <h1 className="h1 mt-8">Payment not completed</h1>
        <div className="notice notice--err mt-32" role="alert">{problem.message}</div>
        <p className="muted mt-24">Your order is saved with status <strong>pending</strong>. No payment has been taken and nothing has been charged. Total due: {formatMoney(problem.order.total)}.</p>
        {isMockMode && <p className="muted mt-16" style={{ fontSize: 12 }}>Development note: the mock payment service never reports success. Connect the backend payment endpoints to enable real payments.</p>}
        <div className="row gap-16 mt-32" style={{ flexWrap: 'wrap' }}>
          <button className="btn" disabled={busy} onClick={async () => { setBusy(true); await startPayment(problem.order); setBusy(false); }}>{busy ? <Spinner /> : 'Try payment again'}</button>
          <Link to={user ? '/account/orders' : '/shop'} className="btn btn--ghost">{user ? 'View my orders' : 'Continue shopping'}</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="shop-head"><div className="steps"><span className="on">Information</span><span>Delivery</span><span>Payment</span></div><h1 className="h1 mt-16">Checkout</h1></div>
      <form className="container two-col" style={{ paddingBottom: 120 }} onSubmit={submit} noValidate>
        <div className="stack gap-32">
          {errors.form && <div className="notice notice--err" role="alert">{errors.form}</div>}
          <section className="stack gap-16">
            <div className="row between"><h2 className="h3">Contact</h2>{!user && <Link to="/login?next=/checkout" className="textbtn">Sign in</Link>}</div>
            <TextInput label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
          </section>
          <section className="stack gap-16">
            <h2 className="h3">Delivery address</h2>
            <div className="form-grid">
              <TextInput label="First name" autoComplete="given-name" value={addr.firstName} onChange={set('firstName')} error={errors.firstName} />
              <TextInput label="Last name" autoComplete="family-name" value={addr.lastName} onChange={set('lastName')} error={errors.lastName} />
              <div className="full"><Field label="Country"><select className="input" value={addr.country} onChange={set('country')} autoComplete="country">{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field></div>
              <div className="full"><TextInput label="Address" autoComplete="address-line1" value={addr.line1} onChange={set('line1')} error={errors.line1} /></div>
              <div className="full"><TextInput label="Apartment, suite (optional)" autoComplete="address-line2" value={addr.line2 ?? ''} onChange={set('line2')} /></div>
              <TextInput label="City" autoComplete="address-level2" value={addr.city} onChange={set('city')} error={errors.city} />
              <TextInput label="State / region" autoComplete="address-level1" value={addr.region} onChange={set('region')} />
              <TextInput label="Postal code" autoComplete="postal-code" value={addr.postalCode} onChange={set('postalCode')} error={errors.postalCode} />
              <TextInput label="Phone (optional)" type="tel" autoComplete="tel" value={addr.phone ?? ''} onChange={set('phone')} />
            </div>
          </section>
          <section className="stack gap-16">
            <h2 className="h3">Delivery method</h2>
            {methods.loading ? <div className="skeleton" style={{ height: 120 }} /> : methods.error ? <ErrorState message={methods.error} onRetry={methods.reload} /> : (
              <div className="stack gap-8" role="radiogroup">
                {methods.data!.map((m) => (
                  <label key={m.id} className={`radio-card ${m.id === methodId ? 'active' : ''}`}>
                    <span className="row"><input type="radio" name="method" checked={m.id === methodId} onChange={() => setMethodId(m.id)} /><span><strong style={{ fontWeight: 400 }}>{m.name}</strong><br /><span className="muted" style={{ fontSize: 12 }}>{m.estimatedDays} · {m.description}</span></span></span>
                    <span>{formatMoney(m.price)}</span>
                  </label>
                ))}
                {errors.method && <span className="field__err">{errors.method}</span>}
              </div>
            )}
          </section>
          <section className="stack gap-16">
            <h2 className="h3">Payment</h2>
            <p className="muted">After you place your order you will be taken to our secure payment provider to complete payment. Your order is only confirmed once payment is verified by our server.</p>
          </section>
        </div>
        <aside className="summary stack gap-24">
          <h2 className="h3">Your order</h2>
          {cart.items.map((i) => (
            <div key={i.id} className="row gap-16"><img src={i.image.url} alt={i.image.alt} style={{ width: 64, aspectRatio: '3/4', objectFit: 'cover' }} /><div style={{ flex: 1 }}><div className="card__name">{i.name}</div><div className="muted" style={{ fontSize: 12 }}>{i.color} · {i.size} · Qty {i.quantity}</div></div><div className="price">{formatMoney({ amount: i.unitPrice.amount * i.quantity, currency: 'USD' })}</div></div>
          ))}
          <OrderSummary />
          <button className="btn btn--block" type="submit" disabled={busy}>{busy ? <Spinner /> : 'Place order & continue to payment'}</button>
          <Link to="/cart" className="textbtn center">Return to bag</Link>
        </aside>
      </form>
    </div>
  );
}

/** Return target after the payment provider redirects back. Reads TRUTH from the backend. */
export function CheckoutStatus() {
  const { orderId = '' } = useParams();
  const nav = useNavigate();
  const { data, loading, error, reload } = useAsync(async () => {
    const [status, order] = await Promise.all([services.payments.getStatus(orderId), services.orders.getMine(orderId)]);
    return { status, order };
  }, [orderId]);
  const { refresh } = useCart();
  useEffect(() => { if (data?.status.paymentStatus === 'paid') void refresh(); }, [data, refresh]);

  if (loading) return <div className="page container section center"><Spinner /></div>;
  if (error || !data) return <div className="page container"><ErrorState message={error ?? 'Order not found'} onRetry={reload} /></div>;
  const paid = data.status.paymentStatus === 'paid';
  const failed = data.status.paymentStatus === 'failed';
  return (
    <div className="page container section--tight" style={{ maxWidth: 760, marginInline: 'auto' }}>
      <p className="eyebrow muted">Order {data.order.number} · {formatDate(data.order.placedAt)}</p>
      <h1 className="h1 mt-8">{paid ? 'Thank you.' : failed ? 'Payment failed' : 'Awaiting payment'}</h1>
      <p className="lead mt-24 muted">{paid ? 'Your payment has been confirmed. A receipt has been sent to your email.' : failed ? 'The payment was not completed. You have not been charged.' : 'We have not yet received confirmation of your payment. This page will update when it arrives.'}</p>
      <div className="row gap-16 mt-48" style={{ flexWrap: 'wrap' }}>
        {!paid && <button className="btn" onClick={reload}>Check again</button>}
        <button className="btn btn--ghost" onClick={() => nav('/account/orders')}>View my orders</button>
      </div>
    </div>
  );
}
