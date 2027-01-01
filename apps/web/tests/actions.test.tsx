import type { FailedJob, Role } from '@elswarm/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_URL, org } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const job: FailedJob = {
  id: 'a'.repeat(24),
  label: 'Carry out an approved action',
  problem: 'Something broke on our side.',
  at: '2027-01-01T10:00:00.000Z',
};

/** A small copy of what the API remembers. */
function serve(role: Role, { everywhere = false, jobs = [job] } = {}) {
  let organization = false;
  let failed = jobs;
  const state = () => HttpResponse.json({ organization, everywhere });
  server.use(
    http.get(ORG, () => HttpResponse.json(org({ role }))),
    http.get(`${ORG}/actions`, state),
    http.post(`${ORG}/actions/:what`, ({ params }) => {
      organization = params['what'] === 'stop';
      return state();
    }),
    http.get(`${ORG}/failed-jobs`, () => HttpResponse.json({ data: failed, nextCursor: null })),
    http.post(`${ORG}/failed-jobs/${job.id}/retry`, () => {
      failed = [];
      return new HttpResponse(null, { status: 204 });
    }),
  );
  renderPage(`/app/orgs/${org().id}/actions`);
}

describe('the stop switch', () => {
  it('asks first, then stops, and can be released', async () => {
    serve('owner');
    await userEvent.click(await screen.findByRole('button', { name: 'Stop all actions' }));
    const question = within(await screen.findByRole('alertdialog'));
    expect(screen.queryByText('Actions of this organisation are stopped.')).toBeNull();
    await userEvent.click(question.getByRole('button', { name: 'Stop everything' }));
    expect(await screen.findByText('Actions of this organisation are stopped.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Allow actions again' }));
    expect(await screen.findByRole('button', { name: 'Stop all actions' })).toBeVisible();
  });

  it('can be pressed by an organizer, who cannot release it', async () => {
    serve('organizer');
    await userEvent.click(await screen.findByRole('button', { name: 'Stop all actions' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Stop everything' }));
    expect(await screen.findByText('An owner or admin can allow them again.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Allow actions again' })).toBeNull();
    // Failed work is for owners
    expect(screen.queryByRole('heading', { name: 'What did not work' })).toBeNull();
  });

  it('says when we stopped everybody', async () => {
    serve('owner', { everywhere: true });
    expect(await screen.findByText(/stopped all actions for everybody/)).toBeVisible();
  });

  it('is not there for somebody who only looks', async () => {
    serve('viewer');
    expect(
      await screen.findByText('Only people who can start actions can see this.'),
    ).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('work that failed', () => {
  it('can be started again', async () => {
    serve('owner');
    expect(await screen.findByText('Carry out an approved action')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nothing has failed.')).toBeVisible();
  });
});
