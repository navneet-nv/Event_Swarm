import type { CreatedInvitation, Invitation, Member, Organization, Role } from '@elswarm/shared';
import mongoose, { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestAuth } from '../src/auth/test-auth.ts';
import type { OrgContext } from '../src/middleware/require-org.ts';
import { AuditModel } from '../src/modules/audit/audit.model.ts';
import {
  createInvitation,
  revokeInvitation,
} from '../src/modules/organizations/invitation.service.ts';
import { removeMember, updateMember } from '../src/modules/organizations/member.service.ts';
import { MembershipModel } from '../src/modules/organizations/organization.model.ts';
import { as, emailOf, invite, join, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
let world: World;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
});

const org = () => `/orgs/${world.org.id}`;
const accept = (user: string, token: string) =>
  as(app, user).call('post', '/invitations/accept', { token });
const preview = (user: string, token: string) =>
  as(app, user).call('post', '/invitations/preview', { token });
const members = async () => {
  const docs = await MembershipModel.find({ organizationId: world.org.id }).lean();
  return docs.map(({ userId, role }) => ({ userId: userId.toString(), role }));
};
const owners = async () => (await members()).filter(({ role }) => role === 'owner').length;
const rawInvitations = () => mongoose.connection.collection('invitations');
const openInvitations = async () =>
  ((await world.call('get', `${org()}/invitations`)).body as { data: Invitation[] }).data;
const setRole = (by: string, userId: string, role: Role, version = 1) =>
  as(app, by).call('patch', `${org()}/members/${userId}`, { role, version });
const remove = (by: string, userId: string) =>
  as(app, by).call('delete', `${org()}/members/${userId}`);
const leave = (user: string) => as(app, user).call('delete', `${org()}/membership`);

describe('an invitation', () => {
  it('lets one person in, with the role it was made for', async () => {
    const { token } = await invite(world, 'ben', 'organizer');
    const seen = await preview('ben', token);
    expect(seen.body).toEqual({
      organizationId: world.org.id,
      organizationName: world.org.name,
      role: 'organizer',
    });
    expect(await members()).toHaveLength(1);

    const res = await accept('ben', token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...world.org, role: 'organizer' } satisfies Organization);
    expect((await as(app, 'ben').call('get', org())).status).toBe(200);
    expect(await openInvitations()).toEqual([]);
  });

  it('cannot be used twice, not even in the same moment', async () => {
    const { token } = await invite(world, 'ben', 'viewer');
    const answers = await Promise.all(Array.from({ length: 10 }, () => accept('ben', token)));
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(await members()).toHaveLength(2);

    await leave('ben');
    expect((await accept('ben', token)).status).toBe(404);
    expect((await preview('ben', token)).status).toBe(404);
  });

  it('cannot be used by another address, and is still there for the right one', async () => {
    const { token } = await invite(world, 'ben', 'admin');
    for (const call of [preview, accept]) {
      const res = await call('mallory', token);
      expect(res.status).toBe(403);
      // It does not say which organisation or address it is about
      expect(JSON.stringify(res.body)).not.toMatch(/asha|ben@/i);
    }
    expect((await accept('ben', token)).status).toBe(200);
  });

  it('needs an address that is verified, whatever the account says', async () => {
    const auth = createTestAuth({ NODE_ENV: 'test' });
    const unverified = testApp(
      {},
      { auth: { ...auth, fetchVerifiedEmails: () => Promise.resolve([]) } },
    );
    const { token } = await invite(world, 'ben', 'admin');
    const res = await as(unverified, 'ben').call('post', '/invitations/accept', { token });
    expect(res.status).toBe(403);
  });

  it('works for 7 days and no longer', async () => {
    const { token, expiresAt } = await invite(world, 'ben', 'viewer');
    const days = (Date.parse(expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7);
    await rawInvitations().updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1) } });
    expect((await preview('ben', token)).status).toBe(404);
    expect((await accept('ben', token)).status).toBe(404);
    expect(await openInvitations()).toMatchObject([{ email: emailOf('ben'), isExpired: true }]);
  });

  it('stops working when it is taken back or replaced by a new one', async () => {
    const first = await invite(world, 'ben', 'viewer');
    const second = await invite(world, 'ben', 'organizer');
    expect((await accept('ben', first.token)).status).toBe(404);
    expect(await openInvitations()).toHaveLength(1);

    const path = `${org()}/invitations/${second.id}`;
    expect((await world.call('delete', path)).status).toBe(204);
    expect((await accept('ben', second.token)).status).toBe(404);
    expect((await world.call('delete', path)).status).toBe(404);
  });

  it('is stored as a hash only, and shown once', async () => {
    const { token } = await invite(world, 'ben', 'viewer');
    const secret = token.split('.')[1] ?? '';
    expect(secret).toMatch(/^[\w-]{43}$/);
    const everything = await Promise.all(
      Object.values(mongoose.models).map((model) => model.collection.find({}).toArray()),
    );
    expect(JSON.stringify(everything)).not.toContain(secret);
    expect(JSON.stringify(await openInvitations())).not.toContain(secret);
  });

  it('cannot be guessed or moved to another organisation', async () => {
    const { token } = await invite(world, 'ben', 'viewer');
    const secret = token.split('.')[1] ?? '';
    const other = await makeWorld(app, 'carol');
    for (const wrong of [
      `${other.org.id}.${secret}`,
      `${new Types.ObjectId().toString()}.${secret}`,
      `${world.org.id}.${'A'.repeat(43)}`,
    ]) {
      expect((await accept('ben', wrong)).status).toBe(404);
    }
    for (const broken of ['', 'x', secret, `${world.org.id}.short`, `${token}x`]) {
      expect((await accept('ben', broken)).status).toBe(400);
    }
    const injected = await as(app, 'ben').call('post', '/invitations/accept', {
      token: { $ne: '' },
    });
    expect(injected.status).toBe(400);
  });

  it('is refused for somebody who is a member already', async () => {
    await join(app, world, 'ben', 'viewer');
    const body = { email: 'BEN@Example.Test', role: 'admin' };
    expect((await world.call('post', `${org()}/invitations`, body)).status).toBe(409);
  });

  it('is refused when the organisation is full', async () => {
    const organizationId = new Types.ObjectId(world.org.id);
    const many = Array.from({ length: 198 }, () => ({
      organizationId,
      userId: new Types.ObjectId(),
      role: 'viewer',
      version: 1,
      createdAt: new Date(),
    }));
    await MembershipModel.collection.insertMany(many);
    await invite(world, 'ben', 'viewer');
    const body = { email: emailOf('carol'), role: 'viewer' };
    expect((await world.call('post', `${org()}/invitations`, body)).status).toBe(409);
    // Inviting the same person again takes no new place
    await invite(world, 'ben', 'admin');
  });
});

describe('roles', () => {
  it('a manager sees who is in, and others do not', async () => {
    await join(app, world, 'ben', 'organizer');
    const list = (await world.call('get', `${org()}/members`)).body as { data: Member[] };
    expect(list.data).toMatchObject([
      { name: 'Test asha', email: emailOf('asha'), role: 'owner', version: 1 },
      { name: 'Test ben', email: emailOf('ben'), role: 'organizer', version: 1 },
    ]);
    for (const path of ['members', 'invitations']) {
      expect((await as(app, 'ben').call('get', `${org()}/${path}`)).status).toBe(403);
    }
  });

  it('an admin manages everybody except owners', async () => {
    await join(app, world, 'adam', 'admin');
    const ben = await join(app, world, 'ben', 'viewer');
    expect((await setRole('adam', ben, 'organizer')).body).toMatchObject({
      role: 'organizer',
      version: 2,
    });
    expect((await setRole('adam', ben, 'owner', 2)).status).toBe(403);
    expect((await setRole('adam', world.userId, 'viewer')).status).toBe(403);
    expect((await remove('adam', world.userId)).status).toBe(403);
    const asOwner = { email: emailOf('eve'), role: 'owner' };
    expect((await as(app, 'adam').call('post', `${org()}/invitations`, asOwner)).status).toBe(403);
    expect((await remove('adam', ben)).status).toBe(204);
    expect(await owners()).toBe(1);
  });

  it('a change is refused when somebody else changed the person first', async () => {
    const ben = await join(app, world, 'ben', 'viewer');
    expect((await setRole('asha', ben, 'admin')).status).toBe(200);
    expect((await setRole('asha', ben, 'finance', 1)).status).toBe(409);
  });

  it('a removed person is refused on the next request', async () => {
    const ben = await join(app, world, 'ben', 'admin');
    expect((await as(app, 'ben').call('get', world.base)).status).toBe(200);
    expect((await remove('asha', ben)).status).toBe(204);
    expect((await as(app, 'ben').call('get', world.base)).status).toBe(404);
    expect((await remove('asha', ben)).status).toBe(404);
  });

  it('anybody may leave', async () => {
    await join(app, world, 'ben', 'viewer');
    expect((await leave('ben')).status).toBe(204);
    expect(await members()).toHaveLength(1);
  });
});

describe('there is always an owner', () => {
  it('so the last one can neither leave, step down nor be removed', async () => {
    await join(app, world, 'adam', 'admin');
    const answers = [
      await leave('asha'),
      await setRole('asha', world.userId, 'admin'),
      await remove('asha', world.userId),
    ];
    for (const res of answers) {
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        detail: expect.stringContaining('needs an owner') as string,
      });
    }
    expect(await owners()).toBe(1);
  });

  it.each([
    ['leave', () => [leave('asha'), leave('ben')]],
    ['remove each other', (a: string, b: string) => [remove('asha', b), remove('ben', a)]],
    [
      'demote each other',
      (a: string, b: string) => [setRole('asha', b, 'viewer'), setRole('ben', a, 'viewer')],
    ],
  ])('also when two owners %s in the same moment', async (_label, both) => {
    for (let round = 0; round < 5; round += 1) {
      const duo = await makeWorld(app, 'asha');
      world = duo;
      const ben = await join(app, duo, 'ben', 'owner');
      await Promise.all(both(duo.userId, ben));
      expect(await owners()).toBe(1);
    }
  });
});

describe('somebody who loses their power', () => {
  const inviteAs = async (user: string, email: string, role: Role) => {
    const res = await as(app, user).call('post', `${org()}/invitations`, { email, role });
    expect(res.status).toBe(201);
    return (res.body as CreatedInvitation).token;
  };

  it('cannot come back through an invitation they made', async () => {
    const adam = await join(app, world, 'adam', 'admin');
    const token = await inviteAs('adam', emailOf('adam-again'), 'admin');
    await remove('asha', adam);
    expect((await accept('adam-again', token)).status).toBe(404);
    expect(await openInvitations()).toEqual([]);
  });

  it('keeps only the invitations they could still make', async () => {
    const olga = await join(app, world, 'olga', 'owner');
    const asOwner = await inviteAs('olga', emailOf('one'), 'owner');
    const asViewer = await inviteAs('olga', emailOf('two'), 'viewer');
    await setRole('asha', olga, 'admin');
    expect((await accept('one', asOwner)).status).toBe(404);
    expect((await accept('two', asViewer)).status).toBe(200);
  });

  it('cannot slip one in while they are being removed', async () => {
    const adam = await join(app, world, 'adam', 'admin');
    const body = { email: emailOf('adam-again'), role: 'admin' };
    const [invited] = await Promise.all([
      as(app, 'adam').call('post', `${org()}/invitations`, body),
      remove('asha', adam),
    ]);
    expect([201, 404]).toContain(invited.status);
    expect(await openInvitations()).toEqual([]);
  });
});

describe('a request that began before its sender lost their role', () => {
  // requireOrg read the role when the request came in. This is that role, a moment too old.
  const stale = (userId: string): OrgContext => ({ id: world.org.id, role: 'owner', userId });

  it.each([
    ['removed', 404],
    ['made a viewer', 403],
  ] as const)('is refused when they were %s', async (what, status) => {
    const olga = await join(app, world, 'olga', 'owner');
    const ben = await join(app, world, 'ben', 'viewer');
    const open = await invite(world, 'carol', 'viewer');
    await (what === 'removed' ? remove('asha', olga) : setRole('asha', olga, 'viewer'));
    const before = [await members(), await openInvitations()];

    const org = stale(olga);
    for (const change of [
      () => createInvitation(org, { email: emailOf('dan'), role: 'viewer' }),
      () => revokeInvitation(org, open.id),
      () => updateMember(org, ben, { role: 'owner', version: 1 }),
      () => removeMember(org, ben),
    ]) {
      await expect(change()).rejects.toMatchObject({ status });
    }
    expect([await members(), await openInvitations()]).toEqual(before);
  });
});

it('every change is in the audit log, without addresses or links', async () => {
  const ben = await join(app, world, 'ben', 'viewer');
  await setRole('asha', ben, 'organizer');
  await as(app, 'ben').call('delete', `${org()}/membership`);
  const second = await invite(world, 'carol', 'viewer');
  await world.call('delete', `${org()}/invitations/${second.id}`);
  await remove('asha', await join(app, world, 'dan', 'viewer'));
  const log = await AuditModel.find({ organizationId: world.org.id }).sort({ _id: 1 }).lean();
  expect(log.slice(5).map(({ action }) => action)).toEqual([
    'invitation.created',
    'member.joined',
    'member.role-changed',
    'member.left',
    'invitation.created',
    'invitation.revoked',
    'invitation.created',
    'member.joined',
    'member.removed',
  ]);
  expect(log[7]).toMatchObject({
    actor: world.userId,
    subjectId: ben,
    details: { from: 'viewer', to: 'organizer' },
  });
  expect(JSON.stringify(log)).not.toMatch(/@example|[\w-]{43}/);
});
