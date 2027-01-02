import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// pnpm demo   everything on this computer, with an event to play with. Needs Docker, and a key for the
// assistant in apps/api/.env. Sign-in is replaced by a form that believes everybody, so it only listens
// to this computer and cannot be put online.
const root = fileURLToPath(new URL('..', import.meta.url));
const options = { cwd: root, stdio: 'inherit', shell: true };

const databases = spawnSync('docker compose up -d --wait', options);
if (databases.status !== 0) {
  process.stderr.write('Start Docker first.\n');
  process.exit(1);
}
const vite = 'pnpm --filter web exec vite';
const config = '--config tests/e2e/vite.config.ts';
const website = spawnSync(`${vite} build ${config} --logLevel warn`, {
  ...options,
  env: {
    ...process.env,
    VITE_API_URL: 'http://localhost:4100/api/v1',
    VITE_CLERK_PUBLISHABLE_KEY: 'pk_test_demo',
  },
});
if (website.status !== 0) process.exit(website.status ?? 1);

const parts = [
  spawn('node --env-file-if-exists=apps/api/.env apps/api/tests/e2e/server.ts demo', options),
  spawn(`${vite} preview ${config} --logLevel warn`, options),
];
// One without the other is no demo
for (const part of parts) part.on('exit', (code) => process.exit(code ?? 0));
