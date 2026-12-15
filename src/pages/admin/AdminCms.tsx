import { useCallback, useEffect, useMemo, useState } from 'react';
import { services, isMockMode } from '@/services';
import { DEFAULT_SITE_CONTENT } from '@/content/defaultCms';
import { useCms } from '@/context/CmsContext';
import { useToast } from '@/context/ToastContext';
import { ErrorState, Field, Spinner, StatusPill, TextArea, TextInput } from '@/components/ui/Common';
import { Modal, PageHead } from '@/components/admin/AdminKit';
import { formatDate } from '@/utils/format';
import type {
  CmsFooterColumn,
  CmsHeroSection,
  CmsHomeSection,
  CmsHomeSectionType,
  Collection,
  MediaAsset,
  Product,
  ResponsiveImage,
  SiteContent,
} from '@/types/models';

type CmsTab = 'hero' | 'sections' | 'chrome' | 'about' | 'collections' | 'media';

const TABS: { id: CmsTab; label: string }[] = [
  { id: 'hero', label: 'Hero' },
  { id: 'sections', label: 'Homepage Sections' },
  { id: 'chrome', label: 'Announcement & Footer' },
  { id: 'about', label: 'About & Promo' },
  { id: 'collections', label: 'Collections' },
  { id: 'media', label: 'Media Library' },
];

const SECTION_LABELS: Record<CmsHomeSectionType, string> = {
  marquee: 'Editorial Marquee',
  products_grid: 'Products Grid',
  editorial_split: 'Editorial Split',
  collections_showcase: 'Collections Showcase',
  maison_banner: 'Maison Statement Banner',
  promo_banner: 'Promotional Banner',
};

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const makeUid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function collectCmsUrls(content: SiteContent | null): Set<string> {
  const urls = new Set<string>();
  if (!content) return urls;
  const addImg = (img?: ResponsiveImage) => {
    if (!img) return;
    if (img.desktopUrl) urls.add(img.desktopUrl);
    if (img.mobileUrl) urls.add(img.mobileUrl);
  };
  content.heroes.forEach((h) => addImg(h.image));
  content.homeSections.forEach((s) => addImg(s.image));
  addImg(content.about.heroImage);
  addImg(content.about.craftImage);
  addImg(content.about.editionImage);
  return urls;
}

function replaceCmsUrl(content: SiteContent, oldUrl: string, newUrl: string): { next: SiteContent; replacedCount: number } {
  let replacedCount = 0;
  const swapResp = (img?: ResponsiveImage): ResponsiveImage | undefined => {
    if (!img) return img;
    let changed = false;
    let desktopUrl = img.desktopUrl;
    let mobileUrl = img.mobileUrl;
    if (desktopUrl === oldUrl) {
      desktopUrl = newUrl;
      replacedCount++;
      changed = true;
    }
    if (mobileUrl === oldUrl) {
      mobileUrl = newUrl;
      replacedCount++;
      changed = true;
    }
    return changed ? { ...img, desktopUrl, mobileUrl } : img;
  };
  const next: SiteContent = {
    ...content,
    heroes: content.heroes.map((h) => ({ ...h, image: swapResp(h.image)! })),
    homeSections: content.homeSections.map((s) => (s.image ? { ...s, image: swapResp(s.image) } : s)),
    about: {
      ...content.about,
      heroImage: swapResp(content.about.heroImage)!,
      craftImage: swapResp(content.about.craftImage)!,
      editionImage: swapResp(content.about.editionImage)!,
    },
  };
  return { next, replacedCount };
}

/* ---------------- Media Picker Modal ---------------- */
function MediaPickerModal({
  assets,
  onSelect,
  onClose,
}: {
  assets: MediaAsset[];
  onSelect: (asset: MediaAsset) => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Choose from Media Library" onClose={onClose}>
      {assets.length === 0 ? (
        <p className="muted">No uploaded assets yet. Upload an image directly to populate the library.</p>
      ) : (
        <div className="cms-media-grid">
          {assets.map((a) => (
            <div key={a.id} className="cms-media-card">
              <img className="cms-media-card__img" src={a.url} alt={a.name} />
              <div className="cms-media-card__body">
                <div style={{ fontSize: 12, wordBreak: 'break-word' }}>{a.name}</div>
                <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                  <span className="cms-badge">{a.variant}</span>
                  {a.width && a.height && (
                    <span className="muted" style={{ fontSize: 11 }}>
                      {a.width}×{a.height}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn--sm mt-8"
                  onClick={() => {
                    onSelect(a);
                    onClose();
                  }}
                >
                  Select image
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

/* ---------------- Responsive Image Field ---------------- */
function ResponsiveImageEditor({
  label,
  value,
  onChange,
  assets,
  onUploaded,
  onRefreshAssets,
  folder = 'cms',
}: {
  label: string;
  value: ResponsiveImage;
  onChange: (next: ResponsiveImage) => void;
  assets: MediaAsset[];
  onUploaded: (asset: MediaAsset) => void;
  onRefreshAssets?: () => void;
  folder?: string;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<'desktop' | 'mobile' | null>(null);
  const [picker, setPicker] = useState<'desktop' | 'mobile' | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleUpload = async (variant: 'desktop' | 'mobile', e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setBusy(variant);
    setUploadError(null);
    try {
      const currentUrl = variant === 'desktop' ? value.desktopUrl : (value.mobileUrl ?? '');
      const existingAsset = currentUrl ? assets.find((a) => a.url === currentUrl) : undefined;
      const asset =
        existingAsset && services.media.replace
          ? await services.media.replace(existingAsset, file, { folder, variant })
          : await services.media.upload(file, { folder, variant });
      onUploaded(asset);
      if (existingAsset && onRefreshAssets) {
        onRefreshAssets();
      }
      if (variant === 'desktop') {
        onChange({ ...value, desktopUrl: asset.url });
      } else {
        onChange({ ...value, mobileUrl: asset.url });
      }
      toast.success(`${variant === 'desktop' ? 'Desktop' : 'Mobile'} image uploaded — click Save draft or Publish live to apply`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to upload image';
      setUploadError(msg);
      toast.error(msg);
    } finally {
      input.value = '';
      setBusy(null);
    }
  };

  return (
    <div className="stack gap-12">
      <p className="eyebrow muted">{label}</p>
      {uploadError && <div className="notice notice--err" role="alert" style={{ wordBreak: 'break-word' }}>{uploadError}</div>}
      <div className="cms-imggrid">
        <div className="cms-imgbox">
          <div className="row between">
            <span className="eyebrow">Desktop Image</span>
            <button type="button" className="textbtn" onClick={() => setPicker('desktop')}>
              Media library
            </button>
          </div>
          {value.desktopUrl ? (
            <img className="cms-imgbox__preview" src={value.desktopUrl} alt={value.alt || 'Desktop preview'} />
          ) : (
            <div className="cms-imgbox__preview center muted" style={{ fontSize: 12 }}>No desktop image</div>
          )}
          <TextInput
            label="Desktop URL"
            value={value.desktopUrl}
            onChange={(e) => onChange({ ...value, desktopUrl: e.target.value })}
            placeholder="https://… or /media/…"
          />
          {!isMockMode && (
            <Field label={busy === 'desktop' ? 'Uploading…' : 'Upload desktop image'}>
              <input
                className="input"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => handleUpload('desktop', e)}
                disabled={busy !== null}
              />
            </Field>
          )}
        </div>

        <div className="cms-imgbox">
          <div className="row between">
            <span className="eyebrow">Mobile Image (optional)</span>
            <div className="row gap-8">
              <button type="button" className="textbtn" onClick={() => setPicker('mobile')}>
                Media library
              </button>
              {value.mobileUrl && (
                <button
                  type="button"
                  className="textbtn"
                  onClick={() => onChange({ ...value, mobileUrl: '' })}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          {value.mobileUrl ? (
            <img className="cms-imgbox__preview--mobile" src={value.mobileUrl} alt={value.alt || 'Mobile preview'} />
          ) : (
            <div className="cms-imgbox__preview--mobile center muted" style={{ fontSize: 11, textAlign: 'center', padding: 8 }}>
              Uses desktop image
            </div>
          )}
          <TextInput
            label="Mobile URL"
            value={value.mobileUrl ?? ''}
            onChange={(e) => onChange({ ...value, mobileUrl: e.target.value })}
            placeholder="Optional mobile portrait URL"
          />
          {!isMockMode && (
            <Field label={busy === 'mobile' ? 'Uploading…' : 'Upload mobile image'}>
              <input
                className="input"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => handleUpload('mobile', e)}
                disabled={busy !== null}
              />
            </Field>
          )}
        </div>
      </div>
      <TextInput
        label="Image alt description"
        value={value.alt}
        onChange={(e) => onChange({ ...value, alt: e.target.value })}
        placeholder="Describe image for accessibility"
      />
      {picker && (
        <MediaPickerModal
          assets={assets}
          onClose={() => setPicker(null)}
          onSelect={(asset) => {
            if (picker === 'desktop') onChange({ ...value, desktopUrl: asset.url });
            else onChange({ ...value, mobileUrl: asset.url });
          }}
        />
      )}
    </div>
  );
}

/* ---------------- Preview Modal ---------------- */
function PreviewModal({ onClose }: { onClose: () => void }) {
  const [route, setRoute] = useState<'/' | '/about'>('/');
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [nonce, setNonce] = useState(1);
  const src = `${route}?preview=cms&_=${nonce}`;

  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label="Draft preview" onClick={onClose}>
      <div className="modal cms-preview-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row between mb-16" style={{ flexWrap: 'wrap', gap: 12 }}>
          <h2 style={{ marginBottom: 0 }}>Draft Preview</h2>
          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn--sm ${route === '/' ? '' : 'btn--ghost'}`}
              onClick={() => setRoute('/')}
            >
              Homepage
            </button>
            <button
              type="button"
              className={`btn btn--sm ${route === '/about' ? '' : 'btn--ghost'}`}
              onClick={() => setRoute('/about')}
            >
              About Page
            </button>
            <button
              type="button"
              className={`btn btn--sm ${viewport === 'desktop' ? '' : 'btn--ghost'}`}
              onClick={() => setViewport('desktop')}
            >
              Desktop
            </button>
            <button
              type="button"
              className={`btn btn--sm ${viewport === 'mobile' ? '' : 'btn--ghost'}`}
              onClick={() => setViewport('mobile')}
            >
              Mobile
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setNonce((n) => n + 1)}>
              Refresh
            </button>
            <a href={`${route}?preview=cms`} target="_blank" rel="noreferrer" className="btn btn--sm btn--ghost">
              New tab ↗
            </a>
            <button type="button" className="textbtn" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <iframe
          key={src}
          src={src}
          title="Website draft preview"
          className={`cms-preview-frame ${viewport === 'mobile' ? 'cms-preview-frame--mobile' : ''}`}
        />
      </div>
    </div>
  );
}

/* ---------------- Main CMS Editor ---------------- */
export function AdminCms() {
  const toast = useToast();
  const { reload: reloadStorefrontCms } = useCms();

  const [tab, setTab] = useState<CmsTab>('hero');
  const [draft, setDraft] = useState<SiteContent | null>(null);
  const [publishedSnapshot, setPublishedSnapshot] = useState<SiteContent | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [assets, setAssets] = useState<MediaAsset[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [newSectionType, setNewSectionType] = useState<CmsHomeSectionType>('promo_banner');
  const [productFilter, setProductFilter] = useState('');

  // Collection quick editor state
  const [editingCol, setEditingCol] = useState<Collection | null>(null);
  const [colBusy, setColBusy] = useState(false);
  const [colUploading, setColUploading] = useState<'desktop' | 'mobile' | null>(null);

  // Media library upload state
  const [mediaVariant, setMediaVariant] = useState<MediaAsset['variant']>('general');
  const [mediaUploading, setMediaUploading] = useState(false);
  const [replacingAssetId, setReplacingAssetId] = useState<string | null>(null);
  const [deletingAssetId, setDeletingAssetId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, pub, prodRes, colList, mediaList] = await Promise.all([
        services.cms.getDraft(),
        services.cms.getPublished(),
        services.products.list({ pageSize: 200 }),
        services.products.listCollections(),
        services.media.list().catch(() => [] as MediaAsset[]),
      ]);
      setDraft(d);
      setPublishedSnapshot(pub);
      setProducts(prodRes.items);
      setCollections(colList);
      setAssets(mediaList);
      setDirty(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load website content.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateDraft = (updater: (prev: SiteContent) => SiteContent) => {
    setActionError(null);
    setDraft((prev) => {
      if (!prev) return prev;
      setDirty(true);
      return updater(prev);
    });
  };

  const handleSaveDraft = async () => {
    if (!draft) return;
    setSaving(true);
    setActionError(null);
    try {
      const saved = await services.cms.saveDraft(draft);
      setDraft(saved);
      setDirty(false);
      toast.success('Draft saved');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unable to save draft';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleOpenPreview = async () => {
    setActionError(null);
    if (dirty && draft) {
      setSaving(true);
      try {
        const saved = await services.cms.saveDraft(draft);
        setDraft(saved);
        setDirty(false);
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Unable to save draft before preview';
        setActionError(msg);
        toast.error(msg);
        setSaving(false);
        return;
      } finally {
        setSaving(false);
      }
    }
    setPreviewOpen(true);
  };

  const handlePublish = async () => {
    if (!draft) return;
    setPublishing(true);
    setActionError(null);
    try {
      const published = await services.cms.publish(draft);
      setPublishedSnapshot(published);
      setDraft({ ...clone(published), id: 'draft' });
      setDirty(false);
      await reloadStorefrontCms();
      toast.success('Website changes published live');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unable to publish changes';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setPublishing(false);
    }
  };

  const handleResetDefaults = () => {
    if (!draft) return;
    updateDraft((prev) => ({
      ...clone(DEFAULT_SITE_CONTENT),
      id: 'draft',
      version: prev.version,
      updatedAt: prev.updatedAt,
      publishedAt: prev.publishedAt,
    }));
    toast.success('Default content loaded into draft (save or publish to apply)');
  };

  // Used URLs across products, collections, draft CMS & published CMS
  const usedUrls = useMemo(() => {
    const urls = new Set<string>();
    products.forEach((p) => p.images.forEach((i) => i.url && urls.add(i.url)));
    collections.forEach((c) => {
      if (c.heroImage?.url) urls.add(c.heroImage.url);
      if (c.mobileHeroImage?.url) urls.add(c.mobileHeroImage.url);
    });
    collectCmsUrls(draft).forEach((u) => urls.add(u));
    collectCmsUrls(publishedSnapshot).forEach((u) => urls.add(u));
    return urls;
  }, [products, collections, draft, publishedSnapshot]);

  const registerUploadedAsset = (asset: MediaAsset) => {
    setAssets((prev) => [asset, ...prev.filter((x) => x.id !== asset.id)]);
  };

  const refreshAssets = () => {
    void services.media.list().then(setAssets).catch(() => {});
  };

  if (error) return <ErrorState message={error} onRetry={loadAll} />;
  if (loading || !draft) return <div className="skeleton" style={{ height: 420 }} />;

  const hasUnpublished =
    dirty || !draft.publishedAt || (draft.updatedAt && draft.updatedAt > draft.publishedAt);

  return (
    <>
      <PageHead
        title="Website CMS"
        sub={
          hasUnpublished
            ? `Draft v${draft.version} · Unpublished changes`
            : `Published v${draft.version}${draft.publishedAt ? ` · ${formatDate(draft.publishedAt)}` : ''}`
        }
        actions={
          <>
            <button type="button" className="btn btn--ghost btn--sm" onClick={handleResetDefaults} disabled={saving || publishing}>
              Reset defaults
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={handleSaveDraft} disabled={saving || publishing}>
              {saving ? <Spinner /> : 'Save draft'}
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={handleOpenPreview} disabled={saving || publishing}>
              Preview
            </button>
            <button type="button" className="btn btn--sm" onClick={handlePublish} disabled={saving || publishing}>
              {publishing ? <Spinner /> : 'Publish live'}
            </button>
          </>
        }
      />

      {actionError && (
        <div className="notice notice--err mb-16" role="alert" style={{ wordBreak: 'break-word' }}>
          {actionError}
        </div>
      )}

      <div className="cms-tabs" role="tablist" aria-label="Website CMS sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`cms-tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ---------------- TAB 1: HERO ---------------- */}
      {tab === 'hero' && (
        <div className="stack gap-24">
          <div className="row between">
            <p className="muted">Configure homepage hero banners with separate desktop and mobile images. Up to 5 hero sections.</p>
            <button
              type="button"
              className="btn btn--sm"
              disabled={draft.heroes.length >= 5}
              onClick={() => {
                const nextHero: CmsHeroSection = {
                  id: makeUid('hero'),
                  enabled: true,
                  eyebrow: 'New Season',
                  titleLine1: 'New',
                  titleLine2: 'Editorial',
                  subtitle: 'Limited-edition luxury tailoring crafted in small ateliers.',
                  primaryCta: { label: 'Discover', link: '/collections' },
                  secondaryCta: { label: 'Shop all', link: '/shop' },
                  image: {
                    desktopUrl: draft.heroes[0]?.image.desktopUrl ?? DEFAULT_SITE_CONTENT.heroes[0].image.desktopUrl,
                    mobileUrl: draft.heroes[0]?.image.mobileUrl ?? '',
                    alt: 'Hero editorial banner',
                  },
                };
                updateDraft((prev) => ({ ...prev, heroes: [...prev.heroes, nextHero] }));
              }}
            >
              Add hero section
            </button>
          </div>

          {draft.heroes.map((hero, idx) => {
            const setHero = (patch: Partial<CmsHeroSection>) =>
              updateDraft((prev) => ({
                ...prev,
                heroes: prev.heroes.map((h, i) => (i === idx ? { ...h, ...patch } : h)),
              }));
            const moveHero = (dir: -1 | 1) => {
              const target = idx + dir;
              if (target < 0 || target >= draft.heroes.length) return;
              updateDraft((prev) => {
                const copy = [...prev.heroes];
                [copy[idx], copy[target]] = [copy[target], copy[idx]];
                return { ...prev, heroes: copy };
              });
            };
            const removeHero = () => {
              if (draft.heroes.length <= 1) {
                toast.error('At least one hero entry is kept; disable it instead to hide it on the homepage.');
                return;
              }
              updateDraft((prev) => ({ ...prev, heroes: prev.heroes.filter((_, i) => i !== idx) }));
            };

            return (
              <div key={hero.id} className="cms-card stack gap-16">
                <div className="cms-card__head">
                  <div className="row gap-16">
                    <strong>Hero #{idx + 1}</strong>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={hero.enabled}
                        onChange={(e) => setHero({ enabled: e.target.checked })}
                      />
                      {hero.enabled ? 'Enabled' : 'Disabled'}
                    </label>
                  </div>
                  <div className="row gap-8">
                    <button type="button" className="textbtn" onClick={() => moveHero(-1)} disabled={idx === 0}>Up</button>
                    <button type="button" className="textbtn" onClick={() => moveHero(1)} disabled={idx === draft.heroes.length - 1}>Down</button>
                    <button type="button" className="textbtn" onClick={removeHero}>Remove</button>
                  </div>
                </div>

                <div className="form-grid">
                  <TextInput label="Eyebrow" value={hero.eyebrow} onChange={(e) => setHero({ eyebrow: e.target.value })} />
                  <TextInput label="Heading line 1" value={hero.titleLine1} onChange={(e) => setHero({ titleLine1: e.target.value })} />
                  <TextInput label="Heading line 2 (italic)" value={hero.titleLine2} onChange={(e) => setHero({ titleLine2: e.target.value })} />
                  <div className="full">
                    <TextArea label="Subtitle" value={hero.subtitle} onChange={(e) => setHero({ subtitle: e.target.value })} style={{ minHeight: 80 }} />
                  </div>
                  <TextInput
                    label="Primary CTA label"
                    value={hero.primaryCta.label}
                    onChange={(e) => setHero({ primaryCta: { ...hero.primaryCta, label: e.target.value } })}
                  />
                  <TextInput
                    label="Primary CTA link"
                    value={hero.primaryCta.link}
                    onChange={(e) => setHero({ primaryCta: { ...hero.primaryCta, link: e.target.value } })}
                  />
                  <TextInput
                    label="Secondary CTA label (optional)"
                    value={hero.secondaryCta?.label ?? ''}
                    onChange={(e) =>
                      setHero({
                        secondaryCta: { label: e.target.value, link: hero.secondaryCta?.link ?? '/shop' },
                      })
                    }
                  />
                  <TextInput
                    label="Secondary CTA link"
                    value={hero.secondaryCta?.link ?? ''}
                    onChange={(e) =>
                      setHero({
                        secondaryCta: { label: hero.secondaryCta?.label ?? '', link: e.target.value },
                      })
                    }
                  />
                </div>

                <ResponsiveImageEditor
                  label="Hero photography (desktop & mobile)"
                  value={hero.image}
                  onChange={(image) => setHero({ image })}
                  assets={assets}
                  onUploaded={registerUploadedAsset}
                  onRefreshAssets={refreshAssets}
                  folder="cms/hero"
                />
              </div>
            );
          })}
        </div>
      )}

      {/* ---------------- TAB 2: HOMEPAGE SECTIONS ---------------- */}
      {tab === 'sections' && (
        <div className="stack gap-24">
          <div className="panel row between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <p className="muted">Reorder, toggle, edit, or add homepage sections ({draft.homeSections.length} / 20).</p>
            <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
              <select
                className="select"
                value={newSectionType}
                onChange={(e) => setNewSectionType(e.target.value as CmsHomeSectionType)}
                aria-label="New section type"
                style={{ height: 40 }}
              >
                {Object.entries(SECTION_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn--sm"
                disabled={draft.homeSections.length >= 20}
                onClick={() => {
                  const baseSection: CmsHomeSection = {
                    id: makeUid('sec'),
                    type: newSectionType,
                    enabled: true,
                    eyebrow: newSectionType === 'promo_banner' ? 'Limited Release' : 'Editorial',
                    title: SECTION_LABELS[newSectionType],
                    description: 'Curated ELYON VOSS showcase.',
                    theme: newSectionType === 'editorial_split' || newSectionType === 'maison_banner' ? 'dark' : 'light',
                    cta: { label: 'Explore', link: '/shop' },
                    ...(newSectionType === 'marquee' ? { marqueeItems: ['Numbered editions', 'Designed in Paris', 'Worn for decades'] } : {}),
                    ...(newSectionType === 'products_grid' ? { productSource: 'newest', featuredProductIds: [], maxItems: 4 } : {}),
                    ...(newSectionType === 'collections_showcase' ? { featuredCollectionIds: [], maxItems: 3 } : {}),
                    ...(newSectionType === 'editorial_split' || newSectionType === 'promo_banner'
                      ? { image: { desktopUrl: DEFAULT_SITE_CONTENT.heroes[0].image.desktopUrl, mobileUrl: '', alt: 'Editorial visual' } }
                      : {}),
                  };
                  updateDraft((prev) => ({ ...prev, homeSections: [...prev.homeSections, baseSection] }));
                }}
              >
                Add section
              </button>
            </div>
          </div>

          {draft.homeSections.map((sec, idx) => {
            const setSec = (patch: Partial<CmsHomeSection>) =>
              updateDraft((prev) => ({
                ...prev,
                homeSections: prev.homeSections.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
              }));
            const moveSec = (dir: -1 | 1) => {
              const target = idx + dir;
              if (target < 0 || target >= draft.homeSections.length) return;
              updateDraft((prev) => {
                const copy = [...prev.homeSections];
                [copy[idx], copy[target]] = [copy[target], copy[idx]];
                return { ...prev, homeSections: copy };
              });
            };
            const removeSec = () => {
              updateDraft((prev) => ({
                ...prev,
                homeSections: prev.homeSections.filter((_, i) => i !== idx),
              }));
            };

            const filteredProducts = products.filter((p) => {
              if (!productFilter.trim()) return true;
              const t = productFilter.toLowerCase();
              return p.name.toLowerCase().includes(t) || p.category.toLowerCase().includes(t);
            });

            return (
              <div key={sec.id} className="cms-card stack gap-16">
                <div className="cms-card__head">
                  <div className="row gap-16" style={{ flexWrap: 'wrap' }}>
                    <strong>{idx + 1}. {SECTION_LABELS[sec.type]}</strong>
                    <span className="cms-badge">{sec.type}</span>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={sec.enabled}
                        onChange={(e) => setSec({ enabled: e.target.checked })}
                      />
                      {sec.enabled ? 'Visible' : 'Hidden'}
                    </label>
                  </div>
                  <div className="row gap-8">
                    <button type="button" className="textbtn" onClick={() => moveSec(-1)} disabled={idx === 0}>Move up</button>
                    <button type="button" className="textbtn" onClick={() => moveSec(1)} disabled={idx === draft.homeSections.length - 1}>Move down</button>
                    <button type="button" className="textbtn" onClick={removeSec}>Remove</button>
                  </div>
                </div>

                {sec.type === 'marquee' ? (
                  <TextArea
                    label="Ticker statements (one per line)"
                    value={(sec.marqueeItems ?? []).join('\n')}
                    onChange={(e) =>
                      setSec({ marqueeItems: e.target.value.split('\n') })
                    }
                    style={{ minHeight: 110 }}
                  />
                ) : (
                  <>
                    <div className="form-grid">
                      <TextInput label="Eyebrow" value={sec.eyebrow} onChange={(e) => setSec({ eyebrow: e.target.value })} />
                      <Field label="Theme">
                        <select
                          className="input"
                          value={sec.theme}
                          onChange={(e) => setSec({ theme: e.target.value as 'light' | 'dark' })}
                        >
                          <option value="light">Light</option>
                          <option value="dark">Dark</option>
                        </select>
                      </Field>
                      <TextInput label="Title" value={sec.title} onChange={(e) => setSec({ title: e.target.value })} />
                      <TextInput label="Italic title suffix (optional)" value={sec.titleItalic ?? ''} onChange={(e) => setSec({ titleItalic: e.target.value })} />
                      <div className="full">
                        <TextArea
                          label="Description"
                          value={sec.description}
                          onChange={(e) => setSec({ description: e.target.value })}
                          style={{ minHeight: 76 }}
                        />
                      </div>
                      <TextInput
                        label="CTA label"
                        value={sec.cta?.label ?? ''}
                        onChange={(e) => setSec({ cta: { label: e.target.value, link: sec.cta?.link ?? '/shop' } })}
                      />
                      <TextInput
                        label="CTA link"
                        value={sec.cta?.link ?? ''}
                        onChange={(e) => setSec({ cta: { label: sec.cta?.label ?? '', link: e.target.value } })}
                      />
                    </div>

                    {sec.type === 'products_grid' && (
                      <div className="stack gap-12">
                        <div className="form-grid">
                          <Field label="Product source">
                            <select
                              className="input"
                              value={sec.productSource ?? 'newest'}
                              onChange={(e) =>
                                setSec({ productSource: e.target.value as CmsHomeSection['productSource'] })
                              }
                            >
                              <option value="newest">Newest arrivals</option>
                              <option value="limited">Limited editions</option>
                              <option value="curated">Curated manual selection</option>
                              <option value="all">All active products</option>
                            </select>
                          </Field>
                          <TextInput
                            label="Max items to display"
                            type="number"
                            min="1"
                            max="24"
                            value={String(sec.maxItems ?? 8)}
                            onChange={(e) => setSec({ maxItems: Number(e.target.value) || 8 })}
                          />
                        </div>

                        {sec.productSource === 'curated' && (
                          <div className="stack gap-8">
                            <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                              <span className="eyebrow muted">
                                Featured products ({(sec.featuredProductIds ?? []).length} selected)
                              </span>
                              <input
                                className="input"
                                placeholder="Filter products…"
                                value={productFilter}
                                onChange={(e) => setProductFilter(e.target.value)}
                                style={{ height: 34, width: 220 }}
                              />
                            </div>
                            <div className="cms-picklist">
                              {filteredProducts.map((p) => {
                                const selected = (sec.featuredProductIds ?? []).includes(p.id);
                                return (
                                  <label key={p.id} className="check">
                                    <input
                                      type="checkbox"
                                      checked={selected}
                                      onChange={(e) => {
                                        const cur = sec.featuredProductIds ?? [];
                                        setSec({
                                          featuredProductIds: e.target.checked
                                            ? [...cur, p.id]
                                            : cur.filter((id) => id !== p.id),
                                        });
                                      }}
                                    />
                                    <span>{p.name}</span>
                                    <span className="muted" style={{ fontSize: 11 }}>({p.category} · {p.status})</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {sec.type === 'collections_showcase' && (
                      <div className="stack gap-12">
                        <TextInput
                          label="Max collections to display"
                          type="number"
                          min="1"
                          max="12"
                          value={String(sec.maxItems ?? 3)}
                          onChange={(e) => setSec({ maxItems: Number(e.target.value) || 3 })}
                        />
                        <div className="stack gap-8">
                          <span className="eyebrow muted">
                            Featured collections (leave all unchecked to show published collections automatically)
                          </span>
                          <div className="cms-picklist">
                            {collections.map((c) => {
                              const selected = (sec.featuredCollectionIds ?? []).includes(c.id);
                              return (
                                <label key={c.id} className="check">
                                  <input
                                    type="checkbox"
                                    checked={selected}
                                    onChange={(e) => {
                                      const cur = sec.featuredCollectionIds ?? [];
                                      setSec({
                                        featuredCollectionIds: e.target.checked
                                          ? [...cur, c.id]
                                          : cur.filter((id) => id !== c.id),
                                      });
                                    }}
                                  />
                                  <span>{c.name}</span>
                                  <span className="muted" style={{ fontSize: 11 }}>({c.season} · {c.status})</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    {(sec.type === 'editorial_split' || sec.type === 'promo_banner') && (
                      <div className="stack gap-16">
                        {sec.type === 'editorial_split' && (
                          <Field label="Optional linked collection (fallback image if custom image empty)">
                            <select
                              className="input"
                              value={sec.collectionId ?? ''}
                              onChange={(e) => setSec({ collectionId: e.target.value })}
                            >
                              <option value="">None</option>
                              {collections.map((c) => (
                                <option key={c.id} value={c.id}>{c.name} ({c.season})</option>
                              ))}
                            </select>
                          </Field>
                        )}
                        <ResponsiveImageEditor
                          label="Section visual (desktop & mobile)"
                          value={sec.image ?? { desktopUrl: '', mobileUrl: '', alt: sec.title }}
                          onChange={(image) => setSec({ image })}
                          assets={assets}
                          onUploaded={registerUploadedAsset}
                          onRefreshAssets={refreshAssets}
                          folder="cms/sections"
                        />
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ---------------- TAB 3: ANNOUNCEMENT & FOOTER ---------------- */}
      {tab === 'chrome' && (
        <div className="stack gap-24">
          <div className="panel stack gap-16">
            <h3>Announcement Bar</h3>
            <label className="check">
              <input
                type="checkbox"
                checked={draft.announcement.enabled}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    announcement: { ...prev.announcement, enabled: e.target.checked },
                  }))
                }
              />
              Enable top announcement bar
            </label>
            <div className="form-grid">
              <TextInput
                label="Announcement text"
                value={draft.announcement.text}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    announcement: { ...prev.announcement, text: e.target.value },
                  }))
                }
              />
              <TextInput
                label="Optional link (e.g. /shop?limited=1)"
                value={draft.announcement.link ?? ''}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    announcement: { ...prev.announcement, link: e.target.value },
                  }))
                }
              />
            </div>
          </div>

          <div className="panel stack gap-24">
            <h3>Footer Content</h3>
            <div className="form-grid">
              <div className="full">
                <TextInput
                  label="Newsletter heading"
                  value={draft.footer.newsletterHeading}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      footer: { ...prev.footer, newsletterHeading: e.target.value },
                    }))
                  }
                />
              </div>
              <TextInput
                label="Footer brand wordmark"
                value={draft.footer.brandWordmark}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    footer: { ...prev.footer, brandWordmark: e.target.value },
                  }))
                }
              />
              <TextInput
                label="Copyright text"
                value={draft.footer.copyrightText}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    footer: { ...prev.footer, copyrightText: e.target.value },
                  }))
                }
              />
              <TextInput
                label="Locations line"
                value={draft.footer.locationsText}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    footer: { ...prev.footer, locationsText: e.target.value },
                  }))
                }
              />
            </div>

            <div className="row between">
              <h4>Navigation Columns ({draft.footer.columns.length} / 4)</h4>
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                disabled={draft.footer.columns.length >= 4}
                onClick={() =>
                  updateDraft((prev) => ({
                    ...prev,
                    footer: {
                      ...prev.footer,
                      columns: [...prev.footer.columns, { heading: 'New Column', links: [{ label: 'Link', to: '/shop' }] }],
                    },
                  }))
                }
              >
                Add column
              </button>
            </div>

            <div className="cms-imggrid">
              {draft.footer.columns.map((col, ci) => {
                const setCol = (patch: Partial<CmsFooterColumn>) =>
                  updateDraft((prev) => ({
                    ...prev,
                    footer: {
                      ...prev.footer,
                      columns: prev.footer.columns.map((x, idx) => (idx === ci ? { ...x, ...patch } : x)),
                    },
                  }));
                return (
                  <div key={ci} className="cms-imgbox">
                    <div className="row between">
                      <span className="eyebrow">Column {ci + 1}</span>
                      <button
                        type="button"
                        className="textbtn"
                        onClick={() =>
                          updateDraft((prev) => ({
                            ...prev,
                            footer: {
                              ...prev.footer,
                              columns: prev.footer.columns.filter((_, idx) => idx !== ci),
                            },
                          }))
                        }
                      >
                        Remove
                      </button>
                    </div>
                    <TextInput
                      label="Heading"
                      value={col.heading}
                      onChange={(e) => setCol({ heading: e.target.value })}
                    />
                    {col.links.map((lnk, li) => (
                      <div key={li} className="row gap-8" style={{ alignItems: 'end' }}>
                        <TextInput
                          label="Label"
                          value={lnk.label}
                          onChange={(e) =>
                            setCol({
                              links: col.links.map((x, i) => (i === li ? { ...x, label: e.target.value } : x)),
                            })
                          }
                        />
                        <TextInput
                          label="Path / URL"
                          value={lnk.to}
                          onChange={(e) =>
                            setCol({
                              links: col.links.map((x, i) => (i === li ? { ...x, to: e.target.value } : x)),
                            })
                          }
                        />
                        <button
                          type="button"
                          className="textbtn"
                          style={{ paddingBottom: 12 }}
                          onClick={() => setCol({ links: col.links.filter((_, i) => i !== li) })}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn--sm btn--ghost"
                      disabled={col.links.length >= 10}
                      onClick={() => setCol({ links: [...col.links, { label: 'New link', to: '/' }] })}
                    >
                      Add link
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 4: ABOUT & PROMO ---------------- */}
      {tab === 'about' && (
        <div className="stack gap-24">
          <div className="panel stack gap-16">
            <h3>About Page — Hero & Lead Statement</h3>
            <div className="form-grid">
              <TextInput
                label="Hero eyebrow"
                value={draft.about.heroEyebrow}
                onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, heroEyebrow: e.target.value } }))}
              />
              <TextInput
                label="Hero title line 1"
                value={draft.about.heroTitleLine1}
                onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, heroTitleLine1: e.target.value } }))}
              />
              <TextInput
                label="Hero title line 2 (italic)"
                value={draft.about.heroTitleLine2}
                onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, heroTitleLine2: e.target.value } }))}
              />
              <div className="full">
                <TextArea
                  label="Lead manifesto statement"
                  value={draft.about.leadStatement}
                  onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, leadStatement: e.target.value } }))}
                  style={{ minHeight: 100 }}
                />
              </div>
            </div>
            <ResponsiveImageEditor
              label="About Hero Image"
              value={draft.about.heroImage}
              onChange={(heroImage) => updateDraft((p) => ({ ...p, about: { ...p.about, heroImage } }))}
              assets={assets}
              onUploaded={registerUploadedAsset}
              onRefreshAssets={refreshAssets}
              folder="cms/about"
            />
          </div>

          <div className="panel stack gap-16">
            <h3>Craft Block</h3>
            <div className="form-grid">
              <TextInput
                label="Eyebrow"
                value={draft.about.craftEyebrow}
                onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, craftEyebrow: e.target.value } }))}
              />
              <TextInput
                label="Heading"
                value={draft.about.craftHeading}
                onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, craftHeading: e.target.value } }))}
              />
              <div className="full">
                <TextArea
                  label="Body copy"
                  value={draft.about.craftBody}
                  onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, craftBody: e.target.value } }))}
                  style={{ minHeight: 90 }}
                />
              </div>
            </div>
            <ResponsiveImageEditor
              label="Craft Photography"
              value={draft.about.craftImage}
              onChange={(craftImage) => updateDraft((p) => ({ ...p, about: { ...p.about, craftImage } }))}
              assets={assets}
              onUploaded={registerUploadedAsset}
              onRefreshAssets={refreshAssets}
              folder="cms/about"
            />
          </div>

          <div className="panel stack gap-16">
            <h3>Limited Edition Block & Closing Banner</h3>
            <div className="form-grid">
              <TextInput
                label="Edition eyebrow"
                value={draft.about.editionEyebrow}
                onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, editionEyebrow: e.target.value } }))}
              />
              <TextInput
                label="Edition heading"
                value={draft.about.editionHeading}
                onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, editionHeading: e.target.value } }))}
              />
              <div className="full">
                <TextArea
                  label="Edition body copy"
                  value={draft.about.editionBody}
                  onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, editionBody: e.target.value } }))}
                  style={{ minHeight: 90 }}
                />
              </div>
              <TextInput
                label="Edition CTA label"
                value={draft.about.editionCta.label}
                onChange={(e) =>
                  updateDraft((p) => ({ ...p, about: { ...p.about, editionCta: { ...p.about.editionCta, label: e.target.value } } }))
                }
              />
              <TextInput
                label="Edition CTA link"
                value={draft.about.editionCta.link}
                onChange={(e) =>
                  updateDraft((p) => ({ ...p, about: { ...p.about, editionCta: { ...p.about.editionCta, link: e.target.value } } }))
                }
              />
            </div>
            <ResponsiveImageEditor
              label="Edition Photography"
              value={draft.about.editionImage}
              onChange={(editionImage) => updateDraft((p) => ({ ...p, about: { ...p.about, editionImage } }))}
              assets={assets}
              onUploaded={registerUploadedAsset}
              onRefreshAssets={refreshAssets}
              folder="cms/about"
            />
            <div className="form-grid mt-16">
              <TextInput
                label="Closing banner heading"
                value={draft.about.closingHeading}
                onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, closingHeading: e.target.value } }))}
              />
              <TextInput
                label="Closing banner italic word"
                value={draft.about.closingHeadingItalic}
                onChange={(e) => updateDraft((p) => ({ ...p, about: { ...p.about, closingHeadingItalic: e.target.value } }))}
              />
              <TextInput
                label="Closing CTA label"
                value={draft.about.closingCta.label}
                onChange={(e) =>
                  updateDraft((p) => ({ ...p, about: { ...p.about, closingCta: { ...p.about.closingCta, label: e.target.value } } }))
                }
              />
              <TextInput
                label="Closing CTA link"
                value={draft.about.closingCta.link}
                onChange={(e) =>
                  updateDraft((p) => ({ ...p, about: { ...p.about, closingCta: { ...p.about.closingCta, link: e.target.value } } }))
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* ---------------- TAB 5: COLLECTIONS ---------------- */}
      {tab === 'collections' && (
        <div className="stack gap-16">
          <p className="muted">Update collection desktop & mobile banners, editorial descriptions, featured toggles, and visibility.</p>
          {collections.length === 0 ? (
            <div className="panel">No collections found.</div>
          ) : (
            <div className="cms-media-grid">
              {collections.map((c) => (
                <div key={c.id} className="cms-media-card">
                  {c.heroImage?.url && <img className="cms-media-card__img" src={c.heroImage.url} alt={c.name} />}
                  <div className="cms-media-card__body">
                    <div className="row between">
                      <strong>{c.name}</strong>
                      <StatusPill value={c.status} />
                    </div>
                    <span className="muted" style={{ fontSize: 12 }}>{c.season} · {c.featured ? 'Featured' : 'Standard'}</span>
                    <p className="muted" style={{ fontSize: 12 }}>{c.description.slice(0, 110)}{c.description.length > 110 ? '…' : ''}</p>
                    <button type="button" className="btn btn--sm mt-8" onClick={() => setEditingCol(clone(c))}>
                      Edit banners & copy
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {editingCol && (
            <Modal title={`Edit Collection — ${editingCol.name}`} onClose={() => setEditingCol(null)}>
              <div className="stack gap-16">
                <div className="form-grid">
                  <TextInput
                    label="Collection name"
                    value={editingCol.name}
                    onChange={(e) => setEditingCol({ ...editingCol, name: e.target.value })}
                  />
                  <TextInput
                    label="Season"
                    value={editingCol.season}
                    onChange={(e) => setEditingCol({ ...editingCol, season: e.target.value })}
                  />
                  <Field label="Visibility">
                    <select
                      className="input"
                      value={editingCol.status}
                      onChange={(e) => setEditingCol({ ...editingCol, status: e.target.value as Collection['status'] })}
                    >
                      <option value="published">Published (Visible on storefront)</option>
                      <option value="draft">Draft (Hidden from storefront)</option>
                    </select>
                  </Field>
                  <label className="check" style={{ alignSelf: 'end', paddingBottom: 10 }}>
                    <input
                      type="checkbox"
                      checked={editingCol.featured}
                      onChange={(e) => setEditingCol({ ...editingCol, featured: e.target.checked })}
                    />
                    Featured collection
                  </label>
                  <div className="full">
                    <TextArea
                      label="Description"
                      value={editingCol.description}
                      onChange={(e) => setEditingCol({ ...editingCol, description: e.target.value })}
                      style={{ minHeight: 90 }}
                    />
                  </div>
                </div>

                <div className="cms-imggrid">
                  <div className="cms-imgbox">
                    <span className="eyebrow">Desktop Banner</span>
                    {editingCol.heroImage.url && <img className="cms-imgbox__preview" src={editingCol.heroImage.url} alt={editingCol.name} />}
                    <TextInput
                      label="Desktop URL"
                      value={editingCol.heroImage.url}
                      onChange={(e) =>
                        setEditingCol({ ...editingCol, heroImage: { ...editingCol.heroImage, url: e.target.value } })
                      }
                    />
                    {!isMockMode && (
                      <Field label={colUploading === 'desktop' ? 'Uploading…' : 'Upload desktop banner'}>
                        <input
                          className="input"
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          disabled={colUploading !== null}
                          onChange={async (e) => {
                            const input = e.target;
                            const file = input.files?.[0];
                            if (!file) return;
                            setColUploading('desktop');
                            try {
                              const existingAsset = editingCol.heroImage.url
                                ? assets.find((a) => a.url === editingCol.heroImage.url)
                                : undefined;
                              const asset =
                                existingAsset && services.media.replace
                                  ? await services.media.replace(existingAsset, file, { folder: 'collections', variant: 'desktop' })
                                  : await services.media.upload(file, { folder: 'collections', variant: 'desktop' });
                              registerUploadedAsset(asset);
                              if (existingAsset) refreshAssets();
                              setEditingCol((prev) => (prev ? { ...prev, heroImage: { url: asset.url, alt: prev.name } } : prev));
                              toast.success('Desktop banner uploaded');
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : 'Upload failed');
                            } finally {
                              input.value = '';
                              setColUploading(null);
                            }
                          }}
                        />
                      </Field>
                    )}
                  </div>

                  <div className="cms-imgbox">
                    <div className="row between">
                      <span className="eyebrow">Mobile Banner (optional)</span>
                      {editingCol.mobileHeroImage?.url && (
                        <button
                          type="button"
                          className="textbtn"
                          onClick={() => setEditingCol({ ...editingCol, mobileHeroImage: undefined })}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    {editingCol.mobileHeroImage?.url ? (
                      <img className="cms-imgbox__preview--mobile" src={editingCol.mobileHeroImage.url} alt={editingCol.name} />
                    ) : (
                      <div className="cms-imgbox__preview--mobile center muted" style={{ fontSize: 11, textAlign: 'center', padding: 8 }}>
                        Uses desktop banner
                      </div>
                    )}
                    <TextInput
                      label="Mobile URL"
                      value={editingCol.mobileHeroImage?.url ?? ''}
                      onChange={(e) =>
                        setEditingCol({
                          ...editingCol,
                          mobileHeroImage: e.target.value ? { url: e.target.value, alt: editingCol.name } : undefined,
                        })
                      }
                    />
                    {!isMockMode && (
                      <Field label={colUploading === 'mobile' ? 'Uploading…' : 'Upload mobile banner'}>
                        <input
                          className="input"
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          disabled={colUploading !== null}
                          onChange={async (e) => {
                            const input = e.target;
                            const file = input.files?.[0];
                            if (!file) return;
                            setColUploading('mobile');
                            try {
                              const currentUrl = editingCol.mobileHeroImage?.url;
                              const existingAsset = currentUrl ? assets.find((a) => a.url === currentUrl) : undefined;
                              const asset =
                                existingAsset && services.media.replace
                                  ? await services.media.replace(existingAsset, file, { folder: 'collections', variant: 'mobile' })
                                  : await services.media.upload(file, { folder: 'collections', variant: 'mobile' });
                              registerUploadedAsset(asset);
                              if (existingAsset) refreshAssets();
                              setEditingCol((prev) => (prev ? { ...prev, mobileHeroImage: { url: asset.url, alt: prev.name } } : prev));
                              toast.success('Mobile banner uploaded');
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : 'Upload failed');
                            } finally {
                              input.value = '';
                              setColUploading(null);
                            }
                          }}
                        />
                      </Field>
                    )}
                  </div>
                </div>

                <div className="row gap-16">
                  <button
                    type="button"
                    className="btn"
                    disabled={colBusy || colUploading !== null}
                    onClick={async () => {
                      setColBusy(true);
                      try {
                        const updated = await services.products.updateCollection(editingCol.id, {
                          name: editingCol.name,
                          season: editingCol.season,
                          description: editingCol.description,
                          status: editingCol.status,
                          featured: editingCol.featured,
                          heroImage: editingCol.heroImage,
                          mobileHeroImage: editingCol.mobileHeroImage,
                        });
                        setCollections((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                        setEditingCol(null);
                        toast.success('Collection updated');
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : 'Unable to save collection');
                      } finally {
                        setColBusy(false);
                      }
                    }}
                  >
                    {colBusy ? <Spinner /> : 'Save collection'}
                  </button>
                  <button type="button" className="btn btn--ghost" onClick={() => setEditingCol(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            </Modal>
          )}
        </div>
      )}

      {/* ---------------- TAB 6: MEDIA LIBRARY ---------------- */}
      {tab === 'media' && (
        <div className="stack gap-24">
          <div className="panel row between" style={{ flexWrap: 'wrap', gap: 16 }}>
            <div className="stack gap-4">
              <h3>Upload New Image</h3>
              <p className="muted" style={{ fontSize: 12 }}>
                JPEG, PNG, WebP, or GIF up to 5 MB. Unused images can be deleted below.
              </p>
            </div>
            <div className="row gap-12" style={{ flexWrap: 'wrap', alignItems: 'end' }}>
              <Field label="Variant tag">
                <select
                  className="select"
                  value={mediaVariant}
                  onChange={(e) => setMediaVariant(e.target.value as MediaAsset['variant'])}
                  style={{ height: 40 }}
                >
                  <option value="general">General</option>
                  <option value="desktop">Desktop</option>
                  <option value="mobile">Mobile</option>
                </select>
              </Field>
              <Field label={mediaUploading ? 'Uploading…' : 'Choose file'}>
                <input
                  className="input"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  disabled={mediaUploading}
                  onChange={async (e) => {
                    const input = e.target;
                    const file = input.files?.[0];
                    if (!file) return;
                    setMediaUploading(true);
                    try {
                      const asset = await services.media.upload(file, { folder: 'cms', variant: mediaVariant });
                      registerUploadedAsset(asset);
                      toast.success('Image uploaded to Media Library');
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'Unable to upload');
                    } finally {
                      input.value = '';
                      setMediaUploading(false);
                    }
                  }}
                />
              </Field>
              {services.media.cleanupAbandoned && !isMockMode && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={mediaUploading}
                  onClick={async () => {
                    setMediaUploading(true);
                    try {
                      const res = await services.media.cleanupAbandoned!({ dryRun: false, minAgeMinutes: 60 });
                      toast.success(
                        res.deleted.length > 0
                          ? `Cleaned up ${res.deleted.length} abandoned file(s)`
                          : 'No abandoned files found',
                      );
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'Unable to clean up abandoned files');
                    } finally {
                      setMediaUploading(false);
                    }
                  }}
                >
                  Clean up abandoned
                </button>
              )}
            </div>
          </div>

          {assets.length === 0 ? (
            <div className="panel muted">No uploaded assets in the library yet.</div>
          ) : (
            <div className="cms-media-grid">
              {assets.map((asset) => {
                const inUse = usedUrls.has(asset.url);
                const providerLabel =
                  asset.storageProvider === 'cloudflare_r2'
                    ? 'Cloudflare R2'
                    : asset.storageProvider === 'firebase_storage'
                      ? 'Firebase Storage'
                      : 'Legacy Media';
                return (
                  <div key={asset.id} className="cms-media-card">
                    <img className="cms-media-card__img" src={asset.url} alt={asset.name} />
                    <div className="cms-media-card__body">
                      <div style={{ fontSize: 12, wordBreak: 'break-word', fontWeight: 400 }}>{asset.name}</div>
                      <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                        <span className={`cms-badge ${inUse ? 'cms-badge--ok' : 'cms-badge--warn'}`}>
                          {inUse ? 'In use' : 'Unused'}
                        </span>
                        <span className="cms-badge">{asset.variant}</span>
                        <span className="cms-badge">{providerLabel}</span>
                      </div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        {formatBytes(asset.sizeBytes)}
                        {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ''}
                      </div>
                      <div className="row between mt-8" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="textbtn"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(asset.url);
                              toast.success('URL copied');
                            } catch {
                              toast.error('Unable to copy URL');
                            }
                          }}
                        >
                          Copy URL
                        </button>
                        {!isMockMode && services.media.replace && (
                          <label
                            className="textbtn"
                            style={{
                              cursor: replacingAssetId === asset.id ? 'wait' : 'pointer',
                              opacity: replacingAssetId === asset.id ? 0.6 : 1,
                            }}
                            title={
                              inUse
                                ? 'Upload replacement to R2 (existing file stays intact while referenced)'
                                : 'Replace unused image safely in R2'
                            }
                          >
                            {replacingAssetId === asset.id ? 'Replacing…' : 'Replace'}
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp,image/gif"
                              style={{ display: 'none' }}
                              disabled={replacingAssetId === asset.id || deletingAssetId === asset.id}
                              onChange={async (e) => {
                                const input = e.target;
                                const file = input.files?.[0];
                                if (!file || !services.media.replace) return;
                                setReplacingAssetId(asset.id);
                                try {
                                  const nextAsset = await services.media.replace(asset, file, { variant: asset.variant });
                                  registerUploadedAsset(nextAsset);
                                  let swappedCount = 0;
                                  if (draft) {
                                    const res = replaceCmsUrl(draft, asset.url, nextAsset.url);
                                    swappedCount = res.replacedCount;
                                    if (swappedCount > 0) {
                                      updateDraft(() => res.next);
                                    }
                                  }
                                  refreshAssets();
                                  toast.success(
                                    swappedCount > 0
                                      ? 'Image replaced in draft (published image kept until you publish)'
                                      : 'Image replaced in R2',
                                  );
                                } catch (err) {
                                  toast.error(err instanceof Error ? err.message : 'Unable to replace image');
                                } finally {
                                  input.value = '';
                                  setReplacingAssetId(null);
                                }
                              }}
                            />
                          </label>
                        )}
                        <button
                          type="button"
                          className="textbtn"
                          disabled={inUse || deletingAssetId === asset.id || replacingAssetId === asset.id}
                          title={inUse ? 'In use by products, collections, or CMS' : 'Delete unused image'}
                          onClick={async () => {
                            if (inUse) return;
                            setDeletingAssetId(asset.id);
                            try {
                              await services.media.remove(asset);
                              setAssets((prev) => prev.filter((x) => x.id !== asset.id));
                              toast.success('Unused image deleted');
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : 'Unable to delete image');
                            } finally {
                              setDeletingAssetId(null);
                            }
                          }}
                        >
                          {deletingAssetId === asset.id ? 'Deleting…' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {previewOpen && <PreviewModal onClose={() => setPreviewOpen(false)} />}
    </>
  );
}
