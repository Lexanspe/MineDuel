import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@minesweeper/protocol': path.resolve(rootDir, 'packages/protocol/src/index.ts'),
      '@minesweeper/core': path.resolve(rootDir, 'packages/core/src/index.ts'),
      '@minesweeper/client-sdk': path.resolve(rootDir, 'packages/client-sdk/src/index.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15000,
    hookTimeout: 10000,
    pool: 'forks',
  },
});
