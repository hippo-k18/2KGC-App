import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Certificates (T567), the dashboard half: the real template, issue and
 * Email certificates actions against a private Firestore emulator on 8577
 * (`firebase.certificates-test.json`). `@` is the dashboard's `src`. Run with
 * `npm run test:certificates`.
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: path.resolve(root, 'node_modules/server-only/empty.js') },
      { find: /^@\//, replacement: path.resolve(root, 'apps/organizer/src') + '/' },
    ],
  },
  test: {
    include: ['tests/certificates/dashboard/**/*.test.ts'],
    env: {
      WEB_CERTIFICATE_SECRET: 'certificates-test-secret-0123456789',
      WEB_PUBLIC_ORIGIN: 'https://www.example.test',
      // Never a real send: no key, so every send is `skipped` or captured.
      RESEND_API_KEY: '',
    },
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
