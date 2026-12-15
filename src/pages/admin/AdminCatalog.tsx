import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { services, isMockMode } from '@/services';
import { seedInitialStoreCatalog } from '@/services/firebase';
import { useAsync } from '@/hooks/useAsync';
import { useToast } from '@/context/ToastContext';
import { ErrorState, Field, Spinner, StatusPill, TextArea, TextInput } from '@/components/ui/Common';
import { Modal, PageHead, Table } from '@/components/admin/AdminKit';
import { formatDate, formatMoney } from '@/utils/format';
import type { Order, OrderStatus, Product, ProductStatus } from '@/types/models';

/* ---------------- Overview ---------------- */
export function AdminOverview() {
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
  const a = useAsync(() => services.analytics.summary({ from, to }), []);
  const o = useAsync(() => services.orders.listAll({ pageSize: 6 }), []);
  const inv = useAsync(() => services.inventory.list({ lowStockOnly: true }), []);
  if (a.error) return <ErrorState message={a.error} onRetry={a.reload} />;
  return (
    <>
      <PageHead title="Overview" sub="Last 30 days" />
      <div className="kpis">
        <div className="kpi"><div className="kpi__label">Revenue</div><div className="kpi__value">{a.data ? formatMoney(a.data.revenue, { compact: true }) : '—'}</div></div>
        <div className="kpi"><div className="kpi__label">Paid orders</div><div className="kpi__value">{a.data?.orders ?? '—'}</div></div>
        <div className="kpi"><div className="kpi__label">Avg. order value</div><div className="kpi__value">{a.data ? formatMoney(a.data.averageOrderValue, { compact: true }) : '—'}</div></div>
        <div className="kpi"><div className="kpi__label">Customers</div><div className="kpi__value">{a.data?.newCustomers ?? '—'}</div></div>
      </div>
      <div className="cols-2">
        <div className="panel"><div className="row between"><h3>Recent orders</h3><Link to="/admin/orders" className="link">All orders</Link></div>
          {o.data && (<Table head={['Order', 'Customer', 'Status', 'Total']} empty={o.data.items.length === 0}>{o.data.items.map((x) => <tr key={x.id}><td>{x.number}</td><td>{x.email}</td><td><StatusPill value={x.status} /></td><td className="num">{formatMoney(x.total)}</td></tr>)}</Table>)}
        </div>
        <div className="panel"><div className="row between"><h3>Low stock</h3><Link to="/admin/inventory" className="link">Inventory</Link></div>
          {inv.data?.slice(0, 8).map((r) => <div key={r.variantId} className="row between" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}><span>{r.productName} <span className="muted">{r.color} / {r.size}</span></span><span className="low">{r.stock}</span></div>)}
          {inv.data?.length === 0 && <p className="muted">All stock levels healthy.</p>}
        </div>
      </div>
    </>
  );
}

/* ---------------- Products ---------------- */
interface PForm { name: string; subtitle: string; category: string; price: string; description: string; status: ProductStatus; limitedEdition: boolean; editionSize: string; imageUrl: string; sizes: string; color: string; stock: string }
const emptyForm: PForm = { name: '', subtitle: '', category: 'Outerwear', price: '', description: '', status: 'draft', limitedEdition: false, editionSize: '', imageUrl: '', sizes: 'XS,S,M,L,XL', color: 'Black', stock: '10' };

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

function ProductModal({ product, onClose, onSaved }: { product: Product | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<PForm>(product ? { ...emptyForm, name: product.name, subtitle: product.subtitle, category: product.category, price: String(product.price.amount / 100), description: product.description, status: product.status, limitedEdition: product.limitedEdition, editionSize: String(product.editionSize ?? ''), imageUrl: product.images[0]?.url.startsWith('data:') ? '' : product.images[0]?.url ?? '' } : emptyForm);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState('');
  const [sessionUploads, setSessionUploads] = useState<import('@/types/models').MediaAsset[]>([]);
  const s = (k: keyof PForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value }));

  const cleanupAbandoned = (keepUrl?: string) => {
    for (const asset of sessionUploads) {
      if (keepUrl && asset.url === keepUrl) continue;
      void services.media.remove(asset).catch(() => {});
    }
  };

  const handleClose = () => {
    cleanupAbandoned();
    onClose();
  };

  const uploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setUploading(true);
    setErr('');
    try {
      const prevSessionAsset = sessionUploads.find((a) => a.url === f.imageUrl);
      const asset = await services.media.upload(file, {
        folder: 'products',
        variant: 'general',
        replaceKey: prevSessionAsset?.storageKey || prevSessionAsset?.storagePath,
      });
      setSessionUploads((prev) => [...prev.filter((x) => x.id !== prevSessionAsset?.id), asset]);
      if (prevSessionAsset) {
        void services.media.remove(prevSessionAsset).catch(() => {});
      }
      setF((x) => ({ ...x, imageUrl: asset.url }));
      toast.success('Image uploaded');
    } catch (upErr) {
      setErr(upErr instanceof Error ? upErr.message : 'Unable to upload image.');
    } finally {
      input.value = '';
      setUploading(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    const price = Math.round(parseFloat(f.price) * 100);
    if (!f.name.trim() || !Number.isFinite(price) || price <= 0) { setErr('A name and a valid price are required.'); return; }
    setBusy(true);
    try {
      if (product) {
        await services.products.update(product.id, {
          name: f.name, subtitle: f.subtitle, category: f.category, description: f.description, status: f.status, price: { amount: price, currency: 'USD' },
          limitedEdition: f.limitedEdition, editionSize: f.limitedEdition ? Number(f.editionSize) || undefined : undefined,
          ...(f.imageUrl ? { images: [{ url: f.imageUrl, alt: f.name }, ...product.images.slice(1)] } : {}),
        });
      } else {
        const sizes = f.sizes.split(',').map((x) => x.trim()).filter(Boolean);
        const slug = slugify(f.name);
        await services.products.create({
          slug, name: f.name, subtitle: f.subtitle, description: f.description, details: [], materials: '', care: '', category: f.category,
          price: { amount: price, currency: 'USD' }, collectionIds: [], tags: [], status: f.status, limitedEdition: f.limitedEdition, editionSize: f.limitedEdition ? Number(f.editionSize) || undefined : undefined, isNew: true,
          images: f.imageUrl ? [{ url: f.imageUrl, alt: f.name }] : [],
          variants: sizes.map((size) => ({ id: `${slug}-${f.color}-${size}`, sku: `${slug}-${f.color}-${size}`.toUpperCase(), size, color: f.color, stock: Number(f.stock) || 0 })),
        });
      }
      cleanupAbandoned(f.imageUrl);
      toast.success(product ? 'Product updated' : 'Product created');
      onSaved(); onClose();
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Unable to save.'); }
    finally { setBusy(false); }
  };

  return (
    <Modal title={product ? 'Edit product' : 'New product'} onClose={handleClose}>
      <form onSubmit={submit} className="stack gap-16">
        {err && <div className="notice notice--err" role="alert">{err}</div>}
        <div className="form-grid">
          <div className="full"><TextInput label="Name" value={f.name} onChange={s('name')} /></div>
          <div className="full"><TextInput label="Subtitle" value={f.subtitle} onChange={s('subtitle')} /></div>
          <TextInput label="Category" value={f.category} onChange={s('category')} />
          <TextInput label="Price (USD)" type="number" min="0" step="0.01" value={f.price} onChange={s('price')} />
          <Field label="Status"><select className="input" value={f.status} onChange={s('status')}><option value="draft">Draft</option><option value="active">Active</option><option value="archived">Archived</option></select></Field>
          <TextInput label="Primary image URL" value={f.imageUrl} onChange={s('imageUrl')} placeholder="https://…" />
          {!isMockMode && <div className="full"><Field label={uploading ? 'Uploading image…' : 'Or upload image'}><input className="input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={uploadImage} disabled={uploading} /></Field></div>}
          {!product && <><TextInput label="Sizes (comma separated)" value={f.sizes} onChange={s('sizes')} /><TextInput label="Colour" value={f.color} onChange={s('color')} /><TextInput label="Initial stock per size" type="number" min="0" value={f.stock} onChange={s('stock')} /></>}
          <div className="full"><TextArea label="Description" value={f.description} onChange={s('description')} style={{ minHeight: 100 }} /></div>
          <label className="check full"><input type="checkbox" checked={f.limitedEdition} onChange={s('limitedEdition')} />Limited edition</label>
          {f.limitedEdition && <TextInput label="Edition size" type="number" min="1" value={f.editionSize} onChange={s('editionSize')} />}
        </div>
        <div className="row gap-16"><button className="btn" disabled={busy || uploading}>{busy ? <Spinner /> : 'Save'}</button><button type="button" className="btn btn--ghost" onClick={handleClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

export function AdminProducts() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ProductStatus | ''>('');
  const [edit, setEdit] = useState<Product | null | 'new'>(null);
  const [seeding, setSeeding] = useState(false);
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(async () => {
    const statuses: ProductStatus[] = status ? [status] : ['active', 'draft', 'archived'];
    const res = await Promise.all(statuses.map((st) => services.products.list({ q, status: st, pageSize: 200 })));
    return res.flatMap((r) => r.items);
  }, [q, status]);

  const del = async (p: Product) => {
    if (!window.confirm(`Delete “${p.name}”? This cannot be undone.`)) return;
    try { await services.products.remove(p.id); toast.success('Product deleted'); reload(); } catch (e) { toast.error(e instanceof Error ? e.message : 'Unable to delete'); }
  };

  const bootstrap = async () => {
    setSeeding(true);
    try {
      const res = await seedInitialStoreCatalog();
      if (res.seeded) toast.success('Initial catalogue populated');
      reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Unable to initialize catalogue');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <>
      <PageHead
        title="Products"
        sub={`${data?.length ?? 0} items`}
        actions={
          <>
            {!isMockMode && !loading && !error && data && data.length === 0 && !q && !status && (
              <button className="btn btn--ghost btn--sm" disabled={seeding} onClick={bootstrap}>
                {seeding ? <Spinner /> : 'Initialize catalog'}
              </button>
            )}
            <button className="btn btn--sm" onClick={() => setEdit('new')}>New product</button>
          </>
        }
      />
      <div className="bar">
        <input className="input" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search products" />
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value as ProductStatus | '')}><option value="">All statuses</option><option value="active">Active</option><option value="draft">Draft</option><option value="archived">Archived</option></select>
      </div>
      {error ? <ErrorState message={error} onRetry={reload} /> : loading ? <div className="skeleton" style={{ height: 300 }} /> : (
        <Table head={['', 'Product', 'Status', 'Category', 'Stock', 'Price', '']} empty={data!.length === 0}>
          {data!.map((p) => (
            <tr key={p.id}>
              <td style={{ width: 60 }}>{p.images[0] && <img className="thumb" src={p.images[0].url} alt="" />}</td>
              <td><div>{p.name}</div><div className="muted" style={{ fontSize: 12 }}>{p.limitedEdition ? `Limited · ${p.editionSize ?? ''}` : p.subtitle}</div></td>
              <td><StatusPill value={p.status} /></td><td>{p.category}</td>
              <td className={p.variants.reduce((s, v) => s + v.stock, 0) < 10 ? 'low' : ''}>{p.variants.reduce((s, v) => s + v.stock, 0)}</td>
              <td className="num">{formatMoney(p.price)}</td>
              <td className="num"><button className="textbtn" onClick={() => setEdit(p)}>Edit</button>{' '}<button className="textbtn" onClick={() => del(p)}>Delete</button></td>
            </tr>
          ))}
        </Table>
      )}
      {edit && <ProductModal product={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  );
}

/* ---------------- Orders ---------------- */
const STATUSES: OrderStatus[] = ['pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'];

function OrderModal({ order, onClose, onSaved }: { order: Order; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<OrderStatus>(order.status);
  const [tracking, setTracking] = useState(order.trackingNumber ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await services.orders.updateStatus(order.id, status, tracking || undefined); toast.success('Order updated'); onSaved(); onClose(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Unable to update'); } finally { setBusy(false); }
  };
  return (
    <Modal title={order.number} onClose={onClose}>
      <div className="stack gap-16">
        <div className="row gap-8"><StatusPill value={order.status} /><StatusPill value={order.paymentStatus} /><span className="muted">{formatDate(order.placedAt)}</span></div>
        <p>{order.email}<br /><span className="muted">{order.shippingAddress.line1}, {order.shippingAddress.city} {order.shippingAddress.postalCode}, {order.shippingAddress.country}</span></p>
        {order.lines.map((l, i) => <div key={i} className="row between"><span>{l.name} <span className="muted">{l.color}/{l.size} × {l.quantity}</span></span><span>{formatMoney({ amount: l.unitPrice.amount * l.quantity, currency: 'USD' })}</span></div>)}
        <div className="sum-row sum-row--total"><span>Total</span><span>{formatMoney(order.total)}</span></div>
        <div className="form-grid">
          <Field label="Fulfilment status"><select className="input" value={status} onChange={(e) => setStatus(e.target.value as OrderStatus)}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <TextInput label="Tracking number" value={tracking} onChange={(e) => setTracking(e.target.value)} />
        </div>
        {order.paymentStatus !== 'paid' && status !== 'pending' && status !== 'cancelled' && <div className="notice notice--info">This order is not paid. The backend should reject fulfilment of unpaid orders.</div>}
        <div className="row gap-16"><button className="btn" onClick={save} disabled={busy}>{busy ? <Spinner /> : 'Save changes'}</button></div>
      </div>
    </Modal>
  );
}

export function AdminOrders() {
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Order | null>(null);
  const { data, loading, error, reload } = useAsync(() => services.orders.listAll({ status: status || undefined, q, pageSize: 100 }), [status, q]);
  return (
    <>
      <PageHead title="Orders" sub={`${data?.total ?? 0} orders`} />
      <div className="bar">
        <input className="input" placeholder="Search order or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search orders" />
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value as OrderStatus | '')}><option value="">All statuses</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
      </div>
      {error ? <ErrorState message={error} onRetry={reload} /> : loading ? <div className="skeleton" style={{ height: 300 }} /> : (
        <Table head={['Order', 'Date', 'Customer', 'Payment', 'Status', 'Total', '']} empty={data!.items.length === 0}>
          {data!.items.map((o) => <tr key={o.id}><td>{o.number}</td><td>{formatDate(o.placedAt, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>{o.email}</td><td><StatusPill value={o.paymentStatus} /></td><td><StatusPill value={o.status} /></td><td className="num">{formatMoney(o.total)}</td><td className="num"><button className="textbtn" onClick={() => setOpen(o)}>Manage</button></td></tr>)}
        </Table>
      )}
      {open && <OrderModal order={open} onClose={() => setOpen(null)} onSaved={reload} />}
    </>
  );
}
