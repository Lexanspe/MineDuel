import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';

describe('Self-hosted Android APK update endpoints', () => {
  let server: GameServerInstance | null = null;
  let releaseDir: string | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    if (releaseDir) {
      await rm(releaseDir, { recursive: true, force: true });
      releaseDir = null;
    }
  });

  it('returns available: false and 404 when no APK release has been uploaded yet', async () => {
    releaseDir = await mkdtemp(path.join(tmpdir(), 'mineduel-releases-empty-'));
    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      appReleaseDir: releaseDir,
    });

    const verRes = await fetch(`${server.url}/api/app-version`);
    expect(verRes.status).toBe(200);
    expect(await verRes.json()).toEqual({ available: false });

    const aliasRes = await fetch(`${server.url}/api/mobile/version`);
    expect(aliasRes.status).toBe(200);
    expect(await aliasRes.json()).toEqual({ available: false });

    const dlRes = await fetch(`${server.url}/api/app-download`);
    expect(dlRes.status).toBe(404);
  });

  it('serves version metadata and streams the APK with proper Android headers', async () => {
    releaseDir = await mkdtemp(path.join(tmpdir(), 'mineduel-releases-ok-'));
    const fakeApk = Buffer.from('PK\x03\x04fake-mineduel-apk-bytes-123456');
    await writeFile(path.join(releaseDir, 'app-release.apk'), fakeApk);
    await writeFile(
      path.join(releaseDir, 'version.json'),
      JSON.stringify({
        versionCode: 15,
        versionName: '1.0.15',
        apkFileName: 'app-release.apk',
        minSupportedVersionCode: 12,
        changelog: 'Offline mode and smooth animations.',
      }),
    );

    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      appReleaseDir: releaseDir,
    });

    const verRes = await fetch(`${server.url}/api/app-version`);
    expect(verRes.status).toBe(200);
    expect(await verRes.json()).toEqual({
      available: true,
      versionCode: 15,
      versionName: '1.0.15',
      downloadUrl: '/api/app-download',
      apkSizeBytes: fakeApk.byteLength,
      minSupportedVersionCode: 12,
      changelog: 'Offline mode and smooth animations.',
    });

    for (const endpoint of ['/api/app-download', '/downloads/mineduel-latest.apk']) {
      const dlRes = await fetch(`${server.url}${endpoint}`);
      expect(dlRes.status).toBe(200);
      expect(dlRes.headers.get('content-type')).toBe('application/vnd.android.package-archive');
      expect(dlRes.headers.get('content-disposition')).toBe(
        'attachment; filename="MineDuel-latest.apk"',
      );
      expect(dlRes.headers.get('content-length')).toBe(String(fakeApk.byteLength));
      const body = Buffer.from(await dlRes.arrayBuffer());
      expect(body.equals(fakeApk)).toBe(true);
    }

    const headRes = await fetch(`${server.url}/api/app-download`, { method: 'HEAD' });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('content-length')).toBe(String(fakeApk.byteLength));
  });

  it('rejects path-traversal apkFileName values safely', async () => {
    releaseDir = await mkdtemp(path.join(tmpdir(), 'mineduel-releases-bad-'));
    await writeFile(
      path.join(releaseDir, 'version.json'),
      JSON.stringify({
        versionCode: 99,
        versionName: '9.9.9',
        apkFileName: '../secret.apk',
      }),
    );

    server = await createGameServer({
      port: 0,
      storage: new InMemoryStorage(),
      appReleaseDir: releaseDir,
    });

    const verRes = await fetch(`${server.url}/api/app-version`);
    expect(verRes.status).toBe(200);
    expect(await verRes.json()).toEqual({ available: false });

    const dlRes = await fetch(`${server.url}/api/app-download`);
    expect(dlRes.status).toBe(404);
  });
});
