import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { services } from '@/services';
import { useAsync } from '@/hooks/useAsync';
import { EmptyState, ErrorState, GridSkeleton, ProductCard } from '@/components/ui/Common';
import type { ProductQuery, ProductSort } from '@/types/models';

const CATEGORIES = ['Outerwear', 'Knitwear', 'Shirts', 'T-shirts', 'Sweats', 'Trousers', 'Skirts', 'Dresses', 'Footwear', 'Bags', 'Accessories'];
const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'One size'];
const COLORS = ['Black', 'White', 'Ash', 'Stone', 'Charcoal', 'Bone'];

/** Filterable, URL-driven product listing used by Shop and Collection pages. */
export default function Listing({ base = {} }: { base?: ProductQuery }) {
  const [sp, setSp] = useSearchParams();
  const [panel, setPanel] = useState(false);

  const query: ProductQuery = {
    ...base,
    category: sp.get('category') ?? undefined,
    size: sp.get('size') ?? undefined,
    color: sp.get('color') ?? undefined,
    limitedOnly: sp.get('limited') === '1' || undefined,
    sort: (sp.get('sort') as ProductSort | null) ?? 'featured',
    pageSize: 48,
  };
  const key = JSON.stringify(query);
  const { data, loading, error, reload } = useAsync(() => services.products.list(query), [key]);

  const set = (k: string, v?: string) => {
    const n = new URLSearchParams(sp);
    if (!v || n.get(k) === v) n.delete(k); else n.set(k, v);
    setSp(n, { replace: true });
  };
  const active = ['category', 'size', 'color', 'limited'].filter((k) => sp.get(k)).length;

  return (
    <>
      <div className="toolbar">
        <div className="toolbar__inner">
          <div className="row gap-16">
            <button className="chip" onClick={() => setPanel((p) => !p)} aria-expanded={panel}>Filter{active ? ` (${active})` : ''}</button>
            <span className="muted" style={{ fontSize: 12 }}>{loading ? '…' : `${data?.total ?? 0} pieces`}</span>
          </div>
          <div className="row gap-16">
            {active > 0 && <button className="textbtn" onClick={() => setSp(new URLSearchParams(), { replace: true })}>Clear all</button>}
            <label className="sr-only" htmlFor="sort" style={{ position: 'absolute', left: -9999 }}>Sort</label>
            <select id="sort" className="select" value={query.sort} onChange={(e) => set('sort', e.target.value === 'featured' ? undefined : e.target.value)}>
              <option value="featured">Featured</option><option value="newest">Newest</option><option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option>
            </select>
          </div>
        </div>
        <div className={`filter-panel ${panel ? 'open' : ''}`}>
          <div className="filter-panel__inner">
            <div className="filter-group"><h4>Category</h4><div className="chips">{CATEGORIES.map((c) => <button key={c} className={`chip ${sp.get('category') === c ? 'active' : ''}`} onClick={() => set('category', c)}>{c}</button>)}</div></div>
            <div className="filter-group"><h4>Size</h4><div className="chips">{SIZES.map((c) => <button key={c} className={`chip ${sp.get('size') === c ? 'active' : ''}`} onClick={() => set('size', c)}>{c}</button>)}</div></div>
            <div className="filter-group"><h4>Colour</h4><div className="chips">{COLORS.map((c) => <button key={c} className={`chip ${sp.get('color') === c ? 'active' : ''}`} onClick={() => set('color', c)}>{c}</button>)}</div></div>
            <div className="filter-group"><h4>Edition</h4><div className="chips"><button className={`chip ${sp.get('limited') === '1' ? 'active' : ''}`} onClick={() => set('limited', '1')}>Limited only</button></div></div>
          </div>
        </div>
      </div>
      <div className="container section--tight">
        {loading ? <GridSkeleton n={8} /> : error ? <ErrorState message={error} onRetry={reload} /> : data!.items.length === 0 ? (
          <EmptyState title="No pieces found" text="Try removing a filter." />
        ) : (
          <div className="grid">{data!.items.map((p, i) => <ProductCard key={p.id} product={p} index={i} />)}</div>
        )}
      </div>
    </>
  );
}
