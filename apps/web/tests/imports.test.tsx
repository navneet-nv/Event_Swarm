import { File as NodeFile } from 'node:buffer';
import type { Import, ImportRow, StoredFile } from '@elswarm/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toCsv } from '../src/lib/csv';
import { API_URL, event, org, problem } from './helpers/fixtures';
import { renderPage } from './helpers/render-page';
import { server } from './helpers/server';

const ORG = `${API_URL}/orgs/${org().id}`;
const id = 'c'.repeat(24);
const ZERO = { new: 0, changed: 0, same: 0, duplicate: 0, broken: 0 };
const base: Import = {
  id,
  kind: 'people',
  eventId: null,
  fileName: 'guests.csv',
  status: 'matching',
  problem: null,
  header: ['Who', 'Mail', 'Shoe size'],
  examples: [['Asha', 'asha@example.test', '38']],
  columns: { email: 1 },
  isDayFirst: true,
  counts: ZERO,
  kept: 0,
  undoUntil: null,
  createdAt: '2027-01-01T10:00:00.000Z',
};
const row = (changes: Partial<ImportRow>): ImportRow => ({
  id: 'd'.repeat(24),
  number: 1,
  cells: ['Asha', 'asha@example.test', '38'],
  state: 'new',
  reason: null,
  ...changes,
});

let now: Import;
let sent: unknown[];
/** The import as the API would answer. Each step changes it. */
function serve(first: Partial<Import>, steps: Record<string, Partial<Import>> = {}) {
  now = { ...base, ...first };
  server.use(
    http.get(ORG, () => HttpResponse.json(org())),
    http.get(`${ORG}/imports/${id}`, () => HttpResponse.json(now)),
    http.post(`${ORG}/imports/${id}/:step`, async ({ params, request }) => {
      const text = await request.text();
      sent.push([params['step'], text ? JSON.parse(text) : null]);
      now = { ...now, ...steps[String(params['step'])] };
      return HttpResponse.json(now);
    }),
    http.get(`${ORG}/imports/${id}/rows`, ({ request }) => {
      const state = new URL(request.url).searchParams.get('state');
      const data =
        state === 'broken'
          ? [
              row({
                number: 7,
                state: 'broken',
                reason: 'Give a name',
                cells: ['', '=1+1', '+91 98765'],
              }),
            ]
          : [row({})];
      return HttpResponse.json({ data, nextCursor: null });
    }),
  );
}
beforeEach(() => {
  sent = [];
});
const openImport = () => renderPage(`/app/orgs/${org().id}/imports/${id}`);

describe('choosing a file', () => {
  const choose = async (file: File) => {
    await userEvent.upload(await screen.findByLabelText(/CSV or Excel file/), file, {
      applyAccept: false,
    });
  };

  it('sends it, waits for the check and goes on', async () => {
    serve({});
    const file: StoredFile = {
      id: 'e'.repeat(24),
      name: 'guests.csv',
      type: 'csv',
      size: 9,
      status: 'waiting',
      problem: null,
      isScanned: false,
      createdAt: base.createdAt,
    };
    let content = '';
    server.use(
      http.post(`${ORG}/files`, async ({ request }) => {
        sent.push(await request.json());
        const upload = { path: '/uploads/secret', expiresAt: '2099-01-01T00:00:00.000Z' };
        return HttpResponse.json({ file, upload }, { status: 201 });
      }),
      http.put(`${API_URL}/uploads/secret`, async ({ request }) => {
        expect(request.headers.get('authorization')).toBeNull();
        content = await request.text();
        return new HttpResponse(null, { status: 204 });
      }),
      http.get(`${ORG}/files/${file.id}`, () => HttpResponse.json({ ...file, status: 'ready' })),
      http.post(`${ORG}/imports`, async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(now, { status: 201 });
      }),
    );
    const page = renderPage(`/app/orgs/${org().id}/people/import`);
    // jsdom has a File of its own, which fetch does not know. The browser tests use the real one.
    await choose(new NodeFile(['Who\nAsha\n'], 'guests.csv') as unknown as File);
    await waitFor(() => expect(page.path()).toBe(`/app/orgs/${org().id}/imports/${id}`));
    expect(content).toBe('Who\nAsha\n');
    expect(sent).toEqual([
      { name: 'guests.csv', size: 9 },
      { fileId: file.id, kind: 'people', eventId: null },
    ]);
  });

  it.each([
    ['plan.pdf', 'x', 'Choose a CSV or Excel (.xlsx) file.'],
    ['empty.csv', '', 'This file is empty.'],
    ['huge.csv', 'x'.repeat(10 * 1024 * 1024 + 1), 'This file is larger than 10 MB.'],
  ])('refuses %s without sending it', async (name, content, reason) => {
    serve({});
    renderPage(`/app/orgs/${org().id}/people/import`);
    await choose(new File([content], name));
    expect(await screen.findByRole('alert')).toHaveTextContent(reason);
    expect(sent).toEqual([]);
  });

  it('says what the API says', async () => {
    serve({});
    const reason = 'The requested resource was not found.';
    server.use(http.post(`${ORG}/files`, () => HttpResponse.json(problem(404, reason), { status: 404 }))); // prettier-ignore
    renderPage(`/app/orgs/${org().id}/events/${event.id}/import`);
    expect(await screen.findByRole('heading', { name: 'Import a schedule' })).toBeVisible();
    await choose(new File(['x'], 'plan.csv'));
    expect(await screen.findByRole('alert')).toHaveTextContent(reason);
  });
});

describe('an import', () => {
  it('goes on only with the needed columns, each used once', async () => {
    serve({}, { check: { status: 'checked', counts: { ...ZERO, new: 1 } } });
    openImport();
    const check = await screen.findByRole('button', { name: 'Check the rows' });
    expect(check).toBeDisabled();
    expect(screen.getByText('Choose a column for: Name.')).toBeVisible();
    expect(screen.getByLabelText('Email address (optional)')).toHaveDisplayValue('Mail');
    await userEvent.selectOptions(screen.getByLabelText('Name'), 'Mail');
    expect(screen.getByText('A column can only be used once.')).toBeVisible();
    await userEvent.selectOptions(screen.getByLabelText('Name'), 'Who');
    await userEvent.click(check);
    expect(await screen.findByRole('button', { name: 'Import 1 person' })).toBeVisible();
    expect(sent).toEqual([['check', { columns: { name: 0, email: 1 }, isDayFirst: true }]]);
  });

  it('shows broken rows first and writes only after a click', async () => {
    serve(
      { status: 'checked', columns: { name: 0 }, counts: { ...ZERO, new: 2, broken: 1 } },
      { apply: { status: 'done', undoUntil: '2099-01-01T00:00:00.000Z' }, undo: { status: 'undone', kept: 1, undoUntil: null } }, // prettier-ignore
    );
    openImport();
    expect(await screen.findByText('Give a name')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'New: 2' }));
    expect(await screen.findByText('asha@example.test')).toBeVisible();
    expect(sent).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Import 2 people' }));
    expect(await screen.findByText('Done. 2 people added.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /^Undo/ }));
    const question = within(await screen.findByRole('alertdialog'));
    await userEvent.click(question.getByRole('button', { name: 'Take it back' }));
    expect(await screen.findByText(/The import was taken back. 1 person stayed/)).toBeVisible();
    expect(sent).toEqual([['apply', null], ['undo', null]]); // prettier-ignore
  });

  it('gives the broken rows back in a file, with the reason beside each', async () => {
    serve({ status: 'checked', columns: { name: 0 }, counts: { ...ZERO, broken: 1 } });
    let saved: Blob | null = null;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      saved = blob as Blob;
      return 'blob:x';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();
    openImport();
    expect(await screen.findByRole('button', { name: 'Nothing to import' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Download these rows' }));
    await waitFor(() => expect(saved).not.toBeNull());
    const text = await (saved as unknown as Blob).text();
    expect(text).toContain('"Who","Mail","Shoe size","What is wrong"\r\n"","\'=1+1","+91 98765","Give a name"'); // prettier-ignore
    vi.restoreAllMocks();
  });

  it('looks again until the worker is ready', async () => {
    serve({ status: 'reading' });
    openImport();
    expect(await screen.findByText('Reading the file…')).toBeVisible();
    now = { ...now, status: 'failed', problem: 'This file is damaged.' };
    expect(await screen.findByText('This file is damaged.', {}, { timeout: 3000 })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Import another file' })).toHaveAttribute(
      'href',
      `/app/orgs/${org().id}/people/import`,
    );
  });
});

it('a CSV from us cannot run anything in Excel, and keeps its letters', () => {
  const cells = ['=HYPERLINK("x")', '@SUM(1)', '+91 (0)98-765', '-5', '-1+cmd|x', 'आशा, "A"'];
  expect(toCsv([cells])).toBe(
    '\uFEFF"\'=HYPERLINK(""x"")","\'@SUM(1)","+91 (0)98-765","-5","\'-1+cmd|x","आशा, ""A"""\r\n',
  );
});
