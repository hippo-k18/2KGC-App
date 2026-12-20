import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Dashboard tables keep row state with its record (T619). No emulator: the
 * tables are rendered in jsdom with the dashboard's own copy of React, and the
 * screens are checked for the ids they pass. Run with `npm run test:row-keys`.
 */
const root = path.resolve(import.meta.dirname, '../..');
const organizer = path.resolve(root, 'apps/organizer');

export default defineConfig({
  root,
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: path.resolve(root, 'tests/import-emulator/empty.ts') },
      { find: /^@\//, replacement: path.resolve(organizer, 'src') + '/' },
      // One React: the test file would otherwise get the root install's copy.
      { find: /^react$/, replacement: path.resolve(organizer, 'node_modules/react') },
      { find: /^react\/(.*)$/, replacement: path.resolve(organizer, 'node_modules/react') + '/$1' },
      { find: /^react-dom$/, replacement: path.resolve(organizer, 'node_modules/react-dom') },
      { find: /^react-dom\/(.*)$/, replacement: path.resolve(organizer, 'node_modules/react-dom') + '/$1' },
    ],
  },
  test: {
    include: ['tests/dashboard-row-keys/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
  },
});
