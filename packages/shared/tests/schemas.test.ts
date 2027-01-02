import { describe, expect, it } from 'vitest';
import {
  can,
  CreateEventSchema,
  CreateInvitationSchema,
  mayGrant,
  PERMISSIONS,
  ROLES,
  UpdateSessionSchema,
} from '../src/index.ts';

const event = {
  name: ' Demo Fest ',
  timezone: 'Asia/Kolkata',
  startsAt: '2027-03-01T09:00:00+05:30',
  endsAt: '2027-03-02T18:00:00+05:30',
};

describe('events and sessions', () => {
  it('trims names and keeps the offset', () => {
    expect(CreateEventSchema.parse(event)).toEqual({ ...event, name: 'Demo Fest' });
  });

  it.each([
    ['a blank name', { name: '  ' }],
    ['an unknown time zone', { timezone: 'India' }],
    ['a time without an offset', { startsAt: '2027-03-01T09:00:00' }],
    ['an end before the start', { endsAt: '2027-02-01T09:00:00Z' }],
    // 09:30 in India is before 05:00 in London
    ['an end that is only later on the clock', { endsAt: '2027-03-01T09:30:00+06:30' }],
    ['an unknown field', { organizationId: 'x' }],
  ])('refuses %s', (_label, change) => {
    expect(CreateEventSchema.safeParse({ ...event, ...change }).success).toBe(false);
  });

  it('needs the version a change is based on', () => {
    expect(UpdateSessionSchema.safeParse({ title: 'New' }).success).toBe(false);
    expect(UpdateSessionSchema.safeParse({ title: 'New', version: 1 }).success).toBe(true);
  });
});

/** The table "Roles" in docs/plan/01-architecture.md, written out again on purpose. */
const TABLE = {
  owner: Object.keys(PERMISSIONS),
  admin: [
    'members:manage',
    'event:edit',
    'agents:ask',
    'messages:approve',
    'people:check-in',
    'event:view',
    'money:view',
    'files:add',
  ],
  organizer: [
    'event:edit',
    'agents:ask',
    'messages:approve',
    'people:check-in',
    'event:view',
    'money:view',
    'files:add',
  ],
  finance: ['agents:ask', 'money:approve', 'event:view', 'money:view', 'files:add'],
  checkin: ['people:check-in', 'event:view'],
  viewer: ['event:view'],
};

it.each(ROLES)('%s can do exactly what the plan says', (role) => {
  const allowed = (Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[]).filter((p) =>
    can(role, p),
  );
  expect(allowed.toSorted()).toEqual(TABLE[role].toSorted());
});

it('owners give every role, admins every role but owner, and others none', () => {
  for (const role of ROLES) {
    expect(mayGrant('owner', role)).toBe(true);
    expect(mayGrant('admin', role)).toBe(role !== 'owner');
    for (const actor of ['organizer', 'finance', 'checkin', 'viewer'] as const) {
      expect(mayGrant(actor, role)).toBe(false);
    }
  }
});

it('stores one form of an email address', () => {
  const parse = (email: string) => CreateInvitationSchema.safeParse({ email, role: 'viewer' });
  expect(parse(' Asha@Example.COM ').data?.email).toBe('asha@example.com');
  for (const bad of ['', 'asha', 'asha@', 'a b@example.com', 'a@example.com, b@example.com']) {
    expect(parse(bad).success).toBe(false);
  }
});
