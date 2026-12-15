import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { DEFAULT_SITE_CONTENT } from '@/content/defaultCms';
import { useAuth } from '@/context/AuthContext';
import { services } from '@/services';
import type { ResponsiveImage, SiteContent } from '@/types/models';

interface CmsContextValue {
  cms: SiteContent;
  loading: boolean;
  isPreview: boolean;
  reload: () => Promise<void>;
}

const CmsContext = createContext<CmsContextValue | null>(null);

export function CmsProvider({ children }: { children: ReactNode }) {
  const { search } = useLocation();
  const { isAdmin, ready } = useAuth();
  const [cms, setCms] = useState<SiteContent>(DEFAULT_SITE_CONTENT);
  const [loading, setLoading] = useState(true);

  const previewParam = new URLSearchParams(search).get('preview');
  const wantsDraft = previewParam === 'cms';
  const isPreview = wantsDraft && ready && isAdmin;

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const data = isPreview ? await services.cms.getDraft() : await services.cms.getPublished();
      setCms(data);
    } catch {
      /* keep current/default content */
    } finally {
      setLoading(false);
    }
  }, [isPreview]);

  useEffect(() => {
    document.documentElement.style.setProperty('--announce-h', cms.announcement.enabled ? '37px' : '0px');
  }, [cms.announcement.enabled]);

  useEffect(() => {
    if (wantsDraft && !ready) return;

    let active = true;
    setLoading(true);
    const loader = isPreview ? services.cms.getDraft() : services.cms.getPublished();
    loader
      .then((data) => {
        if (active) setCms(data);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [wantsDraft, ready, isPreview]);

  return <CmsContext.Provider value={{ cms, loading, isPreview, reload }}>{children}</CmsContext.Provider>;
}

export function useCms(): CmsContextValue {
  const ctx = useContext(CmsContext);
  if (!ctx) throw new Error('useCms must be used inside CmsProvider');
  return ctx;
}

export function useIsMobile(breakpointPx = 760): boolean {
  const [mobile, setMobile] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(`(max-width: ${breakpointPx}px)`).matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(`(max-width: ${breakpointPx}px)`);
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [breakpointPx]);

  return mobile;
}

export function pickResponsiveUrl(image: ResponsiveImage | undefined, isMobile: boolean): string {
  if (!image) return '';
  if (isMobile && image.mobileUrl && image.mobileUrl.trim()) {
    return image.mobileUrl;
  }
  return image.desktopUrl || '';
}
