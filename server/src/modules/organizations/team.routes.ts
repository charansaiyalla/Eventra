import { PERMISSION_GROUPS, PERMISSIONS, SYSTEM_ROLES, type Permission } from '@eventra/shared';
import { Router, type RequestHandler } from 'express';

import type { AppConfig } from '../../config/app.config.js';
import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';

import type { RolesService } from './roles.service.js';
import {
  changeRoleSchema,
  createRoleSchema,
  deleteRoleQuerySchema,
  invitationParamsSchema,
  invitationTokenSchema,
  inviteSchema,
  membershipParamsSchema,
  roleParamsSchema,
  transferOwnershipSchema,
  updateRoleSchema,
} from './team.schemas.js';
import type { TeamService } from './team.service.js';

interface Deps {
  config: AppConfig;
  team: TeamService;
  roles: RolesService;
  authenticate: RequestHandler;
}

/**
 * Organization-scoped team routes, mounted at `/organizations/:organizationId`
 * (after `authenticate`). Every route authorizes against the caller's CURRENT
 * membership and role.
 */
export function createTeamRouter({ team, roles }: Deps): Router {
  const router = Router({ mergeParams: true });

  // --- Members ---------------------------------------------------------------------
  router.get(
    '/members',
    authorize('team.read', { allowSuspendedOrganization: true }),
    async (req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Members',
        data: await team.listMembers(requireOrganization(req), userId),
      });
    },
  );

  router.get(
    '/members/:membershipId',
    authorize('team.read', { allowSuspendedOrganization: true }),
    validate({ params: membershipParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Member',
        data: await team.getMember(requireOrganization(req), userId, params.membershipId),
      });
    }),
  );

  router.patch(
    '/members/:membershipId/role',
    authorize('team.manage'),
    validate(
      { params: membershipParamsSchema, body: changeRoleSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        const member = await team.changeRole(
          requireOrganization(req),
          userId,
          params.membershipId,
          body.roleId,
          getRequestContext(req),
        );
        sendSuccess(req, res, { message: 'Role updated', data: member });
      },
    ),
  );

  for (const [action, status, permission] of [
    ['suspend', 'suspended', 'team.manage'],
    ['reactivate', 'active', 'team.manage'],
  ] as const) {
    router.post(
      `/members/:membershipId/${action}`,
      authorize(permission),
      validate({ params: membershipParamsSchema }, async ({ params }, req, res) => {
        const { userId } = requireAuth(req);
        const member = await team.setStatus(
          requireOrganization(req),
          userId,
          params.membershipId,
          status,
          getRequestContext(req),
        );
        sendSuccess(req, res, {
          message: action === 'suspend' ? 'Member suspended' : 'Member reactivated',
          data: member,
        });
      }),
    );
  }

  router.delete(
    '/members/:membershipId',
    authorize('team.remove'),
    validate({ params: membershipParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      await team.setStatus(
        requireOrganization(req),
        userId,
        params.membershipId,
        'removed',
        getRequestContext(req),
      );
      sendSuccess(req, res, { message: 'Member removed', data: null });
    }),
  );

  // Leave: only needs to be a member (organization.read is in every role).
  router.delete(
    '/membership',
    authorize('organization.read', { allowSuspendedOrganization: true }),
    async (req, res) => {
      const { userId } = requireAuth(req);
      await team.leave(requireOrganization(req), userId, getRequestContext(req));
      sendSuccess(req, res, { message: 'You left the organization', data: null });
    },
  );

  // Owner-only (checked in the service); no permission can grant it.
  router.post(
    '/ownership/transfer',
    authorize('organization.read'),
    validate({ body: transferOwnershipSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      await team.transferOwnership(
        requireOrganization(req),
        userId,
        body.membershipId,
        getRequestContext(req),
      );
      sendSuccess(req, res, { message: 'Ownership transferred', data: null });
    }),
  );

  // --- Invitations -----------------------------------------------------------------
  router.get(
    '/invitations',
    authorize('team.read', { allowSuspendedOrganization: true }),
    async (req, res) => {
      sendSuccess(req, res, {
        message: 'Pending invitations',
        data: await team.listInvitations(requireOrganization(req)),
      });
    },
  );

  router.post(
    '/invitations',
    authorize('team.invite'),
    validate({ body: inviteSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const invitation = await team.invite(
        requireOrganization(req),
        userId,
        body,
        getRequestContext(req),
      );
      sendSuccess(req, res, { statusCode: 201, message: 'Invitation sent', data: invitation });
    }),
  );

  router.post(
    '/invitations/:invitationId/resend',
    authorize('team.invite'),
    validate({ params: invitationParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      const invitation = await team.resend(
        requireOrganization(req),
        userId,
        params.invitationId,
        getRequestContext(req),
      );
      sendSuccess(req, res, { message: 'Invitation resent', data: invitation });
    }),
  );

  router.delete(
    '/invitations/:invitationId',
    authorize('team.invite'),
    validate({ params: invitationParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      await team.revoke(
        requireOrganization(req),
        userId,
        params.invitationId,
        getRequestContext(req),
      );
      sendSuccess(req, res, { message: 'Invitation revoked', data: null });
    }),
  );

  // --- Roles & permissions ------------------------------------------------------------
  router.get(
    '/permissions',
    authorize('team.read', { allowSuspendedOrganization: true }),
    (req, res) => {
      sendSuccess(req, res, {
        message: 'Permission catalog',
        data: {
          permissions: Object.entries(PERMISSIONS).map(([key, description]) => ({
            key: key as Permission,
            description,
          })),
          groups: PERMISSION_GROUPS,
          systemRoles: SYSTEM_ROLES.map(({ key, name, description }) => ({
            key,
            name,
            description,
          })),
        },
      });
    },
  );

  router.get(
    '/roles',
    authorize('team.read', { allowSuspendedOrganization: true }),
    async (req, res) => {
      sendSuccess(req, res, { message: 'Roles', data: await roles.list(requireOrganization(req)) });
    },
  );

  router.post(
    '/roles',
    authorize('role.manage'),
    validate({ body: createRoleSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const role = await roles.create(
        requireOrganization(req),
        userId,
        { ...body, permissions: body.permissions as Permission[] },
        getRequestContext(req),
      );
      sendSuccess(req, res, { statusCode: 201, message: 'Role created', data: role });
    }),
  );

  router.patch(
    '/roles/:roleId',
    authorize('role.manage'),
    validate(
      { params: roleParamsSchema, body: updateRoleSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        const role = await roles.update(
          requireOrganization(req),
          userId,
          params.roleId,
          { ...body, permissions: body.permissions as Permission[] | undefined },
          getRequestContext(req),
        );
        sendSuccess(req, res, { message: 'Role updated', data: role });
      },
    ),
  );

  router.delete(
    '/roles/:roleId',
    authorize('role.manage'),
    validate(
      { params: roleParamsSchema, query: deleteRoleQuerySchema },
      async ({ params, query }, req, res) => {
        const { userId } = requireAuth(req);
        const result = await roles.remove(
          requireOrganization(req),
          userId,
          params.roleId,
          query.reassignTo,
          getRequestContext(req),
        );
        sendSuccess(req, res, { message: 'Role deleted', data: result });
      },
    ),
  );

  return router;
}

/** `/invitations`: the invitee's side (preview is public, accepting requires sign-in). */
export function createInvitationsRouter({ config, team, authenticate }: Deps): Router {
  const router = Router();
  const limiter = optionalLimiter(config.auth.rateLimitsEnabled, {
    prefix: 'invitation-token',
    windowMs: 15 * 60_000,
    max: 30,
  });

  router.post(
    '/preview',
    limiter,
    validate({ body: invitationTokenSchema }, async ({ body }, req, res) => {
      sendSuccess(req, res, { message: 'Invitation', data: await team.preview(body.token) });
    }),
  );

  router.post(
    '/accept',
    limiter,
    authenticate,
    validate({ body: invitationTokenSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const result = await team.accept(body.token, userId, getRequestContext(req));
      sendSuccess(req, res, { message: 'Welcome to the team', data: result });
    }),
  );

  return router;
}
