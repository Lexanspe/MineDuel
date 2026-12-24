import { existsSync } from 'node:fs';
import path from 'node:path';
import { createGameServer } from './server';

async function main(): Promise<void> {
  const candidateDistDirs = [
    path.resolve(process.cwd(), 'apps/web/dist'),
    path.resolve(process.cwd(), '../web/dist'),
  ];
  const staticDir = candidateDistDirs.find((dir) => existsSync(path.join(dir, 'index.html'))) ?? null;

  const instance = await createGameServer({ staticDir });
  console.log(`[server] Competitive 1v1 Minesweeper listening on ${instance.url} (ws: ${instance.wsUrl})`);
  if (staticDir) {
    console.log(`[server] Serving web UI from ${staticDir}`);
  } else {
    console.log('[server] No web dist directory found; running API/WS only');
  }

  const shutdown = async () => {
    console.log('[server] Shutting down...');
    await instance.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
