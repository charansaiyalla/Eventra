/**
 * Seeds a local database with demo categories, an organizer, venues and
 * published events with tickets, so the marketplace has something to show.
 * Development only; refuses to run in production. Idempotent: re-running
 * skips what already exists.
 *
 *   pnpm --filter @eventra/server dev:seed
 *
 * Everything goes through the real services (validation, slugs, audit).
 * No images (they need Cloudinary) and no fake sales or popularity numbers.
 * The organizer's generated password is appended to `.dev-credentials.txt`.
 */
import { randomBytes } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import path from 'node:path';

import { ALL_PERMISSIONS, type Permission } from '@eventra/shared';

import { appConfig } from '../config/app.config.js';
import { loadInfrastructureConfig } from '../config/infrastructure.config.js';
import { MongoDatabase } from '../infrastructure/database/mongo.connection.js';
import { ensureIndexesAtStartup } from '../infrastructure/database/indexes/startup-check.js';
import { indexedModels } from '../infrastructure/database/indexes/index-registry.js';
import { logger } from '../infrastructure/logging/logger.js';
import type { OrganizationContext } from '../middleware/authorize.middleware.js';
import { hashPassword } from '../modules/auth/security/password.js';
import { CategoryModel } from '../modules/catalog/category.model.js';
import { MembershipModel } from '../modules/organizations/membership.model.js';
import { OrganizationModel } from '../modules/organizations/organization.model.js';
import { getSystemRoleId, syncSystemRoles } from '../modules/organizations/role.model.js';
import { UserModel } from '../modules/users/user.model.js';
import { createServices } from '../services.js';

const CONTEXT = { ipAddress: '127.0.0.1', userAgent: 'seed-dev', requestId: 'seed-dev' } as never;
const ORGANIZER_EMAIL = 'organizer@eventra.local';
const ORG_NAME = 'Eventra Demo Live';

const CATEGORIES: { name: string; icon: string; featured?: boolean; children?: string[] }[] = [
  {
    name: 'Music',
    icon: 'music',
    featured: true,
    children: ['Concerts', 'DJ Nights', 'Indie & Acoustic'],
  },
  { name: 'Comedy', icon: 'mic', featured: true },
  { name: 'Theatre & Arts', icon: 'drama' },
  { name: 'Food & Drink', icon: 'utensils', featured: true },
  { name: 'Sports & Fitness', icon: 'trophy' },
  { name: 'Tech & Business', icon: 'laptop', featured: true },
  { name: 'Workshops', icon: 'palette' },
  { name: 'Festivals', icon: 'party-popper' },
];

const VENUES = [
  {
    name: 'Shilpakala Vedika',
    city: 'Hyderabad',
    stateCode: 'TG',
    postalCode: '500081',
    addressLine: 'HITEC City, Madhapur',
    capacity: 1800,
  },
  {
    name: 'Phoenix Arena',
    city: 'Bengaluru',
    stateCode: 'KA',
    postalCode: '560066',
    addressLine: 'Whitefield Main Road',
    capacity: 4000,
  },
  {
    name: 'The Blue Frog Loft',
    city: 'Mumbai',
    stateCode: 'MH',
    postalCode: '400013',
    addressLine: 'Lower Parel',
    capacity: 450,
  },
  {
    name: 'Siri Fort Auditorium',
    city: 'New Delhi',
    stateCode: 'DL',
    postalCode: '110049',
    addressLine: 'August Kranti Marg',
    capacity: 1900,
  },
];

interface SeedEvent {
  title: string;
  summary: string;
  category: string;
  sub?: string;
  venue?: number;
  online?: boolean;
  inDays: number;
  hours: number;
  featured?: boolean;
  tickets: { name: string; price: number; capacity: number; kind?: string }[];
}

const EVENTS: SeedEvent[] = [
  {
    title: 'Midnight Jazz on the Deccan',
    summary: 'Three sets of live jazz under the city lights.',
    category: 'Music',
    sub: 'Concerts',
    venue: 0,
    inDays: 6,
    hours: 4,
    featured: true,
    tickets: [
      { name: 'General admission', price: 79_900, capacity: 400 },
      { name: 'VIP lounge', price: 249_900, capacity: 60, kind: 'vip' },
    ],
  },
  {
    title: 'Bassline Warehouse Sessions',
    summary: 'An all-night techno marathon with six resident DJs.',
    category: 'Music',
    sub: 'DJ Nights',
    venue: 2,
    inDays: 10,
    hours: 7,
    featured: true,
    tickets: [
      { name: 'Early bird', price: 99_900, capacity: 150, kind: 'early_bird' },
      { name: 'Standard', price: 149_900, capacity: 250 },
    ],
  },
  {
    title: 'Stand-up Saturday: Fresh Faces',
    summary: 'Five new comics, one mic, zero filter.',
    category: 'Comedy',
    venue: 2,
    inDays: 4,
    hours: 2,
    tickets: [{ name: 'Seat', price: 49_900, capacity: 180 }],
  },
  {
    title: 'Bengaluru Product Summit 2027',
    summary: 'Product leaders on building for the next billion users.',
    category: 'Tech & Business',
    venue: 1,
    inDays: 21,
    hours: 9,
    featured: true,
    tickets: [
      { name: 'Delegate', price: 499_900, capacity: 800 },
      { name: 'Student', price: 99_900, capacity: 200, kind: 'student' },
    ],
  },
  {
    title: 'Street Food Trail: Old Delhi Nights',
    summary: 'A guided evening through the lanes of Chandni Chowk.',
    category: 'Food & Drink',
    venue: 3,
    inDays: 8,
    hours: 3,
    tickets: [{ name: 'Trail pass', price: 129_900, capacity: 40 }],
  },
  {
    title: 'Pottery for Beginners',
    summary: 'A hands-on wheel-throwing workshop. All materials included.',
    category: 'Workshops',
    venue: 0,
    inDays: 12,
    hours: 3,
    tickets: [{ name: 'Workshop seat', price: 179_900, capacity: 16 }],
  },
  {
    title: 'Indie Unplugged: Rooftop Edition',
    summary: 'Acoustic sets from India’s rising indie songwriters.',
    category: 'Music',
    sub: 'Indie & Acoustic',
    venue: 2,
    inDays: 15,
    hours: 3,
    tickets: [{ name: 'General', price: 59_900, capacity: 120 }],
  },
  {
    title: 'Hamlet, Reimagined',
    summary: 'A contemporary Hindustani staging of the classic tragedy.',
    category: 'Theatre & Arts',
    venue: 3,
    inDays: 18,
    hours: 3,
    tickets: [
      { name: 'Stalls', price: 89_900, capacity: 500 },
      { name: 'Balcony', price: 59_900, capacity: 300 },
    ],
  },
  {
    title: 'Remote Work Masterclass (Live Online)',
    summary: 'Async habits, tools and rituals for distributed teams.',
    category: 'Tech & Business',
    online: true,
    inDays: 5,
    hours: 2,
    tickets: [{ name: 'Free registration', price: 0, capacity: 1000, kind: 'complimentary' }],
  },
  {
    title: 'Hyderabad 10K Night Run',
    summary: 'A timed 10 km run around Necklace Road after sunset.',
    category: 'Sports & Fitness',
    venue: 0,
    inDays: 25,
    hours: 4,
    tickets: [{ name: 'Runner bib', price: 69_900, capacity: 1500 }],
  },
];

async function upsertOrganizer(): Promise<{ userId: string; password: string | null }> {
  const existing = await UserModel.findOne({ email: ORGANIZER_EMAIL }).select('_id').lean();
  if (existing) return { userId: existing._id.toString(), password: null };
  const password = `Eventra-${randomBytes(6).toString('hex')}-Seed1`;
  const user = await UserModel.create({
    name: 'Demo Organizer',
    email: ORGANIZER_EMAIL,
    passwordHash: await hashPassword(password),
    emailVerifiedAt: new Date(),
    termsAcceptedAt: new Date(),
    status: 'active',
  });
  return { userId: user._id.toString(), password };
}

async function main(): Promise<void> {
  if (appConfig.isProduction) throw new Error('seed-dev is disabled in production');

  const database = new MongoDatabase({ config: loadInfrastructureConfig().mongo, logger });
  await database.connect();
  try {
    await ensureIndexesAtStartup(indexedModels, { autoApply: true, logger });
    await syncSystemRoles(logger);
    const services = createServices(appConfig);
    const { userId, password } = await upsertOrganizer();

    // Categories.
    const categoryIds = new Map<string, string>();
    for (const [index, def] of CATEGORIES.entries()) {
      let parent = await CategoryModel.findOne({ name: def.name, parentId: null }).lean();
      if (!parent) {
        const created = await services.categories.create(
          userId,
          {
            name: def.name,
            icon: def.icon as never,
            isFeatured: def.featured ?? false,
            displayOrder: index,
          },
          CONTEXT,
        );
        parent = await CategoryModel.findById(created.id).lean();
      }
      categoryIds.set(def.name, parent!._id.toString());
      for (const child of def.children ?? []) {
        let sub = await CategoryModel.findOne({ name: child, parentId: parent!._id }).lean();
        if (!sub) {
          const created = await services.categories.create(
            userId,
            { name: child, parentId: parent!._id.toString() },
            CONTEXT,
          );
          sub = await CategoryModel.findById(created.id).lean();
        }
        categoryIds.set(`${def.name}/${child}`, sub!._id.toString());
      }
    }

    // Organization (skip events if it already exists: the seed is idempotent).
    const existingOrg = await OrganizationModel.findOne({ name: ORG_NAME }).lean();
    if (existingOrg) {
      logger.info(
        { organization: existingOrg.slug },
        'Demo organization already seeded; nothing else to do',
      );
      return;
    }
    const organization = await services.organizations.create(
      userId,
      {
        name: ORG_NAME,
        contactEmail: ORGANIZER_EMAIL,
        description: 'Demo organizer created by the development seed.',
      },
      CONTEXT,
    );
    const membership = await MembershipModel.findOne({
      organizationId: organization.id,
      userId,
    }).lean();
    const org: OrganizationContext = {
      organizationId: organization.id,
      organizationStatus: 'active',
      membershipId: membership!._id.toString(),
      roleId: (await getSystemRoleId('owner')).toString(),
      roleKey: 'owner',
      roleName: 'Owner',
      permissions: new Set<Permission>(ALL_PERMISSIONS),
      isOwner: true,
    };

    const venueIds: string[] = [];
    for (const v of VENUES) {
      const venue = await services.venues.create(
        org,
        userId,
        {
          name: v.name,
          location: {
            type: 'offline',
            addressLine: v.addressLine,
            city: v.city,
            stateCode: v.stateCode,
            countryCode: 'IN',
            postalCode: v.postalCode,
          },
          capacity: v.capacity,
          facilities: ['parking', 'restrooms', 'wheelchair_access'],
        } as never,
        CONTEXT,
      );
      venueIds.push(venue.id);
    }

    for (const def of EVENTS) {
      const startsAt = new Date(Date.now() + def.inDays * 86_400_000);
      startsAt.setUTCHours(13, 30, 0, 0); // 7 PM IST
      const endsAt = new Date(startsAt.getTime() + def.hours * 3_600_000);
      const event = await services.events.create(
        org,
        userId,
        {
          title: def.title,
          summary: def.summary,
          description: `${def.summary} This is demo content created by the development seed so the marketplace has events to browse.`,
          categoryId: categoryIds.get(def.category)!,
          subcategoryId: def.sub ? categoryIds.get(`${def.category}/${def.sub}`)! : null,
          tags: ['demo'],
          startsAt,
          endsAt,
          timezone: 'Asia/Kolkata',
          location: def.online
            ? { type: 'online', onlinePlatform: 'Zoom' }
            : { type: 'offline', venueId: venueIds[def.venue ?? 0]! },
          policies: {
            ageLimit: null,
            refundPolicyText: 'Refunds follow the organizer’s policy.',
            additionalInfo: null,
          },
        } as never,
        CONTEXT,
      );
      for (const ticket of def.tickets) {
        await services.tickets.create(
          org,
          userId,
          event.id,
          { kind: 'general', ...ticket } as never,
          CONTEXT,
        );
      }
      await services.events.publish(org, userId, event.id, undefined, CONTEXT);
      if (def.featured) await services.marketplace.setFeatured(userId, event.id, true, CONTEXT);
    }

    if (password) {
      await appendFile(
        path.resolve('.dev-credentials.txt'),
        `\nDemo organizer (seed)\nEmail: ${ORGANIZER_EMAIL}\nPassword: ${password}\n`,
        'utf8',
      );
    }
    logger.info(
      {
        categories: categoryIds.size,
        venues: venueIds.length,
        events: EVENTS.length,
        organizer: ORGANIZER_EMAIL,
      },
      'Development data seeded (organizer credentials in .dev-credentials.txt)',
    );
  } finally {
    await database.disconnect();
  }
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'Seeding failed');
  process.exitCode = 1;
});
