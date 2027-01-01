import {
  C2S_EVENTS,
  PROTOCOL_VERSION,
  S2C_EVENTS,
  type ActiveRoomSummary,
  type ActiveTournamentSummary,
  type AuthResponse,
  type BoardConfig,
  type C2SEventName,
  type C2SPayloadMap,
  type ClassicChaseInfo,
  type ClickCounts,
  type DailyActivityResponse,
  type DailyBulkVisibilityResponse,
  type DailyDefaultVisibilityResponse,
  type DailyHistoryResponse,
  type DailyOverviewResponse,
  type DailyShareResponse,
  type DailyStartResponse,
  type DailySubmitRequest,
  type DailySubmitResponse,
  type DailyVisibilityResponse,
  type GameMode,
  type LeaderboardResponse,
  type MatchEndedPayload,
  type MatchHistoryModeFilter,
  type MatchHistoryQueueFilter,
  type MatchPhase,
  type MatchPlayerInfo,
  type OpponentProgress,
  type PlayerRoundStatus,
  type Point,
  type ProfileMatchesResponse,
  type ProfileResponse,
  type ProfileStatsScope,
  type ProfileVisibilityResponse,
  type PublicCellState,
  type RecentMatchesResponse,
  type RoomSnapshot,
  type RoundEndedPayload,
  type S2CMessage,
  type SeriesLength,
  type SeriesScores,
  type SoloRunRecord,
  type SoloRunsResponse,
  type StoredReplay,
  type TournamentConfig,
  type TournamentDetailResponse,
  type TournamentMatchMeta,
  type TournamentSize,
  type TournamentSnapshot,
  type TournamentsListResponse,
  type UserProfile,
  type UserSettings,
  type UserSettingsResponse,
} from '@minesweeper/protocol';
import type { ClientSocket, KeyValueStorage, SocketFactory } from './transport';

export interface ActiveMatchView {
  matchId: string;
  roundNumber: number;
  bestOf: SeriesLength;
  mode: GameMode;
  isRanked: boolean;
  roomCode: string | null;
  tournament?: TournamentMatchMeta;
  boardConfig: BoardConfig;
  startCell: Point;
  phase: MatchPhase;
  countdownStartMs: number;
  playStartMs: number;
  scores: SeriesScores;
  players: readonly MatchPlayerInfo[];
  noGuessFallback: boolean;
  /** Flat row-major array of length width * height */
  cells: PublicCellState[];
  /** Adjacent number (0..8) for revealed cells, -1 otherwise */
  values: Int8Array;
  revealedSafeCount: number;
  totalSafeCells: number;
  flagCount: number;
  remainingMinesEstimate: number;
  mistakeCount: number;
  penaltyMs: number;
  lockoutEndsAtMs?: number | null;
  status: PlayerRoundStatus;
  finishedAtMs: number | null;
  finalTimeMs: number | null;
  clicks: ClickCounts;
  opponent: OpponentProgress | null;
  chase: ClassicChaseInfo | null;
  lastRoundEnded: RoundEndedPayload | null;
  matchEnded: MatchEndedPayload | null;
  intermissionReadyUserIds?: readonly string[];
  nextRoundStartsAtMs?: number | null;
}

export type ConnectionStatus = 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'RECONNECTING';

export interface PendingMatchFoundView {
  readonly matchId: string;
  readonly bestOf: SeriesLength;
  readonly joinAtMs: number;
  readonly receivedAtServerMs: number;
}

export interface ClientSnapshot {
  connectionStatus: ConnectionStatus;
  user: UserProfile | null;
  token: string | null;
  queueMode: GameMode | null;
  queueRanked: boolean | null;
  queueJoinedAtMs: number | null;
  queueSize: number;
  queueEstimatedWaitMs: number | null;
  room: RoomSnapshot | null;
  activeRoom?: ActiveRoomSummary | null;
  roomNotice?: { message: string; atMs: number } | null;
  tournament?: TournamentSnapshot | null;
  activeTournament?: ActiveTournamentSummary | null;
  tournamentNotice?: { message: string; atMs: number } | null;
  match: ActiveMatchView | null;
  pendingMatchFound?: PendingMatchFoundView | null;
  lastError: { code: string; message: string; atMs: number } | null;
  serverClockOffsetMs: number;
  onlineCount: number | null;
}

export interface GameClientOptions {
  apiBaseUrl: string;
  wsBaseUrl: string;
  socketFactory: SocketFactory;
  storage: KeyValueStorage;
  fetchImpl?: typeof fetch;
  storageKeyPrefix?: string;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  stableConnectionMs?: number;
}

interface PendingOptimisticFlag {
  seq: number;
  x: number;
  y: number;
  idx: number;
  flagged: boolean;
}

const DEFAULT_CLICKS: ClickCounts = { left: 0, right: 0, chord: 0, wasted: 0 };

export class GameClient {
  private readonly apiBaseUrl: string;
  private readonly wsBaseUrl: string;
  private readonly socketFactory: SocketFactory;
  private readonly storage: KeyValueStorage;
  private readonly fetchImpl: typeof fetch;
  private readonly tokenKey: string;
  private readonly cachedUserKey: string;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;
  private readonly stableConnectionMs: number;

  private socket: ClientSocket | null = null;
  private socketGeneration = 0;
  private allowAnonymousSocket = false;
  private socketIsAnonymous = false;
  private listeners = new Set<(snap: ClientSnapshot) => void>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempts = 0;
  private manualDisconnect = false;
  private nextSeq = 1;
  private pendingFlags = new Map<number, PendingOptimisticFlag>();
  private readonly recentlyEndedMatchIds = new Set<string>();
  private pendingMatchTournament: TournamentMatchMeta | null = null;
  private lastWsCloseInfo: { code: number; reason: string; wasClean: boolean } | null = null;

  private state: ClientSnapshot = {
    connectionStatus: 'DISCONNECTED',
    user: null,
    token: null,
    queueMode: null,
    queueRanked: null,
    queueJoinedAtMs: null,
    queueSize: 0,
    queueEstimatedWaitMs: null,
    room: null,
    activeRoom: null,
    roomNotice: null,
    tournament: null,
    activeTournament: null,
    tournamentNotice: null,
    match: null,
    pendingMatchFound: null,
    lastError: null,
    serverClockOffsetMs: 0,
    onlineCount: null,
  };

  constructor(options: GameClientOptions) {
    this.apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, '');
    this.wsBaseUrl = options.wsBaseUrl.replace(/\/+$/, '');
    this.socketFactory = options.socketFactory;
    this.storage = options.storage;
    this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
    const prefix = options.storageKeyPrefix ?? 'ms_comp';
    this.tokenKey = `${prefix}_token`;
    this.cachedUserKey = `${prefix}_user`;
    this.reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? 400;
    this.reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? 8000;
    this.stableConnectionMs = options.stableConnectionMs ?? 3000;
  }

  getSnapshot(): ClientSnapshot {
    return this.state;
  }

  getLastWsCloseInfo(): { code: number; reason: string; wasClean: boolean } | null {
    return this.lastWsCloseInfo;
  }

  subscribe(listener: (snap: ClientSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private setError(code: string, message: string): void {
    this.state = { ...this.state, lastError: { code, message, atMs: Date.now() } };
    this.emit();
  }

  clearError(): void {
    if (!this.state.lastError) return;
    this.state = { ...this.state, lastError: null };
    this.emit();
  }

  getServerNowMs(): number {
    return Date.now() + this.state.serverClockOffsetMs;
  }

  getSelfElapsedMs(): number {
    const m = this.state.match;
    if (!m) return 0;
    if (m.phase === 'COUNTDOWN') return 0;
    if (m.finishedAtMs !== null) return m.finishedAtMs;
    if (m.phase === 'ENDED' || m.phase === 'INTERMISSION') {
      return m.lastRoundEnded?.stats.find((s) => s.userId === this.state.user?.userId)?.elapsedMs ?? 0;
    }
    return Math.max(0, this.getServerNowMs() - m.playStartMs);
  }

  isSelfLockedOut(nowServerMs = this.getServerNowMs()): boolean {
    const m = this.state.match;
    if (!m || m.phase !== 'ACTIVE' || m.status !== 'PLAYING') return false;
    return typeof m.lockoutEndsAtMs === 'number' && nowServerMs < m.lockoutEndsAtMs;
  }

  // ---- Auth HTTP Helpers ----

  private saveCachedUser(user: UserProfile): void {
    try {
      this.storage.setItem(this.cachedUserKey, JSON.stringify(user));
    } catch {
      // ignore storage errors
    }
  }

  private loadCachedUser(): UserProfile | null {
    try {
      const raw = this.storage.getItem(this.cachedUserKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<UserProfile> | null;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.userId !== 'string' ||
        typeof parsed.username !== 'string' ||
        typeof parsed.isGuest !== 'boolean'
      ) {
        return null;
      }
      return parsed as UserProfile;
    } catch {
      return null;
    }
  }

  private clearStoredAuth(): void {
    this.storage.removeItem(this.tokenKey);
    this.storage.removeItem(this.cachedUserKey);
  }

  hydrateCachedSession(): boolean {
    if (this.state.token && this.state.user) return true;
    const token = this.storage.getItem(this.tokenKey);
    const cachedUser = this.loadCachedUser();
    if (!token || !cachedUser) return false;
    this.state = { ...this.state, token, user: cachedUser };
    this.emit();
    return true;
  }

  async restoreSession(): Promise<boolean> {
    const token = this.storage.getItem(this.tokenKey);
    if (!token) {
      this.storage.removeItem(this.cachedUserKey);
      return false;
    }
    if (!this.state.user) {
      const cachedUser = this.loadCachedUser();
      if (cachedUser) {
        this.state = { ...this.state, token, user: cachedUser };
        this.emit();
      }
    }
    try {
      const res = await this.fetchImpl(`${this.apiBaseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        this.clearStoredAuth();
        this.state = { ...this.state, token: null, user: null };
        this.emit();
        return false;
      }
      if (!res.ok) {
        return false;
      }
      const data = (await res.json()) as { user: UserProfile };
      this.saveCachedUser(data.user);
      this.state = { ...this.state, token, user: data.user };
      this.emit();
      this.connectSocket();
      return true;
    } catch {
      return false;
    }
  }

  async loginAsGuest(displayName?: string): Promise<UserProfile> {
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(displayName ? { displayName } : {}),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message ?? 'Guest login failed');
    }
    this.applyAuth(data as AuthResponse);
    return (data as AuthResponse).user;
  }

  async register(username: string, password: string): Promise<UserProfile> {
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message ?? 'Registration failed');
    }
    this.applyAuth(data as AuthResponse);
    return (data as AuthResponse).user;
  }

  async login(username: string, password: string): Promise<UserProfile> {
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message ?? 'Login failed');
    }
    this.applyAuth(data as AuthResponse);
    return (data as AuthResponse).user;
  }

  async refreshProfile(): Promise<void> {
    if (!this.state.token) return;
    try {
      const res = await this.fetchImpl(`${this.apiBaseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${this.state.token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { user: UserProfile };
      this.saveCachedUser(data.user);
      this.state = { ...this.state, user: data.user };
      this.emit();
    } catch {
      // ignore transient network errors
    }
  }

  private markMatchEnded(matchId: string): void {
    this.recentlyEndedMatchIds.delete(matchId);
    this.recentlyEndedMatchIds.add(matchId);
    while (this.recentlyEndedMatchIds.size > 20) {
      const oldest = this.recentlyEndedMatchIds.values().next().value;
      if (oldest === undefined) break;
      this.recentlyEndedMatchIds.delete(oldest);
    }
  }

  private isMatchFinishedView(m: ActiveMatchView | null): boolean {
    if (!m) return false;
    return (
      m.phase === 'ENDED' ||
      m.phase === 'INTERMISSION' ||
      m.lastRoundEnded !== null ||
      m.matchEnded !== null ||
      this.recentlyEndedMatchIds.has(m.matchId)
    );
  }

  logout(): void {
    this.clearStoredAuth();
    this.disconnect();
    this.pendingFlags.clear();
    this.recentlyEndedMatchIds.clear();
    this.lastWsCloseInfo = null;
    this.pendingMatchTournament = null;
    this.state = {
      ...this.state,
      token: null,
      user: null,
      queueMode: null,
      queueRanked: null,
      queueJoinedAtMs: null,
      queueSize: 0,
      queueEstimatedWaitMs: null,
      room: null,
      activeRoom: null,
      roomNotice: null,
      tournament: null,
      activeTournament: null,
      tournamentNotice: null,
      match: null,
      connectionStatus: 'DISCONNECTED',
      onlineCount: null,
    };
    this.emit();
  }

  private applyAuth(auth: AuthResponse): void {
    this.storage.setItem(this.tokenKey, auth.token);
    this.saveCachedUser(auth.user);
    this.state = { ...this.state, token: auth.token, user: auth.user, lastError: null };
    this.emit();
    this.connectSocket();
  }

  // ---- REST Data Queries ----

  async fetchLeaderboard(mode: GameMode): Promise<LeaderboardResponse> {
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/leaderboard?mode=${encodeURIComponent(mode)}`);
    if (!res.ok) throw new Error('Failed to load leaderboard');
    return (await res.json()) as LeaderboardResponse;
  }

  async fetchRecentMatches(limit = 20): Promise<RecentMatchesResponse> {
    if (!this.state.token) {
      return { matches: [] };
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/matches/recent?limit=${limit}`, {
      headers: { Authorization: `Bearer ${this.state.token}` },
    });
    if (!res.ok) throw new Error('Failed to load recent matches');
    return (await res.json()) as RecentMatchesResponse;
  }

  async fetchTournaments(): Promise<TournamentsListResponse> {
    const headers: Record<string, string> = {};
    if (this.state.token) {
      headers.Authorization = `Bearer ${this.state.token}`;
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/tournaments`, { headers });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errData.message ?? 'Failed to load tournaments');
    }
    return (await res.json()) as TournamentsListResponse;
  }

  async fetchTournament(codeOrId: string): Promise<TournamentDetailResponse> {
    const headers: Record<string, string> = {};
    if (this.state.token) {
      headers.Authorization = `Bearer ${this.state.token}`;
    }
    const res = await this.fetchImpl(
      `${this.apiBaseUrl}/api/tournaments/${encodeURIComponent(codeOrId.trim())}`,
      { headers },
    );
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errData.message ?? 'Tournament not found');
    }
    return (await res.json()) as TournamentDetailResponse;
  }

  async fetchReplay(replayId: string): Promise<StoredReplay> {
    const headers: Record<string, string> = {};
    if (this.state.token) {
      headers.Authorization = `Bearer ${this.state.token}`;
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/replays/${encodeURIComponent(replayId)}`, {
      headers,
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errData.message ?? 'Replay not found');
    }
    return (await res.json()) as StoredReplay;
  }

  async fetchDaily(date?: string): Promise<DailyOverviewResponse> {
    const headers: Record<string, string> = {};
    if (this.state.token) {
      headers.Authorization = `Bearer ${this.state.token}`;
    }
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/daily${qs}`, { headers });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errData.message ?? 'Failed to load daily challenge');
    }
    return (await res.json()) as DailyOverviewResponse;
  }

  async startDaily(date?: string): Promise<DailyStartResponse> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/daily/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.state.token}`,
      },
      body: JSON.stringify(date ? { date } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { message?: string }).message ?? 'Failed to start daily challenge');
    }
    return data as DailyStartResponse;
  }

  async fetchDailyHistory(): Promise<DailyHistoryResponse> {
    const headers: Record<string, string> = {};
    if (this.state.token) {
      headers.Authorization = `Bearer ${this.state.token}`;
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/daily/history`, { headers });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errData.message ?? 'Failed to load daily archive history');
    }
    return (await res.json()) as DailyHistoryResponse;
  }

  async submitDaily(payload: DailySubmitRequest): Promise<DailySubmitResponse> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/daily/submit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.state.token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { message?: string }).message ?? 'Failed to submit daily attempt');
    }
    return data as DailySubmitResponse;
  }

  async shareDaily(opts?: { date?: string; replayId?: string }): Promise<DailyShareResponse> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/daily/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.state.token}`,
      },
      body: JSON.stringify(opts ?? {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { message?: string }).message ?? 'Failed to share daily replay');
    }
    return data as DailyShareResponse;
  }

  async setDailyVisibility(opts: {
    date?: string;
    replayId?: string;
    isPublic: boolean;
  }): Promise<DailyVisibilityResponse> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/daily/visibility`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.state.token}`,
      },
      body: JSON.stringify(opts),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { message?: string }).message ?? 'Failed to update daily visibility');
    }
    return data as DailyVisibilityResponse;
  }

  async setDailyDefaultVisibility(isPublic: boolean): Promise<DailyDefaultVisibilityResponse> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/daily/visibility/default`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.state.token}`,
      },
      body: JSON.stringify({ isPublic }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        (data as { message?: string }).message ?? 'Failed to update default daily visibility',
      );
    }
    const typed = data as DailyDefaultVisibilityResponse;
    this.saveCachedUser(typed.user);
    this.state = { ...this.state, user: typed.user };
    this.emit();
    return typed;
  }

  async setAllDailyVisibility(isPublic: boolean): Promise<DailyBulkVisibilityResponse> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/daily/visibility/bulk`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.state.token}`,
      },
      body: JSON.stringify({ isPublic }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        (data as { message?: string }).message ?? 'Failed to update all daily plays',
      );
    }
    return data as DailyBulkVisibilityResponse;
  }

  async recordDailyActivity(): Promise<DailyActivityResponse | null> {
    if (!this.state.token) {
      return null;
    }
    try {
      const res = await this.fetchImpl(`${this.apiBaseUrl}/api/daily/activity`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.state.token}`,
        },
        body: JSON.stringify({}),
      });
      if (!res.ok) return null;
      return (await res.json()) as DailyActivityResponse;
    } catch {
      return null;
    }
  }

  async fetchProfile(
    usernameOrId: string,
    scope: ProfileStatsScope = 'both',
  ): Promise<ProfileResponse> {
    const headers: Record<string, string> = {};
    if (this.state.token) {
      headers.Authorization = `Bearer ${this.state.token}`;
    }
    const res = await this.fetchImpl(
      `${this.apiBaseUrl}/api/profile/${encodeURIComponent(usernameOrId)}?scope=${encodeURIComponent(scope)}`,
      { headers },
    );
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errData.message ?? 'Profile not found');
    }
    return (await res.json()) as ProfileResponse;
  }

  async fetchProfileMatches(
    usernameOrId: string,
    opts?: {
      queue?: MatchHistoryQueueFilter;
      mode?: MatchHistoryModeFilter;
      limit?: number;
    },
  ): Promise<ProfileMatchesResponse> {
    const params = new URLSearchParams();
    params.set('queue', opts?.queue ?? 'all');
    params.set('mode', opts?.mode === 'no_guess' ? 'no-guess' : (opts?.mode ?? 'all'));
    params.set('limit', String(opts?.limit ?? 50));
    const headers: Record<string, string> = {};
    if (this.state.token) {
      headers.Authorization = `Bearer ${this.state.token}`;
    }
    const res = await this.fetchImpl(
      `${this.apiBaseUrl}/api/profile/${encodeURIComponent(usernameOrId)}/matches?${params.toString()}`,
      { headers },
    );
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errData.message ?? 'Failed to load match history');
    }
    return (await res.json()) as ProfileMatchesResponse;
  }

  async updateProfileVisibility(isProfilePublic: boolean): Promise<ProfileVisibilityResponse> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/profile/visibility`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.state.token}`,
      },
      body: JSON.stringify({ isProfilePublic }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error((data as { message?: string }).message ?? 'Failed to update visibility');
    }
    const typed = data as ProfileVisibilityResponse;
    this.saveCachedUser(typed.user);
    this.state = { ...this.state, user: typed.user };
    this.emit();
    return typed;
  }

  async fetchSettings(): Promise<UserSettingsResponse> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/settings`, {
      headers: { Authorization: `Bearer ${this.state.token}` },
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error((data as { message?: string }).message ?? 'Failed to load settings');
    }
    return data as UserSettingsResponse;
  }

  async updateSettings(
    patch: Partial<UserSettings>,
  ): Promise<{ settings: UserSettings; user?: UserProfile }> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/settings`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.state.token}`,
      },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error((data as { message?: string }).message ?? 'Failed to update settings');
    }
    const typed = data as { settings: UserSettings; user?: UserProfile };
    if (typed.user) {
      this.saveCachedUser(typed.user);
      this.state = { ...this.state, user: typed.user };
      this.emit();
    }
    return typed;
  }

  async fetchSoloRuns(): Promise<SoloRunsResponse> {
    if (!this.state.token) {
      return { runs: [] };
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/solo/runs`, {
      headers: { Authorization: `Bearer ${this.state.token}` },
    });
    if (!res.ok) throw new Error('Failed to load solo runs');
    return (await res.json()) as SoloRunsResponse;
  }

  async saveSoloRun(run: SoloRunRecord): Promise<SoloRunRecord> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/solo/runs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.state.token}`,
      },
      body: JSON.stringify(run),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error((data as { message?: string }).message ?? 'Failed to save solo run');
    }
    return (data as { run: SoloRunRecord }).run;
  }

  async deleteSoloRun(runId: string): Promise<void> {
    if (!this.state.token) {
      throw new Error('Authentication required');
    }
    const res = await this.fetchImpl(`${this.apiBaseUrl}/api/solo/runs/${encodeURIComponent(runId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${this.state.token}` },
    });
    if (!res.ok) throw new Error('Failed to delete solo run');
  }

  // ---- Socket Lifecycle ----

  connectPresence(): void {
    this.allowAnonymousSocket = true;
    if (this.socket || this.reconnectTimer) return;
    this.connectSocket();
  }

  connectSocket(): void {
    const hasToken = Boolean(this.state.token);
    if (!hasToken && !this.allowAnonymousSocket) return;
    this.manualDisconnect = false;
    this.clearReconnectTimer();
    this.clearStableTimer();
    this.stopPingLoop();

    if (hasToken && this.socket?.isOpen && this.socketIsAnonymous) {
      this.socketIsAnonymous = false;
      this.state = {
        ...this.state,
        connectionStatus: this.reconnectAttempts > 0 ? 'RECONNECTING' : 'CONNECTING',
      };
      this.emit();
      this.send(C2S_EVENTS.AUTH_HELLO, {
        token: this.state.token!,
        protocolVersion: PROTOCOL_VERSION,
      });
      this.send(C2S_EVENTS.PING, { clientTimeMs: Date.now() });
      this.startPingLoop();
      return;
    }

    const gen = ++this.socketGeneration;
    const prev = this.socket;
    this.socket = null;
    prev?.close(1000, 'Superseded by new connection');

    this.socketIsAnonymous = !hasToken;
    if (hasToken) {
      this.state = {
        ...this.state,
        connectionStatus: this.reconnectAttempts > 0 ? 'RECONNECTING' : 'CONNECTING',
      };
      this.emit();
    }

    const socket = this.socketFactory(this.wsBaseUrl, {
      onOpen: () => {
        if (gen !== this.socketGeneration) return;
        this.lastWsCloseInfo = null;
        this.socket = socket;
        if (this.state.token) {
          this.socketIsAnonymous = false;
          this.send(C2S_EVENTS.AUTH_HELLO, {
            token: this.state.token,
            protocolVersion: PROTOCOL_VERSION,
          });
        } else {
          this.socketIsAnonymous = true;
          this.scheduleStableReset(gen);
        }
        this.send(C2S_EVENTS.PING, { clientTimeMs: Date.now() });
        this.startPingLoop();
      },
      onMessage: (raw) => {
        if (gen !== this.socketGeneration) return;
        this.handleRawMessage(raw);
      },
      onClose: (code, reason, wasClean) => {
        if (gen !== this.socketGeneration) return;
        this.lastWsCloseInfo = {
          code,
          reason: reason || '',
          wasClean: Boolean(wasClean),
        };
        this.socket = null;
        this.socketIsAnonymous = false;
        this.stopPingLoop();
        this.clearStableTimer();
        if (this.manualDisconnect || (!this.state.token && !this.allowAnonymousSocket)) {
          this.state = { ...this.state, connectionStatus: 'DISCONNECTED', onlineCount: null };
          this.emit();
          return;
        }
        this.scheduleReconnect();
      },
      onError: () => {
        if (gen !== this.socketGeneration) return;
        // Close event drives reconnection.
      },
    });
    if (gen === this.socketGeneration) {
      this.socket = socket;
    }
  }

  disconnect(): void {
    this.manualDisconnect = true;
    this.allowAnonymousSocket = false;
    this.socketIsAnonymous = false;
    this.socketGeneration++;
    this.clearReconnectTimer();
    this.clearStableTimer();
    this.stopPingLoop();
    const prev = this.socket;
    this.socket = null;
    this.lastWsCloseInfo = null;
    prev?.close(1000, 'Client disconnect');
    this.state = { ...this.state, connectionStatus: 'DISCONNECTED', onlineCount: null };
    this.emit();
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const delay = Math.min(
      this.reconnectMaxDelayMs,
      Math.round(this.reconnectBaseDelayMs * Math.pow(1.7, this.reconnectAttempts)),
    );
    this.reconnectAttempts++;
    if (this.state.token) {
      this.state = { ...this.state, connectionStatus: 'RECONNECTING', onlineCount: null };
      this.emit();
    } else if (this.state.onlineCount !== null) {
      this.state = { ...this.state, onlineCount: null };
      this.emit();
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectSocket();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleStableReset(gen: number): void {
    this.clearStableTimer();
    this.stableTimer = setTimeout(() => {
      this.stableTimer = null;
      if (
        gen === this.socketGeneration &&
        (this.state.connectionStatus === 'CONNECTED' || (this.socketIsAnonymous && this.socket?.isOpen))
      ) {
        this.reconnectAttempts = 0;
      }
    }, this.stableConnectionMs);
  }

  private clearStableTimer(): void {
    if (this.stableTimer) {
      clearTimeout(this.stableTimer);
      this.stableTimer = null;
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = setInterval(() => {
      if (this.socket?.isOpen) {
        this.send(C2S_EVENTS.PING, { clientTimeMs: Date.now() });
      }
    }, 5000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private send<E extends C2SEventName>(event: E, payload: C2SPayloadMap[E]): void {
    if (!this.socket?.isOpen) return;
    this.socket.send(JSON.stringify({ event, payload }));
  }

  // ---- High-Level Actions ----

  joinQueue(mode: GameMode, ranked = true): void {
    this.send(C2S_EVENTS.QUEUE_JOIN, { mode, ranked });
  }

  leaveQueue(): void {
    this.send(C2S_EVENTS.QUEUE_LEAVE, {});
  }

  createRoom(config?: { mode?: GameMode; boardConfig?: BoardConfig; bestOf?: SeriesLength }): void {
    this.send(C2S_EVENTS.ROOM_CREATE, config ?? {});
  }

  joinRoom(roomCode: string): void {
    this.send(C2S_EVENTS.ROOM_JOIN, { roomCode: roomCode.trim().toUpperCase() });
  }

  leaveRoom(): void {
    this.send(C2S_EVENTS.ROOM_LEAVE, {});
    this.state = { ...this.state, room: null, activeRoom: null, roomNotice: null };
    this.emit();
  }

  reclaimRoom(roomCode?: string): void {
    if (this.state.roomNotice !== null) {
      this.state = { ...this.state, roomNotice: null };
      this.emit();
    }
    const trimmed = roomCode?.trim().toUpperCase();
    this.send(C2S_EVENTS.ROOM_RECLAIM, trimmed ? { roomCode: trimmed } : {});
  }

  clearRoomNotice(): void {
    if (this.state.roomNotice === null) return;
    this.state = { ...this.state, roomNotice: null };
    this.emit();
  }

  updateRoomConfig(config: { mode?: GameMode; boardConfig?: BoardConfig; bestOf?: SeriesLength }): void {
    this.send(C2S_EVENTS.ROOM_UPDATE_CONFIG, config);
  }

  setRoomReady(ready: boolean): void {
    this.send(C2S_EVENTS.ROOM_READY, { ready });
  }

  kickRoomPlayer(targetUserId: string): void {
    this.send(C2S_EVENTS.ROOM_KICK, { targetUserId });
  }

  unbanRoomPlayer(targetUserId: string): void {
    this.send(C2S_EVENTS.ROOM_UNBAN, { targetUserId });
  }

  startRoomMatch(): void {
    this.send(C2S_EVENTS.ROOM_START, {});
  }

  rematchRoom(): void {
    this.send(C2S_EVENTS.ROOM_REMATCH, {});
  }

  createTournament(config?: Partial<TournamentConfig>): void {
    this.send(C2S_EVENTS.TOURNAMENT_CREATE, config ?? {});
  }

  convertRoomToTournament(options?: {
    name?: string;
    maxPlayers?: TournamentSize;
    isPublic?: boolean;
  }): void {
    this.send(C2S_EVENTS.TOURNAMENT_CONVERT_ROOM, options ?? {});
  }

  joinTournament(tournamentCode: string): void {
    this.send(C2S_EVENTS.TOURNAMENT_JOIN, { tournamentCode: tournamentCode.trim().toUpperCase() });
  }

  leaveTournament(tournamentCode?: string): void {
    const trimmed = tournamentCode?.trim().toUpperCase();
    this.send(C2S_EVENTS.TOURNAMENT_LEAVE, trimmed ? { tournamentCode: trimmed } : {});
    this.state = {
      ...this.state,
      tournament: null,
      activeTournament: null,
      tournamentNotice: null,
    };
    this.emit();
  }

  updateTournamentConfig(patch: Partial<TournamentConfig>): void {
    this.send(C2S_EVENTS.TOURNAMENT_UPDATE_CONFIG, patch);
  }

  setTournamentReady(ready: boolean): void {
    this.send(C2S_EVENTS.TOURNAMENT_READY, { ready });
  }

  kickTournamentPlayer(targetUserId: string): void {
    this.send(C2S_EVENTS.TOURNAMENT_KICK, { targetUserId });
  }

  unbanTournamentPlayer(targetUserId: string): void {
    this.send(C2S_EVENTS.TOURNAMENT_UNBAN, { targetUserId });
  }

  startTournament(): void {
    this.send(C2S_EVENTS.TOURNAMENT_START, {});
  }

  playTournamentMatch(slotId: string): void {
    this.send(C2S_EVENTS.TOURNAMENT_PLAY_MATCH, { slotId });
  }

  cancelTournamentPlayMatch(slotId: string): void {
    this.send(C2S_EVENTS.TOURNAMENT_CANCEL_PLAY_MATCH, { slotId });
  }

  clearTournamentView(): void {
    if (!this.state.tournament && !this.state.tournamentNotice) return;
    this.state = { ...this.state, tournament: null, tournamentNotice: null };
    this.emit();
  }

  clearTournamentNotice(): void {
    if (!this.state.tournamentNotice) return;
    this.state = { ...this.state, tournamentNotice: null };
    this.emit();
  }

  clearMatchView(): void {
    this.pendingFlags.clear();
    this.pendingMatchTournament = null;
    this.state = { ...this.state, match: null, pendingMatchFound: null };
    this.emit();
  }

  /** Strictly server-validated — NO optimistic reveal. */
  revealCell(x: number, y: number): void {
    const m = this.state.match;
    if (!m || m.phase !== 'ACTIVE' || m.status !== 'PLAYING' || m.lastRoundEnded !== null || m.matchEnded !== null) return;
    if (this.isSelfLockedOut()) return;
    const seq = this.nextSeq++;
    this.send(C2S_EVENTS.GAME_REVEAL, {
      matchId: m.matchId,
      roundNumber: m.roundNumber,
      x,
      y,
      seq,
    });
  }

  /** Strictly server-validated — NO optimistic chord. */
  chordCell(x: number, y: number): void {
    const m = this.state.match;
    if (!m || m.phase !== 'ACTIVE' || m.status !== 'PLAYING' || m.lastRoundEnded !== null || m.matchEnded !== null) return;
    if (this.isSelfLockedOut()) return;
    const seq = this.nextSeq++;
    this.send(C2S_EVENTS.GAME_CHORD, {
      matchId: m.matchId,
      roundNumber: m.roundNumber,
      x,
      y,
      seq,
    });
  }

  /** Optimistic flag toggle with server reconciliation via board.delta / flag.reconcile. */
  toggleFlag(x: number, y: number): void {
    const m = this.state.match;
    if (!m || m.phase !== 'ACTIVE' || m.status !== 'PLAYING' || m.lastRoundEnded !== null || m.matchEnded !== null) return;
    if (this.isSelfLockedOut()) return;
    if (x < 0 || y < 0 || x >= m.boardConfig.width || y >= m.boardConfig.height) return;
    const idx = y * m.boardConfig.width + x;
    const current = m.cells[idx];
    if (current !== 'hidden' && current !== 'flagged') return;

    const nextFlagged = current !== 'flagged';
    const seq = this.nextSeq++;
    this.pendingFlags.set(seq, { seq, x, y, idx, flagged: nextFlagged });

    const nextCells = m.cells.slice();
    nextCells[idx] = nextFlagged ? 'flagged' : 'hidden';
    const flagCount = m.flagCount + (nextFlagged ? 1 : -1);
    const remainingMinesEstimate = m.remainingMinesEstimate + (nextFlagged ? -1 : 1);

    this.state = {
      ...this.state,
      match: {
        ...m,
        cells: nextCells,
        flagCount,
        remainingMinesEstimate,
      },
    };
    this.emit();

    this.send(C2S_EVENTS.GAME_FLAG, {
      matchId: m.matchId,
      roundNumber: m.roundNumber,
      x,
      y,
      flagged: nextFlagged,
      seq,
    });
  }

  forfeitMatch(): void {
    const m = this.state.match;
    if (!m || m.matchEnded !== null || m.phase === 'ENDED') return;
    this.markMatchEnded(m.matchId);
    this.send(C2S_EVENTS.GAME_FORFEIT, { matchId: m.matchId });
  }

  readyNextRound(): void {
    const m = this.state.match;
    if (!m || m.phase !== 'INTERMISSION' || m.matchEnded !== null) return;
    this.send(C2S_EVENTS.ROUND_NEXT, { matchId: m.matchId, roundNumber: m.roundNumber });
  }

  // ---- Incoming Message Handler ----

  private handleRawMessage(raw: string): void {
    let msg: S2CMessage;
    try {
      msg = JSON.parse(raw) as S2CMessage;
    } catch {
      return;
    }

    switch (msg.event) {
      case S2C_EVENTS.AUTH_OK: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.AUTH_OK>['payload'];
        this.clearReconnectTimer();
        this.scheduleStableReset(this.socketGeneration);
        const nextOnlineCount =
          typeof p.onlineCount === 'number' && Number.isFinite(p.onlineCount)
            ? Math.max(0, Math.floor(p.onlineCount))
            : this.state.onlineCount;
        this.saveCachedUser(p.user);
        this.state = {
          ...this.state,
          connectionStatus: 'CONNECTED',
          user: p.user,
          queueMode: p.queueMode,
          queueRanked: p.queueRanked ?? null,
          activeRoom: p.activeRoom ?? null,
          activeTournament: p.activeTournament ?? null,
          serverClockOffsetMs: p.serverNowMs - Date.now(),
          onlineCount: nextOnlineCount,
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.PRESENCE_COUNT: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.PRESENCE_COUNT>['payload'];
        if (typeof p.onlineCount !== 'number' || !Number.isFinite(p.onlineCount)) return;
        const nextOnlineCount = Math.max(0, Math.floor(p.onlineCount));
        if (nextOnlineCount === this.state.onlineCount) return;
        this.state = { ...this.state, onlineCount: nextOnlineCount };
        this.emit();
        return;
      }

      case S2C_EVENTS.PONG: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.PONG>['payload'];
        const now = Date.now();
        const rtt = Math.max(0, now - p.clientTimeMs);
        const offset = p.serverNowMs - (p.clientTimeMs + rtt / 2);
        this.state = { ...this.state, serverClockOffsetMs: Math.round(offset) };
        return;
      }

      case S2C_EVENTS.ERROR: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.ERROR>['payload'];
        const isGameplayEvent =
          p.event === C2S_EVENTS.GAME_REVEAL ||
          p.event === C2S_EVENTS.GAME_FLAG ||
          p.event === C2S_EVENTS.GAME_CHORD ||
          p.event === C2S_EVENTS.GAME_FORFEIT ||
          p.event === C2S_EVENTS.ROUND_NEXT;
        const finishedView = this.isMatchFinishedView(this.state.match);
        if (isGameplayEvent) {
          if (
            (p.code === 'MATCH_ALREADY_ENDED' || p.code === 'PLAYER_NOT_PLAYING') &&
            (finishedView || this.recentlyEndedMatchIds.size > 0)
          ) {
            return;
          }
          if (p.code === 'MATCH_NOT_FOUND' && finishedView) {
            return;
          }
        }
        this.setError(p.code, p.message);
        return;
      }

      case S2C_EVENTS.QUEUE_STATUS: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.QUEUE_STATUS>['payload'];
        this.state = {
          ...this.state,
          queueMode: p.mode,
          queueRanked: p.isRanked ?? null,
          queueJoinedAtMs: p.joinedAtMs,
          queueSize: p.queueSize,
          queueEstimatedWaitMs: p.estimatedWaitMs ?? null,
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.ROOM_STATE: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.ROOM_STATE>['payload'];
        const myId = this.state.user?.userId;
        const me = myId ? p.room.members.find((m) => m.userId === myId) : undefined;
        const activeRoom: ActiveRoomSummary = {
          roomCode: p.room.roomCode,
          role: me?.isHost ? 'host' : 'guest',
          memberCount: p.room.members.length,
          maxMembers: 2,
          status: p.room.status,
        };
        this.state = { ...this.state, room: p.room, activeRoom, roomNotice: null };
        this.emit();
        return;
      }

      case S2C_EVENTS.ROOM_MEMBERSHIP: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.ROOM_MEMBERSHIP>['payload'];
        this.state = {
          ...this.state,
          activeRoom: p.activeRoom,
          ...(p.activeRoom === null ? { room: null } : {}),
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.ROOM_REPLACED: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.ROOM_REPLACED>['payload'];
        const reason =
          typeof p?.reason === 'string' && p.reason.trim()
            ? p.reason.trim()
            : 'Room opened on another device.';
        this.state = {
          ...this.state,
          room: null,
          roomNotice: { message: reason, atMs: Date.now() },
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.ROOM_CLOSED: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.ROOM_CLOSED>['payload'];
        const reason = typeof p?.reason === 'string' ? p.reason.trim() : '';
        const silentConversion = reason === 'CONVERTED_TO_TOURNAMENT';
        this.state = {
          ...this.state,
          room: null,
          activeRoom: null,
          ...(reason && !silentConversion
            ? {
                lastError: {
                  code: 'ROOM_KICKED',
                  message: reason,
                  atMs: Date.now(),
                },
              }
            : {}),
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.TOURNAMENT_STATE: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.TOURNAMENT_STATE>['payload'];
        const myId = this.state.user?.userId;
        const me = myId ? p.tournament.participants.find((pl) => pl.userId === myId) : undefined;
        let nextActive = this.state.activeTournament ?? null;
        if (me) {
          if (p.tournament.status === 'COMPLETED' || p.tournament.status === 'CANCELLED') {
            nextActive = null;
          } else {
            const hasReadyMatch = p.tournament.matches.some(
              (m) =>
                m.status === 'READY' &&
                (m.playerA?.userId === myId || m.playerB?.userId === myId),
            );
            nextActive = {
              tournamentId: p.tournament.tournamentId,
              tournamentCode: p.tournament.tournamentCode,
              name: p.tournament.config.name,
              role: me.isHost ? 'host' : 'player',
              status: p.tournament.status,
              participantCount: p.tournament.participants.length,
              maxPlayers: p.tournament.config.maxPlayers,
              hasReadyMatch,
            };
          }
        }
        this.state = {
          ...this.state,
          tournament: p.tournament,
          activeTournament: nextActive,
          tournamentNotice: null,
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.TOURNAMENT_MEMBERSHIP: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.TOURNAMENT_MEMBERSHIP>['payload'];
        this.state = {
          ...this.state,
          activeTournament: p.activeTournament,
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.TOURNAMENT_CLOSED: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.TOURNAMENT_CLOSED>['payload'];
        const reason = typeof p?.reason === 'string' ? p.reason.trim() : '';
        const matchesCurrent =
          this.state.tournament?.tournamentCode === p.tournamentCode ||
          this.state.activeTournament?.tournamentCode === p.tournamentCode;
        this.state = {
          ...this.state,
          ...(this.state.tournament?.tournamentCode === p.tournamentCode ? { tournament: null } : {}),
          ...(this.state.activeTournament?.tournamentCode === p.tournamentCode
            ? { activeTournament: null }
            : {}),
          ...(matchesCurrent && reason
            ? { tournamentNotice: { message: reason, atMs: Date.now() } }
            : {}),
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.MATCH_FOUND: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.MATCH_FOUND>['payload'];
        this.pendingMatchTournament = p.tournament ?? null;
        const hasDelay =
          p.roomCode === null &&
          !p.tournament &&
          typeof p.joinAtMs === 'number' &&
          typeof p.serverNowMs === 'number' &&
          p.joinAtMs > p.serverNowMs;
        this.state = {
          ...this.state,
          ...(typeof p.serverNowMs === 'number'
            ? { serverClockOffsetMs: p.serverNowMs - Date.now() }
            : {}),
          queueMode: null,
          queueRanked: null,
          queueJoinedAtMs: null,
          queueSize: 0,
          queueEstimatedWaitMs: null,
          pendingMatchFound: hasDelay
            ? {
                matchId: p.matchId,
                bestOf: p.bestOf,
                joinAtMs: p.joinAtMs!,
                receivedAtServerMs: p.serverNowMs!,
              }
            : null,
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.MATCH_COUNTDOWN: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.MATCH_COUNTDOWN>['payload'];
        if (this.recentlyEndedMatchIds.has(p.matchId)) return;
        this.pendingFlags.clear();
        const total = p.boardConfig.width * p.boardConfig.height;
        const myId = this.state.user?.userId;
        const oppInfo = p.players.find((pl) => pl.userId !== myId) ?? null;
        const tournamentMeta = this.pendingMatchTournament ?? this.state.match?.tournament;
        this.state = {
          ...this.state,
          lastError: null,
          pendingMatchFound: null,
          serverClockOffsetMs: p.serverNowMs - Date.now(),
          match: {
            matchId: p.matchId,
            roundNumber: p.roundNumber,
            bestOf: p.bestOf,
            mode: p.mode,
            isRanked: p.isRanked,
            roomCode: this.state.room?.roomCode ?? null,
            ...(tournamentMeta ? { tournament: tournamentMeta } : {}),
            boardConfig: p.boardConfig,
            startCell: p.startCell,
            phase: 'COUNTDOWN',
            countdownStartMs: p.countdownStartMs,
            playStartMs: p.playStartMs,
            scores: p.scores,
            players: p.players,
            noGuessFallback: p.noGuessFallback,
            cells: new Array<PublicCellState>(total).fill('hidden'),
            values: new Int8Array(total).fill(-1),
            revealedSafeCount: 0,
            totalSafeCells: total - p.boardConfig.mines,
            flagCount: 0,
            remainingMinesEstimate: p.boardConfig.mines,
            mistakeCount: 0,
            penaltyMs: 0,
            lockoutEndsAtMs: null,
            status: 'PLAYING',
            finishedAtMs: null,
            finalTimeMs: null,
            clicks: { ...DEFAULT_CLICKS },
            opponent: oppInfo
              ? {
                  userId: oppInfo.userId,
                  percentCleared: 0,
                  revealedSafeCount: 0,
                  totalSafeCells: total - p.boardConfig.mines,
                  remainingMinesEstimate: p.boardConfig.mines,
                  flagCount: 0,
                  clicks: { ...DEFAULT_CLICKS },
                  mistakeCount: 0,
                  penaltyMs: 0,
                  lockoutEndsAtMs: null,
                  status: 'PLAYING',
                  finishedAtMs: null,
                  finalTimeMs: null,
                  connected: oppInfo.connected,
                }
              : null,
            chase: null,
            lastRoundEnded: null,
            matchEnded: null,
            intermissionReadyUserIds: [],
            nextRoundStartsAtMs: null,
          },
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.MATCH_STARTED: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.MATCH_STARTED>['payload'];
        const m = this.state.match;
        if (!m || m.matchId !== p.matchId || m.roundNumber !== p.roundNumber) return;

        const nextCells = m.cells.slice();
        const nextValues = new Int8Array(m.values);
        for (const d of p.initialDeltas) {
          const idx = d.y * m.boardConfig.width + d.x;
          if (d.state === 'revealed') {
            nextCells[idx] = 'revealed';
            nextValues[idx] = d.value ?? 0;
          }
        }
        this.state = {
          ...this.state,
          serverClockOffsetMs: p.serverNowMs - Date.now(),
          match: {
            ...m,
            phase: 'ACTIVE',
            playStartMs: p.playStartMs,
            cells: nextCells,
            values: nextValues,
            revealedSafeCount: p.revealedSafeCount,
            totalSafeCells: p.totalSafeCells,
            remainingMinesEstimate: p.remainingMinesEstimate,
          },
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.BOARD_DELTA: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.BOARD_DELTA>['payload'];
        const m = this.state.match;
        if (!m || m.matchId !== p.matchId || m.roundNumber !== p.roundNumber) return;

        if (p.ackSeq !== undefined) {
          this.pendingFlags.delete(p.ackSeq);
        }

        const nextCells = m.cells.slice();
        const nextValues = new Int8Array(m.values);
        const touched = new Set<number>();
        for (const d of p.deltas) {
          const idx = d.y * m.boardConfig.width + d.x;
          touched.add(idx);
          if (d.state === 'revealed') {
            nextCells[idx] = 'revealed';
            nextValues[idx] = d.value ?? 0;
          } else if (d.state === 'mine_hit') {
            nextCells[idx] = 'mine_hit';
            nextValues[idx] = -1;
          } else if (d.state === 'locked_flag') {
            nextCells[idx] = 'locked_flag';
            nextValues[idx] = -1;
          } else if (d.state === 'flagged') {
            nextCells[idx] = 'flagged';
          } else if (d.state === 'unflagged') {
            nextCells[idx] = 'hidden';
          }
        }

        // Drop pending optimistic flags on cells that became revealed, locked, or exploded.
        let flagCount = p.flagCount;
        let remainingMinesEstimate = p.remainingMinesEstimate;
        for (const [seq, pending] of this.pendingFlags.entries()) {
          if (
            touched.has(pending.idx) &&
            (nextCells[pending.idx] === 'revealed' ||
              nextCells[pending.idx] === 'mine_hit' ||
              nextCells[pending.idx] === 'locked_flag')
          ) {
            this.pendingFlags.delete(seq);
          } else if (p.ackSeq !== undefined && seq <= p.ackSeq) {
            this.pendingFlags.delete(seq);
          } else if (nextCells[pending.idx] === 'hidden' || nextCells[pending.idx] === 'flagged') {
            // Re-apply still-in-flight newer optimistic flag on top of authoritative snapshot.
            const want: PublicCellState = pending.flagged ? 'flagged' : 'hidden';
            if (nextCells[pending.idx] !== want) {
              nextCells[pending.idx] = want;
              flagCount += pending.flagged ? 1 : -1;
              remainingMinesEstimate += pending.flagged ? -1 : 1;
            }
          }
        }

        this.state = {
          ...this.state,
          match: {
            ...m,
            cells: nextCells,
            values: nextValues,
            revealedSafeCount: p.revealedSafeCount,
            totalSafeCells: p.totalSafeCells,
            flagCount,
            remainingMinesEstimate,
            mistakeCount: p.mistakeCount,
            penaltyMs: p.penaltyMs,
            lockoutEndsAtMs:
              p.lockoutEndsAtMs !== undefined ? p.lockoutEndsAtMs : (m.lockoutEndsAtMs ?? null),
            status: p.status,
            finishedAtMs: p.finishedAtMs,
            finalTimeMs: p.finalTimeMs,
            clicks: p.clicks,
          },
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.FLAG_RECONCILE: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.FLAG_RECONCILE>['payload'];
        const m = this.state.match;
        if (!m || m.matchId !== p.matchId || m.roundNumber !== p.roundNumber) return;

        if (p.ackSeq !== undefined) {
          this.pendingFlags.delete(p.ackSeq);
        }
        const nextCells = m.cells.slice();
        const idx = p.y * m.boardConfig.width + p.x;
        nextCells[idx] = p.state;

        let flagCount = p.flagCount;
        let remainingMinesEstimate = p.remainingMinesEstimate;
        for (const pending of this.pendingFlags.values()) {
          if (
            pending.idx === idx &&
            (p.state === 'revealed' || p.state === 'mine_hit' || p.state === 'locked_flag')
          ) {
            this.pendingFlags.delete(pending.seq);
            continue;
          }
          const want: PublicCellState = pending.flagged ? 'flagged' : 'hidden';
          if (nextCells[pending.idx] !== want && (nextCells[pending.idx] === 'hidden' || nextCells[pending.idx] === 'flagged')) {
            nextCells[pending.idx] = want;
            flagCount += pending.flagged ? 1 : -1;
            remainingMinesEstimate += pending.flagged ? -1 : 1;
          }
        }

        this.state = {
          ...this.state,
          match: { ...m, cells: nextCells, flagCount, remainingMinesEstimate },
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.OPPONENT_PROGRESS: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.OPPONENT_PROGRESS>['payload'];
        const m = this.state.match;
        if (!m || m.matchId !== p.matchId || m.roundNumber !== p.roundNumber) return;
        this.state = {
          ...this.state,
          match: {
            ...m,
            opponent: {
              userId: p.userId,
              percentCleared: p.percentCleared,
              revealedSafeCount: p.revealedSafeCount,
              totalSafeCells: p.totalSafeCells,
              remainingMinesEstimate: p.remainingMinesEstimate,
              flagCount: p.flagCount,
              clicks: p.clicks,
              mistakeCount: p.mistakeCount,
              penaltyMs: p.penaltyMs,
              lockoutEndsAtMs: p.lockoutEndsAtMs ?? null,
              status: p.status,
              finishedAtMs: p.finishedAtMs,
              finalTimeMs: p.finalTimeMs,
              connected: p.connected,
            },
          },
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.OPPONENT_CONNECTION: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.OPPONENT_CONNECTION>['payload'];
        const m = this.state.match;
        if (!m || m.matchId !== p.matchId) return;
        const players = m.players.map((pl) =>
          pl.userId === p.userId ? { ...pl, connected: p.connected } : pl,
        );
        const opponent =
          m.opponent && m.opponent.userId === p.userId
            ? { ...m.opponent, connected: p.connected }
            : m.opponent;
        this.state = { ...this.state, match: { ...m, players, opponent } };
        this.emit();
        return;
      }

      case S2C_EVENTS.CLASSIC_CHASE: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.CLASSIC_CHASE>['payload'];
        const m = this.state.match;
        if (!m || m.matchId !== p.matchId || m.roundNumber !== p.roundNumber) return;
        this.state = {
          ...this.state,
          match: {
            ...m,
            chase: {
              leaderUserId: p.leaderUserId,
              leaderFinalTimeMs: p.leaderFinalTimeMs,
              chasingUserId: p.chasingUserId,
              deadlineMs: p.deadlineMs,
              chasingMistakeCount: p.chasingMistakeCount,
              chasingPenaltyMs: p.chasingPenaltyMs,
            },
          },
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.BOARD_SYNC: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.BOARD_SYNC>['payload'];
        this.pendingFlags.clear();
        const total = p.boardConfig.width * p.boardConfig.height;
        const cells = new Array<PublicCellState>(total).fill('hidden');
        const values = new Int8Array(total).fill(-1);
        for (const c of p.self.cells) {
          const idx = c.y * p.boardConfig.width + c.x;
          cells[idx] = c.state;
          if (c.state === 'revealed') values[idx] = c.value ?? 0;
        }
        this.state = {
          ...this.state,
          lastError: null,
          pendingMatchFound: null,
          serverClockOffsetMs: p.serverNowMs - Date.now(),
          match: {
            matchId: p.matchId,
            roundNumber: p.roundNumber,
            bestOf: p.bestOf,
            mode: p.mode,
            isRanked: p.isRanked,
            roomCode: p.roomCode,
            ...(p.tournament ? { tournament: p.tournament } : {}),
            boardConfig: p.boardConfig,
            startCell: p.startCell,
            phase: p.phase,
            countdownStartMs: p.countdownStartMs,
            playStartMs: p.playStartMs,
            scores: p.scores,
            players: p.players,
            noGuessFallback: p.noGuessFallback,
            cells,
            values,
            revealedSafeCount: p.self.revealedSafeCount,
            totalSafeCells: p.self.totalSafeCells,
            flagCount: p.self.flagCount,
            remainingMinesEstimate: p.self.remainingMinesEstimate,
            mistakeCount: p.self.mistakeCount,
            penaltyMs: p.self.penaltyMs,
            lockoutEndsAtMs: p.self.lockoutEndsAtMs ?? null,
            status: p.self.status,
            finishedAtMs: p.self.finishedAtMs,
            finalTimeMs: p.self.finalTimeMs,
            clicks: p.self.clicks,
            opponent: p.opponent,
            chase: p.chase,
            lastRoundEnded: null,
            matchEnded: null,
            intermissionReadyUserIds: p.intermissionReadyUserIds ?? [],
            nextRoundStartsAtMs: p.nextRoundStartsAtMs ?? null,
          },
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.ROUND_ENDED: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.ROUND_ENDED>['payload'];
        const m = this.state.match;
        if (!m || m.matchId !== p.matchId) return;
        this.pendingFlags.clear();
        if (p.seriesComplete) {
          this.markMatchEnded(m.matchId);
        }
        const myId = this.state.user?.userId;
        const myStats = p.stats.find((s) => s.userId === myId);
        const oppStats = p.stats.find((s) => s.userId !== myId);

        const nextStatus: PlayerRoundStatus =
          myStats?.status ?? (p.winnerUserId === myId ? 'WON' : 'ENDED');

        let nextOpponent = m.opponent;
        if (oppStats) {
          const totalSafe = Math.max(1, oppStats.totalSafeCells);
          const explodedEst =
            oppStats.status === 'LOST_MINE'
              ? Math.max(1, oppStats.mistakeCount)
              : oppStats.mistakeCount;
          const remainingEst =
            m.opponent &&
            m.opponent.revealedSafeCount === oppStats.revealedSafeCount &&
            m.opponent.flagCount === oppStats.flagCount &&
            m.opponent.status === oppStats.status
              ? m.opponent.remainingMinesEstimate
              : Math.max(0, m.boardConfig.mines - oppStats.flagCount - explodedEst);
          nextOpponent = {
            userId: oppStats.userId,
            percentCleared: Number(((oppStats.revealedSafeCount / totalSafe) * 100).toFixed(1)),
            revealedSafeCount: oppStats.revealedSafeCount,
            totalSafeCells: oppStats.totalSafeCells,
            remainingMinesEstimate: remainingEst,
            flagCount: oppStats.flagCount,
            clicks: { ...oppStats.clicks },
            mistakeCount: oppStats.mistakeCount,
            penaltyMs: oppStats.penaltyMs,
            lockoutEndsAtMs: null,
            status: oppStats.status,
            finishedAtMs: oppStats.elapsedMs,
            finalTimeMs: oppStats.finalTimeMs,
            connected: m.opponent?.connected ?? true,
          };
        }

        this.state = {
          ...this.state,
          serverClockOffsetMs: p.serverNowMs - Date.now(),
          match: {
            ...m,
            phase: p.seriesComplete ? 'ENDED' : 'INTERMISSION',
            status: nextStatus,
            finishedAtMs: myStats ? myStats.elapsedMs : m.finishedAtMs,
            finalTimeMs: myStats ? myStats.finalTimeMs : m.finalTimeMs,
            revealedSafeCount: myStats ? myStats.revealedSafeCount : m.revealedSafeCount,
            flagCount: myStats ? myStats.flagCount : m.flagCount,
            mistakeCount: myStats ? myStats.mistakeCount : m.mistakeCount,
            penaltyMs: myStats ? myStats.penaltyMs : m.penaltyMs,
            lockoutEndsAtMs: null,
            clicks: myStats ? { ...myStats.clicks } : m.clicks,
            opponent: nextOpponent,
            scores: p.scores,
            chase: null,
            lastRoundEnded: p,
            intermissionReadyUserIds: [],
            nextRoundStartsAtMs: p.nextRoundStartsAtMs,
          },
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.ROUND_READY_STATE: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.ROUND_READY_STATE>['payload'];
        const m = this.state.match;
        if (!m || m.matchId !== p.matchId || m.roundNumber !== p.roundNumber) return;
        this.state = {
          ...this.state,
          serverClockOffsetMs: p.serverNowMs - Date.now(),
          match: {
            ...m,
            intermissionReadyUserIds: p.readyUserIds,
            nextRoundStartsAtMs: p.nextRoundStartsAtMs ?? m.nextRoundStartsAtMs ?? null,
          },
        };
        this.emit();
        return;
      }

      case S2C_EVENTS.MATCH_ENDED: {
        const p = msg.payload as S2CMessage<typeof S2C_EVENTS.MATCH_ENDED>['payload'];
        const m = this.state.match;
        if (!m || m.matchId !== p.matchId) return;
        this.markMatchEnded(m.matchId);

        const eloByUser = new Map(p.eloChanges.map((ec) => [ec.userId, ec]));
        const nextPlayers = p.isRanked
          ? m.players.map((pl) => {
              const ec = eloByUser.get(pl.userId);
              return ec ? { ...pl, elo: ec.after } : pl;
            })
          : m.players;

        let nextUser = this.state.user;
        if (nextUser && !nextUser.isGuest && p.isRanked) {
          const myElo = eloByUser.get(nextUser.userId);
          if (myElo) {
            const won = p.winnerUserId === nextUser.userId;
            const draw = p.winnerUserId === null;
            const lost = !won && !draw;
            nextUser =
              myElo.pool === 'no_guess'
                ? {
                    ...nextUser,
                    noGuessElo: myElo.after,
                    noGuessWins: (nextUser.noGuessWins ?? 0) + (won ? 1 : 0),
                    noGuessLosses: (nextUser.noGuessLosses ?? 0) + (lost ? 1 : 0),
                    noGuessDraws: (nextUser.noGuessDraws ?? 0) + (draw ? 1 : 0),
                  }
                : {
                    ...nextUser,
                    classicElo: myElo.after,
                    classicWins: (nextUser.classicWins ?? 0) + (won ? 1 : 0),
                    classicLosses: (nextUser.classicLosses ?? 0) + (lost ? 1 : 0),
                    classicDraws: (nextUser.classicDraws ?? 0) + (draw ? 1 : 0),
                  };
          }
        }

        if (nextUser) {
          this.saveCachedUser(nextUser);
        }
        const endedTournament = p.tournament ?? m.tournament;
        this.pendingMatchTournament = null;
        this.state = {
          ...this.state,
          user: nextUser,
          pendingMatchFound: null,
          match: {
            ...m,
            phase: 'ENDED',
            players: nextPlayers,
            scores: p.finalScores,
            matchEnded: p,
            ...(endedTournament ? { tournament: endedTournament } : {}),
          },
        };
        this.emit();
        void this.refreshProfile();
        return;
      }
    }
  }
}
