export const ROLES = ['owner', 'admin', 'organizer', 'finance', 'checkin', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/** Who may do what, from docs/plan/01-architecture.md. Routes ask for a permission, never a role. */
export const PERMISSIONS = {
  'billing:manage': ['owner'],
  'members:manage': ['owner', 'admin'],
  'event:edit': ['owner', 'admin', 'organizer'],
  'agents:ask': ['owner', 'admin', 'organizer', 'finance'],
  'messages:approve': ['owner', 'admin', 'organizer'],
  'money:approve': ['owner', 'finance'],
  'people:check-in': ['owner', 'admin', 'organizer', 'checkin'],
  'event:view': ['owner', 'admin', 'organizer', 'finance', 'checkin', 'viewer'],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}
