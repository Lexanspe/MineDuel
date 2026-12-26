import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGameServer, type GameServerInstance } from '../../apps/server/src/server';
import { FileStorage } from '../../apps/server/src/storage/fileStorage';

async function loadSummarizer() {
  const modPath = '../../scripts/summarize-feedback.mjs';
  return (await import(/* @vite-ignore */ modPath)) as {
    parseEnvContent(content: string): Record<string, string>;
    buildFeedbackPrompt(entries: Array<Record<string, unknown>>): string;
    runSummarizeFeedback(options: {
      dataDir: string;
      apiKey?: string;
      model?: string;
      fetchImpl?: typeof fetch;
      nowDate?: Date;
    }): Promise<{
      skipped: boolean;
      count: number;
      summaryPath: string;
      archivePath?: string;
      cursorPath?: string;
    }>;
  };
}

describe('Feedback endpoint & standalone Gemini summarizer', () => {
  const tempDirs: string[] = [];
  let server: GameServerInstance | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('validates payloads, persists JSONL with server metadata, rate-limits per IP, and blocks GET', async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mineduel-fb-'));
    tempDirs.push(dataDir);
    let nowMs = Date.parse('2026-12-25T12:00:00.000Z');
    server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      dataDir,
      storage: new FileStorage(dataDir),
      clockNowMs: () => nowMs,
    });

    // Public read endpoint must NOT exist.
    const getRes = await fetch(`${server.url}/api/feedback`);
    expect(getRes.status).toBe(404);

    // Reject empty / whitespace and oversized (> 1000 chars) messages.
    const emptyRes = await fetch(`${server.url}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ message: '   ' }),
    });
    expect(emptyRes.status).toBe(400);

    const longRes = await fetch(`${server.url}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ message: 'x'.repeat(1001) }),
    });
    expect(longRes.status).toBe(400);

    // Accept up to 3 valid requests per minute from the same IP.
    for (let i = 1; i <= 3; i++) {
      const okRes = await fetch(`${server.url}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({
          message: `  Great note ${i}  `,
          theme: 'clean',
          mode: 'solo',
          viewport: '390x844',
          platform: 'android+touch',
          breadcrumbs: [
            { ts: nowMs - 500, cat: 'nav', type: 'view', detail: 'solo:play' },
            { ts: nowMs - 200, cat: 'error', type: 'client_error', detail: 'token=secret-123 failed' },
            { ts: nowMs - 100, cat: 'invalid' as 'nav', type: 'drop_me' },
          ],
        }),
      });
      expect(okRes.status).toBe(201);
      const body = (await okRes.json()) as { ok: boolean; id: string; timestamp: string };
      expect(body.ok).toBe(true);
      expect(body.id).toMatch(/^fb_/);
      expect(body.timestamp).toBe(new Date(nowMs).toISOString());
      nowMs += 1000;
    }

    // 4th request from same IP within 60s returns 429.
    const limitedRes = await fetch(`${server.url}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ message: 'Rate limited fourth message' }),
    });
    expect(limitedRes.status).toBe(429);

    // Separate IP still succeeds.
    const otherIpRes = await fetch(`${server.url}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
      body: JSON.stringify({ message: 'From second IP', theme: 'classic', mode: 'match' }),
    });
    expect(otherIpRes.status).toBe(201);

    // Verify newline-delimited JSON in ${DATA_DIR}/feedback.jsonl.
    const raw = await fs.readFile(path.join(dataDir, 'feedback.jsonl'), 'utf8');
    const lines = raw.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatchObject({
      message: 'Great note 1',
      theme: 'clean',
      mode: 'solo',
      viewport: '390x844',
      platform: 'android+touch',
      breadcrumbs: [
        { ts: expect.any(Number), cat: 'nav', type: 'view', detail: 'solo:play' },
        { ts: expect.any(Number), cat: 'error', type: 'client_error', detail: 'token=[redacted] failed' },
      ],
    });
    expect(lines[3]).toMatchObject({
      message: 'From second IP',
      theme: 'classic',
      mode: 'match',
      viewport: 'unknown',
      platform: 'unknown',
    });
  });

  it('skips Gemini API when no new entries exist, summarizes new entries, and advances cursor', async () => {
    const { parseEnvContent, buildFeedbackPrompt, runSummarizeFeedback } = await loadSummarizer();
    expect(parseEnvContent('GEMINI_API_KEY="abc123"\n# comment\nDATA_DIR=my-data\n')).toEqual({
      GEMINI_API_KEY: 'abc123',
      DATA_DIR: 'my-data',
    });
    const promptWithTrail = buildFeedbackPrompt([
      {
        timestamp: '2026-12-27T00:00:00.000Z',
        message: 'Freeze on restart',
        mode: 'solo',
        theme: 'clean',
        viewport: '390x844',
        platform: 'android+touch',
        breadcrumbs: [
          { cat: 'nav', type: 'view', detail: 'solo:play' },
          { cat: 'error', type: 'runtime_error', detail: 'TypeError (solo.js:12)' },
        ],
      },
    ]);
    expect(promptWithTrail).toContain('errors=[error:runtime_error(TypeError (solo.js:12))]');
    expect(promptWithTrail).toContain('recent=[nav:view(solo:play) -> error:runtime_error(TypeError (solo.js:12))]');

    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mineduel-sum-'));
    tempDirs.push(dataDir);

    const fetchSpy = vi.fn();
    // No feedback.jsonl yet => clean no-op without requiring API key.
    const emptyRun = await runSummarizeFeedback({
      dataDir,
      apiKey: '',
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect(emptyRun.skipped).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Seed two entries and run summarizer with mocked Gemini REST response.
    const entries = [
      {
        id: 'fb_1',
        timestamp: '2026-12-25T10:00:00.000Z',
        message: 'Timer kept running in background',
        theme: 'clean',
        mode: 'solo',
        viewport: '390x844',
        platform: 'android+touch',
      },
      {
        id: 'fb_2',
        timestamp: '2026-12-25T10:05:00.000Z',
        message: 'Add dark blue preset',
        theme: 'classic',
        mode: 'lobby',
        viewport: '1280x720',
        platform: 'windows+pointer',
      },
    ];
    await fs.writeFile(
      path.join(dataDir, 'feedback.jsonl'),
      entries.map((e) => JSON.stringify(e)).join('\n') + '\n',
      'utf8',
    );

    // Failed API call must leave feedback.jsonl untouched and never create summary/archive.
    fetchSpy.mockResolvedValueOnce(new Response('Server error', { status: 500 }));
    await expect(
      runSummarizeFeedback({
        dataDir,
        apiKey: 'test-gemini-key',
        model: 'gemini-2.5-flash',
        fetchImpl: fetchSpy as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/500/);
    expect(await fs.readFile(path.join(dataDir, 'feedback.jsonl'), 'utf8')).toContain('Timer kept running in background');
    await expect(fs.access(path.join(dataDir, 'feedback-summary.md'))).rejects.toThrow();
    await expect(fs.access(path.join(dataDir, 'feedback-archive.jsonl'))).rejects.toThrow();

    // Successful run writes summary, appends archive, clears feedback.jsonl, and resets cursor.
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '### Bugs & Issues\n- Timer kept running in background (1 report).\n\n### Feature Ideas & UX\n- Add dark blue color preset (1 report).',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const firstRun = await runSummarizeFeedback({
      dataDir,
      apiKey: 'test-gemini-key',
      model: 'gemini-2.5-flash',
      fetchImpl: fetchSpy as unknown as typeof fetch,
      nowDate: new Date('2026-12-25T18:00:00.000Z'),
    });
    expect(firstRun.skipped).toBe(false);
    expect(firstRun.count).toBe(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [reqUrl, reqInit] = fetchSpy.mock.calls[1]!;
    expect(String(reqUrl)).toContain('gemini-2.5-flash:generateContent');
    expect((reqInit as RequestInit).headers).toMatchObject({ 'x-goog-api-key': 'test-gemini-key' });

    const summary = await fs.readFile(path.join(dataDir, 'feedback-summary.md'), 'utf8');
    expect(summary).toContain('# Feedback Summary');
    expect(summary).toContain('## 2026-12-25 (2 new entries)');
    expect(summary).toContain('Timer kept running in background (1 report).');

    const archiveAfterFirst = await fs.readFile(path.join(dataDir, 'feedback-archive.jsonl'), 'utf8');
    expect(archiveAfterFirst.trim().split('\n')).toHaveLength(2);
    expect(await fs.readFile(path.join(dataDir, 'feedback.jsonl'), 'utf8')).toBe('');
    const cursorAfterFirst = JSON.parse(await fs.readFile(path.join(dataDir, '.feedback-cursor'), 'utf8'));
    expect(cursorAfterFirst.lastLine).toBe(0);

    // Second run with empty feedback.jsonl skips API call without touching summary or archive.
    const secondRun = await runSummarizeFeedback({
      dataDir,
      apiKey: 'test-gemini-key',
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect(secondRun.skipped).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Third run with a newly pulled single entry processes it immediately (no skip) and appends archive.
    const thirdEntry = {
      id: 'fb_3',
      timestamp: '2026-12-26T09:00:00.000Z',
      message: 'New fresh entry',
      theme: 'clean',
      mode: 'solo',
      viewport: '390x844',
      platform: 'android+touch',
    };
    await fs.writeFile(path.join(dataDir, 'feedback.jsonl'), `${JSON.stringify(thirdEntry)}\n`, 'utf8');
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '### Bugs & Issues\n- None reported.\n\n### Feature Ideas & UX\n- Fresh entry (1 report).' }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const thirdRun = await runSummarizeFeedback({
      dataDir,
      apiKey: 'test-gemini-key',
      fetchImpl: fetchSpy as unknown as typeof fetch,
      nowDate: new Date('2026-12-26T10:00:00.000Z'),
    });
    expect(thirdRun.skipped).toBe(false);
    expect(thirdRun.count).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const archiveAfterThird = await fs.readFile(path.join(dataDir, 'feedback-archive.jsonl'), 'utf8');
    expect(archiveAfterThird.trim().split('\n')).toHaveLength(3);
    expect(await fs.readFile(path.join(dataDir, 'feedback.jsonl'), 'utf8')).toBe('');
  });
});
