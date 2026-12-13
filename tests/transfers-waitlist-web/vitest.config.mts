import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * The website's half of T567 (`@` is the website's `src`): the seat holds in
 * the catalogue, the offer link at checkout, the waitlist form and the
 * holder's transfer, against the same private emulator as
 * `tests/transfers-waitlist`. Stripe is a stub; no email is sent.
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
    include: ['tests/transfers-waitlist-web/**/*.test.ts'],
    env: { WEB_ORDER_SECRET: 'test-order-secret-test-order-secret-0123', WEB_PUBLIC_ORIGIN: 'http://localhost:3867' },
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
