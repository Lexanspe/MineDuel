import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { AuthService } from './auth/authService';
import { createDefaultConfig, type ServerConfig } from './config';
import { DailyService } from './daily/dailyService';
import { MatchManager } from './game/matchManager';
import { createApiHandler } from './http/apiRouter';
import { QueueManager } from './matchmaking/queueManager';
import { RoomManager } from './rooms/roomManager';
import { FileStorage } from './storage/fileStorage';
import type { StorageRepository } from './storage/repository';
import { AnomalyLogger } from './telemetry/anomalyLogger';
import { ActionRateLimiter } from './telemetry/rateLimiter';
import { TournamentManager } from './tournaments/tournamentManager';
import { WsHub } from './ws/wsServer';

export interface CreateGameServerOptions extends Partial<ServerConfig> {
  readonly storage?: StorageRepository;
}

export interface GameServerInstance {
  readonly httpServer: HttpServer;
  readonly wss: WebSocketServer;
  readonly url: string;
  readonly wsUrl: string;
  readonly port: number;
  readonly storage: StorageRepository;
  readonly managers: {
    readonly authService: AuthService;
    readonly dailyService: DailyService;
    readonly matchManager: MatchManager;
    readonly queueManager: QueueManager;
    readonly roomManager: RoomManager;
    readonly tournamentManager: TournamentManager;
    readonly anomalyLogger: AnomalyLogger;
    readonly rateLimiter: ActionRateLimiter;
  };
  close(): Promise<void>;
}

export async function createGameServer(options: CreateGameServerOptions = {}): Promise<GameServerInstance> {
  const { storage: customStorage, ...configOverrides } = options;
  const config = createDefaultConfig(configOverrides);
  const storage = customStorage ?? new FileStorage(config.dataDir);
  const authService = new AuthService(storage, config.clockNowMs);
  const rateLimiter = new ActionRateLimiter(config.rateLimitMaxActionsPerSec);
  const anomalyLogger = new AnomalyLogger(storage, config);
  const dailyService = new DailyService(config, storage);

  let matchManager!: MatchManager;
  let queueManager!: QueueManager;
  let roomManager!: RoomManager;
  let tournamentManager!: TournamentManager;

  const wss = new WebSocketServer({ noServer: true });
  const wsHub = new WsHub(wss, config, authService, rateLimiter, anomalyLogger, () => ({
    matchManager,
    queueManager,
    roomManager,
    tournamentManager,
  }));

  matchManager = new MatchManager(config, storage, authService, anomalyLogger, wsHub.sendToMatchUser);
  queueManager = new QueueManager(
    config,
    authService,
    matchManager,
    wsHub.sendToQueueUser,
    wsHub.getOnlineCount,
    (uid) => roomManager.getRoomCodeForUser(uid) !== null,
  );
  roomManager = new RoomManager(
    config,
    authService,
    matchManager,
    wsHub.sendToRoomUser,
    (uid) => queueManager.getQueueState(uid) !== null,
    wsHub.broadcastRoomMembership,
  );
  tournamentManager = new TournamentManager(config, authService, matchManager, {
    onBroadcastTournament: wsHub.broadcastTournament,
    onTournamentClosed: wsHub.broadcastTournamentClosed,
    onTournamentMembership: wsHub.broadcastTournamentMembership,
    isUserInQueue: (uid) => queueManager.getQueueState(uid) !== null,
    isRoomCodeTaken: (code) => roomManager.getRoomSnapshot(code) !== null,
  });

  matchManager.setOnBeforeMatchCreateHook((userIds, roomCode) => {
    wsHub.bindMatchSockets(userIds, roomCode);
    for (const uid of userIds) {
      void dailyService.recordLoginActivity(uid);
    }
  });
  matchManager.setOnMatchEndedHook((session, winnerUserId) => {
    wsHub.clearMatchSockets(session.getParticipantIds());
    roomManager.onMatchEnded(session.roomCode);
    tournamentManager.onMatchEnded(session, winnerUserId);
  });

  const apiHandler = createApiHandler({
    config,
    storage,
    authService,
    dailyService,
    matchManager,
    roomManager,
    tournamentManager,
    isUserOnline: wsHub.isUserOnline,
    getOnlineCount: wsHub.getOnlineCount,
  });
  const httpServer = createServer((req, res) => {
    void apiHandler(req, res);
  });

  httpServer.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url ?? '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(config.port, config.host, () => {
      httpServer.removeListener('error', reject);
      resolve();
    });
  });

  const addr = httpServer.address() as AddressInfo;
  const displayHost = config.host === '0.0.0.0' || config.host === '::' ? '127.0.0.1' : config.host;
  const url = `http://${displayHost}:${addr.port}`;
  const wsUrl = `ws://${displayHost}:${addr.port}/ws`;

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    apiHandler.dispose();
    queueManager.dispose();
    matchManager.disposeAll();
    wsHub.closeAll();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  };

  return {
    httpServer,
    wss,
    url,
    wsUrl,
    port: addr.port,
    storage,
    managers: {
      authService,
      dailyService,
      matchManager,
      queueManager,
      roomManager,
      tournamentManager,
      anomalyLogger,
      rateLimiter,
    },
    close,
  };
}
