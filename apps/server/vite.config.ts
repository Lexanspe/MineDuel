import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';

const dir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(dir, '../..');

export default defineConfig({
  resolve: {
    alias: {
      '@minesweeper/protocol': path.resolve(rootDir, 'packages/protocol/src/index.ts'),
      '@minesweeper/core': path.resolve(rootDir, 'packages/core/src/index.ts'),
    },
  },
  build: {
    ssr: path.resolve(dir, 'src/index.ts'),
    outDir: path.resolve(dir, 'dist'),
    emptyOutDir: true,
    target: 'node20',
    rollupOptions: {
      external: ['ws', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
    },
  },
});
