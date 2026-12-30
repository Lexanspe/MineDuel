import {
  CUSTOM_BOARD_LIMITS,
  type DailyAttemptRecord,
  type EloHistoryPoint,
  type GameMode,
  type MatchProgressDisplay,
  type MatchSummaryRecord,
  type SoloPresetId,
  type SoloRunRecord,
  type StoredDailyPuzzle,
  type StoredReplay,
  type UserProfile,
  type UserSettings,
} from '@minesweeper/protocol';

const VALID_MATCH_PROGRESS_DISPLAYS = new Set<MatchProgressDisplay>(['both', 'opponent', 'self']);
const VALID_GAME_MODES = new Set<GameMode>(['no_guess', 'classic']);
const VALID_SOLO_PRESETS = new Set<SoloPresetId>(['beginner', 'intermediate', 'expert', 'custom']);
const MAX_STORED_CUSTOM_MINES = CUSTOM_BOARD_LIMITS.maxWidth * CUSTOM_BOARD_LIMITS.maxHeight;

export const DEFAULT_USER_SETTINGS: UserSettings = Object.freeze({
  soundPreset: 'mat_tok',
  soundVolume: 0.5,
  enableAnimations: true,
  leftClickChord: true,
  matchProgressDisplay: 'both',
  dangerAlertEnabled: true,
  isProfilePublic: true,
  dailyDefaultPublic: true,
});

export function resolveUserSettings(user: StoredUser): UserSettings {
  const s = user.settings;
  return {
    soundPreset: s?.soundPreset ?? DEFAULT_USER_SETTINGS.soundPreset,
    soundVolume:
      typeof s?.soundVolume === 'number' && Number.isFinite(s.soundVolume)
        ? Math.max(0, Math.min(1, s.soundVolume))
        : DEFAULT_USER_SETTINGS.soundVolume,
    enableAnimations:
      typeof s?.enableAnimations === 'boolean'
        ? s.enableAnimations
        : DEFAULT_USER_SETTINGS.enableAnimations,
    leftClickChord:
      typeof s?.leftClickChord === 'boolean'
        ? s.leftClickChord
        : DEFAULT_USER_SETTINGS.leftClickChord,
    matchProgressDisplay:
      typeof s?.matchProgressDisplay === 'string' &&
      VALID_MATCH_PROGRESS_DISPLAYS.has(s.matchProgressDisplay)
        ? s.matchProgressDisplay
        : DEFAULT_USER_SETTINGS.matchProgressDisplay,
    dangerAlertEnabled:
      typeof s?.dangerAlertEnabled === 'boolean'
        ? s.dangerAlertEnabled
        : DEFAULT_USER_SETTINGS.dangerAlertEnabled,
    isProfilePublic: user.isProfilePublic !== false,
    dailyDefaultPublic:
      typeof s?.dailyDefaultPublic === 'boolean'
        ? s.dailyDefaultPublic
        : DEFAULT_USER_SETTINGS.dailyDefaultPublic,
    ...(typeof s?.lastLobbyMode === 'string' && VALID_GAME_MODES.has(s.lastLobbyMode)
      ? { lastLobbyMode: s.lastLobbyMode }
      : {}),
    ...(typeof s?.lastLobbyRanked === 'boolean' || s?.lastLobbyRanked === null
      ? { lastLobbyRanked: s.lastLobbyRanked }
      : {}),
    ...(typeof s?.lastSoloMode === 'string' && VALID_GAME_MODES.has(s.lastSoloMode)
      ? { lastSoloMode: s.lastSoloMode }
      : {}),
    ...(typeof s?.lastSoloPreset === 'string' && VALID_SOLO_PRESETS.has(s.lastSoloPreset)
      ? { lastSoloPreset: s.lastSoloPreset }
      : {}),
    ...(typeof s?.lastSoloCustomWidth === 'number' &&
    Number.isInteger(s.lastSoloCustomWidth) &&
    s.lastSoloCustomWidth >= CUSTOM_BOARD_LIMITS.minWidth &&
    s.lastSoloCustomWidth <= CUSTOM_BOARD_LIMITS.maxWidth
      ? { lastSoloCustomWidth: s.lastSoloCustomWidth }
      : {}),
    ...(typeof s?.lastSoloCustomHeight === 'number' &&
    Number.isInteger(s.lastSoloCustomHeight) &&
    s.lastSoloCustomHeight >= CUSTOM_BOARD_LIMITS.minHeight &&
    s.lastSoloCustomHeight <= CUSTOM_BOARD_LIMITS.maxHeight
      ? { lastSoloCustomHeight: s.lastSoloCustomHeight }
      : {}),
    ...(typeof s?.lastSoloCustomMines === 'number' &&
    Number.isInteger(s.lastSoloCustomMines) &&
    s.lastSoloCustomMines >= CUSTOM_BOARD_LIMITS.minMines &&
    s.lastSoloCustomMines <= MAX_STORED_CUSTOM_MINES
      ? { lastSoloCustomMines: s.lastSoloCustomMines }
      : {}),
  };
}

export interface StoredModeStats {
  readonly matchesPlayed: number;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  readonly bestClearTimeMs: number | null;
  readonly totalClearTimeMs: number;
  readonly clearCount: number;
  readonly totalMistakes: number;
  readonly totalPenaltyMs: number;
  readonly roundsPlayed: number;
  readonly peakElo?: number;
}

export interface StoredDailyStreaks {
  readonly boardCurrent: number;
  readonly boardMax: number;
  readonly lastBoardSolvedDate: string | null;
  readonly loginCurrent: number;
  readonly loginMax: number;
  readonly lastLoginDate: string | null;
  readonly bestDailyTimeMs: number | null;
  readonly totalDailySolved: number;
}

export interface StoredUser extends UserProfile {
  readonly noGuessElo: number;
  readonly classicElo: number;
  readonly noGuessWins: number;
  readonly noGuessLosses: number;
  readonly noGuessDraws: number;
  readonly classicWins: number;
  readonly classicLosses: number;
  readonly classicDraws: number;
  readonly isProfilePublic?: boolean;
  readonly settings?: UserSettings;
  readonly dailyStreaks?: StoredDailyStreaks;
  readonly rankedStats?: {
    readonly no_guess: StoredModeStats;
    readonly classic: StoredModeStats;
  };
  readonly unrankedStats?: {
    readonly no_guess: StoredModeStats;
    readonly classic: StoredModeStats;
  };
  readonly eloHistory?: {
    readonly no_guess: readonly EloHistoryPoint[];
    readonly classic: readonly EloHistoryPoint[];
  };
  readonly passwordHash: string | null;
  readonly passwordSalt: string | null;
}

export function createEmptyModeStats(initialPeakElo?: number): StoredModeStats {
  return {
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    bestClearTimeMs: null,
    totalClearTimeMs: 0,
    clearCount: 0,
    totalMistakes: 0,
    totalPenaltyMs: 0,
    roundsPlayed: 0,
    ...(initialPeakElo !== undefined ? { peakElo: initialPeakElo } : {}),
  };
}

export interface StoredSession {
  readonly token: string;
  readonly userId: string;
  readonly createdAtMs: number;
}

export type AnomalyType = 'HIGH_CLICK_RATE' | 'ULTRA_LOW_CLICK_INTERVAL' | 'HIGH_3BV_PER_SEC' | 'RATE_LIMITED';

export interface AnomalyLogEntry {
  readonly id: string;
  readonly type: AnomalyType;
  readonly userId: string;
  readonly username: string;
  readonly matchId?: string;
  readonly roundNumber?: number;
  readonly value: number;
  readonly threshold: number;
  readonly detail: string;
  readonly timestampMs: number;
}

export type FeedbackBreadcrumbCategory = 'nav' | 'modal' | 'action' | 'game' | 'error' | 'network';

export interface FeedbackBreadcrumb {
  readonly ts: number;
  readonly cat: FeedbackBreadcrumbCategory;
  readonly type: string;
  readonly detail?: string;
}

export interface FeedbackEntry {
  readonly id: string;
  readonly timestamp: string;
  readonly message: string;
  readonly theme: string;
  readonly mode: string;
  readonly viewport: string;
  readonly platform: string;
  readonly userId?: string;
  readonly username?: string;
  readonly breadcrumbs?: readonly FeedbackBreadcrumb[];
}

export interface StorageRepository {
  getUserById(userId: string): Promise<StoredUser | null>;
  getUserByUsername(username: string): Promise<StoredUser | null>;
  saveUser(user: StoredUser): Promise<void>;
  listUsers(): Promise<StoredUser[]>;

  saveSession(session: StoredSession): Promise<void>;
  getSession(token: string): Promise<StoredSession | null>;
  deleteSession(token: string): Promise<void>;

  saveMatch(match: MatchSummaryRecord): Promise<void>;
  listRecentMatches(limit: number, userId?: string): Promise<MatchSummaryRecord[]>;

  saveReplay(replay: StoredReplay): Promise<void>;
  getReplay(replayId: string): Promise<StoredReplay | null>;
  updateReplayPublic(replayId: string, isPublic: boolean): Promise<boolean>;

  getDailyAttempts(date: string): Promise<DailyAttemptRecord[]>;
  getDailyAttempt(date: string, userId: string): Promise<DailyAttemptRecord | null>;
  saveDailyAttempt(record: DailyAttemptRecord): Promise<void>;
  deleteDailyAttemptsForDate(date: string): Promise<void>;
  updateDailyAttemptReplayPublic(
    date: string,
    userId: string,
    isPublic: boolean,
  ): Promise<DailyAttemptRecord | null>;
  listUserDailyAttempts(userId: string): Promise<DailyAttemptRecord[]>;
  setAllUserDailyVisibility(
    userId: string,
    isPublic: boolean,
  ): Promise<{ updatedDays: number; updatedReplays: number }>;

  getDailyPuzzle(date: string): Promise<StoredDailyPuzzle | null>;
  saveDailyPuzzle(puzzle: StoredDailyPuzzle): Promise<void>;
  resetLegacyDailyData(minDate: string, epochVersion: number): Promise<void>;

  appendAnomaly(entry: AnomalyLogEntry): Promise<void>;
  listAnomalies(limit: number): Promise<AnomalyLogEntry[]>;

  appendFeedback(entry: FeedbackEntry): Promise<void>;

  saveSoloRun(userId: string, run: SoloRunRecord): Promise<void>;
  listSoloRuns(userId: string): Promise<SoloRunRecord[]>;
  deleteSoloRun(userId: string, runId: string): Promise<boolean>;
}

function resolveModeBestTimeMs(user: StoredUser, mode: GameMode): number | null {
  const rankedBest = user.rankedStats?.[mode]?.bestClearTimeMs ?? null;
  const unrankedBest = user.unrankedStats?.[mode]?.bestClearTimeMs ?? null;
  if (rankedBest !== null && unrankedBest !== null) {
    return Math.min(rankedBest, unrankedBest);
  }
  return rankedBest ?? unrankedBest;
}

export function toPublicUser(user: StoredUser): UserProfile {
  const dailyDefaultPublic = user.settings?.dailyDefaultPublic !== false;
  if (user.isGuest) {
    return {
      userId: user.userId,
      username: user.username,
      isGuest: true,
      dailyDefaultPublic,
      createdAtMs: user.createdAtMs,
    };
  }
  return {
    userId: user.userId,
    username: user.username,
    isGuest: false,
    noGuessElo: user.noGuessElo,
    classicElo: user.classicElo,
    noGuessWins: user.noGuessWins,
    noGuessLosses: user.noGuessLosses,
    noGuessDraws: user.noGuessDraws,
    classicWins: user.classicWins,
    classicLosses: user.classicLosses,
    classicDraws: user.classicDraws,
    isProfilePublic: user.isProfilePublic !== false,
    dailyDefaultPublic,
    noGuessBestTimeMs: resolveModeBestTimeMs(user, 'no_guess'),
    classicBestTimeMs: resolveModeBestTimeMs(user, 'classic'),
    createdAtMs: user.createdAtMs,
  };
}
