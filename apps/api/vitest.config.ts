import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: './tests/helpers/global-setup.ts',
    hookTimeout: 30_000,
    testTimeout: 15_000,
    // Each worker loads the whole API. More of them only makes a small computer slower.
    maxWorkers: 3,
  },
});
