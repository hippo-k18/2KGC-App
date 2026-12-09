import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * The Demo Conference's rules (`firestore.demo.rules`, T522) on a private
 * emulator: `npm run test:demo-rules` starts Firestore on 8532 (hub 4532) from
 * `firebase.demo-rules-test.json`, so it never shares data with another suite.
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  test: {
    include: ['tests/demo-rules/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
