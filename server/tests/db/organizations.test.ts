import {
  ALL_PERMISSIONS,
  type ApiErrorResponse,
  type Organization,
  type OrganizationSummary,
  type PublicOrganization,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuditLogModel } from '../../src/modules/audit/audit-log.model.js';
import { MembershipModel } from '../../src/modules/organizations/membership.model.js';
import { OrganizationModel } from '../../src/modules/organizations/organization.model.js';
import { nextAvailableSlug, slugify } from '../../src/modules/organizations/slug.js';

import {
  DEFAULT_PASSWORD,
  bearer,
  createAuthHarness,
  signUpAndLogin,
  type AuthHarness,
  type SignedIn,
} from './helpers/auth-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { addMember, createOrganization } from './helpers/org-harness.js';

useTestDatabase('organizations');

let h: AuthHarness;
let owner: SignedIn;
beforeEach(async () => {
  h = createAuthHarness();
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
});

const errorCode = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const orgOf = (res: request.Response) => (res.body as { data: Organization }).data;

describe('organization creation', () => {
  it('creates an unverified organization with the creator as owner, atomically', async () => {
    const org = await createOrganization(h, owner, {
      name: 'Midnight Sound Collective',
      description: 'Late-night electronic events',
      address: { city: 'Hyderabad', countryCode: 'in' },
    });

    expect(org).toMatchObject({
      name: 'Midnight Sound Collective',
      slug: 'midnight-sound-collective',
      status: 'active',
      verification: { status: 'unverified' },
      address: { city: 'Hyderabad', countryCode: 'IN' },
      settings: { visibility: 'public', currency: 'INR' },
      membership: { isOwner: true, role: { key: 'owner', name: 'Owner' } },
    });
    expect(org.membership.permissions.sort()).toEqual([...ALL_PERMISSIONS].sort());

    const membership = await MembershipModel.findOne({ organizationId: org.id }).lean();
    expect(membership).toMatchObject({ status: 'active', isOwner: true });
    expect(membership!.userId.toString()).toBe(owner.user.id);
    expect(
      await AuditLogModel.countDocuments({
        action: 'organization.created',
        organizationId: org.id,
      }),
    ).toBe(1);
  });

  it('generates unique, safe slugs', async () => {
    const other = await signUpAndLogin(h, 'other@example.com');
    const first = await createOrganization(h, owner, { name: 'Café Nights & Co.' });
    const second = await createOrganization(h, other, { name: 'Cafe Nights and Co' });
    const reserved = await createOrganization(h, owner, { name: 'Admin' });

    expect(first.slug).toBe('cafe-nights-and-co');
    expect(second.slug).toBe('cafe-nights-and-co-2');
    expect(reserved.slug).toBe('admin-org');
  });

  it('lets a user belong to several organizations', async () => {
    await createOrganization(h, owner, { name: 'Alpha Events' });
    await createOrganization(h, owner, { name: 'Beta Concerts' });

    const res = await request(h.app).get('/api/v1/organizations').set(bearer(owner)).expect(200);
    const list = (res.body as { data: OrganizationSummary[] }).data;

    expect(list.map((o) => o.name)).toEqual(['Alpha Events', 'Beta Concerts']);
    expect(list.every((o) => o.role.key === 'owner' && o.membershipStatus === 'active')).toBe(true);
  });

  it('prevents duplicate submissions of the same organization by the same owner', async () => {
    await createOrganization(h, owner, { name: 'Alpha Events' });

    const res = await request(h.app)
      .post('/api/v1/organizations')
      .set(bearer(owner))
      .send({ name: 'alpha events', contactEmail: 'a@example.com' })
      .expect(409);
    expect(errorCode(res)).toBe('ORGANIZATION_EXISTS');
  });

  it('rejects client-controlled system fields', async () => {
    for (const extra of [
      { slug: 'chosen' },
      { status: 'suspended' },
      { verification: { status: 'verified' } },
      { createdBy: owner.user.id },
    ]) {
      const res = await request(h.app)
        .post('/api/v1/organizations')
        .set(bearer(owner))
        .send({ name: 'Sneaky Org', contactEmail: 'a@example.com', ...extra })
        .expect(400);
      expect(errorCode(res)).toBe('VALIDATION_ERROR');
    }
    expect(await OrganizationModel.countDocuments()).toBe(0);
  });

  it('only accepts web links', async () => {
    const res = await request(h.app)
      .post('/api/v1/organizations')
      .set(bearer(owner))
      .send({ name: 'Link Org', contactEmail: 'a@example.com', website: 'javascript:alert(1)' })
      .expect(400);
    expect(errorCode(res)).toBe('VALIDATION_ERROR');
  });

  it('requires authentication', async () => {
    await request(h.app)
      .post('/api/v1/organizations')
      .send({ name: 'X', contactEmail: 'a@b.co' })
      .expect(401);
  });
});

describe('tenant isolation and permissions', () => {
  it('hides organizations from non-members (404, not 403)', async () => {
    const org = await createOrganization(h, owner);
    const outsider = await signUpAndLogin(h, 'outsider@example.com');

    for (const call of [
      request(h.app).get(`/api/v1/organizations/${org.id}`),
      request(h.app).patch(`/api/v1/organizations/${org.id}`).send({ name: 'Hijacked' }),
      request(h.app)
        .patch(`/api/v1/organizations/${org.id}/settings`)
        .send({ visibility: 'private' }),
      request(h.app)
        .post(`/api/v1/organizations/${org.id}/verification`)
        .send({ legalName: 'X Ltd' }),
    ]) {
      const res = await call.set(bearer(outsider)).expect(404);
      expect(errorCode(res)).toBe('ORGANIZATION_NOT_FOUND');
    }
    expect((await OrganizationModel.findById(org.id).lean())!.name).toBe(
      'Midnight Sound Collective',
    );
  });

  it('treats malformed organization IDs as not found', async () => {
    await request(h.app).get('/api/v1/organizations/not-an-id').set(bearer(owner)).expect(404);
  });

  it('enforces organization.update for profile edits', async () => {
    const org = await createOrganization(h, owner);
    const staff = await signUpAndLogin(h, 'staff@example.com');
    await addMember(org.id, staff, 'checkin_staff');

    const read = await request(h.app)
      .get(`/api/v1/organizations/${org.id}`)
      .set(bearer(staff))
      .expect(200);
    expect(orgOf(read).membership).toMatchObject({
      isOwner: false,
      role: { key: 'checkin_staff' },
    });
    expect(orgOf(read).membership.permissions).not.toContain('organization.update');

    const denied = await request(h.app)
      .patch(`/api/v1/organizations/${org.id}`)
      .set(bearer(staff))
      .send({ name: 'Nope' })
      .expect(403);
    expect(errorCode(denied)).toBe('FORBIDDEN');

    const admin = await signUpAndLogin(h, 'admin@example.com');
    await addMember(org.id, admin, 'admin');
    const updated = await request(h.app)
      .patch(`/api/v1/organizations/${org.id}`)
      .set(bearer(admin))
      .send({
        name: 'Midnight Sound',
        socialLinks: { instagram: 'https://instagram.com/midnight' },
        address: { city: 'Pune' },
      })
      .expect(200);
    expect(orgOf(updated)).toMatchObject({
      name: 'Midnight Sound',
      slug: 'midnight-sound-collective', // the slug never changes with the name
      socialLinks: { instagram: 'https://instagram.com/midnight', x: null },
      address: { city: 'Pune' },
    });
  });

  it('applies membership changes immediately (suspended and removed members lose access)', async () => {
    const org = await createOrganization(h, owner);
    const member = await signUpAndLogin(h, 'member@example.com');
    const membershipId = await addMember(org.id, member, 'event_manager');
    await request(h.app).get(`/api/v1/organizations/${org.id}`).set(bearer(member)).expect(200);

    await MembershipModel.updateOne({ _id: membershipId }, { $set: { status: 'suspended' } });
    const suspended = await request(h.app)
      .get(`/api/v1/organizations/${org.id}`)
      .set(bearer(member))
      .expect(403);
    expect(errorCode(suspended)).toBe('MEMBERSHIP_SUSPENDED');

    await MembershipModel.updateOne({ _id: membershipId }, { $set: { status: 'removed' } });
    await request(h.app).get(`/api/v1/organizations/${org.id}`).set(bearer(member)).expect(404);
  });

  it('rejects protected fields in updates', async () => {
    const org = await createOrganization(h, owner);
    for (const body of [
      { slug: 'new-slug' },
      { status: 'suspended' },
      { verification: { status: 'verified' } },
    ]) {
      await request(h.app)
        .patch(`/api/v1/organizations/${org.id}`)
        .set(bearer(owner))
        .send(body)
        .expect(400);
    }
  });
});

describe('settings', () => {
  it('saves settings with validation and requires organization.settings.manage', async () => {
    const org = await createOrganization(h, owner);

    const bad = await request(h.app)
      .patch(`/api/v1/organizations/${org.id}/settings`)
      .set(bearer(owner))
      .send({ timezone: 'Mars/Olympus' })
      .expect(400);
    expect(errorCode(bad)).toBe('VALIDATION_ERROR');

    const res = await request(h.app)
      .patch(`/api/v1/organizations/${org.id}/settings`)
      .set(bearer(owner))
      .send({
        visibility: 'private',
        timezone: 'Europe/London',
        notifications: { weeklySummary: true },
      })
      .expect(200);
    expect(orgOf(res).settings).toEqual({
      visibility: 'private',
      timezone: 'Europe/London',
      currency: 'INR',
      notifications: { teamChanges: true, bookingAlerts: true, weeklySummary: true },
    });

    const manager = await signUpAndLogin(h, 'manager@example.com');
    await addMember(org.id, manager, 'event_manager');
    await request(h.app)
      .patch(`/api/v1/organizations/${org.id}/settings`)
      .set(bearer(manager))
      .send({ visibility: 'public' })
      .expect(403);
  });

  it('shows the public profile only when visible, without private details', async () => {
    const org = await createOrganization(h, owner, { contactPhone: '+919876543210' });

    const res = await request(h.app).get(`/api/v1/organizations/public/${org.slug}`).expect(200);
    const profile = (res.body as { data: PublicOrganization }).data;
    expect(profile).toMatchObject({ name: org.name, slug: org.slug, verified: false });
    expect(res.text).not.toMatch(/hello@midnight|9876543210|settings|membership/);

    await request(h.app)
      .patch(`/api/v1/organizations/${org.id}/settings`)
      .set(bearer(owner))
      .send({ visibility: 'private' })
      .expect(200);
    await request(h.app).get(`/api/v1/organizations/public/${org.slug}`).expect(404);
  });
});

describe('verification workflow', () => {
  const submit = (org: Organization, who: SignedIn) =>
    request(h.app)
      .post(`/api/v1/organizations/${org.id}/verification`)
      .set(bearer(who))
      .send({ legalName: 'Midnight Sound Pvt Ltd', registrationNumber: 'U12345TG2026PTC000001' });

  const review = (org: Organization, who: SignedIn, body: Record<string, unknown>) =>
    request(h.app)
      .post(`/api/v1/admin/organizations/${org.id}/verification/review`)
      .set(bearer(who))
      .send(body);

  it('moves unverified -> pending -> verified only through a platform admin review', async () => {
    const org = await createOrganization(h, owner);
    const superAdmin = await signUpAndLogin(h, 'root@example.com', { platformRole: 'super_admin' });

    const pending = orgOf(await submit(org, owner).expect(200));
    expect(pending.verification).toMatchObject({
      status: 'pending',
      legalName: 'Midnight Sound Pvt Ltd',
    });
    expect(pending.verification.submittedAt).not.toBeNull();

    expect(errorCode(await submit(org, owner).expect(409))).toBe('INVALID_STATUS_TRANSITION');
    // An organization owner is not a platform administrator.
    expect(errorCode(await review(org, owner, { decision: 'approve' }).expect(403))).toBe(
      'FORBIDDEN',
    );

    await review(org, superAdmin, { decision: 'approve' }).expect(200);
    const verified = await request(h.app)
      .get(`/api/v1/organizations/${org.id}`)
      .set(bearer(owner))
      .expect(200);
    expect(orgOf(verified).verification.status).toBe('verified');
    expect(
      errorCode(await review(org, superAdmin, { decision: 'reject', reason: 'late' }).expect(409)),
    ).toBe('INVALID_STATUS_TRANSITION');
    expect(errorCode(await submit(org, owner).expect(409))).toBe('INVALID_STATUS_TRANSITION');
  });

  it('requires a reason to reject and allows resubmission afterwards', async () => {
    const org = await createOrganization(h, owner);
    const superAdmin = await signUpAndLogin(h, 'root@example.com', { platformRole: 'super_admin' });
    await submit(org, owner).expect(200);

    await review(org, superAdmin, { decision: 'reject' }).expect(400);
    await review(org, superAdmin, {
      decision: 'reject',
      reason: 'Registration number does not match',
    }).expect(200);

    const rejected = orgOf(
      await request(h.app).get(`/api/v1/organizations/${org.id}`).set(bearer(owner)).expect(200),
    );
    expect(rejected.verification).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Registration number does not match',
    });

    const resubmitted = orgOf(await submit(org, owner).expect(200));
    expect(resubmitted.verification).toMatchObject({ status: 'pending', rejectionReason: null });
    expect(
      await AuditLogModel.countDocuments({
        action: 'organization.verification_submitted',
        organizationId: org.id,
      }),
    ).toBe(2);
  });
});

describe('organization status', () => {
  it('makes a suspended organization read-only', async () => {
    const org = await createOrganization(h, owner);
    const superAdmin = await signUpAndLogin(h, 'root@example.com', { platformRole: 'super_admin' });

    await request(h.app)
      .post(`/api/v1/admin/organizations/${org.id}/status`)
      .set(bearer(superAdmin))
      .send({ status: 'suspended' })
      .expect(200);

    const denied = await request(h.app)
      .patch(`/api/v1/organizations/${org.id}`)
      .set(bearer(owner))
      .send({ name: 'Renamed' })
      .expect(403);
    expect(errorCode(denied)).toBe('ORGANIZATION_SUSPENDED');
    const read = await request(h.app)
      .get(`/api/v1/organizations/${org.id}`)
      .set(bearer(owner))
      .expect(200);
    expect(orgOf(read).status).toBe('suspended');
    await request(h.app).get(`/api/v1/organizations/public/${org.slug}`).expect(404);
  });
});

describe('account deletion safeguard', () => {
  it('blocks owners from deleting their account', async () => {
    await createOrganization(h, owner, { name: 'Alpha Events' });

    const res = await request(h.app)
      .post('/api/v1/users/me/deletion')
      .set(bearer(owner))
      .send({ password: DEFAULT_PASSWORD, confirmation: 'DELETE' })
      .expect(409);
    expect((res.body as ApiErrorResponse).message).toContain('Alpha Events');
  });
});

describe('slug helpers', () => {
  it('slugify handles accents, symbols and empties', () => {
    expect(slugify('  Ünïcode — Fest!! ')).toBe('unicode-fest');
    expect(slugify('***')).toBe('organization');
    expect(slugify('a'.repeat(80))).toHaveLength(50);
  });

  it('picks the next free numbered slug', () => {
    expect(nextAvailableSlug('fest', [])).toBe('fest');
    expect(nextAvailableSlug('fest', ['fest', 'fest-2'])).toBe('fest-3');
  });
});
