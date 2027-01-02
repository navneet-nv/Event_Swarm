import type {
  Contest,
  ContestSettings,
  Judge,
  Judging,
  MyTeam,
  Results,
  SaveScore,
  Team,
} from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL, event, org, problem } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const id = (letter: string) => letter.repeat(24);
const at = '2027-01-01T10:00:00.000Z';
const project = { title: 'Robot arm', summary: 'It waves.', repository: 'https://example.test/x', demo: null }; // prettier-ignore
const criteria = [
  { id: 'idea', name: 'Idea', description: 'New?', weight: 3 },
  { id: 'work', name: 'Work', description: '', weight: 1 },
];

describe('the page of the organisers', () => {
  const ORG = `${API_URL}/orgs/${org().id}`;
  const EVENT = `${ORG}/events/${event.id}`;
  let contest: Contest;
  let results: Results;
  let sent: [string, unknown][];
  const teams: Team[] = [{ id: id('a'), name: 'Robots', members: ['Asha', 'Ben'], project, submittedAt: at }]; // prettier-ignore
  const ravi: Judge = { id: id('b'), name: 'Ravi', conflicts: [], assigned: 3, scored: 1 };
  beforeEach(() => {
    sent = [];
    contest = { isOn: true, maxTeamSize: 4, submissionsUntil: null, criteria, confirmedBy: [], isLocked: false, isPublished: false }; // prettier-ignore
    results = {
      results: [
        { teamId: id('a'), team: 'Robots', title: 'Robot arm', raw: 71.5, adjusted: 80.25, scores: 3, place: 1 },
        { teamId: id('c'), team: 'Maps', title: 'Map app', raw: 78, adjusted: 70, scores: 3, place: 2 },
      ],
      unscored: [],
      isAdjusted: true,
    }; // prettier-ignore
    const note = (what: string, answer: () => object | null, status = 200) => async ({ request }: { request: Request }) => {
      const text = await request.text();
      sent.push([what, text ? JSON.parse(text) : null]);
      const body = answer();
      return body ? HttpResponse.json(body, { status }) : new HttpResponse(null, { status: 204 });
    }; // prettier-ignore
    server.use(
      http.get(ORG, () => HttpResponse.json(org())),
      http.get(EVENT, () => HttpResponse.json(event)),
      http.get(`${EVENT}/rooms`, () => HttpResponse.json({ data: [] })),
      http.get(`${EVENT}/sessions`, () => HttpResponse.json({ data: [], nextCursor: null })),
      http.get(`${EVENT}/contest`, () => HttpResponse.json(contest)),
      http.patch(`${EVENT}/contest`, note('save', () => contest)),
      http.get(`${EVENT}/teams`, () => HttpResponse.json({ data: teams })),
      http.get(`${EVENT}/judges`, () => HttpResponse.json({ data: [ravi] })),
      http.post(`${EVENT}/judges`, note('add judge', () => ({ ...ravi, name: 'Mira', key: 'elj_secret' }), 201)),
      http.patch(`${EVENT}/judges/${ravi.id}/conflicts`, note('conflicts', () => null)),
      http.get(`${EVENT}/contest/results`, () => HttpResponse.json(results)),
      http.post(`${EVENT}/contest/assign`, note('assign', () => ({ projects: 7, judges: 3, most: 7, fewest: 6, short: ['Robots'] }))),
      http.post(`${EVENT}/contest/:what`, ({ params }) => {
        sent.push([String(params['what']), null]);
        contest = { ...contest, confirmedBy: [...contest.confirmedBy, 'Asha'] };
        return HttpResponse.json(contest);
      }),
    );
  }); // prettier-ignore
  const open = () => renderPage(`/app/orgs/${org().id}/events/${event.id}/contest`);

  it('sets up what is judged, with a start from common criteria', async () => {
    contest = { ...contest, criteria: [], isOn: false };
    open();
    await userEvent.click(await screen.findByLabelText(/People with a ticket can make teams/));
    await userEvent.click(screen.getByRole('button', { name: 'Begin with four common ones' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove criterion 4' }));
    await userEvent.type(screen.getByLabelText(/^Projects can be handed in until/), '2027-03-02T12:00');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    const body = sent[0]?.[1] as ContestSettings;
    expect(body).toMatchObject({ isOn: true, maxTeamSize: 4, submissionsUntil: '2027-03-02T06:30:00.000Z' });
    expect(body.criteria.map(({ name, weight }) => [name, weight])).toEqual([['Idea', 3], ['Use', 3], ['Work', 3]]);
  }); // prettier-ignore

  it('gives a judge a link once, notes conflicts, and shares projects out', async () => {
    open();
    await userEvent.type(await screen.findByLabelText('Name of the judge'), 'Mira');
    await userEvent.click(screen.getByRole('button', { name: 'Add judge' }));
    expect(await screen.findByLabelText('Link for Mira')).toHaveValue(`${window.location.origin}/judge#elj_secret`); // prettier-ignore
    await userEvent.click(screen.getByRole('button', { name: 'Conflicts of Ravi' }));
    await userEvent.click(screen.getByLabelText('Robots'));
    await userEvent.click(screen.getByRole('button', { name: 'Share the projects out' }));
    expect(await screen.findByText(/7 projects for 3 judges: each has 6 or 7\..*because of conflicts: Robots\./)).toBeVisible(); // prettier-ignore
    expect(sent).toContainEqual(['conflicts', { teamIds: [id('a')] }]);
    expect(screen.getByText('1 of 3 scored')).toBeVisible();
  });

  it('shows raw and adjusted points, and needs two people to lock', async () => {
    open();
    const table = await screen.findByRole('table', { name: 'Results' });
    const rows = within(table).getAllByRole('row').map(({ textContent }) => textContent); // prettier-ignore
    expect(rows).toEqual([
      'PlaceTeamProjectAverageAdjustedJudges',
      '1RobotsRobot arm71.580.33',
      '2MapsMap app78.070.03',
    ]);
    expect(screen.queryByRole('button', { name: 'Publish the results' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm the results' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, they are right' }));
    expect(await screen.findByText('Asha has confirmed. One more person has to.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Take the confirmation back' })).toBeVisible();
  });

  it('can only publish what is locked', async () => {
    contest = { ...contest, confirmedBy: ['Asha', 'Olga'], isLocked: true };
    open();
    expect(await screen.findByText(/Locked by Asha and Olga/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Confirm the results' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Publish the results' }));
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(sent).toEqual([['publish', null]]));
  });
});

describe('a judge', () => {
  const KEY = `elj_${id('a')}_${'x'.repeat(43)}`;
  let judging: Judging;
  let sent: SaveScore[];
  let isOnline: boolean;
  beforeEach(() => {
    localStorage.clear();
    vi.stubEnv('VITE_API_URL', API_URL);
    [sent, isOnline] = [[], true];
    judging = { judge: 'Ravi', event: 'Demo Fest', isLocked: false, criteria, projects: [{ teamId: id('a'), team: 'Robots', project, score: null }] }; // prettier-ignore
    server.use(
      http.get(`${API_URL}/public/judge`, ({ request }) =>
        request.headers.get('x-judge') === KEY
          ? HttpResponse.json(judging)
          : HttpResponse.json(problem(401, 'This link is not valid any more.'), { status: 401 }),
      ),
      http.post(`${API_URL}/public/judge/teams/${id('a')}/score`, async ({ request }) => {
        if (!isOnline) return HttpResponse.error();
        const score = (await request.json()) as SaveScore;
        sent.push(score);
        judging = { ...judging, projects: [{ ...(judging.projects[0] as Judging['projects'][number]), score }] }; // prettier-ignore
        return new HttpResponse(null, { status: 204 });
      }),
    );
  });
  function open(hash = `#${KEY}`) {
    window.history.replaceState(null, '', `/judge${hash}`);
    renderPage('/judge');
  }

  it('scores each criterion on the phone, and nothing is lost when the connection is', async () => {
    open();
    expect(await screen.findByText('1 project waits for your score.')).toBeVisible();
    expect(window.location.hash).toBe('');
    expect(screen.getByRole('link', { name: 'Code of Robot arm' })).toHaveAttribute('rel', 'noreferrer nofollow'); // prettier-ignore
    await userEvent.click(screen.getByRole('button', { name: 'Score: Robot arm' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Idea: 8' }));
    expect(screen.getByRole('button', { name: 'Score each criterion first' })).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: 'Work: 0' }));
    await userEvent.type(screen.getByLabelText(/^A note for the team/), 'Lovely');
    isOnline = false;
    await userEvent.click(screen.getByRole('button', { name: 'Save my score' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('What you have chosen stays on this phone.');
    expect(localStorage.getItem(`judge:${id('a')}`)).toContain('Lovely');
    isOnline = true;
    await userEvent.click(screen.getByRole('button', { name: 'Save my score' }));
    expect(await screen.findByText(/^You have scored everything/)).toBeVisible();
    expect(sent).toEqual([{ scores: { idea: 8, work: 0 }, note: 'Lovely' }]);
    expect(localStorage.getItem(`judge:${id('a')}`)).toBeNull();
    expect(screen.getByRole('button', { name: 'Change: Robot arm' })).toBeVisible();
  }); // prettier-ignore

  it('goes on with what was chosen before the page was closed', async () => {
    localStorage.setItem('judge', KEY);
    localStorage.setItem(`judge:${id('a')}`, JSON.stringify({ scores: { idea: 7 }, note: '' }));
    open('');
    await userEvent.click(await screen.findByRole('button', { name: 'Score: Robot arm' }));
    expect(screen.getByRole('radio', { name: 'Idea: 7' })).toBeChecked();
  });

  it('cannot score after the results are locked', async () => {
    judging = { ...judging, isLocked: true };
    open();
    expect(await screen.findByText(/The results are locked/)).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('somebody with a ticket', () => {
  const CODE = 'Ab-_'.repeat(5) + 'xy';
  const TEAM = `${API_URL}/public/tickets/${CODE}/team`;
  let mine: MyTeam;
  let sent: [string, unknown][];
  const team = { id: id('a'), name: 'Robots', members: ['Ben'], project: null, submittedAt: null, joinCode: 'ABC234' }; // prettier-ignore
  beforeEach(() => {
    sent = [];
    mine = { isOn: true, maxTeamSize: 4, submissionsUntil: '2099-03-02T06:30:00.000Z', canSubmit: true, team: null, result: null }; // prettier-ignore
    vi.stubEnv('VITE_API_URL', API_URL);
    const note = (what: string, next: () => MyTeam) => async ({ request }: { request: Request }) => {
      sent.push([what, await request.json()]);
      mine = next();
      return HttpResponse.json(mine);
    }; // prettier-ignore
    server.use(
      http.get(`${API_URL}/public/tickets/${CODE}`, () =>
        HttpResponse.json({
          code: CODE, name: 'Ben', ticketType: 'Hacker', status: 'confirmed', heldUntil: null, pricePaise: 0, checkedInAt: null,
          event: { name: 'Demo Fest', slug: null, timezone: 'Asia/Kolkata', startsAt: at, endsAt: at },
        }),
      ),
      http.get(TEAM, () => HttpResponse.json(mine)),
      http.post(TEAM, note('make', () => ({ ...mine, team }))),
      http.post(`${TEAM}/join`, note('join', () => ({ ...mine, team }))),
      http.post(`${TEAM}/project`, note('project', () => ({ ...mine, team: { ...team, project, submittedAt: at } }))),
    );
  }); // prettier-ignore

  it('makes a team, shares its code, and hands in a project', async () => {
    renderPage(`/ticket/${CODE}`);
    await userEvent.type(await screen.findByLabelText('Make a team'), 'Robots');
    await userEvent.click(screen.getByRole('button', { name: 'Make it' }));
    expect(await screen.findByText('ABC234')).toBeVisible();
    expect(screen.getByText(/You have not handed in anything yet\. You can until 12:00 on/)).toBeVisible(); // prettier-ignore
    await userEvent.type(screen.getByLabelText('Title of your project'), 'Robot arm');
    await userEvent.type(screen.getByLabelText(/^Link to the code/), 'https://example.test/x');
    await userEvent.click(screen.getByRole('button', { name: 'Hand in' }));
    expect(await screen.findByText(/^Handed in at 15:30/)).toBeVisible();
    expect(sent).toEqual([
      ['make', { name: 'Robots' }],
      ['project', { title: 'Robot arm', summary: '', repository: 'https://example.test/x', demo: null, isFinal: true }], // prettier-ignore
    ]);
  });

  it('joins a team with a code of six letters', async () => {
    renderPage(`/ticket/${CODE}`);
    const field = await screen.findByLabelText('Or join one with its code');
    await userEvent.type(field, 'abc23');
    expect(screen.getByRole('button', { name: 'Join' })).toBeDisabled();
    await userEvent.type(field, '4');
    await userEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(sent).toEqual([['join', { code: 'abc234' }]]));
  });

  it('reads the place and the notes afterwards, and sees nothing without a contest', async () => {
    mine = { ...mine, canSubmit: false, team: { ...team, project, submittedAt: at }, result: { place: 2, of: 9, points: 78.25, notes: ['Lovely idea'] } }; // prettier-ignore
    renderPage(`/ticket/${CODE}`);
    expect(await screen.findByText('Place 2 of 9, with 78.3 points')).toBeVisible();
    expect(screen.getByText('“Lovely idea”')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Hand in' })).toBeNull();
  });
});
