import {
  C2S_EVENTS,
  CUSTOM_BOARD_LIMITS,
  ERROR_CODES,
  GAME_MODES,
  SERIES_LENGTHS,
  TOURNAMENT_SIZES,
  type BoardConfig,
  type C2SEventName,
  type C2SPayloadMap,
  type ErrorCode,
  type GameMode,
  type SeriesLength,
  type TournamentSize,
} from './contract';

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: ErrorCode; readonly message: string };

const C2S_EVENT_SET = new Set<string>(Object.values(C2S_EVENTS));

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && Number.isSafeInteger(v);
}

function isPosInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && Number.isSafeInteger(v);
}

function isNonEmptyString(v: unknown, maxLen = 128): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= maxLen;
}

function isOptionalSeq(v: unknown): v is number | undefined {
  return v === undefined || isNonNegInt(v);
}

export function isGameMode(v: unknown): v is GameMode {
  return typeof v === 'string' && (GAME_MODES as readonly string[]).includes(v);
}

export function isSeriesLength(v: unknown): v is SeriesLength {
  return typeof v === 'number' && (SERIES_LENGTHS as readonly number[]).includes(v);
}

export function isTournamentSize(v: unknown): v is TournamentSize {
  return typeof v === 'number' && (TOURNAMENT_SIZES as readonly number[]).includes(v);
}

export function validateTournamentName(input: unknown): ValidationResult<string> {
  if (typeof input !== 'string') {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Tournament name must be a string' };
  }
  const trimmed = input.trim();
  if (trimmed.length < 1 || trimmed.length > 48) {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Tournament name must be 1-48 characters' };
  }
  return { ok: true, value: trimmed };
}

export function getMineCountBounds(
  width: number,
  height: number,
  mode: GameMode = 'classic',
): { readonly minMines: number; readonly maxMines: number; readonly maxDensityPct: number } {
  const safeW = Math.max(
    CUSTOM_BOARD_LIMITS.minWidth,
    Math.min(CUSTOM_BOARD_LIMITS.maxWidth, Math.floor(Number.isFinite(width) ? width : 16)),
  );
  const safeH = Math.max(
    CUSTOM_BOARD_LIMITS.minHeight,
    Math.min(CUSTOM_BOARD_LIMITS.maxHeight, Math.floor(Number.isFinite(height) ? height : 16)),
  );
  const totalCells = safeW * safeH;
  const hardMax = Math.max(
    1,
    totalCells - CUSTOM_BOARD_LIMITS.reservedStartSafeCells - CUSTOM_BOARD_LIMITS.minExtraSafeCells,
  );
  const maxDensity =
    mode === 'no_guess'
      ? CUSTOM_BOARD_LIMITS.maxMineDensityNoGuess
      : CUSTOM_BOARD_LIMITS.maxMineDensityClassic;
  const maxMines = Math.max(1, Math.min(hardMax, Math.floor(totalCells * maxDensity)));
  const minMines = Math.min(
    maxMines,
    Math.max(CUSTOM_BOARD_LIMITS.minMines, Math.floor(totalCells * CUSTOM_BOARD_LIMITS.minMineDensity)),
  );
  return {
    minMines,
    maxMines,
    maxDensityPct: Math.round(maxDensity * 100),
  };
}

export function validateCustomBoardConfig(
  input: unknown,
  mode: GameMode = 'classic',
): ValidationResult<BoardConfig> {
  if (!isPlainObject(input)) {
    return { ok: false, code: ERROR_CODES.INVALID_BOARD_CONFIG, message: 'Board config must be an object' };
  }
  const { width, height, mines } = input;
  if (!isPosInt(width) || !isPosInt(height) || !isPosInt(mines)) {
    return {
      ok: false,
      code: ERROR_CODES.INVALID_BOARD_CONFIG,
      message: 'width, height, and mines must be positive integers',
    };
  }
  if (
    width < CUSTOM_BOARD_LIMITS.minWidth ||
    width > CUSTOM_BOARD_LIMITS.maxWidth ||
    height < CUSTOM_BOARD_LIMITS.minHeight ||
    height > CUSTOM_BOARD_LIMITS.maxHeight
  ) {
    return {
      ok: false,
      code: ERROR_CODES.INVALID_BOARD_CONFIG,
      message: `Board size must be within ${CUSTOM_BOARD_LIMITS.minWidth}-${CUSTOM_BOARD_LIMITS.maxWidth} x ${CUSTOM_BOARD_LIMITS.minHeight}-${CUSTOM_BOARD_LIMITS.maxHeight}`,
    };
  }
  const { minMines, maxMines } = getMineCountBounds(width, height, mode);
  if (mines < minMines || mines > maxMines) {
    const modeLabel = mode === 'no_guess' ? 'No-Guess' : 'Classic';
    return {
      ok: false,
      code: ERROR_CODES.INVALID_BOARD_CONFIG,
      message: `Mines must be between ${minMines} and ${maxMines} for ${width}x${height} (${modeLabel})`,
    };
  }
  return { ok: true, value: { width, height, mines } };
}

export function validateUsername(input: unknown): ValidationResult<string> {
  if (typeof input !== 'string') {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Username must be a string' };
  }
  const trimmed = input.trim();
  if (trimmed.length < 2 || trimmed.length > 24) {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Username must be 2-24 characters' };
  }
  if (!/^[a-zA-Z0-9 _-]+$/.test(trimmed)) {
    return {
      ok: false,
      code: ERROR_CODES.INVALID_PAYLOAD,
      message: 'Username may only contain letters, numbers, spaces, _ and -',
    };
  }
  return { ok: true, value: trimmed };
}

export function validatePassword(input: unknown): ValidationResult<string> {
  if (typeof input !== 'string' || input.length < 6 || input.length > 128) {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Password must be 6-128 characters' };
  }
  return { ok: true, value: input };
}

export function parseRawWSMessage(
  raw: string,
): ValidationResult<{ event: C2SEventName; payload: unknown }> {
  if (raw.length > 16384) {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Message exceeds maximum size' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Malformed JSON' };
  }
  if (!isPlainObject(parsed) || typeof parsed.event !== 'string') {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Message must contain event string' };
  }
  if (!C2S_EVENT_SET.has(parsed.event)) {
    return { ok: false, code: ERROR_CODES.UNKNOWN_EVENT, message: `Unknown event: ${parsed.event}` };
  }
  const payload = parsed.payload === undefined ? {} : parsed.payload;
  return { ok: true, value: { event: parsed.event as C2SEventName, payload } };
}

export function validateC2SPayload<E extends C2SEventName>(
  event: E,
  payload: unknown,
): ValidationResult<C2SPayloadMap[E]> {
  if (!isPlainObject(payload)) {
    return { ok: false, code: ERROR_CODES.INVALID_PAYLOAD, message: 'Payload must be an object' };
  }
  const fail = (message: string, code: ErrorCode = ERROR_CODES.INVALID_PAYLOAD) => ({
    ok: false as const,
    code,
    message,
  });

  switch (event) {
    case C2S_EVENTS.AUTH_HELLO:
      if (!isNonEmptyString(payload.token, 256) || !isPosInt(payload.protocolVersion)) {
        return fail('auth.hello requires token and protocolVersion');
      }
      return { ok: true, value: { token: payload.token, protocolVersion: payload.protocolVersion } as C2SPayloadMap[E] };

    case C2S_EVENTS.PING:
      if (typeof payload.clientTimeMs !== 'number' || !Number.isFinite(payload.clientTimeMs)) {
        return fail('ping requires finite clientTimeMs');
      }
      return { ok: true, value: { clientTimeMs: payload.clientTimeMs } as C2SPayloadMap[E] };

    case C2S_EVENTS.QUEUE_JOIN:
      if (!isGameMode(payload.mode)) {
        return fail('queue.join requires valid mode');
      }
      if (payload.ranked !== undefined && typeof payload.ranked !== 'boolean') {
        return fail('queue.join ranked flag must be a boolean');
      }
      return {
        ok: true,
        value: { mode: payload.mode, ranked: payload.ranked ?? true } as C2SPayloadMap[E],
      };

    case C2S_EVENTS.QUEUE_LEAVE:
    case C2S_EVENTS.ROOM_LEAVE:
    case C2S_EVENTS.ROOM_START:
    case C2S_EVENTS.ROOM_REMATCH:
      return { ok: true, value: {} as C2SPayloadMap[E] };

    case C2S_EVENTS.ROOM_CREATE:
    case C2S_EVENTS.ROOM_UPDATE_CONFIG: {
      const out: { mode?: GameMode; boardConfig?: BoardConfig; bestOf?: SeriesLength } = {};
      if (payload.mode !== undefined) {
        if (!isGameMode(payload.mode)) return fail('Invalid mode');
        out.mode = payload.mode;
      }
      if (payload.boardConfig !== undefined) {
        const boardRes = validateCustomBoardConfig(payload.boardConfig, out.mode ?? 'classic');
        if (!boardRes.ok) return boardRes;
        out.boardConfig = boardRes.value;
      }
      if (payload.bestOf !== undefined) {
        if (!isSeriesLength(payload.bestOf)) return fail('bestOf must be 1, 3, or 5');
        out.bestOf = payload.bestOf;
      }
      return { ok: true, value: out as C2SPayloadMap[E] };
    }

    case C2S_EVENTS.ROOM_JOIN: {
      if (!isNonEmptyString(payload.roomCode, 16)) {
        return fail('room.join requires roomCode');
      }
      const code = payload.roomCode.trim().toUpperCase();
      if (!/^[A-Z0-9]{4,12}$/.test(code)) {
        return fail('Invalid room code format');
      }
      return { ok: true, value: { roomCode: code } as C2SPayloadMap[E] };
    }

    case C2S_EVENTS.ROOM_RECLAIM: {
      if (payload.roomCode === undefined) {
        return { ok: true, value: {} as C2SPayloadMap[E] };
      }
      if (!isNonEmptyString(payload.roomCode, 16)) {
        return fail('room.reclaim roomCode must be a string');
      }
      const code = payload.roomCode.trim().toUpperCase();
      if (!/^[A-Z0-9]{4,12}$/.test(code)) {
        return fail('Invalid room code format');
      }
      return { ok: true, value: { roomCode: code } as C2SPayloadMap[E] };
    }

    case C2S_EVENTS.ROOM_READY:
      if (typeof payload.ready !== 'boolean') {
        return fail('room.ready requires boolean ready');
      }
      return { ok: true, value: { ready: payload.ready } as C2SPayloadMap[E] };

    case C2S_EVENTS.ROOM_KICK:
      if (!isNonEmptyString(payload.targetUserId, 128)) {
        return fail('room.kick requires targetUserId');
      }
      return { ok: true, value: { targetUserId: payload.targetUserId } as C2SPayloadMap[E] };

    case C2S_EVENTS.ROOM_UNBAN:
      if (!isNonEmptyString(payload.targetUserId, 128)) {
        return fail('room.unban requires targetUserId');
      }
      return { ok: true, value: { targetUserId: payload.targetUserId } as C2SPayloadMap[E] };

    case C2S_EVENTS.TOURNAMENT_START:
      return { ok: true, value: {} as C2SPayloadMap[E] };

    case C2S_EVENTS.TOURNAMENT_CREATE:
    case C2S_EVENTS.TOURNAMENT_UPDATE_CONFIG: {
      const out: {
        name?: string;
        mode?: GameMode;
        boardConfig?: BoardConfig;
        bestOf?: SeriesLength;
        maxPlayers?: TournamentSize;
        isPublic?: boolean;
      } = {};
      if (payload.name !== undefined) {
        const nameRes = validateTournamentName(payload.name);
        if (!nameRes.ok) return nameRes;
        out.name = nameRes.value;
      }
      if (payload.mode !== undefined) {
        if (!isGameMode(payload.mode)) return fail('Invalid mode');
        out.mode = payload.mode;
      }
      if (payload.boardConfig !== undefined) {
        const boardRes = validateCustomBoardConfig(payload.boardConfig, out.mode ?? 'classic');
        if (!boardRes.ok) return boardRes;
        out.boardConfig = boardRes.value;
      }
      if (payload.bestOf !== undefined) {
        if (!isSeriesLength(payload.bestOf)) return fail('bestOf must be 1, 3, or 5');
        out.bestOf = payload.bestOf;
      }
      if (payload.maxPlayers !== undefined) {
        if (!isTournamentSize(payload.maxPlayers)) return fail('maxPlayers must be 4, 8, or 16');
        out.maxPlayers = payload.maxPlayers;
      }
      if (payload.isPublic !== undefined) {
        if (typeof payload.isPublic !== 'boolean') return fail('isPublic must be a boolean');
        out.isPublic = payload.isPublic;
      }
      return { ok: true, value: out as C2SPayloadMap[E] };
    }

    case C2S_EVENTS.TOURNAMENT_CONVERT_ROOM: {
      const out: { name?: string; maxPlayers?: TournamentSize; isPublic?: boolean } = {};
      if (payload.name !== undefined) {
        const nameRes = validateTournamentName(payload.name);
        if (!nameRes.ok) return nameRes;
        out.name = nameRes.value;
      }
      if (payload.maxPlayers !== undefined) {
        if (!isTournamentSize(payload.maxPlayers)) return fail('maxPlayers must be 4, 8, or 16');
        out.maxPlayers = payload.maxPlayers;
      }
      if (payload.isPublic !== undefined) {
        if (typeof payload.isPublic !== 'boolean') return fail('isPublic must be a boolean');
        out.isPublic = payload.isPublic;
      }
      return { ok: true, value: out as C2SPayloadMap[E] };
    }

    case C2S_EVENTS.TOURNAMENT_JOIN: {
      if (!isNonEmptyString(payload.tournamentCode, 16)) {
        return fail('tournament.join requires tournamentCode');
      }
      const code = payload.tournamentCode.trim().toUpperCase();
      if (!/^[A-Z0-9]{4,12}$/.test(code)) {
        return fail('Invalid tournament code format');
      }
      return { ok: true, value: { tournamentCode: code } as C2SPayloadMap[E] };
    }

    case C2S_EVENTS.TOURNAMENT_LEAVE: {
      if (payload.tournamentCode === undefined) {
        return { ok: true, value: {} as C2SPayloadMap[E] };
      }
      if (!isNonEmptyString(payload.tournamentCode, 16)) {
        return fail('tournament.leave tournamentCode must be a string');
      }
      const code = payload.tournamentCode.trim().toUpperCase();
      if (!/^[A-Z0-9]{4,12}$/.test(code)) {
        return fail('Invalid tournament code format');
      }
      return { ok: true, value: { tournamentCode: code } as C2SPayloadMap[E] };
    }

    case C2S_EVENTS.TOURNAMENT_READY:
      if (typeof payload.ready !== 'boolean') {
        return fail('tournament.ready requires boolean ready');
      }
      return { ok: true, value: { ready: payload.ready } as C2SPayloadMap[E] };

    case C2S_EVENTS.TOURNAMENT_KICK:
      if (!isNonEmptyString(payload.targetUserId, 128)) {
        return fail('tournament.kick requires targetUserId');
      }
      return { ok: true, value: { targetUserId: payload.targetUserId } as C2SPayloadMap[E] };

    case C2S_EVENTS.TOURNAMENT_UNBAN:
      if (!isNonEmptyString(payload.targetUserId, 128)) {
        return fail('tournament.unban requires targetUserId');
      }
      return { ok: true, value: { targetUserId: payload.targetUserId } as C2SPayloadMap[E] };

    case C2S_EVENTS.TOURNAMENT_PLAY_MATCH:
    case C2S_EVENTS.TOURNAMENT_CANCEL_PLAY_MATCH:
      if (!isNonEmptyString(payload.slotId, 32)) {
        return fail(`${event} requires slotId`);
      }
      return { ok: true, value: { slotId: payload.slotId.trim() } as C2SPayloadMap[E] };

    case C2S_EVENTS.GAME_REVEAL:
    case C2S_EVENTS.GAME_CHORD:
      if (
        !isNonEmptyString(payload.matchId, 128) ||
        !isPosInt(payload.roundNumber) ||
        !isNonNegInt(payload.x) ||
        !isNonNegInt(payload.y) ||
        !isOptionalSeq(payload.seq)
      ) {
        return fail(`${event} requires matchId, roundNumber, non-negative integer x, y`);
      }
      return {
        ok: true,
        value: {
          matchId: payload.matchId,
          roundNumber: payload.roundNumber,
          x: payload.x,
          y: payload.y,
          ...(payload.seq !== undefined ? { seq: payload.seq } : {}),
        } as C2SPayloadMap[E],
      };

    case C2S_EVENTS.GAME_FLAG:
      if (
        !isNonEmptyString(payload.matchId, 128) ||
        !isPosInt(payload.roundNumber) ||
        !isNonNegInt(payload.x) ||
        !isNonNegInt(payload.y) ||
        typeof payload.flagged !== 'boolean' ||
        !isOptionalSeq(payload.seq)
      ) {
        return fail('game.flag requires matchId, roundNumber, x, y, and boolean flagged');
      }
      return {
        ok: true,
        value: {
          matchId: payload.matchId,
          roundNumber: payload.roundNumber,
          x: payload.x,
          y: payload.y,
          flagged: payload.flagged,
          ...(payload.seq !== undefined ? { seq: payload.seq } : {}),
        } as C2SPayloadMap[E],
      };

    case C2S_EVENTS.GAME_FORFEIT:
      if (!isNonEmptyString(payload.matchId, 128)) {
        return fail('game.forfeit requires matchId');
      }
      return { ok: true, value: { matchId: payload.matchId } as C2SPayloadMap[E] };

    case C2S_EVENTS.ROUND_NEXT:
      if (!isNonEmptyString(payload.matchId, 128) || !isPosInt(payload.roundNumber)) {
        return fail('round.next requires matchId and roundNumber');
      }
      return {
        ok: true,
        value: { matchId: payload.matchId, roundNumber: payload.roundNumber } as C2SPayloadMap[E],
      };
  }
}
