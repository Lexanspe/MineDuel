import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AuthResponse,
  ProfileResponse,
  UserSettingsResponse,
} from '@minesweeper/protocol';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { FileStorage } from '../../apps/server/src/storage/fileStorage';
import { InMemoryStorage } from '../../apps/server/src/storage/memoryStorage';
import type { StorageRepository } from '../../apps/server/src/storage/repository';
import { createGuestTestClient, createTestClient } from './testHelpers';

describe('User Settings API & persistence', () => {
  const servers: GameServerInstance[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()!.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function startServer(storage: StorageRepository = new InMemoryStorage()) {
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      storage,
      countdownMs: 30,
      queueTickMs: 40,
    });
    servers.push(server);
    return server;
  }

  it('returns default settings, blocks unauthenticated and guest access, and validates payloads', async () => {
    const server = await startServer();
    const user = await createTestClient(server.url, server.wsUrl, 'SetUser');
    const guest = await createGuestTestClient(server.url, server.wsUrl, 'SetGuest');

    try {
      // Unauthenticated -> 401
      expect((await fetch(`${server.url}/api/settings`)).status).toBe(401);
      expect(
        (
          await fetch(`${server.url}/api/settings`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ soundVolume: 0.2 }),
          })
        ).status,
      ).toBe(401);

      // Guest -> 403
      const guestGet = await fetch(`${server.url}/api/settings`, {
        headers: { Authorization: `Bearer ${guest.token}` },
      });
      expect(guestGet.status).toBe(403);
      expect(((await guestGet.json()) as { code: string }).code).toBe('GUEST_RANKED_FORBIDDEN');

      const guestPatch = await fetch(`${server.url}/api/settings`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${guest.token}`,
        },
        body: JSON.stringify({ soundPreset: 'thock' }),
      });
      expect(guestPatch.status).toBe(403);

      // Registered defaults
      const defRes = await fetch(`${server.url}/api/settings`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      expect(defRes.status).toBe(200);
      expect(((await defRes.json()) as UserSettingsResponse).settings).toEqual({
        soundPreset: 'mat_tok',
        soundVolume: 0.5,
        enableAnimations: true,
        leftClickChord: true,
        matchProgressDisplay: 'both',
        dangerAlertEnabled: true,
        isProfilePublic: true,
        dailyDefaultPublic: true,
      });

      // Validation errors -> 400
      const badPayloads = [
        { soundPreset: 'airhorn' },
        { soundVolume: 1.5 },
        { soundVolume: -0.1 },
        { soundVolume: 'loud' },
        { enableAnimations: 'yes' },
        { leftClickChord: 1 },
        { matchProgressDisplay: 'everyone' },
        { dangerAlertEnabled: 'yes' },
        { isProfilePublic: 'false' },
        { dailyDefaultPublic: 'yes' },
      ];
      for (const body of badPayloads) {
        const res = await fetch(`${server.url}/api/settings`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify(body),
        });
        expect(res.status).toBe(400);
        expect(((await res.json()) as { code: string }).code).toBe('INVALID_PAYLOAD');
      }
    } finally {
      await user.close();
      await guest.close();
    }
  });

  it('persists PATCH and PUT updates across logins and keeps isProfilePublic synced with profile API', async () => {
    const server = await startServer();
    const bob = await createTestClient(server.url, server.wsUrl, 'BobView');
    const regRes = await fetch(`${server.url}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'SyncAlice', password: 'test-password-123' }),
    });
    expect(regRes.status).toBe(201);
    const alice = (await regRes.json()) as AuthResponse;

    try {
      // PATCH partial settings
      const patchRes = await fetch(`${server.url}/api/settings`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({
          soundPreset: 'soft_drop',
          soundVolume: 0.35,
          enableAnimations: false,
          leftClickChord: false,
          matchProgressDisplay: 'opponent',
          dangerAlertEnabled: false,
          isProfilePublic: false,
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as UserSettingsResponse & { user: AuthResponse['user'] };
      expect(patched.settings).toEqual({
        soundPreset: 'soft_drop',
        soundVolume: 0.35,
        enableAnimations: false,
        leftClickChord: false,
        matchProgressDisplay: 'opponent',
        dangerAlertEnabled: false,
        isProfilePublic: false,
        dailyDefaultPublic: true,
      });
      expect(patched.user.isProfilePublic).toBe(false);

      // Profile API reflects private flag immediately
      const bobProf = (await (
        await fetch(`${server.url}/api/profile/SyncAlice`, {
          headers: { Authorization: `Bearer ${bob.token}` },
        })
      ).json()) as ProfileResponse;
      expect(bobProf.isPrivateRestricted).toBe(true);

      // PUT updates preset and volume while keeping remaining fields
      const putRes = await fetch(`${server.url}/api/settings`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ soundPreset: 'muted_retro', soundVolume: 0.8 }),
      });
      expect(putRes.status).toBe(200);

      // Updating visibility via /api/profile/visibility syncs back into GET /api/settings
      const visRes = await fetch(`${server.url}/api/profile/visibility`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.token}`,
        },
        body: JSON.stringify({ isProfilePublic: true }),
      });
      expect(visRes.status).toBe(200);

      // Re-login as a fresh session ("another device")
      const loginRes = await fetch(`${server.url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'SyncAlice', password: 'test-password-123' }),
      });
      const secondSession = (await loginRes.json()) as AuthResponse;
      const getSecond = (await (
        await fetch(`${server.url}/api/settings`, {
          headers: { Authorization: `Bearer ${secondSession.token}` },
        })
      ).json()) as UserSettingsResponse;
      expect(getSecond.settings).toEqual({
        soundPreset: 'muted_retro',
        soundVolume: 0.8,
        enableAnimations: false,
        leftClickChord: false,
        matchProgressDisplay: 'opponent',
        dangerAlertEnabled: false,
        isProfilePublic: true,
        dailyDefaultPublic: true,
      });
    } finally {
      await bob.close();
    }
  });

  it('persists settings to disk across FileStorage reloads', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mineduel-settings-'));
    tempDirs.push(dir);

    const storage1 = new FileStorage(dir);
    const server1 = await startServer(storage1);
    const regRes = await fetch(`${server1.url}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'DiskUser', password: 'test-password-123' }),
    });
    const auth = (await regRes.json()) as AuthResponse;
    await fetch(`${server1.url}/api/settings`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({
        soundPreset: 'thock',
        soundVolume: 0.4,
        leftClickChord: false,
        matchProgressDisplay: 'self',
        dangerAlertEnabled: false,
        dailyDefaultPublic: false,
      }),
    });
    await server1.close();
    servers.pop();

    const storage2 = new FileStorage(dir);
    const server2 = await startServer(storage2);
    const getRes = await fetch(`${server2.url}/api/settings`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    expect(getRes.status).toBe(200);
    expect(((await getRes.json()) as UserSettingsResponse).settings).toEqual({
      soundPreset: 'thock',
      soundVolume: 0.4,
      enableAnimations: true,
      leftClickChord: false,
      matchProgressDisplay: 'self',
      dangerAlertEnabled: false,
      isProfilePublic: true,
      dailyDefaultPublic: false,
    });
  });

  it('persists and validates last-used lobby and solo selection preferences', async () => {
    const server = await startServer();
    const user = await createTestClient(server.url, server.wsUrl, 'PrefUser');
    try {
      const badPayloads = [
        { lastLobbyMode: 'hardcore' },
        { lastLobbyRanked: 'yes' },
        { lastSoloMode: 'blitz' },
        { lastSoloPreset: 'insane' },
        { lastSoloCustomWidth: 2 },
        { lastSoloCustomWidth: 99 },
        { lastSoloCustomWidth: 12.5 },
        { lastSoloCustomHeight: 1 },
        { lastSoloCustomHeight: 50 },
        { lastSoloCustomMines: 0 },
        { lastSoloCustomMines: 5000 },
      ];
      for (const body of badPayloads) {
        const res = await fetch(`${server.url}/api/settings`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify(body),
        });
        expect(res.status).toBe(400);
        expect(((await res.json()) as { code: string }).code).toBe('INVALID_PAYLOAD');
      }

      const patchRes = await fetch(`${server.url}/api/settings`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          lastLobbyMode: 'classic',
          lastLobbyRanked: false,
          lastSoloMode: 'classic',
          lastSoloPreset: 'custom',
          lastSoloCustomWidth: 24,
          lastSoloCustomHeight: 18,
          lastSoloCustomMines: 77,
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as UserSettingsResponse;
      expect(patched.settings).toMatchObject({
        lastLobbyMode: 'classic',
        lastLobbyRanked: false,
        lastSoloMode: 'classic',
        lastSoloPreset: 'custom',
        lastSoloCustomWidth: 24,
        lastSoloCustomHeight: 18,
        lastSoloCustomMines: 77,
      });

      const getRes = await fetch(`${server.url}/api/settings`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      expect(getRes.status).toBe(200);
      const fetched = (await getRes.json()) as UserSettingsResponse;
      expect(fetched.settings).toMatchObject({
        lastLobbyMode: 'classic',
        lastLobbyRanked: false,
        lastSoloMode: 'classic',
        lastSoloPreset: 'custom',
        lastSoloCustomWidth: 24,
        lastSoloCustomHeight: 18,
        lastSoloCustomMines: 77,
      });
    } finally {
      await user.close();
    }
  });
});
