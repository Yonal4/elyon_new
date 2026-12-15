import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { services } from '@/services';
import { useAsync } from '@/hooks/useAsync';
import { EmptyState, ErrorState, GridSkeleton, ProductCard } from '@/components/ui/Common';
import { SearchIcon } from '@/components/ui/Icons';

export default function SearchPage() {
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') ?? '';
  const [input, setInput] = useState(q);
  useEffect(() => setInput(q), [q]);
  const { data, loading, error, reload } = useAsync(() => (q ? services.products.list({ q, pageSize: 48 }) : Promise.resolve(null)), [q]);

  const submit = (e: FormEvent) => { e.preventDefault(); setSp(input.trim() ? { q: input.trim() } : {}); };

  return (
    <div className="page">
      <div className="shop-head">
        <h1 className="eyebrow muted">Search</h1>
        <form onSubmit={submit} className="row gap-16 mt-16" role="search" style={{ borderBottom: '1px solid var(--ink)', paddingBottom: 12 }}>
          <SearchIcon />
          <input className="search__input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Search the collection" aria-label="Search" style={{ fontSize: 'clamp(28px, 4vw, 52px)' }} />
          <button className="link" type="submit">Search</button>
        </form>
      </div>
      <div className="container section--tight">
        {!q ? <EmptyState title="What are you looking for?" text="Search by piece, material or category." to="/shop" cta="Browse all" />
          : loading ? <GridSkeleton /> : error ? <ErrorState message={error} onRetry={reload} /> : data!.items.length === 0 ? (
            <EmptyState title={`No results for “${q}”`} text="Check the spelling or try a broader term." to="/shop" cta="Browse all" />
          ) : (
            <>
              <p className="muted mb-24" style={{ marginBottom: 32 }}>{data!.total} result{data!.total === 1 ? '' : 's'} for “{q}”</p>
              <div className="grid">{data!.items.map((p, i) => <ProductCard key={p.id} product={p} index={i} />)}</div>
            </>
          )}
      </div>
    </div>
  );
}
