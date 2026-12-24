import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defineConfig } from 'vite';

const dir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(dir, '../..');

export default defineConfig({
  root: dir,
  resolve: {
    alias: {
      '@minesweeper/protocol': path.resolve(rootDir, 'packages/protocol/src/index.ts'),
      '@minesweeper/core': path.resolve(rootDir, 'packages/core/src/index.ts'),
      '@minesweeper/client-sdk': path.resolve(rootDir, 'packages/client-sdk/src/index.ts'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/ws': { target: 'ws://127.0.0.1:3000', ws: true },
    },
  },
  build: {
    outDir: path.resolve(dir, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
  },
});
