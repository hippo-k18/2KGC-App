import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Sponsor banners, the ROI report and the booth passport (T566), against the Firestore
 * and Auth emulators: the website's `/api/app/*` cores and the dashboard's
 * staff-claim sync and lead screens. Two projects because both apps spell
 * their source root `@/`.
 *
 *   npm run test:sponsor-roi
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
      project('sponsor-roi-web', 'web', 'tests/sponsor-roi/web-*.test.ts'),
      project('sponsor-roi-organizer', 'organizer', 'tests/sponsor-roi/organizer-*.test.ts'),
    ],
  },
});
