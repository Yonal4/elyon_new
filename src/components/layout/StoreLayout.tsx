import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useCart } from '@/context/CartContext';
import { useAuth } from '@/context/AuthContext';
import { useCms } from '@/context/CmsContext';
import { useToast } from '@/context/ToastContext';
import { services } from '@/services';
import { useReveal } from '@/hooks/useReveal';
import { BagIcon, CloseIcon, SearchIcon, UserIcon, ArrowIcon } from '@/components/ui/Icons';
import { formatMoney, isEmail } from '@/utils/format';
import type { CmsFooter, Product } from '@/types/models';
import '@/styles/base.css';

const NAV = [
  { to: '/shop', label: 'Shop' },
  { to: '/collections', label: 'Collections' },
  { to: '/about', label: 'Maison' },
  { to: '/contact', label: 'Contact' },
];

const OVER_HERO = (p: string) => p === '/' || p === '/about' || /^\/collections\/[^/]+$/.test(p);

export default function StoreLayout() {
  const { pathname } = useLocation();
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const last = useRef(0);
  const { count, setOpen } = useCart();
  const { user } = useAuth();
  const { cms } = useCms();
  useReveal();

  useEffect(() => { window.scrollTo(0, 0); setMenu(false); setSearch(false); setOpen(false); }, [pathname, setOpen]);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 40);
      setHidden(y > 500 && y > last.current + 6 ? true : y < last.current - 6 ? false : hidden);
      last.current = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [hidden]);

  useEffect(() => {
    document.body.style.overflow = menu || search ? 'hidden' : '';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); setSearch(false); setOpen(false); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu, search, setOpen]);

  const hasHomeHero = cms.heroes.some((h) => h.enabled);
  const hero = pathname === '/' ? hasHomeHero : OVER_HERO(pathname);
  const over = hero && !scrolled && !menu;
  const showAnnouncement = cms.announcement.enabled && cms.announcement.text.trim().length > 0;

  return (
    <>
      <a href="#main" className="sr-only" style={{ position: 'absolute', left: -9999 }}>Skip to content</a>
      {showAnnouncement && (
        <div className="announce">
          {cms.announcement.link ? (
            <Link to={cms.announcement.link}>{cms.announcement.text}</Link>
          ) : (
            cms.announcement.text
          )}
        </div>
      )}
      <header className={`header ${scrolled || !hero ? 'header--solid' : ''} ${over ? 'header--over' : ''} ${hidden && !menu ? 'header--hidden' : ''}`} style={{ top: scrolled || !showAnnouncement ? 0 : 'var(--announce-h)' }}>
        <div className="header__inner">
          <nav className="header__nav" aria-label="Primary">
            {NAV.map((n) => (<NavLink key={n.to} to={n.to} className={({ isActive }) => (isActive ? 'active' : '')}>{n.label}</NavLink>))}
          </nav>
          <button className="iconbtn burger" onClick={() => setMenu(true)} aria-label="Open menu" aria-expanded={menu}>Menu</button>
          <Link to="/" className="logo" aria-label="ELYON VOSS — home">ELYON VOSS</Link>
          <div className="header__actions">
            <button className="iconbtn" onClick={() => setSearch(true)} aria-label="Search"><SearchIcon /><span className="hide-mobile">Search</span></button>
            <Link to={user ? '/account' : '/login'} className="iconbtn hide-mobile" aria-label={user ? 'Account' : 'Sign in'}><UserIcon /><span>{user ? 'Account' : 'Sign in'}</span></Link>
            <button className="iconbtn" onClick={() => setOpen(true)} aria-label={`Bag, ${count} items`}><BagIcon /><span>{count}</span></button>
          </div>
        </div>
      </header>

      <MobileMenu open={menu} onClose={() => setMenu(false)} signedIn={!!user} />
      <SearchOverlay open={search} onClose={() => setSearch(false)} />
      <CartDrawer />

      <main id="main" key={pathname}>
        <Outlet />
      </main>
      <Footer footer={cms.footer} />
    </>
  );
}

function MobileMenu({ open, onClose, signedIn }: { open: boolean; onClose: () => void; signedIn: boolean }) {
  const links = [{ to: '/shop', l: 'Shop' }, { to: '/collections', l: 'Collections' }, { to: '/about', l: 'Maison' }, { to: '/contact', l: 'Contact' }, { to: signedIn ? '/account' : '/login', l: signedIn ? 'Account' : 'Sign in' }];
  return (
    <div className={`menu ${open ? 'open' : ''}`} aria-hidden={!open}>
      <div className="menu__top">
        <span className="logo" style={{ fontSize: 20 }}>ELYON VOSS</span>
        <button className="iconbtn" onClick={onClose} aria-label="Close menu"><CloseIcon />Close</button>
      </div>
      <nav className="menu__links" aria-label="Mobile">
        {links.map((l, i) => (<Link key={l.to} to={l.to} style={{ ['--i' as string]: i }} onClick={onClose} tabIndex={open ? 0 : -1}>{l.l}</Link>))}
      </nav>
      <div className="menu__foot"><Link to="/shipping" onClick={onClose}>Shipping</Link><Link to="/returns" onClick={onClose}>Returns</Link><Link to="/privacy" onClick={onClose}>Privacy</Link></div>
    </div>
  );
}

function SearchOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const nav = useNavigate();
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => { if (open) setTimeout(() => ref.current?.focus(), 400); }, [open]);
  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    setLoading(true);
    const t = setTimeout(() => {
      services.products.list({ q: q.trim(), pageSize: 4 }).then((r) => setResults(r.items)).catch(() => setResults([])).finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const submit = (e: FormEvent) => { e.preventDefault(); if (q.trim()) { nav(`/search?q=${encodeURIComponent(q.trim())}`); onClose(); } };

  return (
    <div className={`search ${open ? 'open' : ''}`} aria-hidden={!open} role="dialog" aria-label="Search">
      <form className="search__bar" onSubmit={submit} role="search">
        <SearchIcon />
        <input ref={ref} className="search__input" placeholder="Search the collection" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search products" tabIndex={open ? 0 : -1} />
        <button type="button" className="iconbtn" onClick={onClose} aria-label="Close search"><CloseIcon />Close</button>
      </form>
      <div className="container section--tight">
        <p className="eyebrow muted">{q.length < 2 ? 'Suggested' : loading ? 'Searching…' : `${results.length} result${results.length === 1 ? '' : 's'}`}</p>
        {q.length < 2 ? (
          <div className="row gap-16 mt-24" style={{ flexWrap: 'wrap' }}>
            {['Coat', 'Knit', 'Leather', 'Dress', 'Boots'].map((t) => (<button key={t} className="chip" onClick={() => setQ(t)}>{t}</button>))}
          </div>
        ) : (
          <div className="grid mt-32">
            {results.map((p) => (
              <Link key={p.id} to={`/product/${p.slug}`} onClick={onClose} className="card">
                <div className="card__media"><img src={p.images[0]?.url} alt={p.images[0]?.alt} /></div>
                <div className="card__info"><div className="card__name">{p.name}</div><div className="price">{formatMoney(p.price)}</div></div>
              </Link>
            ))}
          </div>
        )}
        {q.trim().length >= 2 && !loading && results.length === 0 && <p className="muted mt-24">Nothing matches “{q}”.</p>}
        {results.length > 0 && <button className="link mt-48" onClick={submit}>View all results</button>}
      </div>
    </div>
  );
}

function CartDrawer() {
  const { cart, open, setOpen, update, remove, busy } = useCart();
  const empty = !cart || cart.items.length === 0;
  return (
    <>
      <div className={`overlay ${open ? 'open' : ''}`} onClick={() => setOpen(false)} />
      <aside className={`drawer ${open ? 'open' : ''}`} aria-hidden={!open} aria-label="Shopping bag">
        <div className="drawer__head">
          <span className="eyebrow">Your bag</span>
          <button className="iconbtn" onClick={() => setOpen(false)} aria-label="Close bag"><CloseIcon />Close</button>
        </div>
        <div className="drawer__body">
          {empty ? (
            <div className="empty"><p className="h3">Your bag is empty</p><Link to="/shop" className="btn btn--ghost" onClick={() => setOpen(false)}>Continue shopping</Link></div>
          ) : cart!.items.map((i) => (
            <div className="line" key={i.id}>
              <Link to={`/product/${i.slug}`} onClick={() => setOpen(false)}><img className="line__img" src={i.image.url} alt={i.image.alt} /></Link>
              <div className="stack gap-8">
                <div className="card__name">{i.name}</div>
                <div className="muted" style={{ fontSize: 12 }}>{i.color} · {i.size}</div>
                <div className="qty" style={{ width: 'fit-content' }}>
                  <button onClick={() => update(i.id, i.quantity - 1)} aria-label="Decrease quantity" disabled={busy}>−</button>
                  <span>{i.quantity}</span>
                  <button onClick={() => update(i.id, i.quantity + 1)} aria-label="Increase quantity" disabled={busy || i.quantity >= i.maxQuantity}>+</button>
                </div>
                <button className="textbtn" style={{ width: 'fit-content' }} onClick={() => remove(i.id)}>Remove</button>
              </div>
              <div className="price">{formatMoney({ amount: i.unitPrice.amount * i.quantity, currency: 'USD' })}</div>
            </div>
          ))}
        </div>
        {!empty && (
          <div className="drawer__foot">
            <div className="sum-row"><span>Subtotal</span><span>{formatMoney(cart!.subtotal)}</span></div>
            <p className="muted" style={{ fontSize: 12 }}>Shipping and duties calculated at checkout.</p>
            <div className="stack gap-8 mt-16">
              <Link to="/checkout" className="btn btn--block" onClick={() => setOpen(false)}>Checkout</Link>
              <Link to="/cart" className="btn btn--ghost btn--block" onClick={() => setOpen(false)}>View bag</Link>
            </div>
          </div>
        )}
      </aside>
    </>
  );
}

function Footer({ footer }: { footer: CmsFooter }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const sub = async (e: FormEvent) => {
    e.preventDefault();
    if (!isEmail(email)) { toast.error('Please enter a valid email address.'); return; }
    setBusy(true);
    try { await services.contact.subscribe(email); toast.success('Thank you. You are on the list.'); setEmail(''); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Unable to subscribe.'); }
    finally { setBusy(false); }
  };
  return (
    <footer className="footer">
      <div className="footer__grid">
        <div>
          <p className="h2" style={{ maxWidth: 480 }}>{footer.newsletterHeading}</p>
          <form className="footer__news" onSubmit={sub}>
            <input type="email" placeholder="Email address" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email address" />
            <button type="submit" disabled={busy} className="row gap-8">Subscribe <ArrowIcon /></button>
          </form>
        </div>
        {footer.columns.map((col, idx) => (
          <div key={`${col.heading}-${idx}`}>
            <h4>{col.heading}</h4>
            <ul>
              {col.links.map((l, li) => (
                <li key={`${l.to}-${li}`}>
                  {/^https?:\/\//i.test(l.to) ? (
                    <a href={l.to} target="_blank" rel="noreferrer">{l.label}</a>
                  ) : (
                    <Link to={l.to}>{l.label}</Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="footer__big" aria-hidden="true">{footer.brandWordmark}</div>
      <div className="footer__legal"><span>{footer.copyrightText}</span><span>{footer.locationsText}</span></div>
    </footer>
  );
}
