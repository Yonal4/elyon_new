import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useCart } from '@/context/CartContext';
import { EmptyState } from '@/components/ui/Common';
import { formatMoney } from '@/utils/format';

export function OrderSummary({ showDiscount = true }: { showDiscount?: boolean }) {
  const { cart, applyDiscount, removeDiscount, busy } = useCart();
  const [code, setCode] = useState('');
  if (!cart) return null;
  const submit = async (e: FormEvent) => { e.preventDefault(); if (code.trim() && (await applyDiscount(code))) setCode(''); };
  return (
    <div>
      {showDiscount && (
        cart.discountCode ? (
          <div className="row between" style={{ marginBottom: 16 }}><span className="eyebrow">Code {cart.discountCode}</span><button className="textbtn" onClick={removeDiscount}>Remove</button></div>
        ) : (
          <form onSubmit={submit} className="row gap-8" style={{ marginBottom: 20 }}>
            <input className="input" placeholder="Discount code" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Discount code" />
            <button className="btn btn--ghost" type="submit" disabled={busy || !code.trim()} style={{ padding: '0 22px' }}>Apply</button>
          </form>
        )
      )}
      <div className="sum-row"><span>Subtotal</span><span>{formatMoney(cart.subtotal)}</span></div>
      {cart.discount.amount > 0 && <div className="sum-row"><span>Discount</span><span>−{formatMoney(cart.discount)}</span></div>}
      <div className="sum-row"><span>Shipping</span><span>{cart.shipping.amount === 0 ? 'Complimentary' : formatMoney(cart.shipping)}</span></div>
      <div className="sum-row"><span>Estimated tax</span><span>{formatMoney(cart.tax)}</span></div>
      <div className="sum-row sum-row--total"><span>Total</span><span>{formatMoney(cart.total)}</span></div>
    </div>
  );
}

export default function CartPage() {
  const { cart, update, remove, busy } = useCart();
  if (!cart) return <div className="page container section"><div className="skeleton" style={{ height: 300 }} /></div>;
  if (cart.items.length === 0) return <div className="page container"><EmptyState title="Your bag is empty" text="Discover the new season." to="/shop" cta="Continue shopping" /></div>;
  return (
    <div className="page">
      <div className="shop-head"><h1 className="h1">Your bag</h1></div>
      <div className="container two-col" style={{ paddingBottom: 120 }}>
        <div>
          {cart.items.map((i) => (
            <div className="line" key={i.id} style={{ gridTemplateColumns: '120px 1fr auto' }}>
              <Link to={`/product/${i.slug}`}><img className="line__img" style={{ width: 120 }} src={i.image.url} alt={i.image.alt} /></Link>
              <div className="stack gap-8">
                <Link to={`/product/${i.slug}`} className="card__name">{i.name}</Link>
                <span className="muted" style={{ fontSize: 12 }}>{i.color} · {i.size}</span>
                <span className="price">{formatMoney(i.unitPrice)}</span>
                <div className="row gap-16 mt-8">
                  <div className="qty"><button onClick={() => update(i.id, i.quantity - 1)} aria-label="Decrease quantity" disabled={busy}>−</button><span>{i.quantity}</span><button onClick={() => update(i.id, i.quantity + 1)} aria-label="Increase quantity" disabled={busy || i.quantity >= i.maxQuantity}>+</button></div>
                  <button className="textbtn" onClick={() => remove(i.id)}>Remove</button>
                </div>
              </div>
              <div className="price">{formatMoney({ amount: i.unitPrice.amount * i.quantity, currency: 'USD' })}</div>
            </div>
          ))}
          <Link to="/shop" className="link mt-32">Continue shopping</Link>
        </div>
        <aside className="summary stack gap-16">
          <h2 className="h3">Order summary</h2>
          <OrderSummary />
          <Link to="/checkout" className="btn btn--block mt-16">Proceed to checkout</Link>
        </aside>
      </div>
    </div>
  );
}
