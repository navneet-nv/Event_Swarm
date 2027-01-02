import type { AccessKey } from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';
import { API_URL, event, org, problem } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const KEYS = `${API_URL}/orgs/${org().id}/events/${event.id}/access-keys`;
const saved: AccessKey = {
  id: 'a'.repeat(24),
  name: 'Desk helper',
  expiresAt: '2027-04-01T10:00:00.000Z',
  lastUsedAt: null,
};
const open = () => renderPage(`/app/orgs/${org().id}/events/${event.id}/connect`);

it('shows a new key once, and takes it back with a question', async () => {
  // With a clipboard, which the short form does not have
  const user = userEvent.setup();
  let list: AccessKey[] = [];
  server.use(
    http.get(KEYS, () => HttpResponse.json({ data: list })),
    http.post(KEYS, async ({ request }) => {
      expect(await request.json()).toEqual({ name: 'Desk helper' });
      list = [saved];
      return HttpResponse.json({ ...saved, key: 'els_secret' }, { status: 201 });
    }),
    http.delete(`${KEYS}/${saved.id}`, () => {
      list = [];
      return new HttpResponse(null, { status: 204 });
    }),
  );
  open();
  expect(await screen.findByText('No app is connected.')).toBeVisible();
  await user.type(screen.getByLabelText('Which app is the key for?'), 'Desk helper');
  await user.click(screen.getByRole('button', { name: 'Make a key' }));
  expect(await screen.findByLabelText('Access key')).toHaveValue('els_secret');
  expect(screen.getByLabelText('Address of the MCP server')).toHaveValue(`${API_URL}/mcp`);
  await user.click(screen.getByRole('button', { name: 'Copy: Access key' }));
  expect(await navigator.clipboard.readText()).toBe('els_secret');

  await user.click(await screen.findByRole('button', { name: 'Take back: Desk helper' }));
  const question = within(await screen.findByRole('alertdialog'));
  await user.click(question.getByRole('button', { name: 'Take it back' }));
  expect(await screen.findByText('No app is connected.')).toBeVisible();
  // A key that is worth nothing should not be copied any more
  await waitFor(() => expect(screen.queryByLabelText('Access key')).toBeNull());
});

it('says why no key was made', async () => {
  const reason = 'You can have 10 keys for an event.';
  server.use(
    http.get(KEYS, () => HttpResponse.json({ data: [saved] })),
    http.post(KEYS, () => HttpResponse.json(problem(409, reason), { status: 409 })),
  );
  open();
  await userEvent.type(await screen.findByLabelText('Which app is the key for?'), 'x');
  await userEvent.click(screen.getByRole('button', { name: 'Make a key' }));
  expect(await screen.findByText(reason)).toBeVisible();
});
