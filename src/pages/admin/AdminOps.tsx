import { useEffect, useState, type FormEvent } from 'react';
import { services, isMockMode } from '@/services';
import { useAsync } from '@/hooks/useAsync';
import { useToast } from '@/context/ToastContext';
import { ErrorState, Field, Spinner, StatusPill, TextArea, TextInput } from '@/components/ui/Common';
import { Modal, PageHead, Table } from '@/components/admin/AdminKit';
import { formatDate, formatMoney } from '@/utils/format';
import type { Collection, Discount, InventoryItem, StoreSettings } from '@/types/models';

/* ---------------- Inventory ---------------- */
function StockCell({ row, onSaved }: { row: InventoryItem; onSaved: () => void }) {
  const [v, setV] = useState(String(row.stock));
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => setV(String(row.stock)), [row.stock]);
  const dirty = Number(v) !== row.stock;
  const save = async () => {
    setBusy(true);
    try { await services.inventory.adjust(row.variantId, Math.max(0, Math.floor(Number(v) || 0))); toast.success(`${row.sku} updated`); onSaved(); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Unable to update'); } finally { setBusy(false); }
  };
  return (
    <div className="row gap-8"><input className="input" type="number" min="0" value={v} onChange={(e) => setV(e.target.value)} style={{ width: 84, height: 36 }} aria-label={`Stock for ${row.sku}`} />{dirty && <button className="btn btn--sm" onClick={save} disabled={busy}>{busy ? <Spinner /> : 'Save'}</button>}</div>
  );
}

export function AdminInventory() {
  const [q, setQ] = useState('');
  const [low, setLow] = useState(false);
  const { data, loading, error, reload } = useAsync(() => services.inventory.list({ q, lowStockOnly: low }), [q, low]);
  return (
    <>
      <PageHead title="Inventory" sub={`${data?.length ?? 0} variants`} />
      <div className="bar"><input className="input" placeholder="Search product or SKU" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search inventory" /><label className="check"><input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} />Low stock only</label></div>
      {error ? <ErrorState message={error} onRetry={reload} /> : loading ? <div className="skeleton" style={{ height: 300 }} /> : (
        <Table head={['Product', 'SKU', 'Colour', 'Size', 'Status', 'On hand']} empty={data!.length === 0}>
          {data!.map((r) => <tr key={r.variantId}><td>{r.productName}</td><td className="muted">{r.sku}</td><td>{r.color}</td><td>{r.size}</td><td>{r.stock === 0 ? <StatusPill value="cancelled" /> : r.stock <= r.lowStockThreshold ? <span className="status status--warn">Low</span> : <span className="status status--ok">In stock</span>}</td><td><StockCell row={r} onSaved={reload} /></td></tr>)}
        </Table>
      )}
    </>
  );
}

/* ---------------- Customers ---------------- */
export function AdminCustomers() {
  const [q, setQ] = useState('');
  const { data, loading, error, reload } = useAsync(() => services.customers.list({ q, pageSize: 100 }), [q]);
  return (
    <>
      <PageHead title="Customers" sub={`${data?.total ?? 0} customers`} />
      <div className="bar"><input className="input" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" /></div>
      {error ? <ErrorState message={error} onRetry={reload} /> : loading ? <div className="skeleton" style={{ height: 300 }} /> : (
        <Table head={['Customer', 'Email', 'Joined', 'Marketing', 'Orders', 'Total spent']} empty={data!.items.length === 0}>
          {data!.items.map((c) => <tr key={c.id}><td>{c.firstName} {c.lastName}</td><td>{c.email}</td><td>{formatDate(c.createdAt, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>{c.marketingOptIn ? 'Subscribed' : '—'}</td><td className="num">{c.ordersCount}</td><td className="num">{formatMoney(c.totalSpent)}</td></tr>)}
        </Table>
      )}
    </>
  );
}

/* ---------------- Collections ---------------- */
function CollectionModal({ item, onClose, onSaved }: { item: Collection | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: item?.name ?? '',
    slug: item?.slug ?? '',
    season: item?.season ?? '',
    description: item?.description ?? '',
    image: item && !item.heroImage.url.startsWith('data:') ? item.heroImage.url : '',
    mobileImage: item?.mobileHeroImage && !item.mobileHeroImage.url.startsWith('data:') ? item.mobileHeroImage.url : '',
    status: item?.status ?? 'draft',
    featured: item?.featured ?? false,
  });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<'desktop' | 'mobile' | null>(null);
  const [sessionUploads, setSessionUploads] = useState<import('@/types/models').MediaAsset[]>([]);

  const cleanupAbandoned = (keepUrls: Set<string>) => {
    for (const asset of sessionUploads) {
      if (keepUrls.has(asset.url)) continue;
      void services.media.remove(asset).catch(() => {});
    }
  };

  const handleClose = () => {
    cleanupAbandoned(new Set());
    onClose();
  };

  const uploadImage = async (target: 'desktop' | 'mobile', e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setUploading(target);
    try {
      const activeUrl = target === 'desktop' ? f.image : f.mobileImage;
      const prevSessionAsset = sessionUploads.find((a) => a.url === activeUrl);
      const asset = await services.media.upload(file, {
        folder: 'collections',
        variant: target,
        replaceKey: prevSessionAsset?.storageKey || prevSessionAsset?.storagePath,
      });
      setSessionUploads((prev) => [...prev.filter((x) => x.id !== prevSessionAsset?.id), asset]);
      if (prevSessionAsset) {
        void services.media.remove(prevSessionAsset).catch(() => {});
      }
      setF((x) => (target === 'desktop' ? { ...x, image: asset.url } : { ...x, mobileImage: asset.url }));
      toast.success(target === 'desktop' ? 'Desktop banner uploaded' : 'Mobile banner uploaded');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to upload image');
    } finally {
      input.value = '';
      setUploading(null);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { toast.error('Name is required'); return; }
    setBusy(true);
    try {
      const slug = f.slug || f.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      const mobileHeroImage = f.mobileImage.trim() ? { url: f.mobileImage.trim(), alt: f.name } : undefined;
      if (item) {
        await services.products.updateCollection(item.id, {
          name: f.name,
          slug,
          season: f.season,
          description: f.description,
          status: f.status,
          featured: f.featured,
          ...(f.image ? { heroImage: { url: f.image, alt: f.name } } : {}),
          mobileHeroImage,
        });
      } else {
        await services.products.createCollection({
          name: f.name,
          slug,
          season: f.season,
          description: f.description,
          status: f.status,
          featured: f.featured,
          heroImage: { url: f.image, alt: f.name },
          mobileHeroImage,
        });
      }
      cleanupAbandoned(new Set([f.image, f.mobileImage].filter(Boolean)));
      toast.success('Collection saved'); onSaved(); onClose();
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Unable to save'); } finally { setBusy(false); }
  };
  return (
    <Modal title={item ? 'Edit collection' : 'New collection'} onClose={handleClose}>
      <form onSubmit={submit} className="stack gap-16">
        <div className="form-grid">
          <TextInput label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <TextInput label="Slug" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} placeholder="auto-generated" />
          <TextInput label="Season" value={f.season} onChange={(e) => setF({ ...f, season: e.target.value })} />
          <Field label="Status"><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Collection['status'] })}><option value="draft">Draft</option><option value="published">Published</option></select></Field>
          <div className="full"><TextInput label="Desktop banner URL" value={f.image} onChange={(e) => setF({ ...f, image: e.target.value })} placeholder="https://…" /></div>
          {!isMockMode && <div className="full"><Field label={uploading === 'desktop' ? 'Uploading desktop banner…' : 'Upload desktop banner'}><input className="input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={(e) => uploadImage('desktop', e)} disabled={uploading !== null} /></Field></div>}
          <div className="full"><TextInput label="Mobile banner URL (optional)" value={f.mobileImage} onChange={(e) => setF({ ...f, mobileImage: e.target.value })} placeholder="https://…" /></div>
          {!isMockMode && <div className="full"><Field label={uploading === 'mobile' ? 'Uploading mobile banner…' : 'Upload mobile banner'}><input className="input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={(e) => uploadImage('mobile', e)} disabled={uploading !== null} /></Field></div>}
          <div className="full"><TextArea label="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} style={{ minHeight: 100 }} /></div>
          <label className="check full"><input type="checkbox" checked={f.featured} onChange={(e) => setF({ ...f, featured: e.target.checked })} />Feature on homepage</label>
        </div>
        <div className="row gap-16"><button className="btn" disabled={busy || uploading !== null}>{busy ? <Spinner /> : 'Save'}</button><button type="button" className="btn btn--ghost" onClick={handleClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

export function AdminCollections() {
  const { data, loading, error, reload } = useAsync(() => services.products.listCollections(), []);
  const [edit, setEdit] = useState<Collection | null | 'new'>(null);
  const toast = useToast();
  const del = async (c: Collection) => {
    if (!window.confirm(`Delete collection “${c.name}”?`)) return;
    try { await services.products.removeCollection(c.id); toast.success('Collection deleted'); reload(); } catch (e) { toast.error(e instanceof Error ? e.message : 'Unable to delete'); }
  };
  return (
    <>
      <PageHead title="Collections" actions={<button className="btn btn--sm" onClick={() => setEdit('new')}>New collection</button>} />
      {error ? <ErrorState message={error} onRetry={reload} /> : loading ? <div className="skeleton" style={{ height: 240 }} /> : (
        <Table head={['', 'Collection', 'Season', 'Products', 'Status', 'Featured', '']} empty={data!.length === 0}>
          {data!.map((c) => <tr key={c.id}><td style={{ width: 70 }}>{c.heroImage.url && <img className="thumb" style={{ width: 54, aspectRatio: '4/3' }} src={c.heroImage.url} alt="" />}</td><td>{c.name}<div className="muted" style={{ fontSize: 12 }}>/{c.slug}</div></td><td>{c.season}</td><td className="num">{c.productCount}</td><td><StatusPill value={c.status} /></td><td>{c.featured ? 'Yes' : '—'}</td><td className="num"><button className="textbtn" onClick={() => setEdit(c)}>Edit</button>{' '}<button className="textbtn" onClick={() => del(c)}>Delete</button></td></tr>)}
        </Table>
      )}
      {edit && <CollectionModal item={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  );
}

/* ---------------- Discounts ---------------- */
function DiscountModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ code: '', type: 'percentage' as Discount['type'], value: '10', min: '', limit: '', ends: '' });
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^[A-Za-z0-9_-]{3,24}$/.test(f.code)) { toast.error('Code must be 3–24 letters, numbers, - or _'); return; }
    const value = f.type === 'fixed' ? Math.round(parseFloat(f.value) * 100) : parseFloat(f.value);
    if (f.type !== 'free_shipping' && (!Number.isFinite(value) || value <= 0 || (f.type === 'percentage' && value > 100))) { toast.error('Enter a valid value'); return; }
    setBusy(true);
    try {
      await services.discounts.create({ code: f.code.toUpperCase(), type: f.type, value: f.type === 'free_shipping' ? 0 : value, minSubtotal: f.min ? { amount: Math.round(parseFloat(f.min) * 100), currency: 'USD' } : undefined, usageLimit: f.limit ? Number(f.limit) : undefined, startsAt: new Date().toISOString(), endsAt: f.ends ? new Date(f.ends).toISOString() : undefined, active: true });
      toast.success('Discount created'); onSaved(); onClose();
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Unable to create'); } finally { setBusy(false); }
  };
  return (
    <Modal title="New discount" onClose={onClose}>
      <form onSubmit={submit} className="stack gap-16"><div className="form-grid">
        <TextInput label="Code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
        <Field label="Type"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as Discount['type'] })}><option value="percentage">Percentage</option><option value="fixed">Fixed amount (USD)</option><option value="free_shipping">Free shipping</option></select></Field>
        {f.type !== 'free_shipping' && <TextInput label={f.type === 'percentage' ? 'Percent off' : 'Amount off (USD)'} type="number" min="0" step="0.01" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />}
        <TextInput label="Minimum subtotal (USD)" type="number" min="0" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} />
        <TextInput label="Usage limit" type="number" min="1" value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.value })} />
        <TextInput label="Ends on" type="date" value={f.ends} onChange={(e) => setF({ ...f, ends: e.target.value })} />
      </div><div className="row gap-16"><button className="btn" disabled={busy}>{busy ? <Spinner /> : 'Create'}</button><button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button></div></form>
    </Modal>
  );
}

export function AdminDiscounts() {
  const { data, loading, error, reload } = useAsync(() => services.discounts.list(), []);
  const [creating, setCreating] = useState(false);
  const toast = useToast();
  const toggle = async (d: Discount) => { try { await services.discounts.update(d.id, { active: !d.active }); reload(); } catch (e) { toast.error(e instanceof Error ? e.message : 'Unable to update'); } };
  const del = async (d: Discount) => { if (!window.confirm(`Delete ${d.code}?`)) return; try { await services.discounts.remove(d.id); reload(); } catch (e) { toast.error(e instanceof Error ? e.message : 'Unable to delete'); } };
  const desc = (d: Discount) => (d.type === 'percentage' ? `${d.value}% off` : d.type === 'fixed' ? `${formatMoney({ amount: d.value, currency: 'USD' })} off` : 'Free shipping');
  return (
    <>
      <PageHead title="Discounts" actions={<button className="btn btn--sm" onClick={() => setCreating(true)}>New discount</button>} />
      {error ? <ErrorState message={error} onRetry={reload} /> : loading ? <div className="skeleton" style={{ height: 240 }} /> : (
        <Table head={['Code', 'Offer', 'Minimum', 'Used', 'Ends', 'Active', '']} empty={data!.length === 0}>
          {data!.map((d) => <tr key={d.id}><td>{d.code}</td><td>{desc(d)}</td><td>{d.minSubtotal ? formatMoney(d.minSubtotal) : '—'}</td><td className="num">{d.usageCount}{d.usageLimit ? ` / ${d.usageLimit}` : ''}</td><td>{d.endsAt ? formatDate(d.endsAt, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td><td><label className="switch"><input type="checkbox" checked={d.active} onChange={() => toggle(d)} aria-label={`Toggle ${d.code}`} />{d.active ? 'On' : 'Off'}</label></td><td className="num"><button className="textbtn" onClick={() => del(d)}>Delete</button></td></tr>)}
        </Table>
      )}
      {creating && <DiscountModal onClose={() => setCreating(false)} onSaved={reload} />}
    </>
  );
}

/* ---------------- Analytics ---------------- */
export function AdminAnalytics() {
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
  const { data, loading, error, reload } = useAsync(() => services.analytics.summary({ from, to }), []);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <div className="skeleton" style={{ height: 360 }} />;
  const max = Math.max(1, ...data.revenueSeries.map((d) => d.revenue));
  const topMax = Math.max(1, ...data.topProducts.map((p) => p.revenue.amount));
  return (
    <>
      <PageHead title="Analytics" sub={`${data.range.from} → ${data.range.to}`} />
      <div className="kpis">
        <div className="kpi"><div className="kpi__label">Revenue</div><div className="kpi__value">{formatMoney(data.revenue, { compact: true })}</div></div>
        <div className="kpi"><div className="kpi__label">Orders</div><div className="kpi__value">{data.orders}</div></div>
        <div className="kpi"><div className="kpi__label">AOV</div><div className="kpi__value">{formatMoney(data.averageOrderValue, { compact: true })}</div></div>
        <div className="kpi"><div className="kpi__label">Conversion</div><div className="kpi__value">{data.conversionRate ? `${(data.conversionRate * 100).toFixed(1)}%` : '—'}</div></div>
      </div>
      <div className="cols-2">
        <div className="panel"><h3>Daily revenue</h3>
          <div className="sparkbars" role="img" aria-label="Daily revenue bar chart">{data.revenueSeries.map((d) => <i key={d.date} style={{ height: `${(d.revenue / max) * 100}%` }} title={`${d.date}: ${formatMoney({ amount: d.revenue, currency: 'USD' })}`} />)}</div>
          <div className="row between muted mt-8" style={{ fontSize: 11 }}><span>{data.revenueSeries[0]?.date}</span><span>{data.revenueSeries[data.revenueSeries.length - 1]?.date}</span></div>
        </div>
        <div className="panel"><h3>Top products</h3>
          {data.topProducts.length === 0 && <p className="muted">No sales in this range.</p>}
          {data.topProducts.map((p) => <div key={p.productId} style={{ marginBottom: 16 }}><div className="row between"><span>{p.name}</span><span>{formatMoney(p.revenue)}</span></div><div className="hbar"><span style={{ width: `${(p.revenue.amount / topMax) * 100}%` }} /></div><span className="muted" style={{ fontSize: 11 }}>{p.units} units</span></div>)}
        </div>
      </div>
      {data.channels.length === 0 && <p className="muted mt-24" style={{ fontSize: 12 }}>Traffic, conversion and channel metrics require backend analytics instrumentation (see docs/API_REQUIREMENTS.md).</p>}
    </>
  );
}

/* ---------------- Settings ---------------- */
export function AdminSettings() {
  const { data, loading, error, reload } = useAsync(() => services.settings.get(), []);
  const [f, setF] = useState<StoreSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => { if (data) setF(data); }, [data]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !f) return <div className="skeleton" style={{ height: 300 }} />;
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await services.settings.update(f); toast.success('Settings saved'); reload(); } catch (err) { toast.error(err instanceof Error ? err.message : 'Unable to save'); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHead title="Settings" />
      <form onSubmit={save} className="panel stack gap-24" style={{ maxWidth: 720 }}>
        <div className="form-grid">
          <TextInput label="Store name" value={f.storeName} onChange={(e) => setF({ ...f, storeName: e.target.value })} />
          <TextInput label="Support email" type="email" value={f.supportEmail} onChange={(e) => setF({ ...f, supportEmail: e.target.value })} />
          <TextInput label="Free shipping threshold (USD)" type="number" min="0" value={f.freeShippingThreshold.amount / 100} onChange={(e) => setF({ ...f, freeShippingThreshold: { amount: Math.round(Number(e.target.value) * 100), currency: 'USD' } })} />
          <TextInput label="Tax rate (%)" type="number" min="0" max="100" step="0.1" value={Math.round(f.taxRate * 1000) / 10} onChange={(e) => setF({ ...f, taxRate: Number(e.target.value) / 100 })} />
          <TextInput label="Low stock threshold" type="number" min="0" value={f.lowStockThreshold} onChange={(e) => setF({ ...f, lowStockThreshold: Number(e.target.value) })} />
        </div>
        <label className="check"><input type="checkbox" checked={f.maintenanceMode} onChange={(e) => setF({ ...f, maintenanceMode: e.target.checked })} />Maintenance mode (storefront shows a holding page)</label>
        <div><button className="btn" disabled={busy}>{busy ? <Spinner /> : 'Save settings'}</button></div>
      </form>
    </>
  );
}
