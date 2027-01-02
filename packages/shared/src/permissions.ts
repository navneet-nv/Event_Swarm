export const ROLES = ['owner', 'admin', 'organizer', 'finance', 'checkin', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/** Who may do what, from docs/plan/01-architecture.md. Routes ask for a permission, never a role. */
export const PERMISSIONS = {
  'billing:manage': ['owner'],
  'jobs:manage': ['owner'],
  'members:manage': ['owner', 'admin'],
  'event:edit': ['owner', 'admin', 'organizer'],
  'agents:ask': ['owner', 'admin', 'organizer', 'finance'],
  'messages:approve': ['owner', 'admin', 'organizer'],
  'money:approve': ['owner', 'finance'],
  'money:view': ['owner', 'admin', 'organizer', 'finance'],
  /** To add one. The list of all files is for those who plan. */
  'files:add': ['owner', 'admin', 'organizer', 'finance'],
  'people:check-in': ['owner', 'admin', 'organizer', 'checkin'],
  'event:view': ['owner', 'admin', 'organizer', 'finance', 'checkin', 'viewer'],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

/**
 * Who may give or take away a role. It counts for both the old and the new role of a person: only an
 * owner can make another owner, and only an owner can touch one.
 */
export function mayGrant(actor: Role, role: Role): boolean {
  return can(actor, 'members:manage') && (role !== 'owner' || actor === 'owner');
}
