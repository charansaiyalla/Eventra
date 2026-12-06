import { Router } from 'express';

import { EventModel } from '../events/event.model.js';
import { OrganizationModel } from '../organizations/organization.model.js';

import type { PublicEventsService } from './public-events.service.js';

/** Sitemap protocol limit per file. */
const MAX_URLS = 50_000;
const STATIC_PATHS = ['/', '/events', '/categories', '/cities', '/help'];

const xmlEscape = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/**
 * XML sitemap of the public web client (`CLIENT_URL`): static discovery pages,
 * every event currently listed publicly (same eligibility as search), and the
 * public profiles of the organizers behind them. Private, unlisted, draft,
 * moderated and suspended content is never included.
 */
export function createSitemapRouter(deps: {
  publicEvents: PublicEventsService;
  clientUrl: string;
}) {
  const router = Router();
  router.get('/sitemap.xml', async (_req, res) => {
    const filter = await deps.publicEvents.baseFilter();
    const events = await EventModel.find(filter)
      .select('slug organizationId updatedAt')
      .sort({ startsAt: 1 })
      .limit(MAX_URLS - STATIC_PATHS.length - 5_000)
      .lean();
    const orgs = await OrganizationModel.find({
      _id: { $in: [...new Set(events.map((e) => e.organizationId.toString()))] },
      status: 'active',
      'settings.visibility': 'public',
    })
      .select('slug updatedAt')
      .limit(5_000)
      .lean();

    const base = deps.clientUrl;
    const entry = (path: string, lastmod?: Date) =>
      `<url><loc>${xmlEscape(base + path)}</loc>${
        lastmod ? `<lastmod>${lastmod.toISOString()}</lastmod>` : ''
      }</url>`;
    const body = [
      ...STATIC_PATHS.map((p) => entry(p)),
      ...events.map((e) => entry(`/events/${encodeURIComponent(e.slug)}`, e.updatedAt)),
      ...orgs.map((o) => entry(`/organizers/${encodeURIComponent(o.slug)}`, o.updatedAt)),
    ].join('');
    res
      .status(200)
      .type('application/xml')
      // Listings change slowly; a short shared cache keeps crawlers cheap.
      .set('Cache-Control', 'public, max-age=900')
      .send(
        `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`,
      );
  });
  return router;
}
