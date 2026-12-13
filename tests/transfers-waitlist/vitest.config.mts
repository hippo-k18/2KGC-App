import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Ticket transfers and the waitlist (T567), against a private Firestore
 * emulator (8567, `firebase.t567-test.json`). The store is the dashboard's own
 * `db()`, so the `@kgc/scripts` code runs against another copy of
 * firebase-admin, as it does in production (AGENTS.md gotcha 8).
 * No API key and no capture directory: every email is logged `skipped`.
 * Run with `npm run test:transfers-waitlist`.
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: path.resolve(root, 'tests/import-emulator/empty.ts') },
      { find: /^@\//, replacement: path.resolve(root, 'apps/organizer/src') + '/' },
    ],
  },
  test: {
    include: ['tests/transfers-waitlist/**/*.test.ts'],
    env: { WEB_ORDER_SECRET: 'test-order-secret-test-order-secret-0123', WEB_PUBLIC_ORIGIN: 'http://localhost:3867' },
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
