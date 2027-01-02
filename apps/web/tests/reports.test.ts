import { expect, it, vi } from 'vitest';
import { report, startReports } from '../src/lib/reports';

type Init = (options: { beforeSend: (event: object) => object; dataCollection: object }) => void;
const fake = () => ({ init: vi.fn<Init>(), captureException: vi.fn() });

it('reports nothing without an address', () => {
  const load = vi.fn();
  for (const dsn of [undefined, '']) startReports(dsn, load as never);
  report(new Error('x'));
  expect(load).not.toHaveBeenCalled();
});

it('reports where an error is, and nothing about the person', async () => {
  const sentry = fake();
  startReports('https://key@o1.ingest.sentry.io/1', () => Promise.resolve(sentry as never));
  const error = new Error('x');
  report(error);
  await vi.waitFor(() => expect(sentry.captureException).toHaveBeenCalledWith(error));
  const [options] = sentry.init.mock.calls[0] ?? [];
  expect(options?.dataCollection).toMatchObject({ userInfo: false, httpBodies: [] });
  const event = {
    user: { email: 'asha@example.test' },
    request: { url: 'https://x/?q=asha' },
    exception: { values: [{ value: 'no asha@example.test' }] },
  };
  expect(options?.beforeSend(event)).toEqual({ exception: { values: [{ value: 'no [email]' }] } });
});
