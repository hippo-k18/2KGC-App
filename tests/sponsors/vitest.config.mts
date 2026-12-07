import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Sponsor onboarding (T523), against the Firestore and Storage emulators.
 *
 * Two projects for the reason `vitest.cfa.mts` gives: the website writes the
 * draft and the dashboard approves it, and both spell their source root `@/`.
 * They share the emulator and run one file at a time.
 *
 *   npm run test:sponsors
 */
const root = path.resolve(import.meta.dirname, '../..');
const empty = path.resolve(root, 'tests/import-emulator/empty.ts');

const shared = {
  // The dev secret `apps/web/.env.local.emulator` carries, so a link minted
  // here verifies in a hand-run dev server too.
  env: {
    WEB_ORDER_SECRET: 'dev-only-order-secret-not-for-anything-real-0123456789',
    WEB_PUBLIC_ORIGIN: 'http://localhost:3200',
    FIREBASE_STORAGE_BUCKET: 'demo-sponsors.appspot.com',
  },
  fileParallelism: false,
  testTimeout: 60_000,
  hookTimeout: 60_000,
  // The organizer half is written separately; until it lands its pattern matches nothing.
  passWithNoTests: true,
};

export default defineConfig({
  root,
  test: {
    passWithNoTests: true,
    projects: [
      {
        root,
        resolve: {
          alias: [
            { find: /^server-only$/, replacement: empty },
            { find: /^@\//, replacement: path.resolve(root, 'apps/web/src') + '/' },
          ],
        },
        test: { ...shared, name: 'sponsors-web', include: ['tests/sponsors/onboarding-*.test.ts'] },
      },
      {
        root,
        resolve: {
          alias: [
            { find: /^server-only$/, replacement: empty },
            { find: /^@\//, replacement: path.resolve(root, 'apps/organizer/src') + '/' },
          ],
        },
        test: { ...shared, name: 'sponsors-organizer', include: ['tests/sponsors/organizer-*.test.ts'] },
      },
    ],
  },
});
