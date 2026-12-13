import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Push (T562, `scripts/src/lib/push/`) against the Firestore emulator and a
 * stand-in APNs gateway on a local port. Run with `npm run test:push`, which
 * starts a private emulator (firebase.push-test.json) so it shares no data.
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  test: {
    include: ['tests/push/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
