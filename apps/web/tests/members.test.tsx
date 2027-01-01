import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_URL, invitation, me, member, org, problem, TOKEN } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const page = `/app/orgs/${org().id}/members`;
const asha = member({ userId: me.id, name: 'Asha', email: me.email, role: 'owner' });
const refuse = (status: number, detail: string) =>
  HttpResponse.json(problem(status, detail), { status });

function serve({
  role = org().role,
  members = [asha, member()],
  invitations = [invitation()],
} = {}) {
  server.use(
    http.get(`${API_URL}/me`, () => HttpResponse.json(me)),
    http.get(ORG, () => HttpResponse.json(org({ role }))),
    http.get(`${ORG}/members`, () => HttpResponse.json({ data: members })),
    http.get(`${ORG}/invitations`, () => HttpResponse.json({ data: invitations })),
  );
}
const options = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map(({ textContent }) => textContent);

describe('the members page', () => {
  it('shows the link once, and says that nothing was emailed', async () => {
    let sent: unknown;
    serve();
    server.use(
      http.post(`${ORG}/invitations`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...invitation(), token: TOKEN }, { status: 201 });
      }),
    );
    renderPage(page);
    const email = await screen.findByLabelText('Email address');
    await userEvent.type(email, 'carol');
    await userEvent.click(screen.getByRole('button', { name: 'Create invitation' }));
    expect(await screen.findByText('This is not an email address')).toBeVisible();
    await userEvent.type(email, '@Example.test');
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'Viewer');
    await userEvent.click(screen.getByRole('button', { name: 'Create invitation' }));
    expect(await screen.findByText(`${window.location.origin}/invite/${TOKEN}`)).toBeVisible();
    expect(screen.getByText(/does not send email yet/)).toBeVisible();
    expect(sent).toEqual({ email: 'carol@example.test', role: 'viewer' });

    // Taken back again: the link goes too, so nobody sends one that does not work
    serve({ invitations: [] });
    server.use(
      http.delete(`${ORG}/invitations/:id`, () => new HttpResponse(null, { status: 204 })),
    );
    await userEvent.click(screen.getByRole('button', { name: /^Take back/ }));
    await waitFor(() => expect(screen.queryByText(/\/invite\//)).toBeNull());
  });

  it('sends a new role with the version it was looking at, and shows a refusal', async () => {
    let sent: unknown;
    serve({ members: [asha, member({ version: 4 })] });
    server.use(
      http.patch(`${ORG}/members/${member().userId}`, async ({ request }) => {
        sent = await request.json();
        return refuse(409, 'Somebody else changed this just now.');
      }),
    );
    renderPage(page);
    await userEvent.selectOptions(await screen.findByLabelText('Role of Ben'), 'Finance');
    expect(await screen.findByText('Somebody else changed this just now.')).toBeVisible();
    expect(sent).toEqual({ role: 'finance', version: 4 });
    expect(screen.getByLabelText('Role of Ben')).toHaveValue('organizer');
  });

  it('asks before it removes somebody', async () => {
    const removed: string[] = [];
    serve();
    server.use(
      http.delete(`${ORG}/members/:id`, ({ params }) => {
        removed.push(String(params['id']));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage(page);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Ben' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Keep it as it is' }));
    expect(removed).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Ben' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(removed).toEqual([member().userId]));
  });

  it('offers an admin nothing about owners', async () => {
    const boss = member({ userId: 'e'.repeat(24), name: 'Olga', role: 'owner' });
    serve({ role: 'admin', members: [{ ...asha, role: 'admin' }, boss, member()] });
    renderPage(page);
    const ben = await screen.findByLabelText('Role of Ben');
    expect(options(ben)).not.toContain('Owner');
    expect(options(screen.getByLabelText('Role'))).not.toContain('Owner');
    expect(screen.queryByLabelText('Role of Olga')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Olga' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Asha' })).toBeNull();
  });

  it('does not even ask for the lists for somebody who may not see them', async () => {
    server.use(http.get(ORG, () => HttpResponse.json(org({ role: 'organizer' }))));
    renderPage(page);
    expect(await screen.findByText(/Only owners and admins/)).toBeVisible();
  });
});

describe('an invitation link', () => {
  const PREVIEW = `${API_URL}/invitations/preview`;

  it('shows what it is for, and joins only after a click', async () => {
    let accepted = 0;
    serve();
    server.use(
      http.post(PREVIEW, () =>
        HttpResponse.json({
          organizationId: org().id,
          organizationName: 'Robotics Club',
          role: 'viewer',
        }),
      ),
      http.post(`${API_URL}/invitations/accept`, async ({ request }) => {
        expect(await request.json()).toEqual({ token: TOKEN });
        accepted += 1;
        return HttpResponse.json(org({ role: 'viewer' }));
      }),
      http.get(`${ORG}/events`, () => HttpResponse.json({ data: [], nextCursor: null })),
    );
    const { path } = renderPage(`/invite/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Join Robotics Club' })).toBeVisible();
    expect(accepted).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(path()).toBe(`/app/orgs/${org().id}`));
    expect(accepted).toBe(1);
  });

  it('explains why it does not work', async () => {
    server.use(http.post(PREVIEW, () => refuse(403, 'Sign in with that address.')));
    renderPage(`/invite/${TOKEN}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in with that address.');
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
  });
});
