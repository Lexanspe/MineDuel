import type { BoardConfig, GameMode, TournamentMatchMeta } from '@minesweeper/protocol';
import { escapeHtml, formatTimeMs } from './format';

export interface UnifiedMatchRow {
  readonly outcome: 'WIN' | 'LOSS' | 'DRAW';
  readonly selfScore: number;
  readonly opponentScore: number;
  readonly opponentUsername: string;
  readonly opponentIsGuest: boolean;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly bestOf: number;
  readonly boardConfig: BoardConfig;
  readonly clearTimeMs: number | null;
  readonly eloDelta: number | null;
  readonly replayIds: readonly string[];
  readonly tournament?: TournamentMatchMeta;
}

function outcomeLabel(outcome: UnifiedMatchRow['outcome']): string {
  if (outcome === 'WIN') return 'Win';
  if (outcome === 'LOSS') return 'Loss';
  return 'Draw';
}

function outcomeClass(outcome: UnifiedMatchRow['outcome']): string {
  if (outcome === 'WIN') return 'is-win';
  if (outcome === 'LOSS') return 'is-loss';
  return 'is-draw';
}

function formatSeriesTag(bestOf: number): string {
  return bestOf > 1 ? `BO${bestOf}` : '';
}

function renderOpponentHtml(row: UnifiedMatchRow): string {
  if (row.opponentIsGuest) {
    return `<span class="mh-opponent-name">${escapeHtml(row.opponentUsername)}</span>`;
  }
  return `<button type="button" class="player-link mh-opponent-name" data-profile-username="${escapeHtml(row.opponentUsername)}">${escapeHtml(row.opponentUsername)}</button>`;
}

function renderTournamentTag(row: UnifiedMatchRow): string {
  if (!row.tournament) return '';
  return `<span class="mh-tournament-tag">${escapeHtml(row.tournament.tournamentName)} · ${escapeHtml(row.tournament.roundLabel)}</span>`;
}

function renderEloDelta(row: UnifiedMatchRow): string {
  if (!row.isRanked || row.eloDelta === null) {
    return `<span class="mono muted">—</span>`;
  }
  const cls =
    row.eloDelta > 0 ? 'profile-delta-pos' : row.eloDelta < 0 ? 'profile-delta-neg' : 'muted';
  return `<span class="mono ${cls}">${row.eloDelta >= 0 ? '+' : ''}${row.eloDelta}</span>`;
}

function renderReplayAction(row: UnifiedMatchRow): string {
  const ids = row.replayIds.filter(Boolean);
  if (!ids[0]) {
    return `<span class="muted mono" style="font-size:11px">—</span>`;
  }
  const label = ids.length > 1 ? `Replays (${ids.length})` : 'Replay';
  return `<button type="button" class="btn btn-sm mh-replay-btn" data-replay-id="${escapeHtml(ids[0])}" data-replay-ids="${escapeHtml(ids.join(','))}">${label}</button>`;
}

function formatMetaLabel(row: UnifiedMatchRow): string {
  const parts = [
    row.mode === 'no_guess' ? 'No-Guess' : 'Classic',
    row.tournament ? 'Tournament' : row.isRanked ? 'Ranked' : 'Unranked',
  ];
  const series = formatSeriesTag(row.bestOf);
  if (series) parts.push(series);
  return parts.join(' · ');
}

function formatClearTime(ms: number | null): string {
  return ms === null ? '—' : formatTimeMs(ms, 2);
}

/**
 * Shared responsive match history component used by both Profile -> Match History
 * and the top-level History tab (desktop table >= 768px, 2-line cards < 768px).
 */
export function renderMatchHistoryList(
  rows: readonly UnifiedMatchRow[],
  options?: { showEloColumn?: boolean },
): string {
  const showElo = Boolean(options?.showEloColumn);

  const desktopRows = rows
    .map((row) => {
      const cls = outcomeClass(row.outcome);
      const label = outcomeLabel(row.outcome);
      const boardTime = `${row.boardConfig.width}×${row.boardConfig.height} · ${formatClearTime(row.clearTimeMs)}`;
      const tournamentTag = renderTournamentTag(row);
      return `
        <tr>
          <td>
            <span class="history-outcome ${cls}">${label}</span>
            <span class="history-score mono muted">${row.selfScore}:${row.opponentScore}</span>
          </td>
          <td><div class="mh-opponent-cell">${renderOpponentHtml(row)}${tournamentTag}</div></td>
          <td class="muted mh-cell-meta">${escapeHtml(formatMetaLabel(row))}</td>
          <td class="mono muted mh-cell-board">${escapeHtml(boardTime)}</td>
          ${showElo ? `<td style="text-align:right">${renderEloDelta(row)}</td>` : ''}
          <td style="text-align:right">${renderReplayAction(row)}</td>
        </tr>
      `;
    })
    .join('');

  const mobileRows = rows
    .map((row) => {
      const cls = outcomeClass(row.outcome);
      const label = outcomeLabel(row.outcome);
      const eloBadge =
        row.isRanked && row.eloDelta !== null ? renderEloDelta(row) : '';
      const timePart = row.clearTimeMs !== null ? ` · ${formatClearTime(row.clearTimeMs)}` : ' · —';
      const metaLine = `${formatMetaLabel(row)} · ${row.boardConfig.width}×${row.boardConfig.height}${timePart}`;
      const tournamentTag = renderTournamentTag(row);
      return `
        <div class="match-history-item">
          <div class="mh-row-top">
            <div class="mh-row-primary">
              <span class="history-outcome ${cls}">${label}</span>
              <span class="history-score mono muted">${row.selfScore}:${row.opponentScore}</span>
              <span class="mh-vs muted">vs</span>
              ${renderOpponentHtml(row)}
            </div>
            ${eloBadge ? `<div class="mh-row-elo">${eloBadge}</div>` : ''}
          </div>
          ${tournamentTag ? `<div class="mh-row-tournament">${tournamentTag}</div>` : ''}
          <div class="mh-row-bottom">
            <span class="mh-row-meta muted">${escapeHtml(metaLine)}</span>
            <div class="mh-row-action">${renderReplayAction(row)}</div>
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="match-history-desktop">
      <div class="table-scroll">
        <table class="table calm-table">
          <thead>
            <tr>
              <th>Result</th>
              <th>Opponent</th>
              <th>Mode</th>
              <th>Board / Time</th>
              ${showElo ? '<th style="text-align:right">Elo</th>' : ''}
              <th style="text-align:right">Replay</th>
            </tr>
          </thead>
          <tbody>${desktopRows}</tbody>
        </table>
      </div>
    </div>
    <div class="match-history-mobile">
      ${mobileRows}
    </div>
  `;
}
