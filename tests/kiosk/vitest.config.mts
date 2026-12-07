import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * The attendee-facing kiosk (T535): the dashboard's real kiosk code
 * (`apps/organizer/src/lib/kiosk.ts`, the check-in write and the kiosk
 * cookie in `lib/auth.ts`) against a private Firestore emulator on 8535.
 * Run with `npm run test:kiosk`.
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
    include: ['tests/kiosk/**/*.test.ts'],
    env: {
      CONSOLE_SESSION_SECRET: 'kiosk-test-session-secret-0123456789abcdef',
      CONSOLE_ALLOWLIST: 'owner@example.com',
    },
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
