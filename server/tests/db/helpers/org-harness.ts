import type { Organization, SystemRoleKey } from '@eventra/shared';
import request from 'supertest';

import { MembershipModel } from '../../../src/modules/organizations/membership.model.js';
import { getSystemRoleId } from '../../../src/modules/organizations/role.model.js';

import { bearer, type AuthHarness, type SignedIn } from './auth-harness.js';

export async function createOrganization(
  h: AuthHarness,
  owner: SignedIn,
  body: Record<string, unknown> = {},
): Promise<Organization> {
  const res = await request(h.app)
    .post('/api/v1/organizations')
    .set(bearer(owner))
    .send({ name: 'Midnight Sound Collective', contactEmail: 'hello@midnight.example', ...body })
    .expect(201);
  return (res.body as { data: Organization }).data;
}

/** Inserts a membership directly (Module 08's invitation flow is the normal path). */
export async function addMember(
  organizationId: string,
  member: SignedIn,
  role: SystemRoleKey | { roleId: string },
  status: 'active' | 'suspended' | 'removed' = 'active',
): Promise<string> {
  const roleId = typeof role === 'string' ? await getSystemRoleId(role) : role.roleId;
  const doc = await MembershipModel.create({
    organizationId,
    userId: member.user.id,
    roleId,
    status,
    isOwner: false,
    joinedAt: new Date(),
  });
  return doc._id.toString();
}
