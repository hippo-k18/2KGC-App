import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Hotels (T610): the dashboard's writes and the document copy, against a private
 * Firestore emulator on 8710. Run with `npm run test:hotels`.
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: path.resolve(root, 'tests/import-emulator/empty.ts') },
      { find: /^@\//, replacement: path.resolve(root, 'apps/organizer/src') + '/' },
    ],
  },
  test: { include: ['tests/hotels/**/*.test.{ts,tsx}'], fileParallelism: false, testTimeout: 30_000 },
});
