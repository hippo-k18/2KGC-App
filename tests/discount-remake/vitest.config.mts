import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * The dashboard's Remake action (T594/T601) against the Firestore emulator,
 * with `@` meaning the dashboard's `src`. Run by `npm run test:merch-promo-hold`
 * after the website suite, on the same private emulator.
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  resolve: {
    alias: {
      '@': path.resolve(root, 'apps/organizer/src'),
      // One copy, so the test's mock of it is the one the action imports.
      'next/cache': path.resolve(root, 'apps/organizer/node_modules/next/cache.js'),
      'server-only': path.resolve(root, 'node_modules/server-only/empty.js'),
    },
  },
  test: {
    include: ['tests/discount-remake/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
  },
});
