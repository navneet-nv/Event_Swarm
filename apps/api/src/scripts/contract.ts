import { readFile, writeFile } from 'node:fs/promises';
import express from 'express';
import { createAuth } from '../auth/index.ts';
import { routesOf } from '../lib/endpoint.ts';
import { breakingChanges, describeApi } from '../lib/openapi.ts';
import { createPublicRouter } from '../modules/public/public.routes.ts';
import { createApiRouter } from '../routes.ts';
import type { AppDependencies } from '../app.ts';

// pnpm --filter api contract            writes contracts/openapi.json
// pnpm --filter api contract OLD.json   fails if the contract would break a client made for OLD.json
const FILE = new URL('../../../../contracts/openapi.json', import.meta.url);

// The routes only have to be described, so nothing behind them is real
const pass = () => (_req: unknown, _res: unknown, next: () => void) => next();
const env = { NODE_ENV: 'test' } as AppDependencies['env'];
const app = express();
const dependencies = {
  env,
  auth: createAuth(env),
  idempotency: pass,
  files: {},
  jobs: {},
  runner: { isConnected: false },
  voice: { isConnected: false },
  rateLimiter: { limitPerIp: pass, limitPerUser: pass, dailyQuota: pass },
} as unknown as AppDependencies;
app.use(createPublicRouter(dependencies), createApiRouter(dependencies));
const contract = describeApi(routesOf(app));

const old = process.argv[2];
if (old) {
  const before = JSON.parse(await readFile(old, 'utf8')) as Record<string, unknown>;
  const problems = breakingChanges(before, contract);
  if (problems.length > 0) {
    process.stderr.write(`This breaks existing clients:\n  ${problems.join('\n  ')}\n`);
    process.exit(1);
  }
  process.stdout.write('No existing client breaks.\n');
} else {
  await writeFile(FILE, `${JSON.stringify(contract, null, 2)}\n`);
  process.stdout.write(`Described ${Object.keys(contract['paths'] as object).length} addresses.\n`);
}
