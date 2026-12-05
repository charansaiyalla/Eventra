import type {
  ApiErrorResponse,
  InvitationPreview,
  InvitationSummary,
  Organization,
  RoleSummary,
  TeamMember,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuditLogModel } from '../../src/modules/audit/audit-log.model.js';
import { InvitationModel } from '../../src/modules/organizations/invitation.model.js';
import { MembershipModel } from '../../src/modules/organizations/membership.model.js';
import { getSystemRoleId } from '../../src/modules/organizations/role.model.js';

import {
  bearer,
  createAuthHarness,
  registerVerifiedUser,
  login,
  signUpAndLogin,
  tokenFromEmail,
  type AuthHarness,
  type SignedIn,
} from './helpers/auth-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { createOrganization } from './helpers/org-harness.js';

useTestDatabase('team');

let h: AuthHarness;
let owner: SignedIn;
let org: Organization;

beforeEach(async () => {
  h = createAuthHarness();
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  org = await createOrganization(h, owner);
});

const code = (res: request.Response) => (res.body as ApiErrorResponse).error?.code;
const data = <T>(res: request.Response) => (res.body as { data: T }).data;
const api = (path: string) => `/api/v1/organizations/${org.id}${path}`;

type RoleRef = Parameters<typeof getSystemRoleId>[0] | { roleId: string };

/** Sends an invitation; `.expect(status)` mirrors Supertest (role IDs are resolved first). */
function invite(actor: SignedIn, email: string, roleKey: RoleRef = 'event_manager') {
  return {
    expect: async (status: number) => {
      const roleId = typeof roleKey === 'string' ? await getSystemRoleId(roleKey) : roleKey.roleId;
      return request(h.app)
        .post(api('/invitations'))
        .set(bearer(actor))
        .send({ email, roleId })
        .expect(status);
    },
  };
}

/** Invites, then signs up (or reuses) the invitee and accepts. Returns the new member's session. */
async function inviteAndJoin(email: string, roleKey: RoleRef = 'event_manager'): Promise<SignedIn> {
  await invite(owner, email, roleKey).expect(201);
  const token = tokenFromEmail(h.mail, email, 'organization_invitation');
  const member = await signUpAndLogin(h, email);
  await request(h.app)
    .post('/api/v1/invitations/accept')
    .set(bearer(member))
    .send({ token })
    .expect(200);
  return member;
}

async function membershipIdOf(member: SignedIn): Promise<string> {
  const doc = await MembershipModel.findOne({
    organizationId: org.id,
    userId: member.user.id,
  }).lean();
  return doc!._id.toString();
}

describe('permission enforcement', () => {
  it('requires the specific team permission for each action', async () => {
    const staff = await inviteAndJoin('staff@example.com', 'checkin_staff');
    const manager = await inviteAndJoin('manager@example.com', 'event_manager');

    expect(code(await request(h.app).get(api('/members')).set(bearer(staff)).expect(403))).toBe(
      'FORBIDDEN',
    );
    await request(h.app).get(api('/members')).set(bearer(manager)).expect(200);
    expect(code(await invite(manager, 'x@example.com').expect(403))).toBe('FORBIDDEN');
    expect(
      code(
        await request(h.app)
          .post(api('/roles'))
          .set(bearer(manager))
          .send({ name: 'X', permissions: ['event.read'] })
          .expect(403),
      ),
    ).toBe('FORBIDDEN');
  });

  it('applies role changes to the very next request', async () => {
    const manager = await inviteAndJoin('manager@example.com', 'event_manager');
    await request(h.app).get(api('/members')).set(bearer(manager)).expect(200);

    await request(h.app)
      .patch(api(`/members/${await membershipIdOf(manager)}/role`))
      .set(bearer(owner))
      .send({ roleId: await getSystemRoleId('checkin_staff') })
      .expect(200);

    await request(h.app).get(api('/members')).set(bearer(manager)).expect(403);
  });
});

describe('cross-tenant isolation', () => {
  it("can't read or change another organization's members, roles or invitations", async () => {
    const otherOwner = await signUpAndLogin(h, 'other@example.com');
    const otherOrg = await createOrganization(h, otherOwner, { name: 'Other Org' });
    const otherOwnerMembership = await MembershipModel.findOne({
      organizationId: otherOrg.id,
    }).lean();

    // Owner of org A calling org B's endpoints: B is invisible.
    expect(
      code(
        await request(h.app)
          .get(`/api/v1/organizations/${otherOrg.id}/members`)
          .set(bearer(owner))
          .expect(404),
      ),
    ).toBe('ORGANIZATION_NOT_FOUND');
    // Org A's URL with org B's membership ID: not found within A.
    const res = await request(h.app)
      .post(api(`/members/${otherOwnerMembership!._id.toString()}/suspend`))
      .set(bearer(owner))
      .expect(404);
    expect(code(res)).toBe('MEMBER_NOT_FOUND');
    expect((await MembershipModel.findById(otherOwnerMembership!._id).lean())!.status).toBe(
      'active',
    );
  });

  it("can't use another organization's custom role", async () => {
    const otherOwner = await signUpAndLogin(h, 'other@example.com');
    const otherOrg = await createOrganization(h, otherOwner, { name: 'Other Org' });
    const foreignRole = await request(h.app)
      .post(`/api/v1/organizations/${otherOrg.id}/roles`)
      .set(bearer(otherOwner))
      .send({ name: 'Door team', permissions: ['organization.read', 'checkin.scan'] })
      .expect(201);

    const res = await invite(owner, 'x@example.com', {
      roleId: data<RoleSummary>(foreignRole).id,
    }).expect(404);
    expect(code(res)).toBe('ROLE_NOT_FOUND');
  });
});

describe('invitations', () => {
  it('creates a pending invitation with a hashed token and emails the link', async () => {
    const res = await invite(owner, 'New.Member@Example.com').expect(201);
    const invitation = data<InvitationSummary>(res);

    expect(invitation).toMatchObject({
      email: 'new.member@example.com',
      status: 'pending',
      role: { name: 'Event Manager' },
      sendCount: 1,
    });
    const token = tokenFromEmail(h.mail, 'new.member@example.com', 'organization_invitation');
    const stored = await InvitationModel.findById(invitation.id).select('+tokenHash').lean();
    expect(stored!.tokenHash).not.toBe(token);
    expect(JSON.stringify(res.body)).not.toContain(token);
    expect(Date.parse(invitation.expiresAt) - Date.now()).toBeGreaterThan(6.9 * 24 * 3_600_000);

    const list = await request(h.app).get(api('/invitations')).set(bearer(owner)).expect(200);
    expect(data<InvitationSummary[]>(list).map((i) => i.email)).toEqual(['new.member@example.com']);
  });

  it('prevents duplicate pending invitations and inviting existing members', async () => {
    await invite(owner, 'dup@example.com').expect(201);
    expect(code(await invite(owner, 'DUP@example.com').expect(409))).toBe('INVITATION_EXISTS');
    expect(code(await invite(owner, 'owner@example.com').expect(409))).toBe('ALREADY_MEMBER');
  });

  it('never allows inviting someone as owner', async () => {
    expect(code(await invite(owner, 'x@example.com', 'owner').expect(403))).toBe(
      'OWNER_ROLE_NOT_ASSIGNABLE',
    );
  });

  it('shows a safe preview and accepts for the matching, signed-in account', async () => {
    await registerVerifiedUser(h, { email: 'existing@example.com', name: 'Existing User' });
    await invite(owner, 'existing@example.com', 'finance_manager').expect(201);
    const token = tokenFromEmail(h.mail, 'existing@example.com', 'organization_invitation');

    const preview = data<InvitationPreview>(
      await request(h.app).post('/api/v1/invitations/preview').send({ token }).expect(200),
    );
    expect(preview).toMatchObject({
      organization: { name: org.name },
      role: { name: 'Finance Manager' },
      inviterName: 'Olivia Owner',
      emailHint: 'ex***@example.com',
      status: 'pending',
    });

    await request(h.app).post('/api/v1/invitations/accept').send({ token }).expect(401);
    const member = await login(h, 'existing@example.com');
    const accepted = await request(h.app)
      .post('/api/v1/invitations/accept')
      .set(bearer(member))
      .send({ token })
      .expect(200);
    expect(data<{ organizationId: string }>(accepted).organizationId).toBe(org.id);

    const membership = await MembershipModel.findOne({
      organizationId: org.id,
      userId: member.user.id,
    }).lean();
    expect(membership).toMatchObject({ status: 'active', isOwner: false });
    expect(membership!.roleId.toString()).toBe(await getSystemRoleId('finance_manager'));

    // Single use.
    expect(
      code(
        await request(h.app)
          .post('/api/v1/invitations/accept')
          .set(bearer(member))
          .send({ token })
          .expect(400),
      ),
    ).toBe('INVALID_INVITATION');
    expect(await AuditLogModel.countDocuments({ action: 'team.invitation_accepted' })).toBe(1);
  });

  it('works for people who register after being invited', async () => {
    await invite(owner, 'later@example.com').expect(201);
    const token = tokenFromEmail(h.mail, 'later@example.com', 'organization_invitation');
    const member = await signUpAndLogin(h, 'later@example.com');

    await request(h.app)
      .post('/api/v1/invitations/accept')
      .set(bearer(member))
      .send({ token })
      .expect(200);
    const list = await request(h.app).get('/api/v1/organizations').set(bearer(member)).expect(200);
    expect(data<{ id: string }[]>(list).map((o) => o.id)).toEqual([org.id]);
  });

  it('rejects an account whose email differs from the invited address', async () => {
    await invite(owner, 'intended@example.com').expect(201);
    const token = tokenFromEmail(h.mail, 'intended@example.com', 'organization_invitation');
    const stranger = await signUpAndLogin(h, 'stranger@example.com');

    expect(
      code(
        await request(h.app)
          .post('/api/v1/invitations/accept')
          .set(bearer(stranger))
          .send({ token })
          .expect(403),
      ),
    ).toBe('INVITATION_EMAIL_MISMATCH');
    expect(
      await MembershipModel.countDocuments({ organizationId: org.id, userId: stranger.user.id }),
    ).toBe(0);
  });

  it('rejects expired and revoked invitations', async () => {
    const created = data<InvitationSummary>(await invite(owner, 'expired@example.com').expect(201));
    const expiredToken = tokenFromEmail(h.mail, 'expired@example.com', 'organization_invitation');
    await InvitationModel.updateOne(
      { _id: created.id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    const expiredUser = await signUpAndLogin(h, 'expired@example.com');
    expect(
      code(
        await request(h.app)
          .post('/api/v1/invitations/accept')
          .set(bearer(expiredUser))
          .send({ token: expiredToken })
          .expect(400),
      ),
    ).toBe('INVITATION_EXPIRED');
    // An expired invitation doesn't block a new one.
    await invite(owner, 'expired@example.com').expect(201);

    const revoked = data<InvitationSummary>(await invite(owner, 'revoked@example.com').expect(201));
    const revokedToken = tokenFromEmail(h.mail, 'revoked@example.com', 'organization_invitation');
    await request(h.app)
      .delete(api(`/invitations/${revoked.id}`))
      .set(bearer(owner))
      .expect(200);
    const revokedUser = await signUpAndLogin(h, 'revoked@example.com');
    expect(
      code(
        await request(h.app)
          .post('/api/v1/invitations/accept')
          .set(bearer(revokedUser))
          .send({ token: revokedToken })
          .expect(400),
      ),
    ).toBe('INVALID_INVITATION');
  });

  it('resending issues a new link and invalidates the old one', async () => {
    const created = data<InvitationSummary>(await invite(owner, 'resend@example.com').expect(201));
    const oldToken = tokenFromEmail(h.mail, 'resend@example.com', 'organization_invitation');

    expect(
      code(
        await request(h.app)
          .post(api(`/invitations/${created.id}/resend`))
          .set(bearer(owner))
          .expect(429),
      ),
    ).toBe('RESEND_TOO_SOON');
    await InvitationModel.collection.updateOne(
      {},
      { $set: { lastSentAt: new Date(Date.now() - 120_000) } },
    );
    const resent = data<InvitationSummary>(
      await request(h.app)
        .post(api(`/invitations/${created.id}/resend`))
        .set(bearer(owner))
        .expect(200),
    );
    expect(resent.sendCount).toBe(2);

    const newToken = tokenFromEmail(h.mail, 'resend@example.com', 'organization_invitation');
    const member = await signUpAndLogin(h, 'resend@example.com');
    await request(h.app)
      .post('/api/v1/invitations/accept')
      .set(bearer(member))
      .send({ token: oldToken })
      .expect(400);
    await request(h.app)
      .post('/api/v1/invitations/accept')
      .set(bearer(member))
      .send({ token: newToken })
      .expect(200);
  });

  it('lets exactly one of two simultaneous acceptances succeed', async () => {
    await invite(owner, 'race@example.com').expect(201);
    const token = tokenFromEmail(h.mail, 'race@example.com', 'organization_invitation');
    const member = await signUpAndLogin(h, 'race@example.com');

    const results = await Promise.all([
      request(h.app).post('/api/v1/invitations/accept').set(bearer(member)).send({ token }),
      request(h.app).post('/api/v1/invitations/accept').set(bearer(member)).send({ token }),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(
      await MembershipModel.countDocuments({ organizationId: org.id, userId: member.user.id }),
    ).toBe(1);
  });

  it('prevents inviting with a role above the inviter', async () => {
    const recruiterRole = data<RoleSummary>(
      await request(h.app)
        .post(api('/roles'))
        .set(bearer(owner))
        .send({ name: 'Recruiter', permissions: ['organization.read', 'team.read', 'team.invite'] })
        .expect(201),
    );
    const recruiter = await inviteAndJoin('recruiter@example.com', { roleId: recruiterRole.id });

    expect(code(await invite(recruiter, 'x@example.com', 'admin').expect(403))).toBe(
      'PRIVILEGE_ESCALATION',
    );
    await invite(recruiter, 'y@example.com', { roleId: recruiterRole.id }).expect(201);
  });
});

describe('member management', () => {
  it('suspends, reactivates and removes members with immediate effect', async () => {
    const member = await inviteAndJoin('member@example.com');
    const id = await membershipIdOf(member);

    const suspended = data<TeamMember>(
      await request(h.app)
        .post(api(`/members/${id}/suspend`))
        .set(bearer(owner))
        .expect(200),
    );
    expect(suspended.status).toBe('suspended');
    expect(
      code(
        await request(h.app).get(`/api/v1/organizations/${org.id}`).set(bearer(member)).expect(403),
      ),
    ).toBe('MEMBERSHIP_SUSPENDED');

    await request(h.app)
      .post(api(`/members/${id}/reactivate`))
      .set(bearer(owner))
      .expect(200);
    await request(h.app).get(`/api/v1/organizations/${org.id}`).set(bearer(member)).expect(200);

    await request(h.app)
      .delete(api(`/members/${id}`))
      .set(bearer(owner))
      .expect(200);
    await request(h.app).get(`/api/v1/organizations/${org.id}`).set(bearer(member)).expect(404);
    expect(
      code(
        await request(h.app)
          .post(api(`/members/${id}/reactivate`))
          .set(bearer(owner))
          .expect(409),
      ),
    ).toBe('INVALID_STATUS_TRANSITION');

    // Removed members come back only through a new invitation.
    await invite(owner, 'member@example.com').expect(201);
    const token = tokenFromEmail(h.mail, 'member@example.com', 'organization_invitation');
    await request(h.app)
      .post('/api/v1/invitations/accept')
      .set(bearer(member))
      .send({ token })
      .expect(200);
    expect((await MembershipModel.findById(id).lean())!.status).toBe('active');
  });

  it('protects the owner from every ordinary team operation', async () => {
    const admin = await inviteAndJoin('admin@example.com', 'admin');
    const ownerMembership = await membershipIdOf(owner);

    for (const call of [
      request(h.app).post(api(`/members/${ownerMembership}/suspend`)),
      request(h.app).delete(api(`/members/${ownerMembership}`)),
      request(h.app)
        .patch(api(`/members/${ownerMembership}/role`))
        .send({ roleId: await getSystemRoleId('checkin_staff') }),
    ]) {
      expect(code(await call.set(bearer(admin)).expect(403))).toBe('OWNER_PROTECTED');
    }
    const after = await MembershipModel.findById(ownerMembership).lean();
    expect(after).toMatchObject({ status: 'active', isOwner: true });
  });

  it('forbids changing your own membership and managing more privileged members', async () => {
    const admin = await inviteAndJoin('admin@example.com', 'admin');
    expect(
      code(
        await request(h.app)
          .patch(api(`/members/${await membershipIdOf(admin)}/role`))
          .set(bearer(admin))
          .send({ roleId: await getSystemRoleId('event_manager') })
          .expect(403),
      ),
    ).toBe('SELF_MANAGEMENT_FORBIDDEN');

    const supervisorRole = data<RoleSummary>(
      await request(h.app)
        .post(api('/roles'))
        .set(bearer(owner))
        .send({
          name: 'Supervisor',
          permissions: ['organization.read', 'team.read', 'team.manage', 'event.read'],
        })
        .expect(201),
    );
    const supervisor = await inviteAndJoin('supervisor@example.com', { roleId: supervisorRole.id });
    const res = await request(h.app)
      .post(api(`/members/${await membershipIdOf(admin)}/suspend`))
      .set(bearer(supervisor))
      .expect(403);
    expect(code(res)).toBe('FORBIDDEN');
  });

  it('lets members leave, but not the owner', async () => {
    const member = await inviteAndJoin('member@example.com');
    await request(h.app).delete(api('/membership')).set(bearer(member)).expect(200);
    await request(h.app).get(`/api/v1/organizations/${org.id}`).set(bearer(member)).expect(404);

    expect(
      code(await request(h.app).delete(api('/membership')).set(bearer(owner)).expect(409)),
    ).toBe('OWNER_CANNOT_LEAVE');
  });

  it('lists members with display data and what the caller may manage', async () => {
    const admin = await inviteAndJoin('admin@example.com', 'admin');
    await inviteAndJoin('staff@example.com', 'checkin_staff');

    const members = data<TeamMember[]>(
      await request(h.app).get(api('/members')).set(bearer(admin)).expect(200),
    );
    expect(members[0]).toMatchObject({
      isOwner: true,
      manageable: false,
      user: { email: 'owner@example.com' },
    });
    expect(members.find((m) => m.user.email === 'admin@example.com')).toMatchObject({
      isSelf: true,
      manageable: false,
    });
    expect(members.find((m) => m.user.email === 'staff@example.com')).toMatchObject({
      manageable: true,
      role: { key: 'checkin_staff' },
    });
    expect(JSON.stringify(members)).not.toMatch(/passwordHash|tokenHash/);
  });
});

describe('ownership transfer', () => {
  it('is owner-only and leaves exactly one owner', async () => {
    const admin = await inviteAndJoin('admin@example.com', 'admin');
    const adminMembership = await membershipIdOf(admin);

    expect(
      code(
        await request(h.app)
          .post(api('/ownership/transfer'))
          .set(bearer(admin))
          .send({ membershipId: adminMembership })
          .expect(403),
      ),
    ).toBe('OWNER_ONLY');

    await request(h.app)
      .post(api('/ownership/transfer'))
      .set(bearer(owner))
      .send({ membershipId: adminMembership })
      .expect(200);

    const owners = await MembershipModel.find({ organizationId: org.id, isOwner: true }).lean();
    expect(owners.map((m) => m.userId.toString())).toEqual([admin.user.id]);
    const previous = data<Organization>(
      await request(h.app).get(`/api/v1/organizations/${org.id}`).set(bearer(owner)).expect(200),
    );
    expect(previous.membership).toMatchObject({ isOwner: false, role: { key: 'admin' } });
  });
});

describe('custom roles', () => {
  it('creates roles within the actor authority only', async () => {
    const created = await request(h.app)
      .post(api('/roles'))
      .set(bearer(owner))
      .send({
        name: 'Door team',
        description: 'Scans tickets',
        permissions: ['organization.read', 'checkin.scan', 'checkin.scan'],
      })
      .expect(201);
    expect(data<RoleSummary>(created)).toMatchObject({
      name: 'Door team',
      isSystem: false,
      permissions: ['organization.read', 'checkin.scan'],
      editable: true,
    });

    const limitedRole = data<RoleSummary>(
      await request(h.app)
        .post(api('/roles'))
        .set(bearer(owner))
        .send({
          name: 'Role admin',
          permissions: ['organization.read', 'team.read', 'role.manage'],
        })
        .expect(201),
    );
    const roleAdmin = await inviteAndJoin('roles@example.com', { roleId: limitedRole.id });
    const escalate = await request(h.app)
      .post(api('/roles'))
      .set(bearer(roleAdmin))
      .send({ name: 'Money', permissions: ['refund.manage'] })
      .expect(403);
    expect(code(escalate)).toBe('PRIVILEGE_ESCALATION');
    // Can't widen its own role either.
    const widen = await request(h.app)
      .patch(api(`/roles/${limitedRole.id}`))
      .set(bearer(roleAdmin))
      .send({ permissions: ['organization.read', 'team.read', 'role.manage', 'finance.read'] })
      .expect(403);
    expect(code(widen)).toBe('PRIVILEGE_ESCALATION');
  });

  it('rejects unknown permissions, reserved names and duplicate names', async () => {
    await request(h.app)
      .post(api('/roles'))
      .set(bearer(owner))
      .send({ name: 'Sneaky', permissions: ['ownership.transfer'] })
      .expect(400);
    await request(h.app)
      .post(api('/roles'))
      .set(bearer(owner))
      .send({ name: 'Owner', permissions: ['event.read'] })
      .expect(400);
    await request(h.app)
      .post(api('/roles'))
      .set(bearer(owner))
      .send({ name: 'Ushers', permissions: ['checkin.scan'] })
      .expect(201);
    expect(
      code(
        await request(h.app)
          .post(api('/roles'))
          .set(bearer(owner))
          .send({ name: 'USHERS', permissions: ['checkin.scan'] })
          .expect(409),
      ),
    ).toBe('ROLE_NAME_TAKEN');
  });

  it('keeps system roles read-only', async () => {
    const adminRoleId = await getSystemRoleId('admin');
    expect(
      code(
        await request(h.app)
          .patch(api(`/roles/${adminRoleId}`))
          .set(bearer(owner))
          .send({ permissions: ['event.read'] })
          .expect(403),
      ),
    ).toBe('SYSTEM_ROLE_READ_ONLY');
    expect(
      code(
        await request(h.app)
          .delete(api(`/roles/${adminRoleId}`))
          .set(bearer(owner))
          .expect(403),
      ),
    ).toBe('SYSTEM_ROLE_READ_ONLY');
  });

  it('deletes a role in use only after reassigning its members and invitations', async () => {
    const role = data<RoleSummary>(
      await request(h.app)
        .post(api('/roles'))
        .set(bearer(owner))
        .send({ name: 'Temp', permissions: ['organization.read', 'event.read'] })
        .expect(201),
    );
    const member = await inviteAndJoin('temp@example.com', { roleId: role.id });
    await invite(owner, 'pending@example.com', { roleId: role.id }).expect(201);

    const blocked = await request(h.app)
      .delete(api(`/roles/${role.id}`))
      .set(bearer(owner))
      .expect(409);
    expect(blocked.body).toMatchObject({
      error: { code: 'ROLE_IN_USE', details: { members: 1, invitations: 1 } },
    });
    expect(
      code(
        await request(h.app)
          .delete(api(`/roles/${role.id}?reassignTo=${await getSystemRoleId('owner')}`))
          .set(bearer(owner))
          .expect(403),
      ),
    ).toBe('OWNER_ROLE_NOT_ASSIGNABLE');

    const staffRoleId = await getSystemRoleId('checkin_staff');
    const deleted = await request(h.app)
      .delete(api(`/roles/${role.id}?reassignTo=${staffRoleId}`))
      .set(bearer(owner))
      .expect(200);
    expect(data<{ reassigned: number }>(deleted).reassigned).toBe(2);

    expect(
      (await MembershipModel.findOne({
        userId: member.user.id,
        organizationId: org.id,
      }).lean())!.roleId.toString(),
    ).toBe(staffRoleId);
    expect(
      (await InvitationModel.findOne({ email: 'pending@example.com' }).lean())!.roleId.toString(),
    ).toBe(staffRoleId);
    const roles = data<RoleSummary[]>(
      await request(h.app).get(api('/roles')).set(bearer(owner)).expect(200),
    );
    expect(roles.map((r) => r.name)).not.toContain('Temp');
  });

  it('lists system and custom roles with member counts and the permission catalog', async () => {
    await inviteAndJoin('m1@example.com', 'event_manager');
    const roles = data<RoleSummary[]>(
      await request(h.app).get(api('/roles')).set(bearer(owner)).expect(200),
    );

    expect(roles.filter((r) => r.isSystem).map((r) => r.key)).toEqual([
      'owner',
      'admin',
      'event_manager',
      'finance_manager',
      'checkin_staff',
    ]);
    expect(roles.find((r) => r.key === 'event_manager')!.memberCount).toBe(1);
    expect(roles.find((r) => r.key === 'owner')).toMatchObject({
      assignable: false,
      editable: false,
    });

    const catalog = data<{ permissions: { key: string }[] }>(
      await request(h.app).get(api('/permissions')).set(bearer(owner)).expect(200),
    );
    expect(catalog.permissions.map((p) => p.key)).toContain('checkin.scan');
  });
});
