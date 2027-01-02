import type {
  Assignment,
  Contest,
  CreatedJudge,
  Criterion,
  Judge,
  Judging,
  MyTeam,
  PublicResults,
  Registration,
  Results,
  Team,
  TicketType,
} from '@elswarm/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { assign } from '../src/modules/contest/assign.ts';
import { ContestModel, ScoreModel, TeamModel } from '../src/modules/contest/contest.models.ts';
import { pointsOf, rank, type Score } from '../src/modules/contest/results.ts';
import { addressOf, as, join, makeWorld, type World } from './helpers/api.ts';
import { testApp } from './helpers/test-app.ts';
import { useTestDb } from './helpers/test-db.ts';

/** Random, but the same every time. */
function dice(seed: number) {
  let state = seed;
  return (sides: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * sides);
  };
}
const names = (letter: string, count: number) =>
  Array.from({ length: count }, (_, n) => `${letter}${n}`);

describe('sharing projects out', () => {
  function check(projects: string[], judges: string[], conflicts: Set<string>, perProject = 3) {
    const has = (judge: string, project: string) => conflicts.has(`${judge}/${project}`);
    const found = assign(projects, judges, has, perProject);
    for (const [judge, list] of found) {
      expect(new Set(list).size).toBe(list.length);
      expect(list.filter((project) => has(judge, project))).toEqual([]);
    }
    const loads = [...found.values()].map(({ length }) => length);
    const seen = projects.map((id) => [...found.values()].filter((list) => list.includes(id)).length);
    return { found, seen, gap: Math.max(...loads) - Math.min(...loads) };
  }

  it('60 teams and 12 judges: no conflict, three judges each, and nobody has more than one more', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const roll = dice(seed);
      const [projects, judges] = [names('p', 60), names('j', 12)];
      const conflicts = new Set(
        Array.from({ length: 40 }, () => `j${roll(12)}/p${roll(60)}`),
      );
      const { seen, gap } = check(projects, judges, conflicts);
      expect(seen.every((count) => count === 3), `seed ${seed}`).toBe(true);
      expect(gap, `seed ${seed}`).toBeLessThanOrEqual(1);
    }
  });

  it('moves projects over several judges when the direct way is blocked', () => {
    // j0 can only take p0 and p1, and j2 nothing that j1 would like to give away at first sight
    const conflicts = new Set(['j0/p2', 'j0/p3', 'j0/p4', 'j0/p5', 'j2/p0', 'j2/p1']);
    const { gap, seen } = check(names('p', 6), names('j', 3), conflicts, 1);
    expect(seen).toEqual([1, 1, 1, 1, 1, 1]);
    expect(gap).toBe(0);
  });

  it('gives a project to fewer when everybody else has a conflict, and never breaks one', () => {
    const { seen } = check(['p0', 'p1'], ['j0', 'j1', 'j2'], new Set(['j0/p0', 'j1/p0']));
    expect(seen).toEqual([1, 3]);
    expect(check(['p0'], [], new Set()).seen).toEqual([0]);
  });

  it('gives the same answer for the same input', () => {
    const run = () => [...check(names('p', 17), names('j', 5), new Set(['j1/p3'])).found];
    expect(run()).toEqual(run());
  });
}); // prettier-ignore

describe('points', () => {
  const criteria: Criterion[] = [
    { id: 'idea', name: 'Idea', description: '', weight: 3 },
    { id: 'code', name: 'Code', description: '', weight: 1 },
  ];
  const one = (judgeId: string, teamId: string, value: number): Score => ({ judgeId, teamId, scores: { idea: value, code: value } }); // prettier-ignore

  it('count the weights', () => {
    expect(pointsOf(criteria, { idea: 10, code: 10 })).toBe(100);
    expect(pointsOf(criteria, { idea: 10, code: 0 })).toBe(75);
    expect(pointsOf(criteria, { idea: 5, code: 9 })).toBe(60);
    expect(pointsOf([], {})).toBe(0);
  });

  it('even out strict and generous judges', () => {
    // Both judges agree about who is better. "strict" gives four points less to everybody, and only
    // luck decides who of a and f is seen by whom.
    const generous = [['a', 9], ['b', 8], ['c', 7], ['d', 6], ['e', 5]].map(([team, value]) => one('generous', team as string, value as number));
    const strict = [['f', 5], ['g', 4], ['h', 3], ['i', 2], ['j', 1]].map(([team, value]) => one('strict', team as string, value as number));
    const { points, isAdjusted } = rank(criteria, [...generous, ...strict]);
    expect(isAdjusted).toBe(true);
    const of = (team: string) => points.find(({ teamId }) => teamId === team);
    expect(of('a')?.raw).toBe(90);
    expect(of('f')?.raw).toBe(50);
    expect(of('f')?.adjusted).toBe(of('a')?.adjusted);
    expect(points.map(({ place }) => place)).toEqual([1, 1, 3, 3, 5, 5, 7, 7, 9, 9]);
  }); // prettier-ignore

  it('stay as they are when a judge has seen too few projects', () => {
    const few = [one('x', 'a', 9), one('x', 'b', 5), one('y', 'a', 3)];
    const { points, isAdjusted } = rank(criteria, few);
    expect(isAdjusted).toBe(false);
    expect(points).toEqual([
      { teamId: 'a', raw: 60, adjusted: 60, scores: 2, place: 1 },
      { teamId: 'b', raw: 50, adjusted: 50, scores: 1, place: 2 },
    ]);
  });

  it('can be worked out again in any order, and never leave the scale', () => {
    const roll = dice(7);
    const scores = names('j', 6).flatMap((judge) =>
      names('t', 20).filter(() => roll(2) === 1).map((team) => one(judge, team, roll(11))),
    ); // prettier-ignore
    const first = rank(criteria, scores);
    expect(rank(criteria, scores.toReversed())).toEqual(first);
    for (const { raw, adjusted } of first.points) {
      for (const value of [raw, adjusted]) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(100);
      }
    }
    expect(rank(criteria, [])).toEqual({ points: [], isAdjusted: false });
    // A judge who gives everybody the same moves nobody
    const flat = ['a', 'b', 'c', 'd', 'e'].flatMap((team, n) => [one('x', team, 5), one('y', team, n)]);
    expect(rank(criteria, flat).points[0]?.teamId).toBe('e');
  }); // prettier-ignore
});

describe('a hackathon', () => {
  useTestDb();
  const app = testApp();
  let world: World;
  let slug: string;
  let type: TicketType;
  const criteria: Criterion[] = [{ id: 'idea', name: 'Idea', description: 'New?', weight: 1 }];
  const settings = {
    isOn: true,
    maxTeamSize: 2,
    submissionsUntil: null as string | null,
    criteria,
  };
  const save = (changes: object = {}) =>
    world.call('patch', `${world.base}/contest`, { ...settings, ...changes });
  const contest = `contest`;
  const act = (what: string, user = 'asha') =>
    as(app, user).call('post', `${world.base}/${contest}/${what}`);
  beforeEach(async () => {
    world = await makeWorld(app, 'asha');
    const { version } = (await world.call('get', world.base)).body as { version: number };
    const res = await world.call('patch', world.base, { version, status: 'published' });
    ({ slug } = res.body as { slug: string });
    type = await world.make<TicketType>(`${world.base}/ticket-types`, { name: 'Hacker' });
    expect((await save()).status).toBe(200);
  });
  const open = (method: 'get' | 'post', path: string, body?: object, key?: string) => {
    const req = request(addressOf(app))[method](`/api/v1/public${path}`);
    if (key) void req.set('x-judge', key);
    return body ? req.send(body) : req;
  };
  const ticket = async (name: string) =>
    (await world.make<Registration>(`${world.base}/registrations`, { ticketTypeId: type.id, name })).code; // prettier-ignore
  const team = (code: string) => open('get', `/tickets/${code}/team`);
  const project = { title: 'Robot arm', summary: 'It waves.', repository: 'https://example.test/x', demo: null }; // prettier-ignore
  const hand = (code: string, changes: object = {}) =>
    open('post', `/tickets/${code}/team/project`, { ...project, isFinal: true, ...changes });
  /** Somebody with a team of one and a project. */
  async function makeTeam(name: string) {
    const code = await ticket(`Of ${name}`);
    await open('post', `/tickets/${code}/team`, { name });
    expect((await hand(code, { title: `Project of ${name}` })).status).toBe(200);
    const all = (await world.call('get', `${world.base}/teams`)).body as { data: Team[] };
    return { code, id: all.data.find((one) => one.name === name)?.id ?? '' };
  }
  const makeJudge = (name: string) => world.make<CreatedJudge>(`${world.base}/judges`, { name });
  const judges = async () =>
    ((await world.call('get', `${world.base}/judges`)).body as { data: Judge[] }).data;
  const score = (key: string, teamId: string, idea: number, note = '') =>
    open('post', `/judge/teams/${teamId}/score`, { scores: { idea }, note }, key);

  describe('teams', () => {
    it('are made and joined with a ticket, up to their size, also by many at once', async () => {
      const [asha, ben, carl, dev] = [await ticket('Asha'), await ticket('Ben'), await ticket('Carl'), await ticket('Dev')]; // prettier-ignore
      expect((await team(asha)).body).toMatchObject({ isOn: true, canSubmit: true, team: null });
      const made = (await open('post', `/tickets/${asha}/team`, { name: 'Robots' })).body as MyTeam;
      const code = made.team?.joinCode ?? '';
      expect(code).toMatch(/^[A-Z2-9]{6}$/);
      const all = await Promise.all(
        [ben, carl, dev].map((one) => open('post', `/tickets/${one}/team/join`, { code: code.toLowerCase() })), // prettier-ignore
      );
      expect(all.map(({ status }) => status).toSorted()).toEqual([200, 409, 409]);
      const teams = (await world.call('get', `${world.base}/teams`)).body as { data: Team[] };
      expect(teams.data[0]?.members).toHaveLength(2);
      expect((await open('post', `/tickets/${asha}/team`, { name: 'Other' })).body).toMatchObject({
        detail: 'You are in a team already.',
      });
      const free = all[0]?.status === 200 ? carl : ben;
      expect((await open('post', `/tickets/${free}/team`, { name: 'Robots' })).status).toBe(409);
      expect((await open('post', `/tickets/${free}/team/join`, { code: 'AAAAAA' })).status).toBe(404); // prettier-ignore
    });

    it('can be left, but not when a project would be without anybody', async () => {
      const asha = await ticket('Asha');
      await open('post', `/tickets/${asha}/team`, { name: 'Robots' });
      expect((await open('post', `/tickets/${asha}/team/leave`)).body).toMatchObject({
        team: null,
      });
      expect(await TeamModel.countDocuments({ organizationId: world.org.id })).toBe(0);
      const { code } = await makeTeam('Robots');
      expect((await open('post', `/tickets/${code}/team/leave`)).status).toBe(409);
    });

    it('need a ticket that is good, and a contest', async () => {
      const code = await ticket('Asha');
      await save({ isOn: false });
      expect((await open('post', `/tickets/${code}/team`, { name: 'X' })).status).toBe(409);
      const [registration] = ((await world.call('get', `${world.base}/registrations`)).body as { data: Registration[] }).data; // prettier-ignore
      await world.call('post', `/orgs/${world.org.id}/registrations/${registration?.id ?? ''}/cancel`);
      expect((await team(code)).status).toBe(404);
    }); // prettier-ignore

    it('hand in until the deadline of our clock, and judges see only what was handed in', async () => {
      const { code, id } = await makeTeam('Robots');
      const judge = await makeJudge('Ravi');
      await act('assign');
      expect((await hand(code, { title: 'Draft', isFinal: false })).body).toMatchObject({ team: { project: { title: 'Draft' } } }); // prettier-ignore
      const seen = (await open('get', '/judge', undefined, judge.key)).body as Judging;
      expect(seen.projects).toMatchObject([
        { teamId: id, project: { title: 'Project of Robots' } },
      ]);
      await save({ submissionsUntil: new Date(Date.now() - 1000).toISOString() });
      expect((await hand(code)).body).toMatchObject({
        status: 409,
        detail: 'Projects cannot be handed in any more.',
      });
      for (const changes of [{ title: '' }, { repository: 'javascript:alert(1)' }, { demo: 'x' }]) {
        await save();
        expect((await hand(code, changes)).status).toBe(400);
      }
    });
  });

  describe('judging', () => {
    it('goes from sharing out to public results, and two people lock it', async () => {
      const teams = [await makeTeam('Alpha'), await makeTeam('Beta'), await makeTeam('Gamma')];
      const [ravi, mira] = [await makeJudge('Ravi'), await makeJudge('Mira')];
      const conflict = `${world.base}/judges/${ravi.id}/conflicts`;
      expect((await world.call('patch', conflict, { teamIds: [teams[0]?.id] })).status).toBe(204);
      expect((await act('assign')).body as Assignment).toEqual({
        projects: 3, judges: 2, most: 3, fewest: 2, short: ['Alpha'],
      }); // prettier-ignore
      const mine = (await open('get', '/judge', undefined, ravi.key)).body as Judging;
      expect(mine).toMatchObject({ judge: 'Ravi', event: 'Demo Fest', isLocked: false, criteria });
      expect(mine.projects.map(({ team: name }) => name)).toEqual(['Beta', 'Gamma']);

      const [alpha, beta, gamma] = teams.map(({ id }) => id) as [string, string, string];
      expect((await score(ravi.key, alpha, 10)).status).toBe(404);
      expect((await open('post', `/judge/teams/${beta}/score`, { scores: {}, note: '' }, ravi.key)).status).toBe(400); // prettier-ignore
      await score(ravi.key, beta, 4);
      // Changed: the last one counts
      expect((await score(ravi.key, beta, 8, 'Lovely idea')).status).toBe(204);
      await score(mira.key, alpha, 6);
      await score(mira.key, beta, 9, 'Well made');
      const results = async () => (await world.call('get', `${world.base}/contest/results`)).body as Results; // prettier-ignore
      expect(await results()).toMatchObject({ unscored: ['Gamma'], isAdjusted: false });
      expect((await act('confirm')).body).toMatchObject({ detail: 'Not scored yet: Gamma.' });
      await score(ravi.key, gamma, 3);
      expect((await results()).results.map(({ team: name, raw, place }) => [place, name, raw])).toEqual([[1, 'Beta', 85], [2, 'Alpha', 60], [3, 'Gamma', 30]]); // prettier-ignore
      expect(await judges()).toMatchObject([
        { name: 'Ravi', assigned: 2, scored: 2, conflicts: [alpha] },
        { name: 'Mira', assigned: 3, scored: 2 },
      ]);

      expect((await act('publish')).status).toBe(409);
      expect((await act('confirm')).body as Contest).toMatchObject({ confirmedBy: ['Test asha'], isLocked: false }); // prettier-ignore
      expect((await act('confirm')).body).toMatchObject({
        detail: 'You have confirmed already. Somebody else has to as well.',
      });
      await join(app, world, 'olga', 'organizer');
      expect((await act('confirm', 'olga')).body).toMatchObject({ isLocked: true });
      const late = await score(mira.key, alpha, 10);
      expect(late.body).toMatchObject({ status: 409, detail: 'The results are locked. Nothing can change.' }); // prettier-ignore
      const audit = await world.call('get', `/orgs/${world.org.id}/audit?limit=5`);
      expect(JSON.stringify(audit.body)).toContain('score.refused');
      expect((await act('unconfirm')).status).toBe(409);
      expect((await world.call('delete', `${world.base}/judges/${mira.id}`)).status).toBe(409);

      const shown = async () =>
        (await open('get', `/events/${slug}/results`)).body as PublicResults;
      expect(await shown()).toEqual({ results: [] });
      expect((await team(teams[1]?.code ?? '')).body).toMatchObject({ result: null });
      await act('publish');
      expect((await shown()).results[0]).toEqual({ place: 1, team: 'Beta', title: 'Project of Beta', points: 85 }); // prettier-ignore
      // The notes of judges, but not who wrote them
      const told = (await team(teams[1]?.code ?? '')).body as MyTeam;
      expect(told.result).toEqual({ place: 1, of: 3, points: 85, notes: ['Lovely idea', 'Well made'] }); // prettier-ignore
      expect(JSON.stringify(told)).not.toContain('Ravi');
    });

    it('scores and the lock wait for each other', async () => {
      const { id } = await makeTeam('Alpha');
      const ravi = await makeJudge('Ravi');
      await act('assign');
      await score(ravi.key, id, 5);
      await act('confirm');
      await join(app, world, 'olga', 'organizer');
      const [, ...scores] = await Promise.all([
        act('confirm', 'olga'),
        ...Array.from({ length: 6 }, (_, n) => score(ravi.key, id, n)),
      ]);
      const saved = await ScoreModel.findOne({ organizationId: world.org.id });
      const contestDoc = await ContestModel.findOne({ organizationId: world.org.id });
      expect(contestDoc?.confirmedBy).toHaveLength(2);
      // Every score that was accepted was there before the lock, and the last of them is the one that counts
      const accepted = scores.filter(({ status }) => status === 204).length;
      expect(accepted + scores.filter(({ status }) => status === 409).length).toBe(6);
      const { results } = (await world.call('get', `${world.base}/contest/results`))
        .body as Results;
      expect(results[0]?.raw).toBe((saved?.scores['idea'] ?? 0) * 10);
    });

    it('cannot be shared out or changed in its criteria after it has begun', async () => {
      const { id } = await makeTeam('Alpha');
      const ravi = await makeJudge('Ravi');
      await act('assign');
      await score(ravi.key, id, 5);
      expect((await act('assign')).status).toBe(409);
      expect((await save({ criteria: [...criteria, { ...criteria[0], id: 'more' }] })).status).toBe(409); // prettier-ignore
      expect((await save({ maxTeamSize: 5 })).status).toBe(200);
    });

    it('needs the key of a judge, and a removed judge has none', async () => {
      const ravi = await makeJudge('Ravi');
      expect((await open('get', '/judge')).status).toBe(401);
      expect((await open('get', '/judge', undefined, `${ravi.key.slice(0, -1)}_`)).status).toBe(
        401,
      );
      expect(JSON.stringify(await judges())).not.toContain('elj_');
      await world.call('delete', `${world.base}/judges/${ravi.id}`);
      expect((await open('get', '/judge', undefined, ravi.key)).status).toBe(401);
    });
  });
});
