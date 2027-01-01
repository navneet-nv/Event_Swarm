import type { Role } from '@elswarm/shared';

/** What each role is for, in the words of an organiser. */
export const ROLE_TEXT: Record<Role, { name: string; about: string }> = {
  owner: { name: 'Owner', about: 'Everything, also billing and other owners' },
  admin: { name: 'Admin', about: 'Members and events, but not billing or refunds' },
  organizer: { name: 'Organiser', about: 'Events, schedule and messages' },
  finance: { name: 'Finance', about: 'Refunds and purchases' },
  checkin: { name: 'Check-in', about: 'Checks people in at the door' },
  viewer: { name: 'Viewer', about: 'Looks, and changes nothing' },
};
