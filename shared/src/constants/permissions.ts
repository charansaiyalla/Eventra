/**
 * The organization permission catalog and the system-role matrix.
 * Single source of truth for the API (enforcement) and the client (which
 * actions to show). Documented in docs/rbac.md.
 */
export const PERMISSIONS = {
  'organization.read': 'View the organization profile and settings',
  'organization.update': 'Edit the organization profile, contact details and images',
  'organization.settings.manage': 'Manage settings and submit verification',
  'team.read': 'View members, roles and invitations',
  'team.invite': 'Invite people and manage pending invitations',
  'team.manage': 'Change member roles, suspend and reactivate members',
  'team.remove': 'Remove members',
  'role.manage': 'Create, edit and delete custom roles',
  'event.create': 'Create events',
  'event.read': 'View events, including drafts',
  'event.update': 'Edit events',
  'event.publish': 'Publish and unpublish events',
  'event.cancel': 'Cancel events',
  'ticket.read': 'View ticket types and inventory',
  'ticket.manage': 'Create and edit ticket types and inventory',
  'booking.read': 'View bookings and attendees',
  'booking.manage': 'Manage bookings (resend tickets, edit attendee details)',
  'finance.read': 'View revenue, payouts and financial reports',
  'refund.manage': 'Issue refunds',
  'checkin.read': 'View check-in status',
  'checkin.scan': 'Scan tickets and check attendees in',
  'analytics.read': 'View event traffic, conversion and sales analytics',
  'marketing.manage': 'View coupon performance and send marketing campaigns',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const PERMISSION_GROUPS: { label: string; permissions: Permission[] }[] = [
  {
    label: 'Organization',
    permissions: ['organization.read', 'organization.update', 'organization.settings.manage'],
  },
  {
    label: 'Team',
    permissions: ['team.read', 'team.invite', 'team.manage', 'team.remove', 'role.manage'],
  },
  {
    label: 'Events',
    permissions: ['event.create', 'event.read', 'event.update', 'event.publish', 'event.cancel'],
  },
  { label: 'Tickets', permissions: ['ticket.read', 'ticket.manage'] },
  { label: 'Bookings', permissions: ['booking.read', 'booking.manage'] },
  { label: 'Finance', permissions: ['finance.read', 'refund.manage'] },
  { label: 'Check-in', permissions: ['checkin.read', 'checkin.scan'] },
  { label: 'Marketing', permissions: ['analytics.read', 'marketing.manage'] },
];

export type SystemRoleKey =
  'owner' | 'admin' | 'event_manager' | 'finance_manager' | 'checkin_staff';

export interface SystemRoleDefinition {
  key: SystemRoleKey;
  name: string;
  description: string;
  permissions: readonly Permission[];
}

/**
 * Owner: everything, plus ownership-only actions (ownership transfer) that are
 * not permissions at all and can never be granted to another role.
 */
export const SYSTEM_ROLES: readonly SystemRoleDefinition[] = [
  {
    key: 'owner',
    name: 'Owner',
    description: 'Full control, including ownership transfer. Exactly one per organization.',
    permissions: ALL_PERMISSIONS,
  },
  {
    key: 'admin',
    name: 'Admin',
    description: 'Manages the organization, team, events, tickets, bookings and finances.',
    permissions: ALL_PERMISSIONS,
  },
  {
    key: 'event_manager',
    name: 'Event Manager',
    description: 'Creates and runs events and ticketing; sees bookings.',
    permissions: [
      'organization.read',
      'team.read',
      'event.create',
      'event.read',
      'event.update',
      'event.publish',
      'event.cancel',
      'ticket.read',
      'ticket.manage',
      'booking.read',
      'checkin.read',
      'analytics.read',
      'marketing.manage',
    ],
  },
  {
    key: 'finance_manager',
    name: 'Finance Manager',
    description: 'Sees revenue and bookings, issues refunds.',
    permissions: [
      'organization.read',
      'team.read',
      'event.read',
      'ticket.read',
      'booking.read',
      'booking.manage',
      'finance.read',
      'refund.manage',
      'analytics.read',
    ],
  },
  {
    key: 'checkin_staff',
    name: 'Check-in Staff',
    description: 'Scans tickets at the door.',
    permissions: ['organization.read', 'event.read', 'ticket.read', 'checkin.read', 'checkin.scan'],
  },
];
