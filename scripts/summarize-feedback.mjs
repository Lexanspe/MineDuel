import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_GEMINI_MODEL = 'gemini-4-helium';

export function parseEnvContent(content) {
  const vars = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

export async function loadEnvFile(envPath = path.resolve(process.cwd(), '.env')) {
  try {
    const content = await fs.readFile(envPath, 'utf8');
    const parsed = parseEnvContent(content);
    for (const [key, val] of Object.entries(parsed)) {
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
}

async function readCursor(cursorPath) {
  try {
    const raw = await fs.readFile(cursorPath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      lastLine: typeof parsed.lastLine === 'number' && parsed.lastLine >= 0 ? parsed.lastLine : 0,
      lastTimestamp: typeof parsed.lastTimestamp === 'string' ? parsed.lastTimestamp : null,
    };
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return { lastLine: 0, lastTimestamp: null };
    }
    throw err;
  }
}

export async function readUnprocessedFeedback(feedbackPath, cursorPath) {
  let raw = '';
  try {
    raw = await fs.readFile(feedbackPath, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return { entries: [], totalLines: 0, lastTimestamp: null };
    }
    throw err;
  }

  const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const cursor = await readCursor(cursorPath);
  const startLine = cursor.lastLine <= lines.length ? cursor.lastLine : 0;

  const entries = [];
  const processedLines = [];
  let lastTimestamp = cursor.lastTimestamp;
  for (let i = startLine; i < lines.length; i++) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (parsed && typeof parsed.message === 'string' && parsed.message.trim().length > 0) {
        entries.push(parsed);
        processedLines.push(lines[i]);
        if (typeof parsed.timestamp === 'string') {
          lastTimestamp = parsed.timestamp;
        }
      }
    } catch {
      // skip malformed line cleanly without halting summary generation
    }
  }

  return { entries, processedLines, totalLines: lines.length, lastTimestamp };
}

export function buildFeedbackPrompt(entries) {
  const formatted = entries
    .map((entry, idx) => {
      const ctx = [
        entry.mode || 'unknown',
        entry.theme || 'unknown',
        entry.viewport || 'unknown',
        entry.platform || 'unknown',
      ].join(' | ');
      let trail = '';
      if (Array.isArray(entry.breadcrumbs) && entry.breadcrumbs.length > 0) {
        const clean = entry.breadcrumbs.filter((b) => b && typeof b.type === 'string');
        const errs = clean.filter((b) => b.cat === 'error' || b.cat === 'network').slice(-3);
        const recent = clean.slice(-8);
        const fmt = (b) => `${b.cat}:${b.type}${b.detail ? `(${String(b.detail).replace(/\s+/g, ' ').slice(0, 60)})` : ''}`;
        const parts = [];
        if (errs.length > 0) parts.push(`errors=[${errs.map(fmt).join(', ')}]`);
        if (recent.length > 0) parts.push(`recent=[${recent.map(fmt).join(' -> ')}]`);
        if (parts.length > 0) trail = ` {${parts.join('; ')}}`;
      }
      return `${idx + 1}. [${entry.timestamp || 'n/a'} | ${ctx}] ${entry.message.replace(/\s+/g, ' ').trim()}${trail}`;
    })
    .join('\n');

  return [
    'Summarize the following player feedback submissions for MineDuel (a competitive Minesweeper web/mobile app).',
    'Group similar reports together and write concise, scannable English bullet points.',
    'If a bug or idea was reported multiple times, note the report count in parentheses, e.g. "(3 reports)".',
    'Do NOT invent items not present in the submissions. Respond using strictly these two markdown sections:',
    '### Bugs & Issues',
    '### Feature Ideas & UX',
    'If a section has no matching items, write "- None reported."',
    '',
    'Submissions:',
    formatted,
  ].join('\n');
}

async function atomicWriteText(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, content, 'utf8');
  await fs.rename(tmp, filePath);
}

export async function runSummarizeFeedback(options = {}) {
  const dataDir = path.resolve(options.dataDir ?? process.env.DATA_DIR ?? 'data');
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? '';
  const model = options.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowDate = options.nowDate ?? new Date();

  const feedbackPath = path.join(dataDir, 'feedback.jsonl');
  const archivePath = path.join(dataDir, 'feedback-archive.jsonl');
  const cursorPath = path.join(dataDir, '.feedback-cursor');
  const summaryPath = path.join(dataDir, 'feedback-summary.md');

  const { entries, processedLines, totalLines, lastTimestamp } = await readUnprocessedFeedback(
    feedbackPath,
    cursorPath,
  );
  if (entries.length === 0) {
    return { skipped: true, count: 0, summaryPath, archivePath };
  }

  if (!apiKey.trim()) {
    throw new Error('GEMINI_API_KEY is required when new feedback entries are present.');
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey.trim(),
    },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [{ text: buildFeedbackPrompt(entries) }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini API request failed (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = await response.json();
  const summaryText =
    data?.candidates?.[0]?.content?.parts
      ?.map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim() ?? '';

  if (!summaryText) {
    throw new Error('Gemini API returned an empty summary.');
  }

  const dateStr = nowDate.toISOString().slice(0, 10);
  const heading = `## ${dateStr} (${entries.length} new ${entries.length === 1 ? 'entry' : 'entries'})`;
  let existing = '';
  try {
    existing = await fs.readFile(summaryPath, 'utf8');
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }

  const headerPrefix = existing.trim().length === 0 ? '# Feedback Summary\n\n' : `${existing.trimEnd()}\n\n`;
  await atomicWriteText(summaryPath, `${headerPrefix}${heading}\n\n${summaryText}\n`);

  // Strictly after feedback-summary.md succeeds: archive processed lines, clear them from feedback.jsonl, and reset cursor.
  await fs.mkdir(dataDir, { recursive: true });
  await fs.appendFile(archivePath, `${processedLines.join('\n')}\n`, 'utf8');

  let currentLines = [];
  try {
    const currentRaw = await fs.readFile(feedbackPath, 'utf8');
    currentLines = currentRaw.split(/\r?\n/).filter((line) => line.trim().length > 0);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
  const trailingLines = currentLines.slice(totalLines);
  await atomicWriteText(
    feedbackPath,
    trailingLines.length > 0 ? `${trailingLines.join('\n')}\n` : '',
  );

  await atomicWriteText(
    cursorPath,
    JSON.stringify({ lastLine: 0, lastTimestamp }, null, 2) + '\n',
  );

  return { skipped: false, count: entries.length, summaryPath, archivePath, cursorPath };
}

async function main() {
  await loadEnvFile();
  const result = await runSummarizeFeedback();
  if (result.skipped) {
    console.log('No new feedback to summarize.');
  } else {
    console.log(`[feedback] Summarized and archived ${result.count} entries into ${result.summaryPath}.`);
  }
}

const isMain =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  main().catch((err) => {
    console.error('[feedback]', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
