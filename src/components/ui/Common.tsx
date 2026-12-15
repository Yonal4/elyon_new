import { useState, type ReactNode, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import type { Product } from '@/types/models';
import { formatMoney } from '@/utils/format';

export function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {error && <span className="field__err" role="alert">{error}</span>}
    </div>
  );
}

export function TextInput({ label, error, ...rest }: { label: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field label={label} error={error}>
      <input className={`input ${error ? 'err' : ''}`} {...rest} />
    </Field>
  );
}

export function TextArea({ label, error, ...rest }: { label: string; error?: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Field label={label} error={error}>
      <textarea className={`textarea ${error ? 'err' : ''}`} {...rest} />
    </Field>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="empty" role="alert">
      <p className="h3">Something went wrong</p>
      <p className="muted">{message}</p>
      {onRetry && <button className="btn btn--ghost" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function EmptyState({ title, text, to, cta }: { title: string; text?: string; to?: string; cta?: string }) {
  return (
    <div className="empty">
      <h1 className="h2">{title}</h1>
      {text && <p className="muted">{text}</p>}
      {to && cta && <Link to={to} className="btn">{cta}</Link>}
    </div>
  );
}

export function Spinner() { return <span className="loader" aria-label="Loading" />; }

export function GridSkeleton({ n = 8 }: { n?: number }) {
  return (
    <div className="grid" aria-busy="true">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i}>
          <div className="skeleton" style={{ aspectRatio: '3/4' }} />
          <div className="skeleton" style={{ height: 12, width: '60%', marginTop: 16 }} />
        </div>
      ))}
    </div>
  );
}

export function ProductCard({ product, index = 0 }: { product: Product; index?: number }) {
  const soldOut = product.variants.every((v) => v.stock <= 0);
  const [a, b] = product.images;
  return (
    <Link to={`/product/${product.slug}`} className="card reveal" style={{ ['--d' as string]: `${(index % 4) * 80}ms` }}>
      <div className="card__media">
        <img src={a?.url} alt={a?.alt ?? product.name} loading="lazy" />
        {b && <img src={b.url} alt="" loading="lazy" aria-hidden="true" />}
        <div className="card__badges">
          {soldOut ? <span className="badge badge--dark">Sold out</span> : (
            <>
              {product.isNew && <span className="badge">New</span>}
              {product.limitedEdition && <span className="badge badge--dark">Limited</span>}
            </>
          )}
        </div>
        {!soldOut && <div className="card__quick glass eyebrow center" style={{ padding: '14px 0', color: '#fff' }}>View piece</div>}
      </div>
      <div className="card__info">
        <div>
          <div className="card__name">{product.name}</div>
          <div className="card__sub">{product.subtitle}</div>
        </div>
        <div className="price">
          {product.compareAtPrice && <s>{formatMoney(product.compareAtPrice)}</s>}
          {formatMoney(product.price)}
        </div>
      </div>
    </Link>
  );
}

export function Accordion({ title, children, open }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="acc" open={open}>
      <summary>{title}</summary>
      <div className="acc__body">{children}</div>
    </details>
  );
}

export function StatusPill({ value }: { value: string }) {
  const ok = ['delivered', 'paid', 'published', 'active', 'shipped'].includes(value);
  const bad = ['cancelled', 'refunded', 'failed', 'archived'].includes(value);
  const cls = ok ? 'status--ok' : bad ? 'status--bad' : 'status--warn';
  return <span className={`status ${cls}`}>{value.replace(/_/g, ' ')}</span>;
}

export function useToggle(initial = false): [boolean, () => void, (v: boolean) => void] {
  const [v, set] = useState(initial);
  return [v, () => set((x) => !x), set];
}
