import type { Event, Me, Organization, ProblemDetails, Room, Session } from '@elswarm/shared';

export const API_URL = 'http://api.test/api/v1';

const id = (n: number) => n.toString(16).padStart(24, '0');

export const me: Me = {
  id: id(1),
  email: 'asha@example.test',
  name: 'Asha',
  createdAt: '2026-12-25T00:00:00.000Z',
};
export const org = (changes: Partial<Organization> = {}): Organization => ({
  id: id(2),
  name: 'Robotics Club',
  role: 'owner',
  createdAt: '2026-12-25T00:00:00.000Z',
  ...changes,
});
export const event: Event = {
  id: id(3),
  name: 'Demo Fest',
  timezone: 'Asia/Kolkata',
  startsAt: '2027-02-28T18:30:00.000Z',
  endsAt: '2027-03-02T18:29:00.000Z',
  status: 'draft',
  version: 1,
};
export const room: Room = { id: id(4), name: 'Hall A', capacity: 300 };
export const session = (changes: Partial<Session> = {}): Session => ({
  id: id(5),
  title: 'Opening keynote',
  roomId: room.id,
  startsAt: '2027-03-01T03:30:00.000Z',
  endsAt: '2027-03-01T04:30:00.000Z',
  status: 'published',
  version: 1,
  ...changes,
});

export const problem = (status: number, detail: string): ProblemDetails => ({
  type: 'urn:elswarm:problem:test',
  title: 'Test problem',
  status,
  detail,
  instance: '/api/v1/me',
});
