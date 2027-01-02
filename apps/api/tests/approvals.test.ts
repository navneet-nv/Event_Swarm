import {
  PROPOSAL_STATUSES,
  type Action,
  type AuditEntry,
  type Event,
  type Proposal,
  type Session,
} from '@elswarm/shared';
import mongoose, { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import { inTransaction } from '../src/lib/db.ts';
import { carryOut } from '../src/modules/approvals/carry-out.ts';
import {
  NEEDS_APPROVAL,
  ProposalModel,
  TRANSITIONS,
  type ProposalDoc,
} from '../src/modules/approvals/proposal.model.ts';
import * as proposals from '../src/modules/approvals/proposal.repo.ts';
import { propose } from '../src/modules/approvals/proposal.service.ts';
import { setStoppedEverywhere } from '../src/modules/stop-switch/stop-switch.service.ts';
import { as, at, changesOf, join, makeWorld, moveKeynote, type World } from './helpers/api.ts';
import { noJobs, testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

useTestDb();
const app = testApp();
let world: World;
let orgPath: string;
beforeEach(async () => {
  world = await makeWorld(app, 'asha');
  orgPath = `/orgs/${world.org.id}`;
});

const make = (body: object = moveKeynote(world)) =>
  world.make<Proposal>(`${orgPath}/proposals`, body);
const read = async (id: string) =>
  (await world.call('get', `${orgPath}/proposals/${id}`)).body as Proposal;
const decide = (proposal: Proposal, what: 'approve' | 'reject', body: object, user = 'asha') =>
  as(app, user).call('post', `${orgPath}/proposals/${proposal.id}/${what}`, body);
const approve = (proposal: Proposal, user?: string) =>
  decide(proposal, 'approve', { hash: proposal.hash }, user);
const approved = async (body?: object) => {
  const proposal = await make(body);
  const res = await approve(proposal);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return proposal;
};
const run = (proposal: Proposal) => carryOut(world.org.id, proposal.id, noJobs);
const keynote = async () =>
  (await world.call('get', `${world.base}/sessions/${world.session.id}`)).body as Session;
const scheduleVersion = async () =>
  ((await world.call('get', world.base)).body as Event).scheduleVersion;
const auditOf = async (subjectId: string) => {
  const res = await world.call('get', `${orgPath}/audit?subjectId=${subjectId}`);
  return (res.body as { data: AuditEntry[] }).data;
};
/** Past the models and their rules, like a script or somebody in the Atlas website. */
const raw = () => ProposalModel.collection;
const rawId = (proposal: Proposal) => ({ _id: new Types.ObjectId(proposal.id) });
const problem = (code: string) => `urn:elswarm:problem:${code}`;
const TEN = new Date(at('10:00', '11:00').startsAt).toISOString();

describe('a proposal', () => {
  it('shows what would happen, and nothing happens until a person approves it', async () => {
    const proposal = await make();
    expect(proposal).toMatchObject({
      status: 'pending',
      reason: 'The speaker is late',
      problem: null,
      history: [{ status: 'pending', by: { name: 'Test asha', kind: 'person' } }],
      preview: {
        kind: 'schedule.apply_changes',
        changes: [
          {
            before: { title: 'Opening keynote', startsAt: world.session.startsAt },
            after: { startsAt: TEN, people: [{ name: 'Dr. Maya Patel' }] },
          },
        ],
      },
    });
    expect(await run(proposal)).toBe('pending');
    expect(await keynote()).toEqual(world.session);
    expect(await scheduleVersion()).toBe(1);

    expect((await approve(proposal)).body).toMatchObject({ status: 'approved' });
    expect(await keynote()).toEqual(world.session);
    expect(await run(proposal)).toBe('done');
    expect(await keynote()).toMatchObject({ startsAt: TEN, version: 2 });
  });

  it('leaves its whole story in the audit log', async () => {
    const org = { id: world.org.id, role: 'owner' as const, userId: world.userId };
    const proposal = await propose(org, moveKeynote(world), 'agent:planner');
    await approve(proposal);
    await run(proposal);
    expect(await auditOf(proposal.id)).toMatchObject([
      { action: 'proposal.done', by: { name: 'EL Swarm', kind: 'system' } },
      { action: 'proposal.approved', by: { name: 'Test asha', kind: 'person' } },
      {
        action: 'proposal.created',
        by: { name: 'planner', kind: 'agent' },
        details: { for: world.userId, hash: proposal.hash },
      },
    ]);
    // The change itself is in the name of the person who said yes
    expect((await auditOf(world.session.id))[0]).toMatchObject({
      action: 'session.updated',
      by: { name: 'Test asha' },
    });
  });

  it('can add, change, delete and swap in one go', async () => {
    const other = await world.make<Session>(`${world.base}/sessions`, {
      title: 'Workshop',
      status: 'published',
      roomId: world.room.id,
      ...at('10:00', '11:00'),
    });
    const action: Action = {
      kind: 'schedule.apply_changes',
      scheduleVersion: 2,
      changes: [
        { do: 'change', sessionId: world.session.id, set: at('10:00', '11:00') },
        { do: 'change', sessionId: other.id, set: at('09:00', '10:00') },
      ],
    };
    await run(await approved({ eventId: world.event.id, action }));
    expect((await keynote()).startsAt).toBe(TEN);

    const proposal = await approved({
      eventId: world.event.id,
      action: {
        ...action,
        scheduleVersion: 3,
        changes: [
          { do: 'delete', sessionId: other.id },
          { do: 'add', session: { title: 'Lunch', ...at('12:00', '13:00') } },
        ],
      },
    });
    expect(changesOf(proposal)).toMatchObject([
      { before: { title: 'Workshop' }, after: null },
      { before: null, after: { title: 'Lunch' } },
    ]);
    expect(await run(proposal)).toBe('done');
    const res = await world.call('get', `${world.base}/sessions`);
    const titles = (res.body as { data: Session[] }).data.map(({ title }) => title);
    expect(titles).toEqual(['Opening keynote', 'Lunch']);
  });

  it('is refused at once when it could not be carried out', async () => {
    await world.make(`${world.base}/sessions`, {
      title: 'Workshop',
      status: 'published',
      people: [{ personId: world.speaker.id, part: 'host' }],
      ...at('10:00', '11:00'),
    });
    const clash = { ...moveKeynote(world), action: { ...moveKeynote(world).action } };
    const post = (body: object) => world.call('post', `${orgPath}/proposals`, body);
    expect((await post(clash)).body).toMatchObject({
      status: 409,
      type: problem('changed-by-others'),
    });
    clash.action.scheduleVersion = 2;
    expect((await post(clash)).body).toMatchObject({
      status: 409,
      detail: 'Dr. Maya Patel is in “Workshop” at that time.',
    });
    const unknown = { do: 'delete', sessionId: 'f'.repeat(24) } as const;
    expect((await post({ ...clash, action: { ...clash.action, changes: [unknown] } })).status).toBe(
      404,
    );
    const list = await world.call('get', `${orgPath}/proposals`);
    expect(list.body).toEqual({ data: [], nextCursor: null });
  });

  it('cannot touch a session that has started', async () => {
    const hour = 3_600_000;
    const started = await world.make<Session>(`${world.base}/sessions`, {
      title: 'Running now',
      status: 'published',
      startsAt: new Date(Date.now() - hour).toISOString(),
      endsAt: new Date(Date.now() + hour).toISOString(),
    });
    const body = {
      eventId: world.event.id,
      action: {
        kind: 'schedule.apply_changes',
        scheduleVersion: 2,
        changes: [{ do: 'delete', sessionId: started.id }],
      },
    };
    const res = await world.call('post', `${orgPath}/proposals`, body);
    expect(res.body).toMatchObject({ status: 409, detail: '“Running now” has already started.' });
  });
});

describe('approval', () => {
  it('happens once when 20 people press the button, and is carried out once', async () => {
    const proposal = await make();
    const answers = await Promise.all(Array.from({ length: 20 }, () => approve(proposal)));
    const codes = answers.map(({ status }) => status).toSorted();
    expect(codes).toEqual([200, ...Array.from({ length: 19 }, () => 409)]);

    const ends = await Promise.all(Array.from({ length: 20 }, () => run(proposal)));
    expect(new Set(ends)).toEqual(new Set(['done']));
    expect(await keynote()).toMatchObject({ startsAt: TEN, version: 2 });
    expect(await scheduleVersion()).toBe(2);
    expect((await auditOf(proposal.id)).map(({ action }) => action)).toEqual([
      'proposal.done',
      'proposal.approved',
      'proposal.created',
    ]);
  });

  it('is for the content that the person saw', async () => {
    const proposal = await make();
    const other = { ...proposal, hash: 'a'.repeat(64) };
    expect((await approve(other)).status).toBe(409);
    expect((await read(proposal.id)).status).toBe('pending');
  });

  it.each(['action.changes.0.set.startsAt', 'preview.changes.0.after.title'])(
    'is worth nothing when %s changes afterwards',
    async (field) => {
      const proposal = await approved();
      const value = at('09:30', '11:00').startsAt;
      await raw().updateOne(rawId(proposal), { $set: { [field]: value } });
      expect(await run(proposal)).toBe('failed');
      expect(await keynote()).toEqual(world.session);
      expect((await auditOf(proposal.id))[0]).toMatchObject({
        action: 'proposal.failed',
        details: { problem: 'The content is not what was approved.' },
      });
    },
  );

  it('needs the right role, also later when it is carried out', async () => {
    await join(app, world, 'fin', 'finance');
    const benId = await join(app, world, 'ben', 'organizer');
    const proposal = await make();
    expect((await approve(proposal, 'fin')).status).toBe(403);
    expect((await decide(proposal, 'reject', {}, 'fin')).status).toBe(403);
    expect((await approve(proposal, 'ben')).status).toBe(200);
    await world.call('delete', `${orgPath}/members/${benId}`);
    expect(await run(proposal)).toBe('failed');
    expect(await keynote()).toEqual(world.session);
  });

  it('is not possible after a day, or after the schedule changed', async () => {
    const old = await make();
    await raw().updateOne(rawId(old), { $set: { expiresAt: new Date(Date.now() - 1) } });
    expect((await read(old.id)).status).toBe('expired');
    expect((await approve(old)).body).toMatchObject({
      status: 409,
      type: problem('proposal-expired'),
    });

    const proposal = await make();
    const late = await approved();
    await world.make(`${world.base}/sessions`, { title: 'New', ...at('15:00', '16:00') });
    expect((await read(proposal.id)).status).toBe('expired');
    expect((await approve(proposal)).status).toBe(409);
    expect(await run(late)).toBe('expired');
    expect(await keynote()).toEqual(world.session);
    const waiting = await world.call('get', `${orgPath}/proposals?status=pending`);
    expect((waiting.body as { data: unknown[] }).data).toEqual([]);
  });

  it('is over when somebody rejects it', async () => {
    const proposal = await make();
    const res = await decide(proposal, 'reject', { reason: 'Too late' });
    expect(res.body).toMatchObject({ status: 'rejected', problem: 'Too late' });
    expect((await approve(proposal)).status).toBe(409);
    expect(await run(proposal)).toBe('rejected');
  });

  it('is asked again after an edit, which leaves the old one as it was', async () => {
    const old = await make();
    const action: Action = {
      kind: 'schedule.apply_changes',
      scheduleVersion: 1,
      changes: [{ do: 'change', sessionId: world.session.id, set: at('11:00', '12:00') }],
    };
    const edited = await world.make<Proposal>(`${orgPath}/proposals/${old.id}/replace`, { action });
    expect(edited).toMatchObject({ status: 'pending', replaces: old.id });
    expect(edited.hash).not.toBe(old.hash);
    expect(await read(old.id)).toMatchObject({
      status: 'replaced',
      replacedBy: edited.id,
      hash: old.hash,
      action: old.action,
    });
    expect((await approve(old)).status).toBe(409);
    expect((await approve(edited)).status).toBe(200);
  });
});

describe('the stop switch', () => {
  const press = (what: 'stop' | 'resume', user = 'asha') =>
    as(app, user).call('post', `${orgPath}/actions/${what}`);

  it('stops what is already approved, for good', async () => {
    const proposal = await approved();
    expect((await press('stop')).body).toEqual({ organization: true, everywhere: false });
    expect(await run(proposal)).toBe('stopped');
    expect(await keynote()).toEqual(world.session);
    expect((await approve(await make())).body).toMatchObject({ type: problem('actions-stopped') });

    // Starting again does not bring back what was stopped. Somebody has to ask for it again.
    expect((await press('resume')).body).toEqual({ organization: false, everywhere: false });
    expect(await run(proposal)).toBe('stopped');
    expect(await run(await approved())).toBe('done');
    const actions = (await auditOf(world.org.id)).map(({ action }) => action);
    expect(actions.slice(0, 2)).toEqual(['actions.resumed', 'actions.stopped']);
  });

  it('can be for everybody', async () => {
    const proposal = await approved();
    await setStoppedEverywhere(true, 'operator');
    // An organisation cannot switch that off
    expect((await press('resume')).body).toEqual({ organization: false, everywhere: true });
    expect(await run(proposal)).toBe('stopped');
    await setStoppedEverywhere(false, 'operator');
    expect(await run(await approved())).toBe('done');
  });

  it('does not stop another organisation', async () => {
    await makeWorld(app, 'ben').then((other) =>
      other.call('post', `/orgs/${other.org.id}/actions/stop`),
    );
    expect(await run(await approved())).toBe('done');
  });

  it('can be pressed by everybody who can start something, but not released', async () => {
    await join(app, world, 'ben', 'organizer');
    await join(app, world, 'vic', 'viewer');
    expect((await press('stop', 'vic')).status).toBe(403);
    expect((await press('stop', 'ben')).status).toBe(200);
    expect((await press('resume', 'ben')).status).toBe(403);
  });
});

describe('a state that does not follow from the one before', () => {
  const PAIRS = PROPOSAL_STATUSES.flatMap((from) => PROPOSAL_STATUSES.map((to) => ({ from, to })));
  const BAD = PAIRS.filter(({ from, to }) => !TRANSITIONS[from].includes(to));

  /** How a proposal looks that went this way, as if nobody had checked. */
  const asIf = (path: string[], user: unknown) => ({
    status: path.at(-1),
    history: path.map((status) => ({ status, at: new Date(), by: 'x' })),
    ...(path.some((status) => NEEDS_APPROVAL.includes(status as never)) && { approvedBy: user }),
  });
  /** A way to reach a state, from the beginning. */
  const wayTo = (status: string) =>
    status === 'pending'
      ? ['pending']
      : TRANSITIONS.pending.includes(status as never)
        ? ['pending', status]
        : ['pending', 'approved', status];

  it('is refused by the code', async () => {
    const proposal = await make();
    const doc = await ProposalModel.findOne({ organizationId: world.org.id }).lean<ProposalDoc>();
    expect(doc?._id.toString()).toBe(proposal.id);
    for (const { from, to } of BAD) {
      const moving = inTransaction((session) =>
        proposals.move({ ...(doc as ProposalDoc), status: from }, to, 'x', {}, session),
      );
      await expect(moving, `${from} to ${to}`).rejects.toThrow(/cannot go from/);
    }
  });

  it('is refused by MongoDB, whoever writes', async () => {
    const proposal = await make();
    const doc = (await raw().findOne(rawId(proposal))) ?? {};
    const user = new Types.ObjectId(world.userId);
    const insert = (path: string[], changes: object = {}) =>
      raw().insertOne({
        ...doc,
        _id: new Types.ObjectId(),
        ...asIf(path, user),
        approvedHash: proposal.hash,
        ...changes,
      });
    for (const { from, to } of PAIRS) {
      const inserting = insert([...wayTo(from), to]);
      if (TRANSITIONS[from].includes(to)) await expect(inserting).resolves.toBeDefined();
      else await expect(inserting, `${from} to ${to}`).rejects.toThrow(/failed validation/);
    }
    // A new state without its entry in the history, and a history that does not start at the start
    const approvedNow = { status: 'approved', approvedBy: user, approvedHash: proposal.hash };
    const update = raw().updateOne(rawId(proposal), { $set: approvedNow });
    await expect(update).rejects.toThrow(/failed validation/);
    await expect(insert(['approved'])).rejects.toThrow(/failed validation/);
  });

  it('is refused for an agent that approves', async () => {
    const proposal = await make();
    const doc = (await raw().findOne(rawId(proposal))) ?? {};
    const insert = (changes: object) =>
      raw().insertOne({
        ...doc,
        _id: new Types.ObjectId(),
        ...asIf(['pending', 'approved'], new Types.ObjectId(world.userId)),
        approvedHash: proposal.hash,
        ...changes,
      });
    await expect(insert({})).resolves.toBeDefined();
    for (const wrong of [
      { approvedBy: 'agent:planner' },
      { approvedBy: null },
      { approvedHash: 'b'.repeat(64) },
      { approvedHash: null },
    ]) {
      await expect(insert(wrong)).rejects.toThrow(/failed validation/);
    }
    expect(mongoose.Types.ObjectId.isValid('agent:planner')).toBe(false);
  });
});
