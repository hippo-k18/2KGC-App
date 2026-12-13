import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * The leaderboard recompute (T555, `scripts/src/lib/engagement.ts`) against
 * the Firestore emulator. Run with `npm run test:engagement`, which starts a
 * private emulator on 8557 so it never shares data with another suite.
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  test: {
    include: ['tests/engagement/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
