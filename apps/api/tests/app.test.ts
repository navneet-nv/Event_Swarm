import request from 'supertest';
import { expect, it } from 'vitest';
import { EnvError, parseEnv } from '../src/config/env.ts';
import { testApp, validEnv } from './helpers/test-app.ts';

it('says that it runs, and whether it is ready', async () => {
  expect((await request(testApp()).get('/health')).body).toMatchObject({ status: 'ok' });
  expect((await request(testApp()).get('/ready')).status).toBe(200);
  const res = await request(testApp({}, { isReady: () => false })).get('/ready');
  expect(res.status).toBe(503);
  expect(res.type).toBe('application/problem+json');
});

it('answers an unknown address with a problem that names the request', async () => {
  const res = await request(testApp()).get('/nope');
  expect(res.status).toBe(404);
  expect(res.body).toMatchObject({ status: 404, title: 'Not found', instance: '/nope' });
  expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
});

it('names every missing setting and never prints a value', () => {
  const broken = { ...validEnv, CLERK_SECRET_KEY: 'my-secret', MONGODB_URI: '' };
  expect(() => parseEnv(broken)).toThrow(EnvError);
  expect(() => parseEnv(broken)).toThrow(/MONGODB_URI: missing/);
  expect(() => parseEnv(broken)).not.toThrow(/my-secret/);
});

it('lets only the website read its answers', async () => {
  const from = async (origin: string) =>
    (await request(testApp()).get('/health').set('Origin', origin)).headers[
      'access-control-allow-origin'
    ];
  expect(await from('http://localhost:5273')).toBe('http://localhost:5273');
  expect(await from('https://evil.example')).toBeUndefined();
});
