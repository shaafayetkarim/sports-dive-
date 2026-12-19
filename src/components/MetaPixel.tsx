'use client';

import Script from 'next/script';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

const PIXEL_ID = '3247003572156693';
const AM_STORAGE_KEY = 'sd_am_data';

export type PixelUserData = {
  em?: string;
  ph?: string;
  fn?: string;
  ln?: string;
  ct?: string;
  zp?: string;
  country?: string;
};

/**
 * Extracts numeric ID from Shopify Global ID (e.g. "gid://shopify/Product/123456" -> "123456")
 */
export function extractId(gid: string): string {
  if (!gid) return '';
  return gid.includes('/') ? gid.split('/').pop() || gid : gid;
}

/**
 * Returns matching ID variations (both clean numeric ID and GID) so Meta Commerce
 * Manager / Advantage+ Catalog Ads matches items with 100% accuracy regardless
 * of feed ID format.
 */
export function getPixelContentIds(...rawIds: (string | undefined | null)[]): string[] {
  const ids = new Set<string>();
  for (const raw of rawIds) {
    if (!raw) continue;
    const clean = extractId(raw);
    if (clean) ids.add(clean);
    ids.add(raw);
  }
  return Array.from(ids);
}

type FbqFn = {
  (...args: unknown[]): void;
  queue: unknown[];
  callMethod?: (...args: unknown[]) => void;
  loaded: boolean;
  version: string;
  push: unknown;
};

function ensureFbq(): FbqFn | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { fbq?: FbqFn; _fbq?: unknown };

  // Ensure fbq stub is always available so events are never dropped before script loads
  if (!w.fbq) {
    const n: FbqFn = function (...args: unknown[]) {
      if (n.callMethod) {
        n.callMethod.apply(n, args);
      } else {
        n.queue.push(args);
      }
    };
    n.queue = [];
    n.loaded = true;
    n.version = '2.0';
    n.push = n;
    w.fbq = n;
    if (!w._fbq) w._fbq = n;
  }
  return w.fbq;
}

function sendFbq(
  method: 'track' | 'trackCustom',
  eventName: string,
  params?: Record<string, unknown>,
  options?: { eventID?: string },
) {
  const fbq = ensureFbq();
  if (!fbq) return;
  if (params && options?.eventID) {
    fbq(method, eventName, params, { eventID: options.eventID });
  } else if (params) {
    fbq(method, eventName, params);
  } else if (options?.eventID) {
    fbq(method, eventName, {}, { eventID: options.eventID });
  } else {
    fbq(method, eventName);
  }
}

/** Safely call fbq('track', ...) – queues events even before the script loads. */
export function fbPixelEvent(
  eventName: string,
  params?: Record<string, unknown>,
  options?: { eventID?: string },
) {
  sendFbq('track', eventName, params, options);
}

/** Safely call fbq('trackCustom', ...) for custom event names. */
export function fbPixelCustomEvent(
  eventName: string,
  params?: Record<string, unknown>,
  options?: { eventID?: string },
) {
  sendFbq('trackCustom', eventName, params, options);
}

/**
 * Re-initialize Meta Pixel with Manual Advanced Matching data.
 * Meta Pixel hashes these fields automatically with SHA-256 in the browser.
 */
export function fbPixelSetAdvancedMatching(userData: PixelUserData) {
  if (typeof window === 'undefined') return;
  const cleaned: PixelUserData = {};
  if (userData.em) cleaned.em = userData.em.trim().toLowerCase();
  if (userData.ph) cleaned.ph = userData.ph.replace(/\D/g, '');
  if (userData.fn) cleaned.fn = userData.fn.trim().toLowerCase();
  if (userData.ln) cleaned.ln = userData.ln.trim().toLowerCase();
  if (userData.ct) cleaned.ct = userData.ct.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (userData.zp) cleaned.zp = userData.zp.trim().toLowerCase().replace(/\s+/g, '');
  if (userData.country) cleaned.country = userData.country.trim().toLowerCase();

  if (Object.keys(cleaned).length === 0) return;

  try {
    window.sessionStorage.setItem(AM_STORAGE_KEY, JSON.stringify(cleaned));
  } catch {
    // sessionStorage unavailable
  }

  const fbq = ensureFbq();
  if (fbq) {
    fbq('init', PIXEL_ID, cleaned);
  }
}

function isPageViewExcluded(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname.startsWith('/checkout') || pathname.startsWith('/admin');
}

export function MetaPixel() {
  const pathname = usePathname();
  const lastPathRef = useRef<string | null>(null);
  const isAdmin = pathname?.startsWith('/admin') ?? false;
  const skipPageView = isPageViewExcluded(pathname);

  // Fire PageView exactly once per client-side route change (skip /checkout and /admin)
  useEffect(() => {
    if (lastPathRef.current === null) {
      lastPathRef.current = pathname;
      return;
    }
    if (lastPathRef.current === pathname) {
      return;
    }
    lastPathRef.current = pathname;
    if (skipPageView) return;
    fbPixelEvent('PageView');
  }, [pathname, skipPageView]);

  // Never load Meta Pixel at all on admin routes
  if (isAdmin) return null;

  return (
    <>
      <Script
        id="meta-pixel"
        strategy="afterInteractive"
        dangerouslySetInnerHTML={{
          __html: `
            !function(f,b,e,v,n,t,s)
            {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
            n.callMethod.apply(n,arguments):n.queue.push(arguments)};
            if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
            n.queue=[];t=b.createElement(e);t.async=!0;
            t.src=v;s=b.getElementsByTagName(e)[0];
            s.parentNode.insertBefore(t,s)}(window, document,'script',
            'https://connect.facebook.net/en_US/fbevents.js');
            fbq.disablePushState = true;
            var amData = {};
            try {
              var rawAm = window.sessionStorage.getItem('${AM_STORAGE_KEY}');
              if (rawAm) amData = JSON.parse(rawAm);
            } catch (e) {}
            fbq('init', '${PIXEL_ID}', amData);
            if (!window.location.pathname.startsWith('/checkout') && !window.location.pathname.startsWith('/admin')) {
              fbq('track', 'PageView');
            }
          `,
        }}
      />
      {!skipPageView && (
        <noscript>
          <img
            height="1"
            width="1"
            style={{ display: 'none' }}
            src={`https://www.facebook.com/tr?id=${PIXEL_ID}&ev=PageView&noscript=1`}
            alt=""
          />
        </noscript>
      )}
    </>
  );
}
