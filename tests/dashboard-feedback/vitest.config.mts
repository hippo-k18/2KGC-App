import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Tools › Moderator Tools › App Feedback (T481): `apps/organizer/src/lib/app-feedback.ts`,
 * its action, image read and page, against the Firestore and Storage emulators.
 * `@` is the dashboard's `src`, and `server-only` is the empty stub the other
 * emulator suites use.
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
  // The page is rendered as a server component.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['tests/dashboard-feedback/**/*.test.ts'],
    env: { FIREBASE_STORAGE_BUCKET: 'demo-dashboard-feedback.appspot.com' },
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
