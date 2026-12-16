import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Organizer and Speaker in the app, granted from Admin Settings (T599): the
 * dashboard's own `lib/app-roles.ts` against the Auth and Firestore emulators.
 * `@` is the dashboard's `src`.
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  resolve: {
    alias: {
      '@': path.resolve(root, 'apps/organizer/src'),
      'server-only': path.resolve(root, 'node_modules/server-only/empty.js'),
    },
  },
  test: {
    include: ['tests/app-roles-dashboard/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
