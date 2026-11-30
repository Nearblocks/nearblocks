import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const src = fileURLToPath(new URL('./src/', import.meta.url));

export default defineConfig({
  resolve: {
    alias: [{ find: /^#(.*)$/, replacement: `${src}$1.ts` }],
  },
  test: {
    env: {
      DATABASE_URL: 'postgres://test:test@localhost:5432/test',
      NETWORK: 'mainnet',
    },
    hookTimeout: 120_000,
    server: {
      deps: {
        external: [/knex/, /nb-knex/],
      },
    },
    testTimeout: 30_000,
  },
});
