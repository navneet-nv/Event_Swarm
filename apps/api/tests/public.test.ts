import type { Event, PublicEvent, Session } from '@elswarm/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { AddressModel, makeSlug } from '../src/modules/events/address.ts';
import { at, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
let world: World;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
});

const change = async (body: object) => {
  const { version } = (await world.call('get', world.base)).body as Event;
  const res = await world.call('patch', world.base, { version, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as Event;
};
/** As somebody from the street, without any sign-in. */
const visit = (slug: string | null) => request(app).get(`/api/v1/public/events/${slug ?? ''}`);

describe('the public page of an event', () => {
  it('is there after publishing, with everything a visitor should know and nothing else', async () => {
    await world.make(`${world.base}/sessions`, { title: 'Secret plan', ...at('11:00', '12:00') });
    const cancelled = await world.make<Session>(`${world.base}/sessions`, {
      title: 'Old talk',
      status: 'published',
      ...at('08:00', '08:30'),
    });
    await world.call('patch', `${world.base}/sessions/${cancelled.id}`, { status: 'cancelled', version: 1 }); // prettier-ignore
    expect(world.event.slug).toBeNull();
    const event = await change({ status: 'published', about: 'Two days of robots.' });
    expect(event.slug).toMatch(/^demo-fest-[a-z0-9]{4}$/);

    const res = await visit(event.slug);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      slug: event.slug ?? '',
      name: 'Demo Fest',
      about: 'Two days of robots.',
      timezone: 'Asia/Kolkata',
      startsAt: world.event.startsAt,
      endsAt: world.event.endsAt,
      helpline: null,
      sessions: [
        expect.objectContaining({
          title: 'Old talk',
          isCancelled: true,
        }) as PublicEvent['sessions'][number],
        {
          id: world.session.id,
          title: 'Opening keynote',
          startsAt: world.session.startsAt,
          endsAt: world.session.endsAt,
          room: 'Hall A',
          people: [{ name: 'Dr. Maya Patel', part: 'speaker' }],
          audience: '',
          isCancelled: false,
        },
      ],
    } satisfies PublicEvent);
    // No way from here to the organisation or to a person
    expect(res.text).not.toMatch(new RegExp(`${world.org.id}|${world.speaker.id}|@|Secret plan`));
  });

  it('does not show whether a draft exists', async () => {
    const { slug } = await change({ status: 'published' });
    await change({ status: 'draft' });
    const draft = await visit(slug);
    const nothing = await visit('never-there-abcd');
    expect([draft.status, nothing.status]).toEqual([404, 404]);
    expect((draft.body as { detail: string }).detail).toBe((nothing.body as { detail: string }).detail);
    for (const bad of ['UPPER', 'a--b', '..', '%00', 'x'.repeat(81)]) {
      expect((await visit(bad)).status, bad).toBe(404);
    }
  }); // prettier-ignore

  it('keeps its address for ever, also under a new name, until the event is deleted', async () => {
    const { slug } = await change({ status: 'published' });
    expect((await change({ name: 'New name' })).slug).toBe(slug);
    await change({ status: 'draft' });
    expect((await change({ status: 'published' })).slug).toBe(slug);
    await change({ status: 'archived' });
    expect((await visit(slug)).status).toBe(404);
    await change({ status: 'draft' });
    expect((await world.call('delete', world.base)).status).toBe(204);
    expect(await AddressModel.countDocuments()).toBe(0);
  });
});

it.each([
  ['Demo Fest 2027!', /^demo-fest-2027-[a-z0-9]{4}$/],
  ['Café São Paulo', /^cafe-sao-paulo-/],
  ['  --  ', /^event-/],
  ['रोबोट मेला', /^event-/],
  ['x'.repeat(300), /^x{50}-[a-z0-9]{4}$/],
])('an address is made from the name %s', (name, pattern) => {
  expect(makeSlug(name)).toMatch(pattern);
});
