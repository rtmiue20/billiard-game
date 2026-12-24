import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  FOOT_SPOT_X,
  HEAD_STRING_X,
  TABLE_CENTER_Y,
  TURN_TIME_SECONDS,
} from '../src/constants';
import { clamp } from '../src/math';
import {
  applyCueShot,
  clampSpinForCueType,
  computeCueShotSpeed,
  stepPhysics,
} from '../src/physics';
import {
  createInitialGameState,
  isPlayerOnEightBall,
  resolveShot,
  resolveTimeoutFoul,
} from '../src/rules';
import {
  createRackBalls,
  findSafeSpot,
  getCushions,
  getPockets,
  isValidCuePlacement,
} from '../src/table';
import type {
  Ball,
  ClientWsMessage,
  CueSkinId,
  CueType,
  CushionSegment,
  EloResultPayload,
  GameState,
  LeaderboardEntry,
  MatchHistoryEntry,
  Pocket,
  ServerWsMessage,
  ShotEvents,
  TableModelId,
} from '../src/types';

export interface PersistentStore {
  profiles: Record<string, LeaderboardEntry>;
  matches: MatchHistoryEntry[];
}

interface ConnectedClient {
  ws: WebSocket;
  playerId: string;
  name: string;
  cueSkin: CueSkinId;
  tableModel: TableModelId;
  roomCode: string | null;
  seat: 1 | 2 | null;
  lastChatAt: number;
}

interface Room {
  code: string;
  tableModel: TableModelId;
  pockets: Pocket[];
  cushions: CushionSegment[];
  clients: {
    1: ConnectedClient | null;
    2: ConnectedClient | null;
  };
  state: GameState | null;
  balls: Ball[];
  turnDeadline: number | null;
  turnTimer: ReturnType<typeof setTimeout> | null;
  simDoneFlags: Set<1 | 2>;
  simCommitTimer: ReturnType<typeof setTimeout> | null;
  pendingTurnResolution: {
    state: GameState;
    balls: Ball[];
    eloResult?: EloResultPayload;
  } | null;
  rematchVotes: Set<1 | 2>;
  starterSeat: 1 | 2;
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const FIXED_DT = 1 / 60;
const MAX_SIM_STEPS = 1500;
const VALID_POCKETS = new Set(['TL', 'TC', 'TR', 'BL', 'BC', 'BR']);
const VALID_CUES = new Set<CueSkinId>(['classic', 'carbon', 'royal', 'neon']);
const VALID_CUE_TYPES = new Set<CueType>(['play', 'break', 'jump']);
const VALID_TABLE_MODELS = new Set<TableModelId>([
  'aplus',
  'rasson',
  'alexx',
  'diamond',
  'brunswick',
]);

export function computeEloChange(
  winnerElo: number,
  loserElo: number,
  k = 32
): { winnerDelta: number; loserDelta: number } {
  const expectedWin = 1 / (1 + Math.pow(10, (loserElo - winnerElo) / 400));
  const winnerDelta = Math.max(4, Math.round(k * (1 - expectedWin)));
  return { winnerDelta, loserDelta: -winnerDelta };
}

function seedStore(): PersistentStore {
  return {
    profiles: {
      'seed-1': { id: 'seed-1', name: 'Cơ Thủ Minh', elo: 1340, wins: 18, losses: 5, streak: 4 },
      'seed-2': { id: 'seed-2', name: 'Hoàng Bida Pro', elo: 1295, wins: 14, losses: 6, streak: 2 },
      'seed-3': { id: 'seed-3', name: 'Lan Anh 8-Ball', elo: 1255, wins: 11, losses: 6, streak: 1 },
      'seed-4': { id: 'seed-4', name: 'Tuấn Trô Lùi', elo: 1215, wins: 9, losses: 8, streak: 0 },
      'seed-5': { id: 'seed-5', name: 'Huy Cule', elo: 1165, wins: 6, losses: 9, streak: 0 },
    },
    matches: [],
  };
}

export class PoolServerController {
  private storePath: string;
  private store: PersistentStore;
  private wss: WebSocketServer;
  private clients = new Map<WebSocket, ConnectedClient>();
  private rooms = new Map<string, Room>();
  private waitingClient: ConnectedClient | null = null;
  private upgradeHandler: (req: http.IncomingMessage, socket: Duplex, head: Buffer) => void;
  private httpServer: http.Server;

  constructor(httpServer: http.Server, opts?: { storePath?: string }) {
    this.httpServer = httpServer;
    this.storePath =
      opts?.storePath ?? path.resolve(process.cwd(), 'server/data/store.json');
    this.store = this.loadStore();
    this.wss = new WebSocketServer({ noServer: true });

    this.wss.on('connection', (ws) => this.handleConnection(ws));

    this.upgradeHandler = (req, socket, head) => {
      const urlPath = (req.url ?? '').split('?')[0];
      if (urlPath !== '/ws') return; // Leave Vite HMR and other upgrades untouched
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    };

    this.httpServer.on('upgrade', this.upgradeHandler);
  }

  private loadStore(): PersistentStore {
    try {
      if (fs.existsSync(this.storePath)) {
        const raw = fs.readFileSync(this.storePath, 'utf8');
        const parsed = JSON.parse(raw) as PersistentStore;
        if (parsed && parsed.profiles && Array.isArray(parsed.matches)) {
          return parsed;
        }
      }
    } catch {
      // Fallback to seeded store if unreadable
    }
    const seeded = seedStore();
    this.saveStore(seeded);
    return seeded;
  }

  private saveStore(store: PersistentStore = this.store): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      fs.writeFileSync(this.storePath, JSON.stringify(store, null, 2), 'utf8');
    } catch {
      // Ignore write errors in read-only test contexts
    }
  }

  public upsertProfile(id: string, rawName: string): LeaderboardEntry {
    const cleanId = id.trim().slice(0, 64) || `anon-${Date.now()}`;
    const cleanName = rawName.trim().slice(0, 24) || 'Cơ thủ';
    const existing = this.store.profiles[cleanId];
    if (existing) {
      existing.name = cleanName;
      this.saveStore();
      return existing;
    }
    const entry: LeaderboardEntry = {
      id: cleanId,
      name: cleanName,
      elo: 1200,
      wins: 0,
      losses: 0,
      streak: 0,
    };
    this.store.profiles[cleanId] = entry;
    this.saveStore();
    return entry;
  }

  public getLeaderboardSnapshot() {
    const leaderboard = Object.values(this.store.profiles)
      .sort((a, b) => b.elo - a.elo || b.wins - a.wins)
      .slice(0, 20);
    return {
      leaderboard,
      recentMatches: this.store.matches.slice(0, 15),
      onlineCount: this.clients.size,
    };
  }

  public handleApiRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): boolean {
    const urlPath = (req.url ?? '').split('?')[0];
    if (!urlPath.startsWith('/api/')) return false;

    const sendJson = (status: number, body: unknown) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(body));
    };

    if (urlPath === '/api/leaderboard' && req.method === 'GET') {
      sendJson(200, this.getLeaderboardSnapshot());
      return true;
    }

    if (urlPath === '/api/profile' && req.method === 'POST') {
      let raw = '';
      req.on('data', (chunk) => {
        raw += String(chunk);
        if (raw.length > 4096) {
          req.destroy();
        }
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(raw) as { id?: string; name?: string };
          if (!parsed.id) {
            sendJson(400, { error: 'Missing player id' });
            return;
          }
          const profile = this.upsertProfile(parsed.id, parsed.name ?? 'Cơ thủ');
          sendJson(200, { profile });
        } catch {
          sendJson(400, { error: 'Invalid JSON payload' });
        }
      });
      return true;
    }

    sendJson(404, { error: 'Not found' });
    return true;
  }

  private recordOnlineMatchResult(
    p1: ConnectedClient,
    p2: ConnectedClient,
    winnerSeat: 1 | 2,
    reason: string
  ): EloResultPayload {
    const prof1 = this.upsertProfile(p1.playerId, p1.name);
    const prof2 = this.upsertProfile(p2.playerId, p2.name);

    const { winnerDelta, loserDelta } =
      winnerSeat === 1
        ? computeEloChange(prof1.elo, prof2.elo)
        : computeEloChange(prof2.elo, prof1.elo);

    const p1Delta = winnerSeat === 1 ? winnerDelta : loserDelta;
    const p2Delta = winnerSeat === 2 ? winnerDelta : loserDelta;

    prof1.elo = Math.max(800, prof1.elo + p1Delta);
    prof2.elo = Math.max(800, prof2.elo + p2Delta);

    if (winnerSeat === 1) {
      prof1.wins += 1;
      prof1.streak += 1;
      prof2.losses += 1;
      prof2.streak = 0;
    } else {
      prof2.wins += 1;
      prof2.streak += 1;
      prof1.losses += 1;
      prof1.streak = 0;
    }

    const match: MatchHistoryEntry = {
      id: `m-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      p1Name: prof1.name,
      p2Name: prof2.name,
      winnerName: winnerSeat === 1 ? prof1.name : prof2.name,
      p1EloDelta: p1Delta,
      p2EloDelta: p2Delta,
      reason,
      timestamp: Date.now(),
    };

    this.store.matches.unshift(match);
    if (this.store.matches.length > 50) {
      this.store.matches = this.store.matches.slice(0, 50);
    }
    this.saveStore();

    return {
      p1Elo: prof1.elo,
      p2Elo: prof2.elo,
      p1Delta,
      p2Delta,
    };
  }

  private send(client: ConnectedClient | null, msg: ServerWsMessage): void {
    if (!client || client.ws.readyState !== WebSocket.OPEN) return;
    client.ws.send(JSON.stringify(msg));
  }

  private broadcastRoom(room: Room, msg: ServerWsMessage): void {
    this.send(room.clients[1], msg);
    this.send(room.clients[2], msg);
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `R${Date.now().toString(36).slice(-3).toUpperCase()}`;
  }

  private handleConnection(ws: WebSocket): void {
    const client: ConnectedClient = {
      ws,
      playerId: `guest-${Math.random().toString(36).slice(2, 10)}`,
      name: 'Cơ thủ',
      cueSkin: 'classic',
      tableModel: 'aplus',
      roomCode: null,
      seat: null,
      lastChatAt: 0,
    };
    this.clients.set(ws, client);

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data)) as ClientWsMessage;
        this.handleMessage(client, msg);
      } catch {
        // Ignore malformed messages
      }
    });

    ws.on('close', () => {
      this.handleDisconnect(client);
    });
  }

  private handleMessage(client: ConnectedClient, msg: ClientWsMessage): void {
    switch (msg.type) {
      case 'hello': {
        client.playerId = String(msg.playerId || client.playerId).slice(0, 64);
        client.name = String(msg.name || 'Cơ thủ').trim().slice(0, 24) || 'Cơ thủ';
        client.cueSkin = VALID_CUES.has(msg.cueSkin) ? msg.cueSkin : 'classic';
        if (msg.tableModel && VALID_TABLE_MODELS.has(msg.tableModel)) {
          client.tableModel = msg.tableModel;
        }
        const prof = this.upsertProfile(client.playerId, client.name);
        this.send(client, {
          type: 'welcome',
          onlineCount: this.clients.size,
          profile: prof,
        });
        break;
      }

      case 'quick_match': {
        this.leaveCurrentRoom(client, true);
        if (
          this.waitingClient &&
          this.waitingClient !== client &&
          this.waitingClient.ws.readyState === WebSocket.OPEN
        ) {
          const opponent = this.waitingClient;
          this.waitingClient = null;
          const code = this.generateRoomCode();
          const room = this.createRoomObject(code, opponent, client, opponent.tableModel);
          this.startRoomMatch(room);
        } else {
          this.waitingClient = client;
          this.send(client, { type: 'queue_waiting' });
        }
        break;
      }

      case 'cancel_queue': {
        if (this.waitingClient === client) {
          this.waitingClient = null;
        }
        break;
      }

      case 'create_room': {
        this.leaveCurrentRoom(client, true);
        if (this.waitingClient === client) this.waitingClient = null;
        const code = this.generateRoomCode();
        const chosenModel: TableModelId =
          msg.tableModel && VALID_TABLE_MODELS.has(msg.tableModel)
            ? msg.tableModel
            : client.tableModel;
        this.createRoomObject(code, client, null, chosenModel);
        this.send(client, { type: 'room_created', roomCode: code });
        break;
      }

      case 'join_room': {
        this.leaveCurrentRoom(client, true);
        if (this.waitingClient === client) this.waitingClient = null;
        const code = String(msg.roomCode || '').trim().toUpperCase();
        const room = this.rooms.get(code);
        if (!room) {
          this.send(client, {
            type: 'room_error',
            message: `Không tìm thấy phòng "${code}".`,
          });
          return;
        }
        if (room.clients[1] && room.clients[2]) {
          this.send(client, {
            type: 'room_error',
            message: `Phòng "${code}" đã đủ người.`,
          });
          return;
        }
        const openSeat: 1 | 2 = room.clients[1] ? 2 : 1;
        room.clients[openSeat] = client;
        client.roomCode = code;
        client.seat = openSeat;
        this.startRoomMatch(room);
        break;
      }

      case 'leave_room': {
        if (this.waitingClient === client) this.waitingClient = null;
        this.leaveCurrentRoom(client, true);
        break;
      }

      case 'aim_update': {
        const room = this.getClientActiveRoom(client);
        if (!room || !room.state || room.state.currentPlayer !== client.seat) return;
        const cueType: CueType =
          msg.cueType && VALID_CUE_TYPES.has(msg.cueType) ? msg.cueType : 'play';
        const otherSeat: 1 | 2 = client.seat === 1 ? 2 : 1;
        this.send(room.clients[otherSeat], {
          type: 'opponent_aim',
          aimAngle: msg.aimAngle,
          power: clamp(msg.power, 0, 1),
          spin: clampSpinForCueType(msg.spin, cueType),
          cuePos: msg.cuePos,
          cueType,
        });
        break;
      }

      case 'call_pocket': {
        const room = this.getClientActiveRoom(client);
        if (!room || !room.state || room.state.currentPlayer !== client.seat) return;
        if (!VALID_POCKETS.has(msg.pocketId)) return;
        if (room.state.phase !== 'AIMING') return;
        if (!isPlayerOnEightBall(room.state, room.balls, client.seat)) return;

        room.state.calledPocketId = msg.pocketId;
        this.broadcastRoom(room, {
          type: 'pocket_called',
          pocketId: msg.pocketId,
          player: client.seat,
        });
        break;
      }

      case 'place_cue': {
        const room = this.getClientActiveRoom(client);
        if (!room || !room.state || room.state.currentPlayer !== client.seat) return;
        if (room.state.phase !== 'BALL_IN_HAND') return;
        if (!isValidCuePlacement(msg.pos, room.balls, room.pockets, room.state.kitchenOnly)) {
          return;
        }
        const cue = room.balls.find((b) => b.isCue);
        if (!cue) return;
        cue.pos.x = msg.pos.x;
        cue.pos.y = msg.pos.y;
        room.state.phase = 'AIMING';
        room.state.foulText = null;
        room.state.statusText = `Lượt của ${room.state.players[client.seat].name}`;
        room.turnDeadline = Date.now() + TURN_TIME_SECONDS * 1000;
        room.state.turnTimeLeft = TURN_TIME_SECONDS;
        this.scheduleTurnTimeout(room);

        this.broadcastRoom(room, {
          type: 'cue_placed',
          pos: { x: cue.pos.x, y: cue.pos.y },
          state: room.state,
          turnDeadline: room.turnDeadline,
        });
        break;
      }

      case 'shoot': {
        const room = this.getClientActiveRoom(client);
        if (!room || !room.state || !client.seat) return;
        if (room.state.currentPlayer !== client.seat) return;
        if (room.state.phase !== 'AIMING') return;
        if (room.pendingTurnResolution) return;

        if (
          room.state.callPocket8 &&
          isPlayerOnEightBall(room.state, room.balls, client.seat) &&
          !room.state.calledPocketId
        ) {
          this.send(client, {
            type: 'room_error',
            message: 'Hãy chọn lỗ cho Bi số 8 trước khi bắn!',
          });
          return;
        }

        const cue = room.balls.find((b) => b.isCue);
        if (!cue || cue.pocketed) return;

        if (
          room.state.isBreakShot &&
          msg.cuePos &&
          isValidCuePlacement(msg.cuePos, room.balls, room.pockets, true)
        ) {
          cue.pos.x = msg.cuePos.x;
          cue.pos.y = msg.cuePos.y;
        }

        const cueType: CueType =
          msg.cueType && VALID_CUE_TYPES.has(msg.cueType) ? msg.cueType : 'play';
        const power = clamp(msg.power, 0.04, 1);
        const spin = clampSpinForCueType(msg.spin, cueType);
        const aimAngle = Number.isFinite(msg.aimAngle) ? msg.aimAngle : 0;

        this.clearTurnTimer(room);
        room.state.phase = 'SIMULATING';
        room.simDoneFlags.clear();

        this.broadcastRoom(room, {
          type: 'shot_started',
          shooter: client.seat,
          aimAngle,
          power,
          spin,
          cuePos: { x: cue.pos.x, y: cue.pos.y },
          cueType,
        });

        // Deterministic authoritative physics run on server
        const ballsBefore = room.balls.map((b) => ({
          ...b,
          pos: { ...b.pos },
          vel: { ...b.vel },
        }));
        const events: ShotEvents = {
          firstHitBallId: null,
          pocketedBallIds: [],
          railHitsAfterContact: 0,
          cuePocketed: false,
          eightPocketId: null,
          jumpedOffTable: false,
        };

        const shooterSkin = room.state.players[client.seat].cueSkin ?? 'classic';
        const speed = computeCueShotSpeed(power, cueType);
        applyCueShot(cue, aimAngle, speed, spin, shooterSkin, cueType);

        let steps = 0;
        while (steps < MAX_SIM_STEPS) {
          const stopped = stepPhysics(
            room.balls,
            room.pockets,
            room.cushions,
            FIXED_DT,
            events,
            undefined,
            room.tableModel
          );
          steps += 1;
          if (stopped) break;
        }

        const resolution = resolveShot(room.state, events, ballsBefore, room.balls);

        if (resolution.spotEightBall) {
          const eight = room.balls.find((b) => b.isEight);
          if (eight) {
            const spot = findSafeSpot(
              { x: FOOT_SPOT_X, y: TABLE_CENTER_Y },
              room.balls,
              room.pockets,
              false
            );
            eight.pocketed = false;
            eight.pocketAnim = undefined;
            eight.pos.x = spot.x;
            eight.pos.y = spot.y;
            eight.vel.x = 0;
            eight.vel.y = 0;
          }
        }

        if (resolution.respawnCueBall) {
          const cueAfter = room.balls.find((b) => b.isCue);
          if (cueAfter) {
            const spot = findSafeSpot(
              { x: HEAD_STRING_X - 50, y: TABLE_CENTER_Y },
              room.balls,
              room.pockets,
              false
            );
            cueAfter.pocketed = false;
            cueAfter.pos.x = spot.x;
            cueAfter.pos.y = spot.y;
            cueAfter.vel.x = 0;
            cueAfter.vel.y = 0;
          }
        }

        let eloResult: EloResultPayload | undefined;
        if (
          resolution.nextState.phase === 'GAME_OVER' &&
          (resolution.nextState.winner === 1 || resolution.nextState.winner === 2) &&
          room.clients[1] &&
          room.clients[2]
        ) {
          eloResult = this.recordOnlineMatchResult(
            room.clients[1],
            room.clients[2],
            resolution.nextState.winner,
            resolution.nextState.winReason
          );
          resolution.nextState.players[1].elo = eloResult.p1Elo;
          resolution.nextState.players[2].elo = eloResult.p2Elo;
        }

        room.pendingTurnResolution = {
          state: resolution.nextState,
          balls: room.balls.map((b) => ({
            ...b,
            pos: { ...b.pos },
            vel: { ...b.vel },
            pocketAnim: undefined,
            spinState: undefined,
          })),
          eloResult,
        };

        // Wait until both clients finish animating or safety timeout expires
        const waitMs = Math.min(Math.max(steps * (1000 / 60) + 450, 900), 9000);
        if (room.simCommitTimer) clearTimeout(room.simCommitTimer);
        room.simCommitTimer = setTimeout(() => this.commitPendingTurn(room), waitMs);
        break;
      }

      case 'client_sim_done': {
        const room = this.getClientActiveRoom(client);
        if (!room || !client.seat || !room.pendingTurnResolution) return;
        room.simDoneFlags.add(client.seat);
        const bothDone =
          (!room.clients[1] || room.simDoneFlags.has(1)) &&
          (!room.clients[2] || room.simDoneFlags.has(2));
        if (bothDone) {
          this.commitPendingTurn(room);
        }
        break;
      }

      case 'quick_chat': {
        const room = this.getClientActiveRoom(client);
        if (!room || !client.seat) return;
        const now = Date.now();
        if (now - client.lastChatAt < 800) return;
        client.lastChatAt = now;
        const text = String(msg.text || '').trim().slice(0, 48);
        if (!text) return;
        this.broadcastRoom(room, {
          type: 'chat_bubble',
          seat: client.seat,
          text,
        });
        break;
      }

      case 'rematch': {
        const room = this.getClientActiveRoom(client);
        if (!room || !client.seat || !room.state) return;
        if (room.state.phase !== 'GAME_OVER') return;
        room.rematchVotes.add(client.seat);
        if (room.rematchVotes.size >= 2 && room.clients[1] && room.clients[2]) {
          room.starterSeat = room.starterSeat === 1 ? 2 : 1;
          this.startRoomMatch(room);
        } else {
          const otherSeat: 1 | 2 = client.seat === 1 ? 2 : 1;
          this.send(room.clients[otherSeat], {
            type: 'rematch_offered',
            seat: client.seat,
          });
        }
        break;
      }
    }
  }

  private createRoomObject(
    code: string,
    c1: ConnectedClient,
    c2: ConnectedClient | null,
    tableModel: TableModelId = 'aplus'
  ): Room {
    const model: TableModelId = VALID_TABLE_MODELS.has(tableModel) ? tableModel : 'aplus';
    const room: Room = {
      code,
      tableModel: model,
      pockets: getPockets(model),
      cushions: getCushions(model),
      clients: { 1: c1, 2: c2 },
      state: null,
      balls: [],
      turnDeadline: null,
      turnTimer: null,
      simDoneFlags: new Set(),
      simCommitTimer: null,
      pendingTurnResolution: null,
      rematchVotes: new Set(),
      starterSeat: 1,
    };
    this.rooms.set(code, room);
    c1.roomCode = code;
    c1.seat = 1;
    if (c2) {
      c2.roomCode = code;
      c2.seat = 2;
    }
    return room;
  }

  private startRoomMatch(room: Room): void {
    const p1 = room.clients[1];
    const p2 = room.clients[2];
    if (!p1 || !p2) return;

    this.clearTurnTimer(room);
    if (room.simCommitTimer) {
      clearTimeout(room.simCommitTimer);
      room.simCommitTimer = null;
    }
    room.pendingTurnResolution = null;
    room.simDoneFlags.clear();
    room.rematchVotes.clear();

    const prof1 = this.upsertProfile(p1.playerId, p1.name);
    const prof2 = this.upsertProfile(p2.playerId, p2.name);

    const state = createInitialGameState('online', 'medium', prof2.name, {
      p1Name: prof1.name,
      callPocket8: true,
      p1CueSkin: p1.cueSkin,
      p2CueSkin: p2.cueSkin,
      p1Elo: prof1.elo,
      p2Elo: prof2.elo,
      turnTimeLeft: TURN_TIME_SECONDS,
      tableModel: room.tableModel,
    });
    state.currentPlayer = room.starterSeat;
    state.statusText = `Cú phá bi mở màn — ${state.players[room.starterSeat].name}`;

    room.state = state;
    room.balls = createRackBalls();
    room.turnDeadline = Date.now() + TURN_TIME_SECONDS * 1000;
    this.scheduleTurnTimeout(room);

    this.send(p1, {
      type: 'match_start',
      roomCode: room.code,
      seat: 1,
      state: room.state,
      balls: room.balls,
      turnDeadline: room.turnDeadline,
    });
    this.send(p2, {
      type: 'match_start',
      roomCode: room.code,
      seat: 2,
      state: room.state,
      balls: room.balls,
      turnDeadline: room.turnDeadline,
    });
  }

  private commitPendingTurn(room: Room): void {
    if (room.simCommitTimer) {
      clearTimeout(room.simCommitTimer);
      room.simCommitTimer = null;
    }
    const pending = room.pendingTurnResolution;
    if (!pending) return;

    room.pendingTurnResolution = null;
    room.simDoneFlags.clear();
    room.state = pending.state;
    room.balls = pending.balls;

    if (room.state.phase === 'GAME_OVER') {
      room.turnDeadline = null;
      this.clearTurnTimer(room);
    } else {
      room.turnDeadline = Date.now() + TURN_TIME_SECONDS * 1000;
      room.state.turnTimeLeft = TURN_TIME_SECONDS;
      this.scheduleTurnTimeout(room);
    }

    this.broadcastRoom(room, {
      type: 'turn_state',
      state: room.state,
      balls: room.balls,
      turnDeadline: room.turnDeadline,
      eloResult: pending.eloResult,
    });
  }

  private scheduleTurnTimeout(room: Room): void {
    this.clearTurnTimer(room);
    if (!room.state || room.state.phase === 'GAME_OVER') return;
    room.turnTimer = setTimeout(() => {
      if (!room.state || room.state.phase === 'GAME_OVER') return;
      if (room.state.phase === 'SIMULATING') return;
      room.state = resolveTimeoutFoul(room.state);
      room.turnDeadline = Date.now() + TURN_TIME_SECONDS * 1000;
      room.state.turnTimeLeft = TURN_TIME_SECONDS;
      this.scheduleTurnTimeout(room);
      this.broadcastRoom(room, {
        type: 'turn_state',
        state: room.state,
        balls: room.balls,
        turnDeadline: room.turnDeadline,
      });
    }, TURN_TIME_SECONDS * 1000);
  }

  private clearTurnTimer(room: Room): void {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
  }

  private getClientActiveRoom(client: ConnectedClient): Room | null {
    if (!client.roomCode) return null;
    return this.rooms.get(client.roomCode) ?? null;
  }

  private leaveCurrentRoom(client: ConnectedClient, awardForfeit: boolean): void {
    if (!client.roomCode) return;
    const room = this.rooms.get(client.roomCode);
    const departingSeat = client.seat;
    client.roomCode = null;
    client.seat = null;
    if (!room || !departingSeat) return;

    const otherSeat: 1 | 2 = departingSeat === 1 ? 2 : 1;
    const opponent = room.clients[otherSeat];

    if (
      awardForfeit &&
      opponent &&
      room.state &&
      room.state.phase !== 'GAME_OVER'
    ) {
      this.clearTurnTimer(room);
      if (room.simCommitTimer) {
        clearTimeout(room.simCommitTimer);
        room.simCommitTimer = null;
      }
      room.pendingTurnResolution = null;

      const reason = `${room.state.players[departingSeat].name} đã rời trận đấu.`;
      const eloResult = this.recordOnlineMatchResult(
        room.clients[1]!,
        room.clients[2]!,
        otherSeat,
        reason
      );
      room.state = {
        ...room.state,
        phase: 'GAME_OVER',
        winner: otherSeat,
        turnTimeLeft: null,
        statusText: `${room.state.players[otherSeat].name} chiến thắng!`,
        winReason: reason,
      };
      room.state.players[1].elo = eloResult.p1Elo;
      room.state.players[2].elo = eloResult.p2Elo;

      this.send(opponent, {
        type: 'turn_state',
        state: room.state,
        balls: room.balls,
        turnDeadline: null,
        eloResult,
      });
    }

    room.clients[departingSeat] = null;
    if (!room.clients[1] && !room.clients[2]) {
      this.clearTurnTimer(room);
      if (room.simCommitTimer) clearTimeout(room.simCommitTimer);
      this.rooms.delete(room.code);
    }
  }

  private handleDisconnect(client: ConnectedClient): void {
    if (this.waitingClient === client) {
      this.waitingClient = null;
    }
    this.leaveCurrentRoom(client, true);
    this.clients.delete(client.ws);
  }

  public close(): void {
    for (const room of this.rooms.values()) {
      this.clearTurnTimer(room);
      if (room.simCommitTimer) clearTimeout(room.simCommitTimer);
    }
    this.rooms.clear();
    this.httpServer.off('upgrade', this.upgradeHandler);
    this.wss.close();
  }
}

export function attachPoolServer(
  httpServer: http.Server,
  opts?: { storePath?: string }
): PoolServerController {
  return new PoolServerController(httpServer, opts);
}
