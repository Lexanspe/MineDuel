import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { buildWebManifestJson, generateServiceWorkerScript } from './src/offline/swRules';

const dir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(dir, '../..');

function mineduelServiceWorkerPlugin(): Plugin {
  return {
    name: 'mineduel-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const manifestSource = buildWebManifestJson();
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.webmanifest',
        source: manifestSource,
      });

      const hash = createHash('sha256');
      hash.update(manifestSource);
      const assetFiles: string[] = [];
      for (const [fileName, item] of Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))) {
        if (fileName === 'sw.js' || fileName.endsWith('.map')) continue;
        assetFiles.push(`./${fileName}`);
        hash.update(fileName);
        if (item.type === 'chunk') {
          hash.update(item.code);
        } else {
          hash.update(item.source);
        }
      }

      const precacheUrls = Array.from(
        new Set(['./', './index.html', './manifest.webmanifest', ...assetFiles]),
      );
      const cacheVersion = `mineduel-v1-${hash.digest('hex').slice(0, 8)}`;

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: generateServiceWorkerScript({ cacheVersion, precacheUrls }),
      });
    },
  };
}

export default defineConfig({
  root: dir,
  plugins: [mineduelServiceWorkerPlugin()],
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
