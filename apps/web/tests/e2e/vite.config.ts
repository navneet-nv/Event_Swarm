import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vite';
import vercel from '../../vercel.json' with { type: 'json' };
import base from '../../vite.config.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The security headers of the real site, with the addresses of this computer in them. */
const headers = Object.fromEntries(
  vercel.headers.flatMap(({ headers: list }) =>
    list
      // Over http on this computer it would mean nothing
      .filter(({ key }) => key !== 'Strict-Transport-Security')
      .map(({ key, value }) => [
        key,
        value
          .replace('https://*.onrender.com', 'http://localhost:4100')
          .replace('wss://*.onrender.com', 'ws://localhost:4100'),
      ]),
  ),
);

/** The website as it is built for production, with a stand-in for sign-in. */
export default mergeConfig(
  base,
  defineConfig({
    root: here('../..'),
    // Away from the .env file with the settings of the real app. These come from Playwright.
    envDir: here('.'),
    resolve: { alias: { '@clerk/react': here('./clerk-stand-in.tsx') } },
    build: { outDir: here('../../dist/e2e'), emptyOutDir: true },
    preview: { host: '127.0.0.1', port: 5273, strictPort: true, headers },
  }),
);
