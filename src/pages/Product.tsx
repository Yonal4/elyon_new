import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { services } from '@/services';
import { useAsync } from '@/hooks/useAsync';
import { useCart } from '@/context/CartContext';
import { Accordion, ErrorState, ProductCard, Spinner } from '@/components/ui/Common';
import { formatMoney } from '@/utils/format';

const SWATCH: Record<string, string> = { Black: '#0a0a0a', White: '#f4f2ee', Ash: '#a3a19c', Stone: '#c9c3b8', Charcoal: '#3a3a3c', Bone: '#e8e2d6' };

export default function ProductPage() {
  const { slug = '' } = useParams();
  const { data: p, loading, error, reload } = useAsync(() => services.products.getBySlug(slug), [slug]);
  const related = useAsync(() => (p ? services.products.related(p.id, 4) : Promise.resolve([])), [p?.id]);
  const { add, busy } = useCart();
  const [color, setColor] = useState<string>('');
  const [size, setSize] = useState<string>('');
  const [zoom, setZoom] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [hint, setHint] = useState(false);

  const colors = useMemo(() => (p ? [...new Set(p.variants.map((v) => v.color))] : []), [p]);
  useEffect(() => { if (p) { setColor(colors[0] ?? ''); setSize(''); setHint(false); } }, [p, colors]);

  const variantsOfColor = p?.variants.filter((v) => v.color === color) ?? [];
  const variant = variantsOfColor.find((v) => v.size === size);
  const oneSize = variantsOfColor.length === 1;
  useEffect(() => { if (oneSize && variantsOfColor[0].stock > 0) setSize(variantsOfColor[0].size); }, [oneSize, color]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (zoom === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoom(null);
      if (e.key === 'ArrowRight') setZoom((z) => (z === null || !p ? z : (z + 1) % p.images.length));
      if (e.key === 'ArrowLeft') setZoom((z) => (z === null || !p ? z : (z - 1 + p.images.length) % p.images.length));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom, p]);

  if (loading) return <div className="page"><div className="container section"><div className="skeleton" style={{ height: '70vh' }} /></div></div>;
  if (error || !p) return <div className="page container"><ErrorState message={error ?? 'Product not found.'} onRetry={reload} /><div className="center"><Link to="/shop" className="link">Back to shop</Link></div></div>;

  const soldOut = p.variants.every((v) => v.stock <= 0);
  const price = variant?.price ?? p.price;

  const addToBag = async () => {
    if (!variant) { setHint(true); return; }
    setAdding(true);
    await add(variant.id, 1);
    setAdding(false);
  };

  return (
    <div className="page">
      <div className="container" style={{ padding: '20px var(--gutter)' }}>
        <nav className="crumbs" aria-label="Breadcrumb"><Link to="/shop">Shop</Link><span>/</span><Link to={`/shop?category=${encodeURIComponent(p.category)}`}>{p.category}</Link><span>/</span><span style={{ color: 'var(--ink)' }}>{p.name}</span></nav>
      </div>
      <div className="pdp">
        <div className="pdp__gallery">
          {p.images.map((img, i) => <img key={i} src={img.url} alt={img.alt} onClick={() => setZoom(i)} loading={i > 1 ? 'lazy' : 'eager'} />)}
        </div>
        <div className="pdp__info stack gap-24">
          <div className="stack gap-8">
            <div className="row gap-8">
              {p.isNew && <span className="badge badge--dark">New</span>}
              {p.limitedEdition && <span className="badge badge--dark">Limited edition of {p.editionSize}</span>}
            </div>
            <h1 className="h1" style={{ fontSize: 'clamp(34px, 3.6vw, 56px)' }}>{p.name}</h1>
            <p className="muted">{p.subtitle}</p>
            <p className="price" style={{ fontSize: 17, marginTop: 8 }}>{p.compareAtPrice && <s>{formatMoney(p.compareAtPrice)}</s>}{formatMoney(price)}</p>
          </div>

          {colors.length > 1 && (
            <div className="stack gap-8">
              <p className="eyebrow">Colour — <span className="muted">{color}</span></p>
              <div className="swatches">{colors.map((c) => <button key={c} className={`swatch ${c === color ? 'active' : ''}`} onClick={() => { setColor(c); setSize(''); }}><i style={{ background: SWATCH[c] ?? '#999' }} />{c}</button>)}</div>
            </div>
          )}

          {!oneSize && (
            <div className="stack gap-8">
              <div className="row between"><p className="eyebrow">Size{size ? ` — ${size}` : ''}</p><Link to="/shipping" className="textbtn">Size & fit</Link></div>
              <div className="sizes" role="radiogroup" aria-label="Size">
                {variantsOfColor.map((v) => <button key={v.id} role="radio" aria-checked={v.size === size} className={`size ${v.size === size ? 'active' : ''}`} disabled={v.stock <= 0} onClick={() => { setSize(v.size); setHint(false); }}>{v.size}</button>)}
              </div>
              {hint && <p className="field__err" role="alert">Please select a size.</p>}
              {variant && variant.stock > 0 && variant.stock <= 3 && <p className="muted" style={{ fontSize: 12 }}>Only {variant.stock} left.</p>}
            </div>
          )}

          <div className="stack gap-8">
            <button className="btn btn--block" onClick={addToBag} disabled={soldOut || adding || busy}>{soldOut ? 'Sold out' : adding ? <Spinner /> : 'Add to bag'}</button>
            <p className="muted center" style={{ fontSize: 12 }}>Complimentary express shipping over $500 · 14-day returns</p>
          </div>

          <div>
            <Accordion title="Description" open><p>{p.description}</p></Accordion>
            <Accordion title="Details"><ul style={{ listStyle: 'disc', paddingLeft: 18 }}>{p.details.map((d) => <li key={d}>{d}</li>)}</ul></Accordion>
            <Accordion title="Materials & care"><p>{p.materials}</p><p className="mt-8">{p.care}</p></Accordion>
            <Accordion title="Shipping & returns"><p>Complimentary express shipping on orders over $500. Returns accepted within 14 days of delivery. See our <Link to="/shipping" className="textbtn">shipping</Link> and <Link to="/returns" className="textbtn">returns</Link> policies.</p></Accordion>
          </div>
        </div>
      </div>

      <div className="sticky-atc">
        <div><div className="card__name">{p.name}</div><div className="price">{formatMoney(price)}</div></div>
        <button className="btn btn--sm" onClick={addToBag} disabled={soldOut || adding}>{soldOut ? 'Sold out' : variant || oneSize ? 'Add to bag' : 'Select size'}</button>
      </div>

      {related.data && related.data.length > 0 && (
        <section className="section container">
          <div className="head-row reveal"><h2 className="h1">You may also <span className="italic">consider</span></h2></div>
          <div className="grid">{related.data.map((r, i) => <ProductCard key={r.id} product={r} index={i} />)}</div>
        </section>
      )}

      {zoom !== null && (
        <div className="lightbox" role="dialog" aria-label="Image viewer" onClick={() => setZoom(null)}>
          <img src={p.images[zoom].url} alt={p.images[zoom].alt} onClick={(e) => e.stopPropagation()} />
          <button style={{ top: 28, right: 28 }} onClick={() => setZoom(null)}>Close</button>
          <button style={{ left: 28, bottom: 28 }} onClick={(e) => { e.stopPropagation(); setZoom((zoom - 1 + p.images.length) % p.images.length); }}>Prev</button>
          <button style={{ right: 28, bottom: 28 }} onClick={(e) => { e.stopPropagation(); setZoom((zoom + 1) % p.images.length); }}>Next</button>
        </div>
      )}
    </div>
  );
}
