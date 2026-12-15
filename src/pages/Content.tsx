import { useState, type FormEvent } from 'react';
import { Link, NavLink, useParams } from 'react-router-dom';
import { policies } from '@/content/policies';
import { services } from '@/services';
import { useToast } from '@/context/ToastContext';
import { Field, Spinner, TextArea, TextInput } from '@/components/ui/Common';
import { pickResponsiveUrl, useCms, useIsMobile } from '@/context/CmsContext';
import { isEmail } from '@/utils/format';

export function About() {
  const { cms } = useCms();
  const isMobile = useIsMobile();
  const about = cms.about;
  const heroBg = pickResponsiveUrl(about.heroImage, isMobile);
  const craftImg = pickResponsiveUrl(about.craftImage, isMobile);
  const editionImg = pickResponsiveUrl(about.editionImage, isMobile);

  return (
    <div className="page page--flush">
      <section className="hero" style={{ height: '88svh' }}>
        <div className="hero__media" style={{ backgroundImage: heroBg ? `url("${heroBg}")` : undefined }} />
        <div className="hero__shade" />
        <div className="hero__content">
          <div>
            {about.heroEyebrow && <p className="eyebrow" style={{ marginBottom: 20 }}>{about.heroEyebrow}</p>}
            <h1 className="display hero__title">
              <span>{about.heroTitleLine1}</span>
              {about.heroTitleLine2 && <span className="italic">{about.heroTitleLine2}</span>}
            </h1>
          </div>
        </div>
      </section>
      <section className="section container" style={{ maxWidth: 1100 }}>
        <p className="lead reveal" style={{ fontSize: 'clamp(26px, 3.4vw, 46px)', lineHeight: 1.25 }}>
          {about.leadStatement}
        </p>
      </section>
      <section className="container" style={{ paddingBottom: 120 }}>
        <div className="form-grid" style={{ gap: 'clamp(16px, 3vw, 48px)' }}>
          <img
            className="reveal"
            src={craftImg}
            alt={about.craftImage.alt || 'Atelier'}
            style={{ width: '100%', aspectRatio: '4/5', objectFit: 'cover' }}
          />
          <div className="stack gap-24 reveal" style={{ justifyContent: 'center' }}>
            <p className="eyebrow muted">{about.craftEyebrow}</p>
            <h2 className="h2">{about.craftHeading}</h2>
            <p className="muted">{about.craftBody}</p>
          </div>
          <div className="stack gap-24 reveal" style={{ justifyContent: 'center' }}>
            <p className="eyebrow muted">{about.editionEyebrow}</p>
            <h2 className="h2">{about.editionHeading}</h2>
            <p className="muted">{about.editionBody}</p>
            {about.editionCta?.label && (
              <Link to={about.editionCta.link || '/shop?limited=1'} className="link" style={{ alignSelf: 'flex-start' }}>
                {about.editionCta.label}
              </Link>
            )}
          </div>
          <img
            className="reveal"
            src={editionImg}
            alt={about.editionImage.alt || 'Craft detail'}
            style={{ width: '100%', aspectRatio: '4/5', objectFit: 'cover' }}
          />
        </div>
      </section>
      <section className="section dark center">
        <div className="container stack gap-32" style={{ alignItems: 'center' }}>
          <h2 className="h1 reveal">
            {about.closingHeading} {about.closingHeadingItalic && <span className="italic">{about.closingHeadingItalic}</span>}
          </h2>
          {about.closingCta?.label && (
            <Link to={about.closingCta.link || '/shop'} className="btn btn--outline-light reveal">
              {about.closingCta.label}
            </Link>
          )}
        </div>
      </section>
    </div>
  );
}

export function Contact() {
  const toast = useToast();
  const [f, setF] = useState({ name: '', email: '', topic: 'Order enquiry', message: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!f.name.trim()) er.name = 'Required';
    if (!isEmail(f.email)) er.email = 'Enter a valid email address';
    if (f.message.trim().length < 10) er.message = 'Please write a little more';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    try { await services.contact.send(f); setSent(true); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Unable to send your message.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="page">
      <div className="shop-head"><p className="eyebrow muted">Client care</p><h1 className="h1 mt-8">Contact</h1></div>
      <div className="container two-col" style={{ paddingBottom: 120 }}>
        {sent ? (
          <div className="stack gap-16"><h2 className="h2">Message received.</h2><p className="muted">Thank you, {f.name.split(' ')[0]}. Our client care team replies within one business day.</p><button className="link" style={{ alignSelf: 'flex-start' }} onClick={() => { setSent(false); setF({ ...f, message: '' }); }}>Send another message</button></div>
        ) : (
          <form onSubmit={submit} className="stack gap-16" noValidate>
            <div className="form-grid">
              <TextInput label="Name" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={errors.name} />
              <TextInput label="Email" type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} error={errors.email} />
              <div className="full"><Field label="Topic"><select className="input" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })}>{['Order enquiry', 'Product & sizing', 'Returns', 'Press & collaborations', 'Other'].map((t) => <option key={t}>{t}</option>)}</select></Field></div>
              <div className="full"><TextArea label="Message" value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} error={errors.message} /></div>
            </div>
            <div><button className="btn" disabled={busy}>{busy ? <Spinner /> : 'Send message'}</button></div>
          </form>
        )}
        <aside className="stack gap-32">
          <div><p className="eyebrow muted">Email</p><p className="mt-8">client.care@elyonvoss.example</p></div>
          <div><p className="eyebrow muted">Hours</p><p className="mt-8">Monday – Friday<br />09:00 – 18:00 CET</p></div>
          <div><p className="eyebrow muted">Atelier</p><p className="mt-8">By appointment<br />Paris · London · Tokyo</p></div>
          <p className="muted">Looking for delivery or return details? See <Link to="/shipping" className="textbtn">shipping</Link> and <Link to="/returns" className="textbtn">returns</Link>.</p>
        </aside>
      </div>
    </div>
  );
}

export function PolicyPage({ slug: fixed }: { slug?: string }) {
  const params = useParams();
  const slug = fixed ?? params.slug;
  const p = policies.find((x) => x.slug === slug);
  if (!p) return <NotFound />;
  return (
    <div className="page">
      <div className="shop-head"><p className="eyebrow muted">Last updated {p.updated}</p><h1 className="h1 mt-8">{p.title}</h1></div>
      <div className="container prose-layout" style={{ paddingBottom: 120 }}>
        <nav className="side-links" aria-label="Policies">
          {policies.map((x) => <NavLink key={x.slug} to={`/${x.slug}`} className={({ isActive }) => (isActive ? 'active' : '')}>{x.title}</NavLink>)}
          <NavLink to="/contact">Contact</NavLink>
        </nav>
        <article className="prose">
          <p className="lead" style={{ marginBottom: 24 }}>{p.intro}</p>
          {p.sections.map((s) => (
            <section key={s.heading}><h2>{s.heading}</h2>{s.body.map((t, i) => <p key={i}>{t}</p>)}{s.list && <ul>{s.list.map((l) => <li key={l}>{l}</li>)}</ul>}</section>
          ))}
        </article>
      </div>
    </div>
  );
}

export function NotFound() {
  return (
    <div className="page container"><div className="empty"><p className="eyebrow muted">404</p><h1 className="h1">Page not found</h1><p className="muted">The page you are looking for has moved or no longer exists.</p><Link to="/" className="btn">Return home</Link></div></div>
  );
}
