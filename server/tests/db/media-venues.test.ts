import type {
  ApiErrorResponse,
  AvatarUploadSignature,
  Organization,
  OrganizerEvent,
  Venue,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { MediaDeletionModel } from '../../src/modules/media/media-deletion.model.js';

import {
  bearer,
  createAuthHarness,
  signUpAndLogin,
  type AuthHarness,
  type SignedIn,
} from './helpers/auth-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { addTicketType, completeEventBody, createCategory } from './helpers/event-harness.js';
import { FakeMediaService } from './helpers/fake-media.js';
import { addMember, createOrganization } from './helpers/org-harness.js';

useTestDatabase('media_venues');

let h: AuthHarness;
let media: FakeMediaService;
let owner: SignedIn;
let org: Organization;
let categoryId: string;

beforeEach(async () => {
  media = new FakeMediaService();
  h = createAuthHarness({}, { media });
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  org = await createOrganization(h, owner);
  categoryId = (await createCategory(h, 'Music')).id;
});

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const data = <T>(res: request.Response) => (res.body as { data: T }).data;
const events = () => `/api/v1/organizations/${org.id}/events`;
const venuesUrl = () => `/api/v1/organizations/${org.id}/venues`;

async function newEvent(
  body: Record<string, unknown> = completeEventBody(categoryId),
): Promise<OrganizerEvent> {
  return data<OrganizerEvent>(
    await request(h.app).post(events()).set(bearer(owner)).send(body).expect(201),
  );
}
const folder = (eventId: string) => `eventra/events/${eventId}`;
const mediaUrl = (eventId: string, path = '') => `${events()}/${eventId}/media${path}`;

describe('event media', () => {
  it('issues signatures pinned to the event folder', async () => {
    const event = await newEvent();
    const res = await request(h.app)
      .post(mediaUrl(event.id, '/upload-signature'))
      .set(bearer(owner))
      .send({ kind: 'cover' })
      .expect(200);
    const signature = data<AvatarUploadSignature>(res);
    expect(signature.folder).toBe(folder(event.id));
    expect(signature).not.toHaveProperty('apiSecret');
    expect(JSON.stringify(res.body)).not.toContain('fake-secret-value');
  });

  it('verifies the real asset: folder, existence, format, size and dimensions', async () => {
    const event = await newEvent();
    const other = await newEvent();
    const foreign = media.upload(folder(other.id));
    const wrongFolder = await request(h.app)
      .put(mediaUrl(event.id, '/cover'))
      .set(bearer(owner))
      .send({ publicId: foreign });
    expect(code(wrongFolder)).toBe('INVALID_IMAGE');

    const missing = await request(h.app)
      .put(mediaUrl(event.id, '/cover'))
      .set(bearer(owner))
      .send({ publicId: `${folder(event.id)}/aaaaaaaaaaaaaaaaaaaaaaaa` });
    expect(code(missing)).toBe('IMAGE_NOT_FOUND');

    for (const bad of [
      { bytes: 6 * 1024 * 1024 },
      { width: 300, height: 200 },
      { format: 'gif' },
    ]) {
      const id = media.upload(folder(event.id), bad);
      const res = await request(h.app)
        .put(mediaUrl(event.id, '/cover'))
        .set(bearer(owner))
        .send({ publicId: id });
      expect(res.status).toBe(400);
      expect(code(res)).toBe('INVALID_IMAGE');
      // Rejected uploads are queued for deletion.
      expect(await MediaDeletionModel.exists({ publicId: id, status: 'pending' })).not.toBeNull();
    }
  });

  it('replaces the cover and deletes the old asset only once unreferenced', async () => {
    const event = await newEvent();
    const first = media.upload(folder(event.id));
    const set = await request(h.app)
      .put(mediaUrl(event.id, '/cover'))
      .set(bearer(owner))
      .send({ publicId: first, alt: 'Crowd at night' })
      .expect(200);
    expect(data<OrganizerEvent>(set).coverImage).toMatchObject({
      alt: 'Crowd at night',
      width: 1600,
      height: 900,
    });
    expect(data<OrganizerEvent>(set).coverImage!.url).toContain(first);

    // A duplicate shares the first cover.
    await request(h.app).post(`${events()}/${event.id}/duplicate`).set(bearer(owner)).expect(201);

    const second = media.upload(folder(event.id));
    await request(h.app)
      .put(mediaUrl(event.id, '/cover'))
      .set(bearer(owner))
      .send({ publicId: second })
      .expect(200);
    let result = await h.services.mediaCleanup.processDue();
    expect(result).toMatchObject({ processed: 1, skipped: 1, deleted: 0 });
    expect(media.destroyed).toEqual([]); // still used by the duplicate

    await request(h.app).delete(mediaUrl(event.id, '/cover')).set(bearer(owner)).expect(200);
    result = await h.services.mediaCleanup.processDue();
    expect(result).toMatchObject({ deleted: 1 });
    expect(media.destroyed).toEqual([second]);
  });

  it('manages the gallery: limit, order, alt text and removal', async () => {
    const event = await newEvent();
    const ids: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const publicId = media.upload(folder(event.id), { width: 800, height: 600 });
      const res = await request(h.app)
        .post(mediaUrl(event.id, '/gallery'))
        .set(bearer(owner))
        .send({ publicId })
        .expect(201);
      ids.push(data<OrganizerEvent>(res).gallery.at(-1)!.id);
    }
    const extra = media.upload(folder(event.id));
    const full = await request(h.app)
      .post(mediaUrl(event.id, '/gallery'))
      .set(bearer(owner))
      .send({ publicId: extra });
    expect(code(full)).toBe('GALLERY_FULL');

    const reversed = [...ids].reverse();
    const reordered = await request(h.app)
      .put(mediaUrl(event.id, '/gallery/order'))
      .set(bearer(owner))
      .send({ ids: reversed })
      .expect(200);
    expect(data<OrganizerEvent>(reordered).gallery.map((g) => g.id)).toEqual(reversed);
    const invalid = await request(h.app)
      .put(mediaUrl(event.id, '/gallery/order'))
      .set(bearer(owner))
      .send({ ids: reversed.slice(1) });
    expect(code(invalid)).toBe('INVALID_ORDER');

    const alt = await request(h.app)
      .patch(mediaUrl(event.id, `/images/${ids[0]}`))
      .set(bearer(owner))
      .send({ alt: 'Stage view' })
      .expect(200);
    expect(data<OrganizerEvent>(alt).gallery.find((g) => g.id === ids[0])?.alt).toBe('Stage view');

    const removed = await request(h.app)
      .delete(mediaUrl(event.id, `/gallery/${ids[0]}`))
      .set(bearer(owner))
      .expect(200);
    expect(data<OrganizerEvent>(removed).gallery).toHaveLength(9);
  });

  it('cleans up exactly once under concurrency and retries failures', async () => {
    await h.services.mediaCleanup.schedule(['eventra/events/x/aaaaaaaaaaaaaaaaaaaaaaaa'], 'test');
    await h.services.mediaCleanup.schedule(['eventra/events/x/aaaaaaaaaaaaaaaaaaaaaaaa'], 'test'); // duplicate
    await Promise.all([h.services.mediaCleanup.processDue(), h.services.mediaCleanup.processDue()]);
    expect(media.destroyed).toEqual(['eventra/events/x/aaaaaaaaaaaaaaaaaaaaaaaa']);

    media.failNextDestroy = 1;
    await h.services.mediaCleanup.schedule(['eventra/events/x/bbbbbbbbbbbbbbbbbbbbbbbb'], 'test');
    const failed = await h.services.mediaCleanup.processDue();
    expect(failed.failed).toBe(1);
    const row = await MediaDeletionModel.findOne({
      publicId: 'eventra/events/x/bbbbbbbbbbbbbbbbbbbbbbbb',
    }).lean();
    expect(row).toMatchObject({ status: 'pending', attempts: 1 });
    expect(row!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    // Once due again it succeeds.
    await h.services.mediaCleanup.processDue(25, new Date(Date.now() + 3_600_000));
    expect(media.destroyed).toContain('eventra/events/x/bbbbbbbbbbbbbbbbbbbbbbbb');
  });

  it('enforces permissions, editability and tenant isolation', async () => {
    const event = await newEvent();
    const staff = await signUpAndLogin(h, 'staff@example.com', { name: 'Check Staff' });
    await addMember(org.id, staff, 'checkin_staff');
    await request(h.app)
      .post(mediaUrl(event.id, '/upload-signature'))
      .set(bearer(staff))
      .send({ kind: 'cover' })
      .expect(403);

    const stranger = await signUpAndLogin(h, 'stranger@example.com', { name: 'Sam Stranger' });
    const theirs = await createOrganization(h, stranger, {
      name: 'Other Org',
      contactEmail: 'o@x.example',
    });
    await request(h.app)
      .post(`/api/v1/organizations/${theirs.id}/events/${event.id}/media/upload-signature`)
      .set(bearer(stranger))
      .send({ kind: 'cover' })
      .expect(404);

    await addTicketType(h, owner, org.id, event.id);
    await request(h.app)
      .post(`${events()}/${event.id}/publish`)
      .set(bearer(owner))
      .send({})
      .expect(200);
    await request(h.app)
      .post(`${events()}/${event.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'Weather warning issued for the city' })
      .expect(200);
    const res = await request(h.app)
      .post(mediaUrl(event.id, '/upload-signature'))
      .set(bearer(owner))
      .send({ kind: 'cover' });
    expect(code(res)).toBe('EVENT_READ_ONLY');
  });

  it('reports uploads as unavailable without Cloudinary credentials', async () => {
    const plain = createAuthHarness();
    const user = await signUpAndLogin(plain, 'plain@example.com', { name: 'Plain User' });
    const o = await createOrganization(plain, user);
    const ev = await request(plain.app)
      .post(`/api/v1/organizations/${o.id}/events`)
      .set(bearer(user))
      .send({ title: 'Test' });
    const res = await request(plain.app)
      .post(
        `/api/v1/organizations/${o.id}/events/${data<OrganizerEvent>(ev).id}/media/upload-signature`,
      )
      .set(bearer(user))
      .send({ kind: 'cover' });
    expect(res.status).toBe(503);
    expect(code(res)).toBe('MEDIA_UPLOADS_DISABLED');
  });
});

describe('venues', () => {
  const venueBody = {
    name: 'Shilpakala Vedika',
    description: 'Auditorium in HITEC City',
    location: {
      type: 'offline',
      addressLine: 'HITEC City',
      city: 'Hyderabad',
      stateCode: 'TG',
      countryCode: 'IN',
      postalCode: '500081',
      coordinates: { latitude: 17.45, longitude: 78.38 },
    },
    capacity: 1800,
    facilities: ['parking', 'wheelchair_access', 'parking'],
    contact: { name: 'Front desk', email: 'desk@venue.example', phone: '+914012345678' },
  };

  async function createVenue(body: Record<string, unknown> = venueBody): Promise<Venue> {
    return data<Venue>(
      await request(h.app).post(venuesUrl()).set(bearer(owner)).send(body).expect(201),
    );
  }

  it('creates venues with normalized locations and unique names per organization', async () => {
    const venue = await createVenue();
    expect(venue).toMatchObject({
      name: 'Shilpakala Vedika',
      capacity: 1800,
      facilities: ['parking', 'wheelchair_access'],
      location: {
        type: 'offline',
        state: 'Telangana',
        cityKey: 'hyderabad',
        coordinates: { latitude: 17.45 },
      },
      isActive: true,
    });
    const dup = await request(h.app)
      .post(venuesUrl())
      .set(bearer(owner))
      .send({ ...venueBody, name: 'shilpakala vedika' });
    expect(code(dup)).toBe('VENUE_NAME_TAKEN');
    const online = await request(h.app)
      .post(venuesUrl())
      .set(bearer(owner))
      .send({ ...venueBody, name: 'Zoom', location: { type: 'online' } });
    expect(code(online)).toBe('VALIDATION_ERROR');
  });

  it('lets events use a venue, snapshotting its address', async () => {
    const venue = await createVenue();
    const event = await newEvent({
      ...completeEventBody(categoryId),
      location: { type: 'hybrid', venueId: venue.id, onlinePlatform: 'YouTube Live' },
    });
    expect(event.location).toMatchObject({
      type: 'hybrid',
      venueId: venue.id,
      venueName: 'Shilpakala Vedika',
      city: 'Hyderabad',
      postalCode: '500081',
      onlinePlatform: 'YouTube Live',
    });

    const inUse = await request(h.app).delete(`${venuesUrl()}/${venue.id}`).set(bearer(owner));
    expect(code(inUse)).toBe('VENUE_IN_USE');

    await request(h.app)
      .post(`${venuesUrl()}/${venue.id}/status`)
      .set(bearer(owner))
      .send({ isActive: false })
      .expect(200);
    const inactive = await request(h.app)
      .post(events())
      .set(bearer(owner))
      .send({ title: 'Another', location: { type: 'offline', venueId: venue.id } });
    expect(code(inactive)).toBe('VENUE_INACTIVE');
  });

  it("never exposes or accepts another organization's venues", async () => {
    const venue = await createVenue();
    const stranger = await signUpAndLogin(h, 'stranger@example.com', { name: 'Sam Stranger' });
    const theirs = await createOrganization(h, stranger, {
      name: 'Other Org',
      contactEmail: 'o@x.example',
    });

    await request(h.app)
      .get(`/api/v1/organizations/${theirs.id}/venues/${venue.id}`)
      .set(bearer(stranger))
      .expect(404);
    const res = await request(h.app)
      .post(`/api/v1/organizations/${theirs.id}/events`)
      .set(bearer(stranger))
      .send({ title: 'Borrowed venue', location: { type: 'offline', venueId: venue.id } });
    expect(code(res)).toBe('VENUE_NOT_FOUND');
    // Same check when an existing event is edited to use a venue.
    const draft = await request(h.app)
      .post(`/api/v1/organizations/${theirs.id}/events`)
      .set(bearer(stranger))
      .send({ title: 'Their draft' })
      .expect(201);
    const patched = await request(h.app)
      .patch(`/api/v1/organizations/${theirs.id}/events/${data<OrganizerEvent>(draft).id}`)
      .set(bearer(stranger))
      .send({ location: { type: 'offline', venueId: venue.id } });
    expect(code(patched)).toBe('VENUE_NOT_FOUND');
    const list = await request(h.app)
      .get(`/api/v1/organizations/${theirs.id}/venues`)
      .set(bearer(stranger))
      .expect(200);
    expect(data<Venue[]>(list)).toEqual([]);
  });

  it('updates, lists and deletes unused venues; requires event.update to manage', async () => {
    const venue = await createVenue();
    const updated = await request(h.app)
      .patch(`${venuesUrl()}/${venue.id}`)
      .set(bearer(owner))
      .send({ capacity: 2000, contact: { phone: '' } })
      .expect(200);
    expect(data<Venue>(updated)).toMatchObject({
      capacity: 2000,
      contact: { phone: null, name: 'Front desk' },
    });

    const staff = await signUpAndLogin(h, 'staff@example.com', { name: 'Check Staff' });
    await addMember(org.id, staff, 'checkin_staff');
    await request(h.app).get(venuesUrl()).set(bearer(staff)).expect(200);
    await request(h.app)
      .patch(`${venuesUrl()}/${venue.id}`)
      .set(bearer(staff))
      .send({ capacity: 1 })
      .expect(403);

    await request(h.app).delete(`${venuesUrl()}/${venue.id}`).set(bearer(owner)).expect(200);
    await request(h.app).get(`${venuesUrl()}/${venue.id}`).set(bearer(owner)).expect(404);
  });
});
