import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Certificates (T567), the website half: the token page's reads, the PDF
 * route and `/api/certificates` against the same private emulator. `@` is the
 * website's `src`.
 */
const root = path.resolve(import.meta.dirname, '../..');

export default defineConfig({
  root,
  resolve: {
    alias: [
      { find: /^server-only$/, replacement: path.resolve(root, 'node_modules/server-only/empty.js') },
      { find: /^@\//, replacement: path.resolve(root, 'apps/web/src') + '/' },
      // Installed in apps/web only; the test opens the PDFs it serves.
      { find: /^pdf-lib$/, replacement: path.resolve(root, 'apps/web/node_modules/pdf-lib') },
    ],
  },
  test: {
    include: ['tests/certificates/website/**/*.test.ts'],
    env: {
      WEB_CERTIFICATE_SECRET: 'certificates-test-secret-0123456789',
      WEB_PUBLIC_ORIGIN: 'https://www.example.test',
      RESEND_API_KEY: '',
    },
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
