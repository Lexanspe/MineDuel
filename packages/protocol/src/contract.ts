// ============================================================================
// FROZEN PROTOCOL CONTRACT — Single source of truth for Web, Mobile, Desktop,
// and Server. Never leak mine locations or board seeds before ROUND_ENDED.
// ============================================================================

export const PROTOCOL_VERSION = 1 as const;

export const GAME_MODES = ['no_guess', 'classic'] as const;
export type GameMode = (typeof GAME_MODES)[number];

export const SERIES_LENGTHS = [1, 3, 5] as const;
export type SeriesLength = (typeof SERIES_LENGTHS)[number];

export const TOURNAMENT_SIZES = [4, 8, 16] as const;
export type TournamentSize = (typeof TOURNAMENT_SIZES)[number];

export type TournamentStatus = 'LOBBY' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type TournamentMatchSlotStatus = 'PENDING' | 'READY' | 'IN_PROGRESS' | 'FINISHED' | 'BYE';

export type ProfileStatsScope = 'both' | 'ranked' | 'unranked';
export type MatchHistoryQueueFilter = 'all' | 'ranked' | 'unranked';
export type MatchHistoryModeFilter = 'all' | 'no_guess' | 'classic';

export interface BoardConfig {
  readonly width: number;
  readonly height: number;
  readonly mines: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Fixed board size for all Ranked matches (No-Guess & Classic). */
export const RANKED_BOARD_CONFIG: BoardConfig = Object.freeze({
  width: 16,
  height: 16,
  mines: 40,
});

export const CUSTOM_BOARD_LIMITS = Object.freeze({
  minWidth: 5,
  maxWidth: 40,
  minHeight: 5,
  maxHeight: 30,
  minMines: 1,
  minMineDensity: 0.05,
  maxMineDensityNoGuess: 0.28,
  maxMineDensityClassic: 0.6,
  reservedStartSafeCells: 9,
  minExtraSafeCells: 2,
});

export const BOARD_PRESETS = Object.freeze([
  Object.freeze({ id: 'beginner', label: 'Beginner', width: 9, height: 9, mines: 10 }),
  Object.freeze({ id: 'intermediate', label: 'Intermediate', width: 16, height: 16, mines: 40 }),
  Object.freeze({ id: 'expert', label: 'Expert', width: 30, height: 16, mines: 99 }),
]);

export const DEFAULT_COUNTDOWN_MS = 3000;
export const DEFAULT_MATCH_FOUND_DELAY_MS = 3000;
export const CLASSIC_PENALTY_STEP_MS = 5000;
export const INITIAL_ELO = 1200;
export const MIN_ELO = 100;
export const ELO_K_FACTOR = 32;

export const ERROR_CODES = Object.freeze({
  INVALID_PAYLOAD: 'INVALID_PAYLOAD',
  UNKNOWN_EVENT: 'UNKNOWN_EVENT',
  UNAUTHORIZED: 'UNAUTHORIZED',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  GUEST_RANKED_FORBIDDEN: 'GUEST_RANKED_FORBIDDEN',
  RATE_LIMITED: 'RATE_LIMITED',
  ALREADY_IN_QUEUE: 'ALREADY_IN_QUEUE',
  ALREADY_IN_ROOM: 'ALREADY_IN_ROOM',
  ALREADY_IN_MATCH: 'ALREADY_IN_MATCH',
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  ROOM_FULL: 'ROOM_FULL',
  ROOM_BANNED: 'ROOM_BANNED',
  NOT_ROOM_HOST: 'NOT_ROOM_HOST',
  ROOM_NOT_READY: 'ROOM_NOT_READY',
  TOURNAMENT_NOT_FOUND: 'TOURNAMENT_NOT_FOUND',
  TOURNAMENT_FULL: 'TOURNAMENT_FULL',
  TOURNAMENT_ALREADY_STARTED: 'TOURNAMENT_ALREADY_STARTED',
  TOURNAMENT_NOT_HOST: 'TOURNAMENT_NOT_HOST',
  TOURNAMENT_BANNED: 'TOURNAMENT_BANNED',
  TOURNAMENT_INVALID_STATE: 'TOURNAMENT_INVALID_STATE',
  TOURNAMENT_MATCH_NOT_READY: 'TOURNAMENT_MATCH_NOT_READY',
  INVALID_BOARD_CONFIG: 'INVALID_BOARD_CONFIG',
  MATCH_NOT_FOUND: 'MATCH_NOT_FOUND',
  MATCH_NOT_STARTED: 'MATCH_NOT_STARTED',
  MATCH_ALREADY_ENDED: 'MATCH_ALREADY_ENDED',
  NOT_MATCH_PARTICIPANT: 'NOT_MATCH_PARTICIPANT',
  PLAYER_NOT_PLAYING: 'PLAYER_NOT_PLAYING',
  INVALID_COORDINATES: 'INVALID_COORDINATES',
  INVALID_ACTION: 'INVALID_ACTION',
  USERNAME_TAKEN: 'USERNAME_TAKEN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const);
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const C2S_EVENTS = Object.freeze({
  AUTH_HELLO: 'auth.hello',
  PING: 'ping',
  QUEUE_JOIN: 'queue.join',
  QUEUE_LEAVE: 'queue.leave',
  ROOM_CREATE: 'room.create',
  ROOM_JOIN: 'room.join',
  ROOM_RECLAIM: 'room.reclaim',
  ROOM_LEAVE: 'room.leave',
  ROOM_UPDATE_CONFIG: 'room.update_config',
  ROOM_READY: 'room.ready',
  ROOM_KICK: 'room.kick',
  ROOM_UNBAN: 'room.unban',
  ROOM_START: 'room.start',
  ROOM_REMATCH: 'room.rematch',
  TOURNAMENT_CREATE: 'tournament.create',
  TOURNAMENT_JOIN: 'tournament.join',
  TOURNAMENT_LEAVE: 'tournament.leave',
  TOURNAMENT_UPDATE_CONFIG: 'tournament.update_config',
  TOURNAMENT_READY: 'tournament.ready',
  TOURNAMENT_KICK: 'tournament.kick',
  TOURNAMENT_UNBAN: 'tournament.unban',
  TOURNAMENT_START: 'tournament.start',
  TOURNAMENT_PLAY_MATCH: 'tournament.play_match',
  TOURNAMENT_CANCEL_PLAY_MATCH: 'tournament.cancel_play_match',
  TOURNAMENT_CONVERT_ROOM: 'tournament.convert_room',
  GAME_REVEAL: 'game.reveal',
  GAME_FLAG: 'game.flag',
  GAME_CHORD: 'game.chord',
  GAME_FORFEIT: 'game.forfeit',
  ROUND_NEXT: 'round.next',
} as const);
export type C2SEventName = (typeof C2S_EVENTS)[keyof typeof C2S_EVENTS];

export const S2C_EVENTS = Object.freeze({
  AUTH_OK: 'auth.ok',
  PONG: 'pong',
  ERROR: 'error',
  PRESENCE_COUNT: 'presence.count',
  QUEUE_STATUS: 'queue.status',
  ROOM_STATE: 'room.state',
  ROOM_MEMBERSHIP: 'room.membership',
  ROOM_REPLACED: 'room.replaced',
  ROOM_CLOSED: 'room.closed',
  TOURNAMENT_STATE: 'tournament.state',
  TOURNAMENT_CLOSED: 'tournament.closed',
  TOURNAMENT_MEMBERSHIP: 'tournament.membership',
  MATCH_FOUND: 'match.found',
  MATCH_COUNTDOWN: 'match.countdown',
  MATCH_STARTED: 'match.started',
  BOARD_DELTA: 'board.delta',
  FLAG_RECONCILE: 'flag.reconcile',
  OPPONENT_PROGRESS: 'opponent.progress',
  OPPONENT_CONNECTION: 'opponent.connection',
  CLASSIC_CHASE: 'classic.chase',
  BOARD_SYNC: 'board.sync',
  ROUND_ENDED: 'round.ended',
  ROUND_READY_STATE: 'round.ready_state',
  MATCH_ENDED: 'match.ended',
} as const);
export type S2CEventName = (typeof S2C_EVENTS)[keyof typeof S2C_EVENTS];

export type PublicCellState = 'hidden' | 'revealed' | 'flagged' | 'locked_flag' | 'mine_hit';
export type DeltaCellState = 'revealed' | 'flagged' | 'unflagged' | 'locked_flag' | 'mine_hit';

export type PlayerRoundStatus = 'PLAYING' | 'FINISHED' | 'WON' | 'LOST_MINE' | 'FORFEITED' | 'ENDED';

export type MatchPhase = 'COUNTDOWN' | 'ACTIVE' | 'INTERMISSION' | 'ENDED';

export type RoundEndReason =
  | 'SOLVED_FIRST'
  | 'OPPONENT_HIT_MINE'
  | 'LOWER_FINAL_TIME'
  | 'OPPONENT_EXCEEDED_TIME'
  | 'FORFEIT'
  | 'DRAW';

export interface CellDelta {
  readonly x: number;
  readonly y: number;
  readonly state: DeltaCellState;
  readonly value?: number;
}

export interface SyncCell {
  readonly x: number;
  readonly y: number;
  readonly state: Exclude<PublicCellState, 'hidden'>;
  readonly value?: number;
}

export interface ClickCounts {
  readonly left: number;
  readonly right: number;
  readonly chord: number;
  readonly wasted: number;
}

export interface UserProfile {
  readonly userId: string;
  readonly username: string;
  readonly isGuest: boolean;
  readonly noGuessElo?: number;
  readonly classicElo?: number;
  readonly noGuessWins?: number;
  readonly noGuessLosses?: number;
  readonly noGuessDraws?: number;
  readonly classicWins?: number;
  readonly classicLosses?: number;
  readonly classicDraws?: number;
  /** Registered users only; defaults to true (public). Omitted for guests. */
  readonly isProfilePublic?: boolean;
  /** Default visibility for future Daily plays; defaults to true (public). */
  readonly dailyDefaultPublic?: boolean;
  readonly noGuessBestTimeMs?: number | null;
  readonly classicBestTimeMs?: number | null;
  readonly createdAtMs: number;
}

export interface MatchPlayerInfo {
  readonly userId: string;
  readonly username: string;
  readonly isGuest: boolean;
  /** Present only in Ranked matches; omitted in Unranked and Custom matches. */
  readonly elo?: number;
  readonly connected: boolean;
}

export interface ActiveRoomSummary {
  readonly roomCode: string;
  readonly role: 'host' | 'guest';
  readonly memberCount: number;
  readonly maxMembers: number;
  readonly status: 'LOBBY' | 'IN_MATCH';
}

export interface RoomMemberInfo {
  readonly userId: string;
  readonly username: string;
  readonly isGuest: boolean;
  readonly noGuessElo?: number;
  readonly classicElo?: number;
  readonly isHost: boolean;
  readonly ready: boolean;
  readonly connected: boolean;
}

export interface RoomConfig {
  readonly mode: GameMode;
  readonly boardConfig: BoardConfig;
  readonly bestOf: SeriesLength;
}

export interface RoomBannedUserInfo {
  readonly userId: string;
  readonly username: string;
}

export interface RoomSnapshot {
  readonly roomCode: string;
  readonly config: RoomConfig;
  readonly members: readonly RoomMemberInfo[];
  readonly bannedUsers?: readonly RoomBannedUserInfo[];
  readonly status: 'LOBBY' | 'IN_MATCH';
  readonly activeMatchId: string | null;
  readonly sharePath: string;
  readonly createdAtMs: number;
}

export interface TournamentMatchMeta {
  readonly tournamentId: string;
  readonly tournamentCode: string;
  readonly tournamentName: string;
  readonly roundNumber: number;
  readonly roundLabel: string;
  readonly matchSlotId: string;
  readonly isPublic: boolean;
}

export interface TournamentConfig {
  readonly name: string;
  readonly mode: GameMode;
  readonly boardConfig: BoardConfig;
  readonly bestOf: SeriesLength;
  readonly maxPlayers: TournamentSize;
  readonly isPublic: boolean;
}

export interface TournamentParticipant {
  readonly userId: string;
  readonly username: string;
  readonly isGuest: boolean;
  readonly isHost: boolean;
  readonly ready: boolean;
  readonly connected: boolean;
  readonly seed: number | null;
  readonly joinedAtMs: number;
}

export interface TournamentMatchPlayer {
  readonly userId: string;
  readonly username: string;
  readonly isGuest: boolean;
  readonly seed: number;
}

export interface TournamentMatchSlot {
  readonly slotId: string;
  readonly roundNumber: number;
  readonly roundLabel: string;
  readonly matchIndex: number;
  readonly playerA: TournamentMatchPlayer | null;
  readonly playerB: TournamentMatchPlayer | null;
  readonly status: TournamentMatchSlotStatus;
  readonly readyUserIds: readonly string[];
  readonly matchId: string | null;
  readonly scores: Readonly<Record<string, number>>;
  readonly winnerUserId: string | null;
  readonly replayIds: readonly string[];
  readonly nextSlotId: string | null;
  readonly nextSlotSide: 'A' | 'B' | null;
  readonly note?: string;
}

export interface TournamentStanding {
  readonly placement: number;
  readonly placementLabel: string;
  readonly userId: string;
  readonly username: string;
  readonly isGuest: boolean;
  readonly wins: number;
  readonly losses: number;
}

export interface TournamentSnapshot {
  readonly tournamentId: string;
  readonly tournamentCode: string;
  readonly sharePath: string;
  readonly hostUserId: string;
  readonly status: TournamentStatus;
  readonly config: TournamentConfig;
  readonly participants: readonly TournamentParticipant[];
  readonly bannedUsers?: readonly RoomBannedUserInfo[];
  readonly bracketSize: number;
  readonly totalRounds: number;
  readonly matches: readonly TournamentMatchSlot[];
  readonly standings: readonly TournamentStanding[];
  readonly winnerUserId: string | null;
  readonly createdAtMs: number;
  readonly startedAtMs: number | null;
  readonly endedAtMs: number | null;
}

export interface TournamentSummary {
  readonly tournamentId: string;
  readonly tournamentCode: string;
  readonly name: string;
  readonly hostUsername: string;
  readonly status: TournamentStatus;
  readonly mode: GameMode;
  readonly boardConfig: BoardConfig;
  readonly bestOf: SeriesLength;
  readonly participantCount: number;
  readonly maxPlayers: TournamentSize;
  readonly isPublic: boolean;
  readonly createdAtMs: number;
  readonly winnerUsername: string | null;
}

export interface ActiveTournamentSummary {
  readonly tournamentId: string;
  readonly tournamentCode: string;
  readonly name: string;
  readonly role: 'host' | 'player';
  readonly status: TournamentStatus;
  readonly participantCount: number;
  readonly maxPlayers: TournamentSize;
  readonly hasReadyMatch: boolean;
}

export interface TournamentsListResponse {
  readonly tournaments: readonly TournamentSummary[];
}

export interface TournamentDetailResponse {
  readonly tournament: TournamentSnapshot;
}

export interface SeriesScores {
  readonly [userId: string]: number;
}

/** Sanitized opponent snapshot: strictly NO cell coordinates or mini-map. */
export interface OpponentProgress {
  readonly userId: string;
  readonly percentCleared: number;
  readonly revealedSafeCount: number;
  readonly totalSafeCells: number;
  readonly remainingMinesEstimate: number;
  readonly flagCount: number;
  readonly clicks: ClickCounts;
  readonly mistakeCount: number;
  readonly penaltyMs: number;
  readonly lockoutEndsAtMs?: number | null;
  readonly status: PlayerRoundStatus;
  readonly finishedAtMs: number | null;
  readonly finalTimeMs: number | null;
  readonly connected: boolean;
}

export interface ClassicChaseInfo {
  readonly leaderUserId: string;
  readonly leaderFinalTimeMs: number;
  readonly chasingUserId: string;
  readonly deadlineMs: number;
  readonly chasingMistakeCount: number;
  readonly chasingPenaltyMs: number;
}

export interface SelfSyncState {
  readonly cells: readonly SyncCell[];
  readonly revealedSafeCount: number;
  readonly totalSafeCells: number;
  readonly flagCount: number;
  readonly remainingMinesEstimate: number;
  readonly mistakeCount: number;
  readonly penaltyMs: number;
  readonly lockoutEndsAtMs?: number | null;
  readonly elapsedMs: number;
  readonly status: PlayerRoundStatus;
  readonly finishedAtMs: number | null;
  readonly finalTimeMs: number | null;
  readonly clicks: ClickCounts;
}

export interface PlayerRoundStats {
  readonly userId: string;
  readonly username: string;
  readonly status: PlayerRoundStatus;
  readonly completionTimeMs: number | null;
  readonly elapsedMs: number;
  readonly penaltyMs: number;
  readonly finalTimeMs: number | null;
  readonly threeBv: number;
  readonly threeBvPerSec: number;
  readonly efficiency: number;
  readonly clicks: ClickCounts;
  readonly flagCount: number;
  readonly mistakeCount: number;
  readonly revealedSafeCount: number;
  readonly totalSafeCells: number;
}

export interface EloDelta {
  readonly userId: string;
  readonly pool: GameMode;
  readonly before: number;
  readonly after: number;
  readonly delta: number;
}

export interface ReplayMove {
  readonly userId: string;
  readonly offsetMs: number;
  readonly type: 'auto_start' | 'reveal' | 'flag' | 'chord' | 'forfeit';
  readonly x: number;
  readonly y: number;
  readonly flagged?: boolean;
}

export interface StoredReplay {
  readonly replayId: string;
  readonly matchId: string;
  readonly roundNumber: number;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly boardConfig: BoardConfig;
  readonly seed: string;
  readonly mines: readonly number[];
  readonly startCell: Point;
  readonly threeBv: number;
  readonly noGuessFallback: boolean;
  readonly createdAtMs: number;
  readonly players: readonly MatchPlayerInfo[];
  readonly winnerUserId: string | null;
  readonly reason: RoundEndReason;
  readonly stats: readonly PlayerRoundStats[];
  readonly moves: readonly ReplayMove[];
  readonly isDaily?: boolean;
  readonly dailyDate?: string;
  readonly isDailyRetry?: boolean;
  readonly isPublic?: boolean;
  readonly initialRevealed?: readonly number[];
  readonly initialFlagged?: readonly number[];
  readonly focusRegion?: DailyPuzzleFocusRegion;
  readonly tournament?: TournamentMatchMeta;
}

export interface MatchSummaryPlayer {
  readonly userId: string;
  readonly username: string;
  readonly isGuest?: boolean;
  readonly eloBefore?: number;
  readonly eloAfter?: number;
  readonly bestClearTimeMs?: number | null;
  readonly avgClearTimeMs?: number | null;
  readonly clearsCount?: number;
  readonly totalMistakes?: number;
  readonly totalPenaltyMs?: number;
  readonly roundsPlayed?: number;
}

export interface MatchSummaryRecord {
  readonly matchId: string;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly boardConfig: BoardConfig;
  readonly bestOf: SeriesLength;
  readonly players: readonly MatchSummaryPlayer[];
  readonly winnerUserId: string | null;
  readonly finalScores: SeriesScores;
  readonly replayIds: readonly string[];
  readonly createdAtMs: number;
  readonly endedAtMs: number;
  readonly tournament?: TournamentMatchMeta;
}

// ============================================================================
// Client -> Server Payloads
// ============================================================================

export interface AuthHelloPayload {
  readonly token: string;
  readonly protocolVersion: number;
}

export interface PingPayload {
  readonly clientTimeMs: number;
}

export interface QueueJoinPayload {
  readonly mode: GameMode;
  /** Defaults to true (Ranked) when omitted. */
  readonly ranked?: boolean;
}

export interface QueueLeavePayload {}

export interface RoomCreatePayload {
  readonly mode?: GameMode;
  readonly boardConfig?: BoardConfig;
  readonly bestOf?: SeriesLength;
}

export interface RoomJoinPayload {
  readonly roomCode: string;
}

export interface RoomReclaimPayload {
  readonly roomCode?: string;
}

export interface RoomLeavePayload {}

export interface RoomUpdateConfigPayload {
  readonly mode?: GameMode;
  readonly boardConfig?: BoardConfig;
  readonly bestOf?: SeriesLength;
}

export interface RoomReadyPayload {
  readonly ready: boolean;
}

export interface RoomKickPayload {
  readonly targetUserId: string;
}

export interface RoomUnbanPayload {
  readonly targetUserId: string;
}

export interface RoomStartPayload {}

export interface RoomRematchPayload {}

export interface TournamentCreatePayload {
  readonly name?: string;
  readonly mode?: GameMode;
  readonly boardConfig?: BoardConfig;
  readonly bestOf?: SeriesLength;
  readonly maxPlayers?: TournamentSize;
  readonly isPublic?: boolean;
}

export interface TournamentJoinPayload {
  readonly tournamentCode: string;
}

export interface TournamentLeavePayload {
  readonly tournamentCode?: string;
}

export interface TournamentUpdateConfigPayload {
  readonly name?: string;
  readonly mode?: GameMode;
  readonly boardConfig?: BoardConfig;
  readonly bestOf?: SeriesLength;
  readonly maxPlayers?: TournamentSize;
  readonly isPublic?: boolean;
}

export interface TournamentReadyPayload {
  readonly ready: boolean;
}

export interface TournamentKickPayload {
  readonly targetUserId: string;
}

export interface TournamentUnbanPayload {
  readonly targetUserId: string;
}

export interface TournamentStartPayload {}

export interface TournamentPlayMatchPayload {
  readonly slotId: string;
}

export interface TournamentCancelPlayMatchPayload {
  readonly slotId: string;
}

export interface TournamentConvertRoomPayload {
  readonly name?: string;
  readonly maxPlayers?: TournamentSize;
  readonly isPublic?: boolean;
}

export interface GameRevealPayload {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly x: number;
  readonly y: number;
  readonly seq?: number;
}

export interface GameFlagPayload {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly x: number;
  readonly y: number;
  readonly flagged: boolean;
  readonly seq?: number;
}

export interface GameChordPayload {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly x: number;
  readonly y: number;
  readonly seq?: number;
}

export interface GameForfeitPayload {
  readonly matchId: string;
}

export interface RoundNextPayload {
  readonly matchId: string;
  readonly roundNumber: number;
}

export interface C2SPayloadMap {
  [C2S_EVENTS.AUTH_HELLO]: AuthHelloPayload;
  [C2S_EVENTS.PING]: PingPayload;
  [C2S_EVENTS.QUEUE_JOIN]: QueueJoinPayload;
  [C2S_EVENTS.QUEUE_LEAVE]: QueueLeavePayload;
  [C2S_EVENTS.ROOM_CREATE]: RoomCreatePayload;
  [C2S_EVENTS.ROOM_JOIN]: RoomJoinPayload;
  [C2S_EVENTS.ROOM_RECLAIM]: RoomReclaimPayload;
  [C2S_EVENTS.ROOM_LEAVE]: RoomLeavePayload;
  [C2S_EVENTS.ROOM_UPDATE_CONFIG]: RoomUpdateConfigPayload;
  [C2S_EVENTS.ROOM_READY]: RoomReadyPayload;
  [C2S_EVENTS.ROOM_KICK]: RoomKickPayload;
  [C2S_EVENTS.ROOM_UNBAN]: RoomUnbanPayload;
  [C2S_EVENTS.ROOM_START]: RoomStartPayload;
  [C2S_EVENTS.ROOM_REMATCH]: RoomRematchPayload;
  [C2S_EVENTS.TOURNAMENT_CREATE]: TournamentCreatePayload;
  [C2S_EVENTS.TOURNAMENT_JOIN]: TournamentJoinPayload;
  [C2S_EVENTS.TOURNAMENT_LEAVE]: TournamentLeavePayload;
  [C2S_EVENTS.TOURNAMENT_UPDATE_CONFIG]: TournamentUpdateConfigPayload;
  [C2S_EVENTS.TOURNAMENT_READY]: TournamentReadyPayload;
  [C2S_EVENTS.TOURNAMENT_KICK]: TournamentKickPayload;
  [C2S_EVENTS.TOURNAMENT_UNBAN]: TournamentUnbanPayload;
  [C2S_EVENTS.TOURNAMENT_START]: TournamentStartPayload;
  [C2S_EVENTS.TOURNAMENT_PLAY_MATCH]: TournamentPlayMatchPayload;
  [C2S_EVENTS.TOURNAMENT_CANCEL_PLAY_MATCH]: TournamentCancelPlayMatchPayload;
  [C2S_EVENTS.TOURNAMENT_CONVERT_ROOM]: TournamentConvertRoomPayload;
  [C2S_EVENTS.GAME_REVEAL]: GameRevealPayload;
  [C2S_EVENTS.GAME_FLAG]: GameFlagPayload;
  [C2S_EVENTS.GAME_CHORD]: GameChordPayload;
  [C2S_EVENTS.GAME_FORFEIT]: GameForfeitPayload;
  [C2S_EVENTS.ROUND_NEXT]: RoundNextPayload;
}

// ============================================================================
// Server -> Client Payloads
// ============================================================================

export interface AuthOkPayload {
  readonly user: UserProfile;
  readonly protocolVersion: number;
  readonly serverNowMs: number;
  readonly activeRoomCode: string | null;
  readonly activeRoom?: ActiveRoomSummary | null;
  readonly activeTournamentCode?: string | null;
  readonly activeTournament?: ActiveTournamentSummary | null;
  readonly activeMatchId: string | null;
  readonly queueMode: GameMode | null;
  readonly queueRanked: boolean | null;
  readonly onlineCount?: number;
}

export interface PresenceCountPayload {
  readonly onlineCount: number;
}

export interface PongPayload {
  readonly clientTimeMs: number;
  readonly serverNowMs: number;
}

export interface ErrorPayload {
  readonly code: ErrorCode;
  readonly message: string;
  readonly event?: string;
  readonly seq?: number;
}

export interface QueueStatusPayload {
  readonly status: 'QUEUED' | 'IDLE';
  readonly mode: GameMode | null;
  readonly isRanked: boolean | null;
  readonly joinedAtMs: number | null;
  readonly queueSize: number;
  readonly estimatedWaitMs?: number | null;
  readonly boardConfig: BoardConfig;
}

export interface RoomStatePayload {
  readonly room: RoomSnapshot;
}

export interface RoomMembershipPayload {
  readonly activeRoom: ActiveRoomSummary | null;
}

export interface RoomReplacedPayload {
  readonly roomCode: string;
  readonly reason: string;
}

export interface RoomClosedPayload {
  readonly roomCode: string;
  readonly reason: string;
}

export interface TournamentStatePayload {
  readonly tournament: TournamentSnapshot;
}

export interface TournamentClosedPayload {
  readonly tournamentCode: string;
  readonly reason: string;
}

export interface TournamentMembershipPayload {
  readonly activeTournament: ActiveTournamentSummary | null;
}

export interface MatchFoundPayload {
  readonly matchId: string;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly boardConfig: BoardConfig;
  readonly bestOf: SeriesLength;
  readonly players: readonly MatchPlayerInfo[];
  readonly roomCode: string | null;
  readonly tournament?: TournamentMatchMeta;
  readonly joinAtMs?: number;
  readonly serverNowMs?: number;
}

/** NO seed, NO mine positions. */
export interface MatchCountdownPayload {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly bestOf: SeriesLength;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly boardConfig: BoardConfig;
  readonly startCell: Point;
  readonly countdownStartMs: number;
  readonly playStartMs: number;
  readonly serverNowMs: number;
  readonly scores: SeriesScores;
  readonly players: readonly MatchPlayerInfo[];
  readonly noGuessFallback: boolean;
}

/** NO seed, NO mine positions. */
export interface MatchStartedPayload {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly playStartMs: number;
  readonly serverNowMs: number;
  readonly initialDeltas: readonly CellDelta[];
  readonly revealedSafeCount: number;
  readonly totalSafeCells: number;
  readonly remainingMinesEstimate: number;
}

/** Delta updates only — NO full board broadcast, NO unrevealed mines. */
export interface BoardDeltaPayload {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly ackSeq?: number;
  readonly deltas: readonly CellDelta[];
  readonly revealedSafeCount: number;
  readonly totalSafeCells: number;
  readonly flagCount: number;
  readonly remainingMinesEstimate: number;
  readonly mistakeCount: number;
  readonly penaltyMs: number;
  readonly lockoutEndsAtMs?: number | null;
  readonly elapsedMs: number;
  readonly status: PlayerRoundStatus;
  readonly finishedAtMs: number | null;
  readonly finalTimeMs: number | null;
  readonly clicks: ClickCounts;
  readonly serverNowMs: number;
}

export interface FlagReconcilePayload {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly ackSeq?: number;
  readonly x: number;
  readonly y: number;
  readonly state: PublicCellState;
  readonly flagCount: number;
  readonly remainingMinesEstimate: number;
  readonly reason: string;
  readonly serverNowMs: number;
}

export interface OpponentProgressPayload extends OpponentProgress {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly serverNowMs: number;
}

export interface OpponentConnectionPayload {
  readonly matchId: string;
  readonly userId: string;
  readonly connected: boolean;
  readonly serverNowMs: number;
}

export interface ClassicChasePayload extends ClassicChaseInfo {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly serverNowMs: number;
}

/** Restores full public player board state on reconnect. NO unrevealed mines, NO seed. */
export interface BoardSyncPayload {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly bestOf: SeriesLength;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly roomCode: string | null;
  readonly tournament?: TournamentMatchMeta;
  readonly boardConfig: BoardConfig;
  readonly startCell: Point;
  readonly phase: MatchPhase;
  readonly countdownStartMs: number;
  readonly playStartMs: number;
  readonly serverNowMs: number;
  readonly scores: SeriesScores;
  readonly players: readonly MatchPlayerInfo[];
  readonly noGuessFallback: boolean;
  readonly self: SelfSyncState;
  readonly opponent: OpponentProgress;
  readonly chase: ClassicChaseInfo | null;
  readonly nextRoundStartsAtMs?: number | null;
  readonly intermissionReadyUserIds?: readonly string[];
}

/** First point where seed and mine positions are legally revealed. */
export interface RoundEndedPayload {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly bestOf: SeriesLength;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly winnerUserId: string | null;
  readonly reason: RoundEndReason;
  readonly seed: string;
  readonly mines: readonly number[];
  readonly threeBv: number;
  readonly noGuessFallback: boolean;
  readonly stats: readonly PlayerRoundStats[];
  readonly scores: SeriesScores;
  readonly seriesComplete: boolean;
  readonly nextRoundStartsAtMs: number | null;
  readonly replayId: string;
  readonly endedAtMs: number;
  readonly serverNowMs: number;
}

export interface RoundReadyStatePayload {
  readonly matchId: string;
  readonly roundNumber: number;
  readonly readyUserIds: readonly string[];
  readonly nextRoundStartsAtMs: number | null;
  readonly serverNowMs: number;
}

export interface MatchEndedPayload {
  readonly matchId: string;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly winnerUserId: string | null;
  readonly finalScores: SeriesScores;
  readonly eloChanges: readonly EloDelta[];
  readonly replayIds: readonly string[];
  readonly roomCode: string | null;
  readonly tournament?: TournamentMatchMeta;
  readonly serverNowMs: number;
}

export interface S2CPayloadMap {
  [S2C_EVENTS.AUTH_OK]: AuthOkPayload;
  [S2C_EVENTS.PONG]: PongPayload;
  [S2C_EVENTS.ERROR]: ErrorPayload;
  [S2C_EVENTS.PRESENCE_COUNT]: PresenceCountPayload;
  [S2C_EVENTS.QUEUE_STATUS]: QueueStatusPayload;
  [S2C_EVENTS.ROOM_STATE]: RoomStatePayload;
  [S2C_EVENTS.ROOM_MEMBERSHIP]: RoomMembershipPayload;
  [S2C_EVENTS.ROOM_REPLACED]: RoomReplacedPayload;
  [S2C_EVENTS.ROOM_CLOSED]: RoomClosedPayload;
  [S2C_EVENTS.TOURNAMENT_STATE]: TournamentStatePayload;
  [S2C_EVENTS.TOURNAMENT_CLOSED]: TournamentClosedPayload;
  [S2C_EVENTS.TOURNAMENT_MEMBERSHIP]: TournamentMembershipPayload;
  [S2C_EVENTS.MATCH_FOUND]: MatchFoundPayload;
  [S2C_EVENTS.MATCH_COUNTDOWN]: MatchCountdownPayload;
  [S2C_EVENTS.MATCH_STARTED]: MatchStartedPayload;
  [S2C_EVENTS.BOARD_DELTA]: BoardDeltaPayload;
  [S2C_EVENTS.FLAG_RECONCILE]: FlagReconcilePayload;
  [S2C_EVENTS.OPPONENT_PROGRESS]: OpponentProgressPayload;
  [S2C_EVENTS.OPPONENT_CONNECTION]: OpponentConnectionPayload;
  [S2C_EVENTS.CLASSIC_CHASE]: ClassicChasePayload;
  [S2C_EVENTS.BOARD_SYNC]: BoardSyncPayload;
  [S2C_EVENTS.ROUND_ENDED]: RoundEndedPayload;
  [S2C_EVENTS.ROUND_READY_STATE]: RoundReadyStatePayload;
  [S2C_EVENTS.MATCH_ENDED]: MatchEndedPayload;
}

export type WSMessage<E extends string = string, P = unknown> = {
  readonly event: E;
  readonly payload: P;
};

export type C2SMessage<E extends C2SEventName = C2SEventName> = {
  readonly event: E;
  readonly payload: C2SPayloadMap[E];
};

export type S2CMessage<E extends S2CEventName = S2CEventName> = {
  readonly event: E;
  readonly payload: S2CPayloadMap[E];
};

// ============================================================================
// HTTP REST API DTOs
// ============================================================================

export interface AuthResponse {
  readonly token: string;
  readonly user: UserProfile;
}

export interface GuestAuthRequest {
  readonly displayName?: string;
}

export interface RegisterRequest {
  readonly username: string;
  readonly password: string;
}

export interface LoginRequest {
  readonly username: string;
  readonly password: string;
}

export interface LeaderboardEntry {
  readonly rank: number;
  readonly userId: string;
  readonly username: string;
  readonly isGuest: boolean;
  readonly elo: number;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
}

export interface LeaderboardResponse {
  readonly mode: GameMode;
  readonly entries: readonly LeaderboardEntry[];
}

export interface RecentMatchesResponse {
  readonly matches: readonly MatchSummaryRecord[];
}

export interface HealthResponse {
  readonly ok: true;
  readonly protocolVersion: number;
  readonly serverNowMs: number;
  readonly activeMatches: number;
  readonly activeRooms: number;
  readonly onlinePlayers?: number;
}

export interface EloHistoryPoint {
  readonly matchId: string;
  readonly timestampMs: number;
  readonly elo: number;
  readonly delta: number;
}

export interface ProfileModeStats {
  readonly mode: GameMode;
  readonly scope: ProfileStatsScope;
  readonly matchesPlayed: number;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  readonly winRate: number;
  readonly bestClearTimeMs: number | null;
  readonly avgClearTimeMs: number | null;
  readonly avgMistakes: number | null;
  readonly avgPenaltyMs: number | null;
  /** Present only for Ranked or Both (showing Ranked rating, never Unranked MMR). */
  readonly elo?: number;
  readonly peakElo?: number;
  readonly leaderboardRank?: number | null;
}

export interface ProfileResponse {
  readonly userId: string;
  readonly username: string;
  readonly createdAtMs: number;
  readonly isProfilePublic: boolean;
  readonly isOwner: boolean;
  readonly isOnline: boolean;
  readonly isPrivateRestricted: boolean;
  readonly scope: ProfileStatsScope;
  readonly stats?: {
    readonly no_guess: ProfileModeStats;
    readonly classic: ProfileModeStats;
  };
  readonly eloHistory?: {
    readonly no_guess: readonly EloHistoryPoint[];
    readonly classic: readonly EloHistoryPoint[];
  };
  readonly dailyStreaks?: DailyStreakSummary;
}

export interface ProfileMatchHistoryItem {
  readonly matchId: string;
  readonly mode: GameMode;
  readonly isRanked: boolean;
  readonly boardConfig: BoardConfig;
  readonly bestOf: SeriesLength;
  readonly outcome: 'WIN' | 'LOSS' | 'DRAW';
  readonly selfScore: number;
  readonly opponentScore: number;
  readonly opponent: {
    readonly userId: string;
    readonly username: string;
    readonly isGuest: boolean;
  };
  readonly clearTimeMs: number | null;
  readonly eloDelta: number | null;
  readonly replayId: string | null;
  readonly replayIds?: readonly string[];
  readonly endedAtMs: number;
  readonly tournament?: TournamentMatchMeta;
}

export interface ProfileMatchesResponse {
  readonly userId: string;
  readonly username: string;
  readonly isPrivateRestricted: boolean;
  readonly queue: MatchHistoryQueueFilter;
  readonly mode: MatchHistoryModeFilter;
  readonly total: number;
  readonly matches: readonly ProfileMatchHistoryItem[];
}

export interface ProfileVisibilityResponse {
  readonly user: UserProfile;
  readonly isProfilePublic: boolean;
}

export type SoloPresetId = 'beginner' | 'intermediate' | 'expert' | 'custom';

export interface SoloRunRecord {
  readonly id: string;
  readonly mode: GameMode;
  readonly preset: SoloPresetId;
  readonly boardConfig: BoardConfig;
  readonly seed: string;
  readonly mines: readonly number[];
  readonly startCell: Point;
  readonly threeBv: number;
  readonly noGuessFallback: boolean;
  readonly won: boolean;
  readonly elapsedMs: number;
  readonly penaltyMs: number;
  readonly finalTimeMs: number;
  readonly mistakeCount: number;
  readonly clicks: ClickCounts;
  readonly flagCount: number;
  readonly threeBvPerSec: number;
  readonly efficiency: number;
  readonly moves: readonly ReplayMove[];
  readonly createdAtMs: number;
}

export interface SoloRunsResponse {
  readonly runs: readonly SoloRunRecord[];
}

export type UserSoundPresetId = 'off' | 'mat_tok' | 'thock' | 'soft_drop' | 'muted_retro';
export type MatchProgressDisplay = 'both' | 'opponent' | 'self';

export interface UserSettings {
  readonly soundPreset: UserSoundPresetId;
  readonly soundVolume: number;
  readonly enableAnimations: boolean;
  readonly leftClickChord: boolean;
  readonly matchProgressDisplay: MatchProgressDisplay;
  readonly dangerAlertEnabled: boolean;
  readonly isProfilePublic: boolean;
  readonly dailyDefaultPublic: boolean;
  readonly lastLobbyMode?: GameMode;
  readonly lastLobbyRanked?: boolean | null;
  readonly lastSoloMode?: GameMode;
  readonly lastSoloPreset?: SoloPresetId;
  readonly lastSoloCustomWidth?: number;
  readonly lastSoloCustomHeight?: number;
  readonly lastSoloCustomMines?: number;
}

export interface UserSettingsResponse {
  readonly settings: UserSettings;
}

// ============================================================================
// Daily Challenge DTOs
// ============================================================================

export type DailyAttemptStatus = 'SOLVED' | 'DNF';
export type DailyPuzzleTechnique = 'minecount' | 'tank' | 'subset';

export interface DailyPuzzleFocusRegion {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface StoredDailyPuzzle {
  readonly date: string;
  readonly version: number;
  readonly boardConfig: BoardConfig;
  readonly seed: string;
  readonly mines: readonly number[];
  readonly startCell: Point;
  readonly initialRevealed: readonly number[];
  readonly initialFlagged: readonly number[];
  readonly remainingMines: number;
  readonly remainingCells: number;
  readonly remainingSafeCells: number;
  readonly threeBv: number;
  readonly focusRegion: DailyPuzzleFocusRegion;
  readonly technique: DailyPuzzleTechnique;
  readonly generatedAtMs: number;
}

export interface DailyAttemptRecord {
  readonly date: string;
  readonly userId: string;
  readonly username: string;
  readonly status: DailyAttemptStatus;
  readonly retrySolved?: boolean;
  readonly retryReplayIds?: readonly string[];
  readonly timeMs: number | null;
  readonly clicks: number;
  readonly threeBv: number;
  readonly threeBvPerSec: number;
  readonly finishedAt: number;
  readonly replayId: string;
  readonly isReplayPublic: boolean;
}

export interface DailyStreakSummary {
  readonly boardStreak: number;
  readonly maxBoardStreak: number;
  readonly lastBoardSolvedDate: string | null;
  readonly loginStreak: number;
  readonly maxLoginStreak: number;
  readonly lastLoginDate: string | null;
  readonly bestDailyTimeMs: number | null;
  readonly totalDailySolved: number;
}

export interface DailyLeaderboardEntry {
  readonly rank: number;
  readonly userId: string;
  readonly username: string;
  readonly timeMs: number;
  readonly clicks: number;
  readonly threeBv: number;
  readonly threeBvPerSec: number;
  readonly finishedAt: number;
  readonly replayId: string | null;
  readonly isReplayPublic: boolean;
}

export interface DailyOverviewResponse {
  readonly date: string;
  readonly todayUtc?: string;
  readonly nextResetAtMs: number;
  readonly mode: 'no_guess';
  readonly boardConfig: BoardConfig;
  readonly remainingMines?: number;
  readonly remainingCells?: number;
  readonly technique?: DailyPuzzleTechnique;
  readonly puzzleVersion?: number;
  readonly myAttempt: DailyAttemptRecord | null;
  readonly myRank: number | null;
  readonly streaks: DailyStreakSummary | null;
  readonly leaderboard: readonly DailyLeaderboardEntry[];
}

export interface DailyStartResponse {
  readonly date: string;
  readonly nextResetAtMs: number;
  readonly isPractice: boolean;
  readonly mode: 'no_guess';
  readonly boardConfig: BoardConfig;
  readonly seed: string;
  readonly mines: readonly number[];
  readonly startCell: Point;
  readonly initialRevealed?: readonly number[];
  readonly initialFlagged?: readonly number[];
  readonly remainingMines?: number;
  readonly remainingCells?: number;
  readonly focusRegion?: DailyPuzzleFocusRegion;
  readonly technique?: DailyPuzzleTechnique;
  readonly puzzleVersion?: number;
  readonly threeBv: number;
  readonly streaks: DailyStreakSummary;
}

export interface DailySubmitRequest {
  readonly date: string;
  readonly moves: readonly ReplayMove[];
  readonly elapsedMs: number;
  readonly forfeited?: boolean;
}

export interface DailySubmitResponse {
  readonly date: string;
  readonly isPractice: boolean;
  readonly status: DailyAttemptStatus;
  readonly timeMs: number | null;
  readonly clicks: number;
  readonly threeBv: number;
  readonly threeBvPerSec: number;
  readonly attempt: DailyAttemptRecord;
  readonly myRank: number | null;
  readonly streaks: DailyStreakSummary;
  readonly replayId: string;
  readonly isReplayPublic?: boolean;
}

export interface DailyShareResponse {
  readonly date: string;
  readonly replayId: string;
  readonly isReplayPublic: boolean;
  readonly sharePath: string;
}

export interface DailyActivityResponse {
  readonly date: string;
  readonly streaks: DailyStreakSummary;
}

export interface DailyCalendarEntry {
  readonly date: string;
  readonly status: DailyAttemptStatus;
  readonly retrySolved?: boolean;
  readonly timeMs: number | null;
  readonly isReplayPublic: boolean;
}

export interface DailyHistoryResponse {
  readonly todayUtc: string;
  readonly minDate: string;
  readonly entries: readonly DailyCalendarEntry[];
  readonly streaks: DailyStreakSummary | null;
}

export interface DailyVisibilityResponse {
  readonly date: string;
  readonly replayId: string;
  readonly isReplayPublic: boolean;
  readonly sharePath: string;
}

export interface DailyDefaultVisibilityResponse {
  readonly dailyDefaultPublic: boolean;
  readonly user: UserProfile;
}

export interface DailyBulkVisibilityResponse {
  readonly isPublic: boolean;
  readonly updatedDays: number;
  readonly updatedReplays: number;
}
