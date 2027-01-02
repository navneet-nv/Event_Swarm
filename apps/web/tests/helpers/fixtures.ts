import type {
  Event,
  Invitation,
  Me,
  Member,
  Organization,
  Person,
  ProblemDetails,
  Room,
  Session,
} from '@elswarm/shared';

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
  about: '',
  status: 'draft',
  slug: null,
  version: 1,
  scheduleVersion: 3,
};
export const room: Room = { id: id(4), name: 'Hall A', capacity: 300 };
export const session = (changes: Partial<Session> = {}): Session => ({
  id: id(5),
  title: 'Opening keynote',
  roomId: room.id,
  startsAt: '2027-03-01T03:30:00.000Z',
  endsAt: '2027-03-01T04:30:00.000Z',
  status: 'published',
  people: [],
  audience: '',
  version: 1,
  ...changes,
});

export const member = (changes: Partial<Member> = {}): Member => ({
  userId: id(6),
  name: 'Ben',
  email: 'ben@example.test',
  role: 'organizer',
  version: 1,
  joinedAt: '2026-12-25T00:00:00.000Z',
  ...changes,
});
export const invitation = (changes: Partial<Invitation> = {}): Invitation => ({
  id: id(7),
  email: 'carol@example.test',
  role: 'viewer',
  expiresAt: '2099-03-01T10:00:00.000Z',
  isExpired: false,
  ...changes,
});
export const person = (changes: Partial<Person> = {}): Person => ({
  id: id(8),
  name: 'Dr. Maya Patel',
  email: 'maya@example.test',
  phone: null,
  version: 1,
  ...changes,
});
export const TOKEN = `${id(2)}.${'A'.repeat(43)}`;

export const problem = (status: number, detail: string): ProblemDetails => ({
  type: 'urn:elswarm:problem:test',
  title: 'Test problem',
  status,
  detail,
  instance: '/api/v1/me',
});
