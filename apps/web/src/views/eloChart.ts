import type { EloHistoryPoint, GameMode } from '@minesweeper/protocol';
import { escapeHtml } from './format';

function formatShortDate(tsMs: number): string {
  const d = new Date(tsMs);
  const mon = d.toLocaleString('en-US', { month: 'short' });
  return `${mon} ${d.getDate()}`;
}

/**
 * Pure, flat SVG line chart renderer for Ranked Elo history.
 * Strictly zero gradients, zero glows, zero drop shadows.
 */
export function renderEloHistoryChart(
  points: readonly EloHistoryPoint[],
  mode: GameMode,
): string {
  const modeTitle = mode === 'no_guess' ? 'No-Guess' : 'Classic (50/50)';
  if (points.length === 0) {
    return `<div class="elo-chart-empty muted mono">No Ranked ${modeTitle} Elo history yet.</div>`;
  }

  const width = 600;
  const height = 168;
  const padLeft = 46;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const values = points.map((p) => p.elo);
  let minVal = Math.min(...values);
  let maxVal = Math.max(...values);
  if (minVal === maxVal) {
    minVal -= 25;
    maxVal += 25;
  } else {
    const pad = Math.max(8, Math.round((maxVal - minVal) * 0.14));
    minVal -= pad;
    maxVal += pad;
  }
  const span = Math.max(1, maxVal - minVal);

  const xFor = (idx: number): number =>
    points.length === 1 ? padLeft + plotW / 2 : padLeft + (idx / (points.length - 1)) * plotW;
  const yFor = (elo: number): number => padTop + ((maxVal - elo) / span) * plotH;

  const gridTicks = [minVal, Math.round((minVal + maxVal) / 2), maxVal];
  const gridSvg = gridTicks
    .map((tick) => {
      const y = yFor(tick).toFixed(1);
      return `
        <line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" stroke="rgba(255,255,255,0.08)" stroke-width="1" />
        <text x="${padLeft - 8}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end" fill="#8c8a85" font-size="10.5" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${tick}</text>
      `;
    })
    .join('');

  const polylinePoints = points
    .map((p, idx) => `${xFor(idx).toFixed(1)},${yFor(p.elo).toFixed(1)}`)
    .join(' ');

  const markersSvg = points
    .map((p, idx) => {
      const cx = xFor(idx).toFixed(1);
      const cy = yFor(p.elo).toFixed(1);
      const sign = p.delta >= 0 ? '+' : '';
      const dateStr = formatShortDate(p.timestampMs);
      return `<circle class="elo-chart-dot" cx="${cx}" cy="${cy}" r="3.2" tabindex="0" data-elo-idx="${idx}" data-elo-val="${p.elo}" data-elo-delta="${sign}${p.delta}" data-elo-date="${escapeHtml(dateStr)}" aria-label="${p.elo} Elo (${sign}${p.delta}) on ${escapeHtml(dateStr)}" />`;
    })
    .join('');

  const firstLabel = formatShortDate(points[0]!.timestampMs);
  const lastLabel = formatShortDate(points[points.length - 1]!.timestampMs);
  const xLabelsSvg =
    points.length === 1
      ? `<text x="${(padLeft + plotW / 2).toFixed(1)}" y="${height - 7}" text-anchor="middle" fill="#8c8a85" font-size="10" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeHtml(firstLabel)}</text>`
      : `
        <text x="${padLeft}" y="${height - 7}" text-anchor="start" fill="#8c8a85" font-size="10" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeHtml(firstLabel)}</text>
        <text x="${width - padRight}" y="${height - 7}" text-anchor="end" fill="#8c8a85" font-size="10" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${escapeHtml(lastLabel)}</text>
      `;

  return `
    <div class="elo-chart-wrap" id="elo-chart-wrap">
      <svg class="elo-chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Ranked ${modeTitle} Elo history chart">
        ${gridSvg}
        ${points.length > 1 ? `<polyline points="${polylinePoints}" fill="none" stroke="#81b64c" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />` : ''}
        ${markersSvg}
        ${xLabelsSvg}
      </svg>
      <div class="elo-chart-tooltip mono is-hidden" id="elo-chart-tooltip" role="status" aria-live="polite"></div>
    </div>
  `;
}
