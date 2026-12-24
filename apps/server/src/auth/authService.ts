import { randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import {
  ERROR_CODES,
  INITIAL_ELO,
  validatePassword,
  validateUsername,
  type AuthResponse,
  type UserProfile,
} from '@minesweeper/protocol';
import {
  createEmptyModeStats,
  DEFAULT_USER_SETTINGS,
  toPublicUser,
  type StorageRepository,
  type StoredUser,
} from '../storage/repository';

function scryptAsync(password: string, salt: string, keyLen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keyLen, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export class AuthError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

export class AuthService {
  constructor(
    private readonly storage: StorageRepository,
    private readonly nowMs: () => number = () => Date.now(),
  ) {}

  private createToken(): string {
    return randomBytes(32).toString('base64url');
  }

  async createGuest(displayName?: string): Promise<AuthResponse> {
    let baseName = 'Guest';
    if (typeof displayName === 'string' && displayName.trim().length >= 2) {
      const cleaned = displayName.trim().replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 16);
      if (cleaned.length >= 2) baseName = cleaned;
    }

    let username = `${baseName}-${randomBytes(3).toString('hex').toUpperCase()}`;
    while (await this.storage.getUserByUsername(username)) {
      username = `${baseName}-${randomBytes(3).toString('hex').toUpperCase()}`;
    }

    const user: StoredUser = {
      userId: `u_${randomUUID()}`,
      username,
      isGuest: true,
      noGuessElo: INITIAL_ELO,
      classicElo: INITIAL_ELO,
      noGuessWins: 0,
      noGuessLosses: 0,
      noGuessDraws: 0,
      classicWins: 0,
      classicLosses: 0,
      classicDraws: 0,
      createdAtMs: this.nowMs(),
      passwordHash: null,
      passwordSalt: null,
    };

    await this.storage.saveUser(user);
    const token = this.createToken();
    await this.storage.saveSession({ token, userId: user.userId, createdAtMs: this.nowMs() });
    return { token, user: toPublicUser(user) };
  }

  async register(rawUsername: unknown, rawPassword: unknown): Promise<AuthResponse> {
    const uRes = validateUsername(rawUsername);
    if (!uRes.ok) throw new AuthError(uRes.code, uRes.message, 400);
    const pRes = validatePassword(rawPassword);
    if (!pRes.ok) throw new AuthError(pRes.code, pRes.message, 400);

    const existing = await this.storage.getUserByUsername(uRes.value);
    if (existing) {
      throw new AuthError(ERROR_CODES.USERNAME_TAKEN, 'Username is already taken', 409);
    }

    const salt = randomBytes(16).toString('hex');
    const derived = await scryptAsync(pRes.value, salt, 64);
    const user: StoredUser = {
      userId: `u_${randomUUID()}`,
      username: uRes.value,
      isGuest: false,
      noGuessElo: INITIAL_ELO,
      classicElo: INITIAL_ELO,
      noGuessWins: 0,
      noGuessLosses: 0,
      noGuessDraws: 0,
      classicWins: 0,
      classicLosses: 0,
      classicDraws: 0,
      isProfilePublic: true,
      settings: { ...DEFAULT_USER_SETTINGS },
      rankedStats: {
        no_guess: createEmptyModeStats(INITIAL_ELO),
        classic: createEmptyModeStats(INITIAL_ELO),
      },
      unrankedStats: {
        no_guess: createEmptyModeStats(),
        classic: createEmptyModeStats(),
      },
      eloHistory: {
        no_guess: [],
        classic: [],
      },
      createdAtMs: this.nowMs(),
      passwordHash: derived.toString('hex'),
      passwordSalt: salt,
    };

    await this.storage.saveUser(user);
    const token = this.createToken();
    await this.storage.saveSession({ token, userId: user.userId, createdAtMs: this.nowMs() });
    return { token, user: toPublicUser(user) };
  }

  async login(rawUsername: unknown, rawPassword: unknown): Promise<AuthResponse> {
    const uRes = validateUsername(rawUsername);
    if (!uRes.ok) throw new AuthError(ERROR_CODES.INVALID_CREDENTIALS, 'Invalid username or password', 401);
    const pRes = validatePassword(rawPassword);
    if (!pRes.ok) throw new AuthError(ERROR_CODES.INVALID_CREDENTIALS, 'Invalid username or password', 401);

    const user = await this.storage.getUserByUsername(uRes.value);
    if (!user || user.isGuest || !user.passwordHash || !user.passwordSalt) {
      throw new AuthError(ERROR_CODES.INVALID_CREDENTIALS, 'Invalid username or password', 401);
    }

    const derived = await scryptAsync(pRes.value, user.passwordSalt, 64);
    const expected = Buffer.from(user.passwordHash, 'hex');
    if (derived.length !== expected.length || !timingSafeEqual(derived, expected)) {
      throw new AuthError(ERROR_CODES.INVALID_CREDENTIALS, 'Invalid username or password', 401);
    }

    const token = this.createToken();
    await this.storage.saveSession({ token, userId: user.userId, createdAtMs: this.nowMs() });
    return { token, user: toPublicUser(user) };
  }

  async resolveToken(token: string): Promise<UserProfile | null> {
    const session = await this.storage.getSession(token);
    if (!session) return null;
    const user = await this.storage.getUserById(session.userId);
    if (!user) return null;
    return toPublicUser(user);
  }

  async getStoredUser(userId: string): Promise<StoredUser | null> {
    return this.storage.getUserById(userId);
  }

  async saveStoredUser(user: StoredUser): Promise<void> {
    return this.storage.saveUser(user);
  }
}
