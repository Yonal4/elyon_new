import { Link } from 'react-router-dom';
import { services } from '@/services';
import { useAsync } from '@/hooks/useAsync';
import { pickResponsiveUrl, useCms, useIsMobile } from '@/context/CmsContext';
import { ErrorState, GridSkeleton, ProductCard } from '@/components/ui/Common';
import { ArrowIcon } from '@/components/ui/Icons';
import type { CmsHomeSection, Collection, Product } from '@/types/models';

function resolveSectionProducts(section: CmsHomeSection, allProducts: Product[]): Product[] {
  const max = section.maxItems ?? 8;
  const source = section.productSource ?? 'newest';
  if (source === 'curated' && section.featuredProductIds && section.featuredProductIds.length > 0) {
    const byId = new Map(allProducts.map((p) => [p.id, p]));
    const picked = section.featuredProductIds
      .map((id) => byId.get(id))
      .filter((p): p is Product => Boolean(p));
    if (picked.length > 0) return picked.slice(0, max);
  }
  if (source === 'limited') {
    return allProducts.filter((p) => p.limitedEdition).slice(0, max);
  }
  if (source === 'newest') {
    return [...allProducts]
      .sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, max);
  }
  return allProducts.slice(0, max);
}

function resolveSectionCollections(section: CmsHomeSection, allCollections: Collection[]): Collection[] {
  const max = section.maxItems ?? 3;
  const published = allCollections.filter((c) => c.status === 'published');
  if (section.featuredCollectionIds && section.featuredCollectionIds.length > 0) {
    const byId = new Map(published.map((c) => [c.id, c]));
    const picked = section.featuredCollectionIds
      .map((id) => byId.get(id))
      .filter((c): c is Collection => Boolean(c));
    if (picked.length > 0) return picked.slice(0, max);
  }
  return published.slice(0, max);
}

export default function Home() {
  const { cms } = useCms();
  const isMobile = useIsMobile();
  const collections = useAsync(() => services.products.listCollections(), []);
  const catalog = useAsync(() => services.products.list({ pageSize: 100 }), []);

  const enabledHeroes = cms.heroes.filter((h) => h.enabled);
  const enabledSections = cms.homeSections.filter((s) => s.enabled);
  const allProducts = catalog.data?.items ?? [];
  const allCollections = collections.data ?? [];

  return (
    <div className="page page--flush">
      {enabledHeroes.map((hero, idx) => {
        const bgUrl = pickResponsiveUrl(hero.image, isMobile);
        const HeadingTag = idx === 0 ? 'h1' : 'h2';
        return (
          <section className="hero" key={hero.id}>
            <div className="hero__media" style={{ backgroundImage: bgUrl ? `url("${bgUrl}")` : undefined }} />
            <div className="hero__shade" />
            {idx === 0 && <div className="hero__scroll">Scroll</div>}
            <div className="hero__content">
              <div>
                {hero.eyebrow && (
                  <p className="eyebrow" style={{ marginBottom: 24, animation: 'fadein 1.4s var(--ease) 0.3s both' }}>
                    {hero.eyebrow}
                  </p>
                )}
                <HeadingTag className="display hero__title">
                  <span>{hero.titleLine1}</span>
                  {hero.titleLine2 && <span className="italic">{hero.titleLine2}</span>}
                </HeadingTag>
              </div>
              <div className="hero__meta stack gap-24">
                {hero.subtitle && <p style={{ fontSize: 14 }}>{hero.subtitle}</p>}
                <div className="row gap-16" style={{ flexWrap: 'wrap' }}>
                  {hero.primaryCta?.label && (
                    <Link to={hero.primaryCta.link || '/collections'} className="btn btn--light">
                      {hero.primaryCta.label}
                    </Link>
                  )}
                  {hero.secondaryCta?.label && (
                    <Link to={hero.secondaryCta.link || '/shop'} className="btn btn--outline-light">
                      {hero.secondaryCta.label}
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </section>
        );
      })}

      {enabledSections.map((sec, idx) => {
        if (sec.type === 'marquee') {
          const items = sec.marqueeItems && sec.marqueeItems.length > 0 ? sec.marqueeItems : [sec.title];
          return (
            <div className="marquee" aria-hidden="true" key={sec.id}>
              <div className="marquee__track">
                {Array.from({ length: 2 }).flatMap((_, k) =>
                  items.map((t, i) => <span key={`${k}-${i}`}>{t}</span>),
                )}
              </div>
            </div>
          );
        }

        if (sec.type === 'products_grid') {
          const items = resolveSectionProducts(sec, allProducts);
          const count = sec.maxItems ?? 8;
          return (
            <section className={`section ${sec.theme === 'dark' ? 'dark' : ''}`} key={sec.id}>
              <div className="container">
                <div className="head-row reveal">
                  <div>
                    {sec.eyebrow && <p className="eyebrow muted">{sec.eyebrow}</p>}
                    <h2 className="h1 mt-8">
                      {sec.title} {sec.titleItalic && <span className="italic">{sec.titleItalic}</span>}
                    </h2>
                    {sec.description && (
                      <p className="muted mt-16" style={{ maxWidth: 520 }}>{sec.description}</p>
                    )}
                  </div>
                  {sec.cta?.label && (
                    <Link to={sec.cta.link || '/shop'} className="link">
                      {sec.cta.label} <ArrowIcon />
                    </Link>
                  )}
                </div>
                {catalog.loading ? (
                  <GridSkeleton n={Math.min(8, count)} />
                ) : catalog.error ? (
                  <ErrorState message={catalog.error} onRetry={catalog.reload} />
                ) : (
                  <div className="grid">
                    {items.map((p, i) => (
                      <ProductCard key={p.id} product={p} index={i} />
                    ))}
                  </div>
                )}
              </div>
            </section>
          );
        }

        if (sec.type === 'editorial_split') {
          const linkedCol = sec.collectionId
            ? allCollections.find((c) => c.id === sec.collectionId || c.slug === sec.collectionId)
            : undefined;
          const imgUrl =
            pickResponsiveUrl(sec.image, isMobile) ||
            (linkedCol
              ? pickResponsiveUrl(
                  { desktopUrl: linkedCol.heroImage.url, mobileUrl: linkedCol.mobileHeroImage?.url, alt: linkedCol.heroImage.alt },
                  isMobile,
                )
              : '');
          const imgAlt = sec.image?.alt || linkedCol?.heroImage.alt || sec.title;
          return (
            <section className="split" key={sec.id}>
              <div
                className="split__media reveal"
                style={{ backgroundImage: imgUrl ? `url("${imgUrl}")` : undefined }}
                role="img"
                aria-label={imgAlt}
              />
              <div className={`split__copy ${sec.theme === 'dark' ? 'dark' : ''}`}>
                {sec.eyebrow && <p className="eyebrow muted reveal">{sec.eyebrow}</p>}
                <h2 className="h1 reveal" style={{ ['--d' as string]: '100ms' }}>
                  {sec.title} {sec.titleItalic && <span className="italic">{sec.titleItalic}</span>}
                </h2>
                {sec.description && (
                  <p className="lead reveal muted" style={{ ['--d' as string]: '200ms', maxWidth: 480 }}>
                    {sec.description}
                  </p>
                )}
                {sec.cta?.label && (
                  <div className="reveal" style={{ ['--d' as string]: '300ms' }}>
                    <Link
                      to={sec.cta.link || (linkedCol ? `/collections/${linkedCol.slug}` : '/collections')}
                      className={sec.theme === 'dark' ? 'btn btn--outline-light' : 'btn'}
                    >
                      {sec.cta.label}
                    </Link>
                  </div>
                )}
              </div>
            </section>
          );
        }

        if (sec.type === 'collections_showcase') {
          const tiles = resolveSectionCollections(sec, allCollections);
          return (
            <section
              className={sec.theme === 'dark' ? 'section dark' : ''}
              style={sec.theme === 'dark' ? undefined : { paddingBottom: 'clamp(72px, 10vw, 160px)' }}
              key={sec.id}
            >
              <div className="container">
                <div className="head-row reveal">
                  <div>
                    {sec.eyebrow && <p className="eyebrow muted">{sec.eyebrow}</p>}
                    <h2 className="h1 mt-8">
                      {sec.title} {sec.titleItalic && <span className="italic">{sec.titleItalic}</span>}
                    </h2>
                    {sec.description && (
                      <p className="muted mt-16" style={{ maxWidth: 520 }}>{sec.description}</p>
                    )}
                  </div>
                  {sec.cta?.label && (
                    <Link to={sec.cta.link || '/collections'} className="link">
                      {sec.cta.label} <ArrowIcon />
                    </Link>
                  )}
                </div>
                <div className="tiles">
                  {tiles.map((c, i) => {
                    const tileUrl = pickResponsiveUrl(
                      { desktopUrl: c.heroImage.url, mobileUrl: c.mobileHeroImage?.url, alt: c.heroImage.alt },
                      isMobile,
                    );
                    return (
                      <Link
                        key={c.id}
                        to={`/collections/${c.slug}`}
                        className="tile reveal"
                        style={{ ['--d' as string]: `${i * 100}ms` }}
                      >
                        <div className="tile__bg" style={{ backgroundImage: tileUrl ? `url("${tileUrl}")` : undefined }} />
                        <div className="tile__shade" />
                        <div className="tile__text">
                          <div>
                            <p className="eyebrow">{c.season}</p>
                            <p className="h2">{c.name}</p>
                          </div>
                          <ArrowIcon />
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </div>
            </section>
          );
        }

        // 'maison_banner' | 'promo_banner'
        const bannerBg = pickResponsiveUrl(sec.image, isMobile);
        const isFirstLightBlock = idx === 0 && enabledHeroes.length === 0;
        return (
          <section
            className={`section ${sec.theme === 'dark' ? 'dark' : ''} center`}
            style={{
              ...(isFirstLightBlock ? { paddingTop: 'calc(var(--header-h) + 72px)' } : {}),
              ...(bannerBg
                ? {
                    backgroundImage: `linear-gradient(rgba(10,10,10,0.48), rgba(10,10,10,0.58)), url("${bannerBg}")`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    color: 'var(--paper)',
                  }
                : {}),
            }}
            key={sec.id}
          >
            <div className="container stack gap-32" style={{ alignItems: 'center' }}>
              {sec.eyebrow && <p className="eyebrow muted reveal">{sec.eyebrow}</p>}
              <p className="h1 reveal" style={{ maxWidth: 1000 }}>
                {sec.title} {sec.titleItalic && <span className="italic">{sec.titleItalic}</span>}
              </p>
              {sec.description && (
                <p className="lead reveal muted" style={{ maxWidth: 680 }}>
                  {sec.description}
                </p>
              )}
              {sec.cta?.label && (
                <Link
                  to={sec.cta.link || '/about'}
                  className={sec.theme === 'dark' || bannerBg ? 'btn btn--outline-light reveal' : 'btn reveal'}
                >
                  {sec.cta.label}
                </Link>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
