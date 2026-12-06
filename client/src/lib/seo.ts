import { APP_NAME, type PublicEventDetail } from '@eventra/shared';
import { useEffect } from 'react';

import { clientEnv } from './env';

/**
 * Head metadata for the single-page app. Tags this module manages carry
 * `data-seo` so they are replaced (never duplicated) as routes change.
 *
 * Limitation: metadata is set client-side. Search engines that render
 * JavaScript (Google, Bing) read it; link-preview bots that don't execute
 * JavaScript only see the defaults in index.html.
 */
export interface SeoOptions {
  /** Full page title; route titles are otherwise handled by useDocumentTitle. */
  title?: string | undefined;
  description?: string | null | undefined;
  /** Path (no origin) of the canonical URL; defaults to the current path without query. */
  canonicalPath?: string | undefined;
  image?: string | null | undefined;
  type?: 'website' | 'article' | undefined;
  /** Private, transactional or personal pages: keep them out of search results. */
  noindex?: boolean | undefined;
  jsonLd?: Record<string, unknown> | null | undefined;
}

export const DEFAULT_DESCRIPTION =
  'Discover concerts, workshops, conferences and meetups near you, and book tickets securely on Eventra.';

export function siteOrigin(): string {
  return clientEnv.siteUrl ?? window.location.origin;
}

function setTag(selector: string, create: () => HTMLElement, attr: string, value: string | null) {
  let el = document.head.querySelector<HTMLElement>(`${selector}[data-seo]`);
  if (value === null) {
    el?.remove();
    return;
  }
  if (!el) {
    el = create();
    el.setAttribute('data-seo', '');
    document.head.appendChild(el);
  }
  el.setAttribute(attr, value);
}

const meta = (key: 'name' | 'property', name: string, value: string | null) =>
  setTag(
    `meta[${key}="${name}"]`,
    () => {
      const m = document.createElement('meta');
      m.setAttribute(key, name);
      return m;
    },
    'content',
    value,
  );

/** Applies head metadata for the lifetime of the calling component. */
export function applySeo(options: SeoOptions): () => void {
  const path = options.canonicalPath ?? window.location.pathname;
  const url = `${siteOrigin()}${path}`;
  const description = options.description?.trim() || DEFAULT_DESCRIPTION;
  if (options.title) document.title = options.title;

  meta('name', 'description', description);
  meta('name', 'robots', options.noindex ? 'noindex, nofollow' : null);
  setTag(
    'link[rel="canonical"]',
    () => {
      const l = document.createElement('link');
      l.setAttribute('rel', 'canonical');
      return l;
    },
    'href',
    options.noindex ? null : url,
  );
  meta('property', 'og:site_name', APP_NAME);
  meta('property', 'og:type', options.type ?? 'website');
  meta('property', 'og:title', options.title ?? document.title);
  meta('property', 'og:description', description);
  meta('property', 'og:url', url);
  meta('property', 'og:image', options.image ?? null);
  meta('name', 'twitter:card', options.image ? 'summary_large_image' : 'summary');

  const existing = document.head.querySelector('script[type="application/ld+json"][data-seo]');
  if (!options.jsonLd) existing?.remove();
  else {
    const script = existing ?? document.createElement('script');
    if (!existing) {
      script.setAttribute('type', 'application/ld+json');
      script.setAttribute('data-seo', '');
      document.head.appendChild(script);
    }
    // textContent (not innerHTML): the JSON is never parsed as markup.
    script.textContent = JSON.stringify(options.jsonLd);
  }

  return () => {
    // Leaving a noindex page must not leave the robots tag behind.
    if (options.noindex) meta('name', 'robots', null);
    if (options.jsonLd)
      document.head.querySelector('script[type="application/ld+json"][data-seo]')?.remove();
  };
}

export function useSeo(options: SeoOptions): void {
  const key = JSON.stringify(options);
  useEffect(() => applySeo(JSON.parse(key) as SeoOptions), [key]);
}

const AVAILABILITY: Record<string, string> = {
  on_sale: 'https://schema.org/InStock',
  sold_out: 'https://schema.org/SoldOut',
  not_started: 'https://schema.org/PreOrder',
};

/** Schema.org Event structured data built only from the public event DTO. */
export function eventJsonLd(event: PublicEventDetail, url: string): Record<string, unknown> {
  const online = event.location.type === 'online';
  const place = {
    '@type': 'Place',
    name: event.location.venueName ?? event.location.city ?? 'Venue',
    address: {
      '@type': 'PostalAddress',
      streetAddress: event.location.addressLine ?? undefined,
      addressLocality: event.location.city ?? undefined,
      addressRegion: event.location.state ?? undefined,
      postalCode: event.location.postalCode ?? undefined,
      addressCountry: event.location.countryCode ?? undefined,
    },
  };
  const virtual = { '@type': 'VirtualLocation', url };
  return {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: event.title,
    description: event.summary ?? undefined,
    startDate: event.startsAt,
    endDate: event.endsAt,
    eventStatus:
      event.status === 'cancelled'
        ? 'https://schema.org/EventCancelled'
        : 'https://schema.org/EventScheduled',
    eventAttendanceMode: online
      ? 'https://schema.org/OnlineEventAttendanceMode'
      : event.location.type === 'hybrid'
        ? 'https://schema.org/MixedEventAttendanceMode'
        : 'https://schema.org/OfflineEventAttendanceMode',
    location: online ? virtual : event.location.type === 'hybrid' ? [place, virtual] : place,
    image: event.coverImage?.url ? [event.coverImage.url] : undefined,
    organizer: {
      '@type': 'Organization',
      name: event.organizer.name,
      url: event.organizer.slug ? `${siteOrigin()}/organizers/${event.organizer.slug}` : undefined,
    },
    offers: event.tickets.map((t) => ({
      '@type': 'Offer',
      name: t.name,
      // Prices are stored in paise; Schema.org expects major units.
      price: (t.price / 100).toFixed(2),
      priceCurrency: t.currency,
      availability: AVAILABILITY[t.saleState] ?? 'https://schema.org/SoldOut',
      validFrom: t.salesStartAt ?? undefined,
      url,
    })),
  };
}
