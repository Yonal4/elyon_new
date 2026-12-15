import { Link, useParams } from 'react-router-dom';
import { services } from '@/services';
import { useAsync } from '@/hooks/useAsync';
import { pickResponsiveUrl, useIsMobile } from '@/context/CmsContext';
import { ErrorState } from '@/components/ui/Common';
import Listing from '@/components/shop/Listing';
import { ArrowIcon } from '@/components/ui/Icons';

export function Collections() {
  const { data, loading, error, reload } = useAsync(() => services.products.listCollections(), []);
  const isMobile = useIsMobile();
  return (
    <div className="page">
      <div className="shop-head">
        <p className="eyebrow muted">Seasonal & permanent</p>
        <h1 className="h1 mt-8">Collections</h1>
      </div>
      <div className="container" style={{ paddingBottom: 120 }}>
        {error ? <ErrorState message={error} onRetry={reload} /> : (
          <div className="stack gap-32">
            {(loading ? [] : data!).filter((c) => c.status === 'published').map((c, i) => {
              const bg = pickResponsiveUrl(
                { desktopUrl: c.heroImage.url, mobileUrl: c.mobileHeroImage?.url, alt: c.heroImage.alt },
                isMobile,
              );
              return (
                <Link key={c.id} to={`/collections/${c.slug}`} className="tile reveal" style={{ aspectRatio: '21 / 9', minHeight: 320 }}>
                  <div className="tile__bg" style={{ backgroundImage: bg ? `url("${bg}")` : undefined }} />
                  <div className="tile__shade" />
                  <div className="tile__text">
                    <div><p className="eyebrow">{c.season} · {c.productCount} pieces</p><p className="display" style={{ fontSize: 'clamp(40px,7vw,110px)' }}>{c.name}</p></div>
                    <ArrowIcon />
                  </div>
                  <span className="sr-only">{i}</span>
                </Link>
              );
            })}
            {loading && <div className="skeleton" style={{ aspectRatio: '21/9' }} />}
          </div>
        )}
      </div>
    </div>
  );
}

export function CollectionDetail() {
  const { slug = '' } = useParams();
  const isMobile = useIsMobile();
  const { data, loading, error, reload } = useAsync(() => services.products.getCollectionBySlug(slug), [slug]);
  if (error) return <div className="page container"><ErrorState message={error} onRetry={reload} /><div className="center"><Link to="/collections" className="link">All collections</Link></div></div>;
  const heroBg = data
    ? pickResponsiveUrl(
        { desktopUrl: data.heroImage.url, mobileUrl: data.mobileHeroImage?.url, alt: data.heroImage.alt },
        isMobile,
      )
    : undefined;
  return (
    <div className="page page--flush">
      <section className="hero" style={{ height: '78svh', minHeight: 520 }}>
        <div className="hero__media" style={{ backgroundImage: heroBg ? `url("${heroBg}")` : undefined }} />
        <div className="hero__shade" />
        <div className="hero__content">
          <div>
            <p className="eyebrow" style={{ marginBottom: 20 }}>{data?.season ?? ''}</p>
            <h1 className="display hero__title"><span>{data?.name ?? ' '}</span></h1>
          </div>
          <p className="hero__meta" style={{ fontSize: 14 }}>{loading ? '' : data!.description}</p>
        </div>
      </section>
      {data && <Listing base={{ collection: data.slug }} />}
    </div>
  );
}
