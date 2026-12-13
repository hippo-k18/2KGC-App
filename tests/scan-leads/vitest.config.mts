import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Contact exchange and lead retrieval in the app (T563), against the Firestore
 * and Auth emulators: the website's `/api/app/*` cores and the dashboard's
 * staff-claim sync and lead screens. Two projects because both apps spell
 * their source root `@/`.
 *
 *   npm run test:scan-leads
 */
const root = path.resolve(import.meta.dirname, '../..');
const empty = path.resolve(root, 'tests/import-emulator/empty.ts');

const shared = {
  env: {
    WEB_ORDER_SECRET: 'dev-only-order-secret-not-for-anything-real-0123456789',
    WEB_PUBLIC_ORIGIN: 'http://localhost:3200',
  },
  fileParallelism: false,
  testTimeout: 60_000,
  hookTimeout: 60_000,
  passWithNoTests: true,
};

const project = (name: string, app: string, include: string) => ({
  root,
  oxc: { jsx: { runtime: 'automatic' as const } },
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: empty },
      { find: /^@\//, replacement: path.resolve(root, `apps/${app}/src`) + '/' },
    ],
  },
  test: { ...shared, name, include: [include] },
});

export default defineConfig({
  root,
  test: {
    passWithNoTests: true,
    projects: [
      project('scan-leads-web', 'web', 'tests/scan-leads/web-*.test.ts'),
      project('scan-leads-organizer', 'organizer', 'tests/scan-leads/organizer-*.test.ts'),
    ],
  },
});
