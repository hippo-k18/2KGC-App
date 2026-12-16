import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * The free-item code hold (T594, `apps/web/src/lib/merch-promo-hold.ts`)
 * against a real Firestore emulator, because the point is the race: real
 * transactions, real contention. Run with `npm run test:merch-promo-hold`,
 * which starts a private emulator on 8611 so it never shares data with
 * another suite. Stripe is a fake in the test.
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  resolve: {
    alias: {
      '@': path.resolve(root, 'apps/web/src'),
      'server-only': path.resolve(root, 'node_modules/server-only/empty.js'),
    },
  },
  test: {
    include: ['tests/merch-promo-hold/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
