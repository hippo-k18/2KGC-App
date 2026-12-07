import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * The Demo Conference on www (T522): the named admin app's project guard and
 * the `/api/demo/*` routes, loaded as the website loads them. Its own config
 * because `@` must mean `apps/web/src` here. No emulator, no network.
 *
 * Run with: npx vitest run --config tests/demo-www/vitest.config.mts
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  resolve: {
    alias: {
      '@': path.resolve(root, 'apps/web/src'),
      'server-only': path.resolve(root, 'node_modules/server-only/empty.js'),
    },
  },
  test: {
    include: ['tests/demo-www/**/*.test.ts'],
  },
});
