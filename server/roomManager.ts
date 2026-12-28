import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type WebSocket from 'ws';
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  ROLE_DEFINITIONS,
  extractRoomCode,
  getModeConfig,
  type ClientMessage,
  type EliminationCause,
  type GamePhase,
  type RoleId,
  type RoomSettings,
  type RoomSummary,
  type RyukAnnouncement,
  type ServerMessage,
  type Team,
} from '../shared/protocol.ts';
import { analyzeIncomingDmAndRelay, generateBotReplyMessage } from './botAI.ts';
import {
  advanceHostSkipPhase,
  castDeathNote,
  castVote,
  createServerPlayer,
  createServerRoom,
  finishGame,
  markKiraVictoryEditDone,
  returnToLobby,
  sendDirectMessage,
  sendPublicChat,
  serializeRoomForPlayer,
  startGame,
  tickRoom,
  transitionToNextInvestigation,
  transitionToVoting,
  useDirectChallenge,
  useShinigamiEyes,
  useSuspicion,
  type EngineCallbacks,
  type ServerPlayer,
  type ServerRoom,
} from './gameEngine.ts';
import { prewarmRyukVoice } from './ryukVoice.ts';

interface PlayerSession {
  tokenHash: string;
  roomId: string;
  playerId: string;
  socket: WebSocket | null;
  createdAt: number;
}

interface SerializedPlayer extends Omit<ServerPlayer, 'botKnownRoles' | 'botKnownNotKira' | 'botRelayedIntel'> {
  botKnownRoles: Array<[string, ServerPlayer['role']]>;
  botKnownNotKira: string[];
  botRelayedIntel?: ServerPlayer['botRelayedIntel'];
}

interface SerializedRoom
  extends Omit<
    ServerRoom,
    | 'players'
    | 'votes'
    | 'alertedLightPlayerIds'
    | 'voicePeers'
    | 'voiceSpeaking'
    | 'roleHistory'
    | 'kiraVictoryDonePlayerIds'
    | 'matchId'
  > {
  matchId?: string;
  players: Array<[string, SerializedPlayer]>;
  votes: Array<[string, string]>;
  alertedLightPlayerIds: string[];
  roleHistory?: Array<[string, RoleId[]]>;
}

interface PersistedSnapshot {
  version: 1;
  savedAt: number;
  rooms: SerializedRoom[];
  sessions: Array<{
    tokenHash: string;
    roomId: string;
    playerId: string;
    createdAt: number;
  }>;
  playerRoleHistory?: Array<[string, RoleId[]]>;
}

const BOT_CALLSIGNS = [
  'Aizawa',
  'Mogi',
  'Ide',
  'Ukita',
  'Halle',
  'Gevanni',
  'Rester',
  'Takada',
  'Mikami',
  'Wedy',
];

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// Generous grace windows so mobile backgrounding or brief network blips never kick players
const LOBBY_DISCONNECT_GRACE_MS = 15 * 60 * 1000;
const ROOM_ABANDONED_MS = 2 * 60 * 60 * 1000;

function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, actualSalt, 32).toString('hex');
  return { salt: actualSalt, hash };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 22);
}

function sanitizeRoomName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 36);
}

export class RoomManager {
  private rooms = new Map<string, ServerRoom>();
  private roomsByCode = new Map<string, string>();
  private sessionsByTokenHash = new Map<string, PlayerSession>();
  private sessionsByPlayerKey = new Map<string, PlayerSession>();
  private disconnectedAt = new Map<string, number>();
  private playerRoleHistory = new Map<string, RoleId[]>();
  private ticker: NodeJS.Timeout | null = null;
  private persistTimer: NodeJS.Timeout | null = null;
  private readonly persistPath: string | null;
  private readonly callbacks: EngineCallbacks;

  constructor(options?: { persistPath?: string | null }) {
    this.persistPath =
      options && 'persistPath' in options
        ? (options.persistPath ?? null)
        : path.resolve(process.cwd(), '.data', 'rooms.json');

    this.callbacks = {
      onStateChanged: (room) => {
        this.broadcastRoom(room);
        this.schedulePersist();
      },
      onToast: (room, playerId, tone, title, body) => {
        this.sendToPlayer(room.id, playerId, { type: 'TOAST', tone, title, body });
      },
      onChatAlert: (room, recipientId, payload) => {
        this.sendToPlayer(room.id, recipientId, {
          type: 'CHAT_ALERT',
          ...payload,
        });
      },
      onRyukAnnouncement: (room, announcement) => {
        if (announcement.elimination?.voiceText) {
          prewarmRyukVoice(announcement.id, announcement.elimination.voiceText);
        }
        for (const pid of room.playerOrder) {
          const p = room.players.get(pid);
          if (!p || p.isBot) continue;
          this.sendToPlayer(room.id, pid, {
            type: 'RYUK_ANNOUNCEMENT',
            announcement,
          });
        }
      },
      getExternalRoleHistory: (playerName) => {
        const key = playerName.trim().toLowerCase();
        return this.playerRoleHistory.get(key) ?? [];
      },
      recordExternalRoleHistory: (playerName, role) => {
        const key = playerName.trim().toLowerCase();
        if (!key) return;
        const next = [...(this.playerRoleHistory.get(key) ?? []), role].slice(-5);
        this.playerRoleHistory.set(key, next);
        // Cap global history map size safely
        if (this.playerRoleHistory.size > 500) {
          const firstKey = this.playerRoleHistory.keys().next().value;
          if (firstKey) this.playerRoleHistory.delete(firstKey);
        }
      },
    };

    this.loadFromDisk();
  }

  private schedulePersist(): void {
    if (!this.persistPath || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, 350);
    if (typeof this.persistTimer.unref === 'function') {
      this.persistTimer.unref();
    }
  }

  public persistNow(): void {
    if (!this.persistPath) return;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    try {
      const dir = path.dirname(this.persistPath);
      fs.mkdirSync(dir, { recursive: true });

      const serializedRooms: SerializedRoom[] = [];
      for (const room of this.rooms.values()) {
        const players: Array<[string, SerializedPlayer]> = [];
        for (const [pid, p] of room.players.entries()) {
          players.push([
            pid,
            {
              ...p,
              botKnownRoles: [...p.botKnownRoles.entries()],
              botKnownNotKira: [...p.botKnownNotKira],
              botRelayedIntel: p.botRelayedIntel ?? [],
            },
          ]);
        }
        serializedRooms.push({
          id: room.id,
          code: room.code,
          matchId: room.matchId,
          passwordSalt: room.passwordSalt,
          passwordHash: room.passwordHash,
          settings: room.settings,
          phase: room.phase,
          round: room.round,
          phaseStartedAt: room.phaseStartedAt,
          phaseEndsAt: room.phaseEndsAt,
          createdAt: room.createdAt,
          players,
          playerOrder: room.playerOrder,
          publicMessages: room.publicMessages,
          dmMessages: room.dmMessages,
          announcements: room.announcements,
          votes: [...room.votes.entries()],
          lastVoteResult: room.lastVoteResult,
          pendingDeathNote: room.pendingDeathNote,
          pendingDeathAnnouncements: room.pendingDeathAnnouncements,
          gameOver: room.gameOver,
          alertedLightPlayerIds: [...room.alertedLightPlayerIds],
          roleHistory: [...room.roleHistory.entries()],
          botNextActionAt: room.botNextActionAt,
        });
      }

      const sessions = [...this.sessionsByTokenHash.values()].map((s) => ({
        tokenHash: s.tokenHash,
        roomId: s.roomId,
        playerId: s.playerId,
        createdAt: s.createdAt,
      }));

      const snapshot: PersistedSnapshot = {
        version: 1,
        savedAt: Date.now(),
        rooms: serializedRooms,
        sessions,
        playerRoleHistory: [...this.playerRoleHistory.entries()],
      };
      const tmpPath = `${this.persistPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot), 'utf-8');
      fs.renameSync(tmpPath, this.persistPath);
    } catch {
      // Non-fatal: keep running in memory if disk is unavailable
    }
  }

  private loadFromDisk(): void {
    if (!this.persistPath || !fs.existsSync(this.persistPath)) return;
    try {
      const raw = fs.readFileSync(this.persistPath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedSnapshot>;
      if (parsed.version !== 1 || !Array.isArray(parsed.rooms)) return;

      const now = Date.now();
      for (const sRoom of parsed.rooms) {
        if (!sRoom || typeof sRoom.id !== 'string' || typeof sRoom.code !== 'string') continue;
        // Skip ancient abandoned rooms
        if (now - (sRoom.phaseStartedAt || sRoom.createdAt || 0) > ROOM_ABANDONED_MS) continue;

        const players = new Map<string, ServerPlayer>();
        for (const [pid, sp] of sRoom.players ?? []) {
          const knownRoles = new Map<string, NonNullable<ServerPlayer['role']>>();
          for (const [k, r] of sp.botKnownRoles ?? []) {
            if (r) knownRoles.set(k, r);
          }
          players.set(pid, {
            ...sp,
            // Wait for clients to reconnect over WS after server boot
            connected: sp.isBot ? true : false,
            botKnownRoles: knownRoles,
            botKnownNotKira: new Set(sp.botKnownNotKira ?? []),
            botRelayedIntel: Array.isArray(sp.botRelayedIntel) ? sp.botRelayedIntel : [],
            shinigamiEyesUsedTargetIds: Array.isArray(sp.shinigamiEyesUsedTargetIds) ? sp.shinigamiEyesUsedTargetIds : [],
            suspicionUsedTargetIds: Array.isArray(sp.suspicionUsedTargetIds) ? sp.suspicionUsedTargetIds : [],
            directChallengeUsedTargetIds: Array.isArray(sp.directChallengeUsedTargetIds) ? sp.directChallengeUsedTargetIds : [],
          });
          if (!sp.isBot) {
            this.disconnectedAt.set(`${sRoom.id}:${pid}`, now);
          }
        }

        const room: ServerRoom = {
          id: sRoom.id,
          code: sRoom.code.toUpperCase(),
          matchId: typeof sRoom.matchId === 'string' && sRoom.matchId ? sRoom.matchId : `match_${sRoom.id}`,
          passwordSalt: sRoom.passwordSalt ?? null,
          passwordHash: sRoom.passwordHash ?? null,
          settings: sRoom.settings,
          phase: sRoom.phase,
          round: sRoom.round ?? 0,
          phaseStartedAt: sRoom.phaseStartedAt ?? now,
          phaseEndsAt: sRoom.phaseEndsAt ?? null,
          createdAt: sRoom.createdAt ?? now,
          players,
          playerOrder: (sRoom.playerOrder ?? []).filter((id) => players.has(id)),
          publicMessages: sRoom.publicMessages ?? [],
          dmMessages: sRoom.dmMessages ?? [],
          announcements: sRoom.announcements ?? [],
          votes: new Map(sRoom.votes ?? []),
          lastVoteResult: sRoom.lastVoteResult ?? null,
          pendingDeathNote: sRoom.pendingDeathNote ?? null,
          pendingDeathAnnouncements: sRoom.pendingDeathAnnouncements ?? [],
          gameOver: sRoom.gameOver ?? null,
          alertedLightPlayerIds: new Set(sRoom.alertedLightPlayerIds ?? []),
          voicePeers: new Set(),
          voiceSpeaking: new Set(),
          roleHistory: new Map(sRoom.roleHistory ?? []),
          kiraVictoryDonePlayerIds: new Set(),
          botNextActionAt: sRoom.botNextActionAt ?? 0,
        };
        this.rooms.set(room.id, room);
        this.roomsByCode.set(room.code, room.id);
      }

      if (Array.isArray(parsed.playerRoleHistory)) {
        for (const [nameKey, roles] of parsed.playerRoleHistory) {
          if (typeof nameKey === 'string' && Array.isArray(roles)) {
            this.playerRoleHistory.set(nameKey, roles.slice(-5));
          }
        }
      }

      for (const s of parsed.sessions ?? []) {
        const room = this.rooms.get(s.roomId);
        if (!room || !room.players.has(s.playerId)) continue;
        const session: PlayerSession = {
          tokenHash: s.tokenHash,
          roomId: s.roomId,
          playerId: s.playerId,
          socket: null,
          createdAt: s.createdAt ?? now,
        };
        this.sessionsByTokenHash.set(s.tokenHash, session);
        this.sessionsByPlayerKey.set(`${s.roomId}:${s.playerId}`, session);
      }
    } catch {
      // Ignore corrupt snapshot cleanly
    }
  }

  public startTicker(): void {
    if (this.ticker) return;
    this.ticker = setInterval(() => {
      const now = Date.now();
      for (const room of [...this.rooms.values()]) {
        if (room.phase !== 'LOBBY') {
          tickRoom(room, this.callbacks);
        }

        // Clean up disconnected human lobby seats after grace window so rooms never get stuck
        if (room.phase === 'LOBBY') {
          let changed = false;
          for (const pid of [...room.playerOrder]) {
            const p = room.players.get(pid);
            if (!p || p.isBot || p.connected) continue;
            const key = `${room.id}:${pid}`;
            const since = this.disconnectedAt.get(key) ?? now;
            if (!this.disconnectedAt.has(key)) {
              this.disconnectedAt.set(key, since);
            }
            if (now - since > LOBBY_DISCONNECT_GRACE_MS) {
              this.disconnectedAt.delete(key);
              const sess = this.sessionsByPlayerKey.get(key);
              if (sess) {
                this.sessionsByTokenHash.delete(sess.tokenHash);
                this.sessionsByPlayerKey.delete(key);
              }
              room.players.delete(pid);
              room.playerOrder = room.playerOrder.filter((id) => id !== pid);
              changed = true;
            }
          }
          if (changed) {
            const remainingHumans = room.playerOrder
              .map((id) => room.players.get(id)!)
              .filter((p) => !p.isBot);
            if (remainingHumans.length === 0) {
              this.deleteRoom(room.id);
              continue;
            }
            if (!remainingHumans.some((p) => p.isHost)) {
              remainingHumans[0].isHost = true;
            }
            this.broadcastRoom(room);
            this.schedulePersist();
          }
        }

        // Garbage-collect completely abandoned rooms older than 45 minutes
        const hasConnectedHuman = [...room.players.values()].some((p) => !p.isBot && p.connected);
        if (!hasConnectedHuman && now - room.phaseStartedAt > ROOM_ABANDONED_MS) {
          this.deleteRoom(room.id);
        }
      }
    }, 500);
    if (typeof this.ticker.unref === 'function') {
      this.ticker.unref();
    }
  }

  public stopTicker(): void {
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
    this.persistNow();
  }

  private deleteRoom(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    this.roomsByCode.delete(room.code);
    this.rooms.delete(roomId);
    for (const pid of room.playerOrder) {
      const key = `${roomId}:${pid}`;
      this.disconnectedAt.delete(key);
      const sess = this.sessionsByPlayerKey.get(key);
      if (sess) {
        this.sessionsByTokenHash.delete(sess.tokenHash);
        this.sessionsByPlayerKey.delete(key);
      }
    }
    this.schedulePersist();
  }

  private createUniqueCode(): string {
    for (let i = 0; i < 40; i++) {
      const code = generateRoomCode();
      if (!this.roomsByCode.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
  }

  private issueSession(roomId: string, playerId: string): string {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);
    const session: PlayerSession = {
      tokenHash,
      roomId,
      playerId,
      socket: null,
      createdAt: Date.now(),
    };
    this.sessionsByTokenHash.set(tokenHash, session);
    this.sessionsByPlayerKey.set(`${roomId}:${playerId}`, session);
    return token;
  }

  public resolveSession(rawToken: string | undefined): PlayerSession | null {
    if (!rawToken || typeof rawToken !== 'string') return null;
    return this.sessionsByTokenHash.get(hashToken(rawToken)) ?? null;
  }

  public getRoomSummaryByCode(rawCode: string): RoomSummary | null {
    const code = extractRoomCode(rawCode);
    if (!code) return null;
    const roomId = this.roomsByCode.get(code);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room) return null;
    const host = room.playerOrder.map((id) => room.players.get(id)).find((p) => p?.isHost);
    return {
      id: room.id,
      code: room.code,
      name: room.settings.name,
      hostName: host?.name ?? 'Host',
      playerCount: room.playerOrder.length,
      maxPlayers: room.settings.maxPlayers,
      phase: room.phase,
      hasPassword: room.settings.hasPassword,
      investigationSeconds: room.settings.investigationSeconds,
      votingSeconds: room.settings.votingSeconds,
      createdAt: room.createdAt,
    };
  }

  public getRoomSummaries(query?: string): RoomSummary[] {
    const raw = (query ?? '').trim();
    const q = raw.toLowerCase();
    const normalizedCode = extractRoomCode(raw);
    const list: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      const host = room.playerOrder.map((id) => room.players.get(id)).find((p) => p?.isHost);
      const summary: RoomSummary = {
        id: room.id,
        code: room.code,
        name: room.settings.name,
        hostName: host?.name ?? 'Host',
        playerCount: room.playerOrder.length,
        maxPlayers: room.settings.maxPlayers,
        phase: room.phase,
        hasPassword: room.settings.hasPassword,
        investigationSeconds: room.settings.investigationSeconds,
        votingSeconds: room.settings.votingSeconds,
        createdAt: room.createdAt,
      };
      if (
        !q ||
        summary.name.toLowerCase().includes(q) ||
        summary.code.toLowerCase().includes(q) ||
        (normalizedCode.length >= 2 && summary.code.includes(normalizedCode)) ||
        summary.hostName.toLowerCase().includes(q)
      ) {
        list.push(summary);
      }
    }
    return list.sort((a, b) => b.createdAt - a.createdAt).slice(0, 40);
  }

  public createRoom(params: {
    playerName: unknown;
    roomName: unknown;
    maxPlayers: unknown;
    investigationSeconds: unknown;
    votingSeconds: unknown;
    password?: unknown;
  }): { ok: boolean; error?: string; token?: string; roomCode?: string; playerId?: string; state?: unknown } {
    const hostName = sanitizeName(params.playerName);
    if (hostName.length < 2) {
      return { ok: false, error: 'Enter a player name (at least 2 characters).' };
    }
    const roomName = sanitizeRoomName(params.roomName) || `${hostName}'s Task Force`;
    const maxPlayers = Math.max(
      MIN_PLAYERS,
      Math.min(MAX_PLAYERS, Number(params.maxPlayers) || 10),
    );
    const investigationSeconds = Math.max(
      45,
      Math.min(600, Math.round(Number(params.investigationSeconds) || 120)),
    );
    const votingSeconds = Math.max(
      30,
      Math.min(300, Math.round(Number(params.votingSeconds) || 90)),
    );

    const rawPassword = typeof params.password === 'string' ? params.password.trim() : '';
    let passwordSalt: string | null = null;
    let passwordHash: string | null = null;
    if (rawPassword.length > 0) {
      if (rawPassword.length > 64) {
        return { ok: false, error: 'Password must be 64 characters or fewer.' };
      }
      const hashed = hashPassword(rawPassword);
      passwordSalt = hashed.salt;
      passwordHash = hashed.hash;
    }

    const code = this.createUniqueCode();
    const settings: RoomSettings = {
      name: roomName,
      maxPlayers,
      investigationSeconds,
      votingSeconds,
      hasPassword: Boolean(passwordHash),
    };
    const room = createServerRoom({ code, settings, passwordSalt, passwordHash });
    const hostId = `p_${crypto.randomBytes(6).toString('hex')}`;
    const hostPlayer = createServerPlayer(hostId, hostName, { isHost: true, connected: true });

    room.players.set(hostId, hostPlayer);
    room.playerOrder.push(hostId);
    this.rooms.set(room.id, room);
    this.roomsByCode.set(room.code, room.id);

    const token = this.issueSession(room.id, hostId);
    this.persistNow();
    return {
      ok: true,
      token,
      roomCode: room.code,
      playerId: hostId,
      state: serializeRoomForPlayer(room, hostId, Date.now()),
    };
  }

  public joinRoom(params: {
    code: unknown;
    playerName: unknown;
    password?: unknown;
  }): { ok: boolean; error?: string; token?: string; roomCode?: string; playerId?: string; state?: unknown } {
    const code = typeof params.code === 'string' ? extractRoomCode(params.code) : '';
    if (code.length < 4) {
      return { ok: false, error: 'Enter a valid 6-character room code.' };
    }
    const roomId = this.roomsByCode.get(code);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room) {
      return {
        ok: false,
        error:
          'Room code not found. Make sure all players open the exact same app link (use Copy Invite Link) and that the lobby is still open.',
      };
    }

    const playerName = sanitizeName(params.playerName);
    if (playerName.length < 2) {
      return { ok: false, error: 'Enter a player name (at least 2 characters).' };
    }

    if (room.phase !== 'LOBBY') {
      return { ok: false, error: 'This match is already in progress.' };
    }
    if (room.playerOrder.length >= room.settings.maxPlayers) {
      return { ok: false, error: 'This room is already full.' };
    }

    if (room.passwordHash && room.passwordSalt) {
      const supplied = typeof params.password === 'string' ? params.password.trim() : '';
      if (!supplied || !verifyPassword(supplied, room.passwordSalt, room.passwordHash)) {
        return { ok: false, error: 'Incorrect room password.' };
      }
    }

    const duplicateName = [...room.players.values()].some(
      (p) => p.name.toLowerCase() === playerName.toLowerCase(),
    );
    if (duplicateName) {
      return { ok: false, error: `The name "${playerName}" is already taken in this room.` };
    }

    const playerId = `p_${crypto.randomBytes(6).toString('hex')}`;
    const player = createServerPlayer(playerId, playerName, { isHost: false, connected: true });
    room.players.set(playerId, player);
    room.playerOrder.push(playerId);

    const token = this.issueSession(room.id, playerId);
    this.broadcastRoom(room);
    this.persistNow();

    return {
      ok: true,
      token,
      roomCode: room.code,
      playerId,
      state: serializeRoomForPlayer(room, playerId, Date.now()),
    };
  }

  public getSessionState(token: string | undefined): {
    ok: boolean;
    token?: string;
    roomCode?: string;
    playerId?: string;
    state?: unknown;
  } {
    const session = this.resolveSession(token);
    if (!session) return { ok: false };
    const room = this.rooms.get(session.roomId);
    const player = room?.players.get(session.playerId);
    if (!room || !player) return { ok: false };
    return {
      ok: true,
      token,
      roomCode: room.code,
      playerId: player.id,
      state: serializeRoomForPlayer(room, player.id, Date.now()),
    };
  }

  /**
   * Allows a player who minimized, lost their tab, or accidentally tapped Leave during a live match
   * to reclaim their offline seat using the room code and exact player name.
   * Strictly refuses to hijack an active online player's seat.
   */
  public reconnectRoom(params: {
    code: unknown;
    playerName: unknown;
    password?: unknown;
  }): { ok: boolean; error?: string; token?: string; roomCode?: string; playerId?: string; state?: unknown } {
    const code = typeof params.code === 'string' ? extractRoomCode(params.code) : '';
    if (code.length < 4) {
      return { ok: false, error: 'Enter a valid room code.' };
    }
    const roomId = this.roomsByCode.get(code);
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room) {
      return { ok: false, error: 'Room not found or already closed.' };
    }

    const playerName = sanitizeName(params.playerName);
    if (playerName.length < 2) {
      return { ok: false, error: 'Enter the exact player name you joined with.' };
    }

    if (room.passwordHash && room.passwordSalt) {
      const supplied = typeof params.password === 'string' ? params.password.trim() : '';
      if (!supplied || !verifyPassword(supplied, room.passwordSalt, room.passwordHash)) {
        return { ok: false, error: 'Incorrect room password.' };
      }
    }

    const seat = [...room.players.values()].find(
      (p) => !p.isBot && p.name.toLowerCase() === playerName.toLowerCase(),
    );
    if (!seat) {
      if (room.phase === 'LOBBY') {
        return this.joinRoom(params);
      }
      return {
        ok: false,
        error: `No seat found for "${playerName}" in room ${room.code}. Use the exact name you joined with.`,
      };
    }

    if (seat.connected) {
      return {
        ok: false,
        error: `"${seat.name}" is currently online in this match. Wait a moment if you just closed the tab.`,
      };
    }

    // Rotate session token cleanly
    const playerKey = `${room.id}:${seat.id}`;
    const prevSession = this.sessionsByPlayerKey.get(playerKey);
    if (prevSession) {
      if (prevSession.socket) {
        try {
          prevSession.socket.close(4000, 'Reconnected from another view');
        } catch {
          // ignore
        }
        prevSession.socket = null;
      }
      this.sessionsByTokenHash.delete(prevSession.tokenHash);
      this.sessionsByPlayerKey.delete(playerKey);
    }

    const newToken = this.issueSession(room.id, seat.id);
    seat.connected = true;
    this.disconnectedAt.delete(playerKey);
    this.broadcastRoom(room);
    this.persistNow();

    return {
      ok: true,
      token: newToken,
      roomCode: room.code,
      playerId: seat.id,
      state: serializeRoomForPlayer(room, seat.id, Date.now()),
    };
  }

  public quickMatch(playerNameRaw: unknown): {
    ok: boolean;
    error?: string;
    token?: string;
    roomCode?: string;
    playerId?: string;
    state?: unknown;
  } {
    const playerName = sanitizeName(playerNameRaw);
    if (playerName.length < 2) {
      return { ok: false, error: 'Enter a player name (at least 2 characters).' };
    }

    // Find an open, password-free lobby first
    for (const room of this.rooms.values()) {
      if (
        room.phase === 'LOBBY' &&
        !room.settings.hasPassword &&
        room.playerOrder.length < room.settings.maxPlayers
      ) {
        const dup = [...room.players.values()].some(
          (p) => p.name.toLowerCase() === playerName.toLowerCase(),
        );
        if (!dup) {
          return this.joinRoom({ code: room.code, playerName });
        }
      }
    }

    // Otherwise create a fresh 10-player public lobby
    return this.createRoom({
      playerName,
      roomName: 'Task Force HQ — 10P',
      maxPlayers: 10,
      investigationSeconds: 120,
      votingSeconds: 90,
    });
  }

  public leaveRoom(session: PlayerSession): void {
    const room = this.rooms.get(session.roomId);
    if (!room) return;
    const player = room.players.get(session.playerId);
    if (!player) return;

    this.sessionsByTokenHash.delete(session.tokenHash);
    this.sessionsByPlayerKey.delete(`${session.roomId}:${session.playerId}`);
    this.disconnectedAt.delete(`${session.roomId}:${session.playerId}`);
    if (session.socket) {
      try {
        session.socket.close();
      } catch {
        // ignore close errors
      }
      session.socket = null;
    }

    room.voicePeers.delete(player.id);
    room.voiceSpeaking.delete(player.id);
    this.broadcastToRoomExcept(room, player.id, { type: 'VOICE_PEER_LEFT', peerId: player.id });

    if (room.phase === 'LOBBY') {
      room.players.delete(player.id);
      room.playerOrder = room.playerOrder.filter((id) => id !== player.id);

      const remainingHumans = room.playerOrder
        .map((id) => room.players.get(id)!)
        .filter((p) => !p.isBot);

      if (remainingHumans.length === 0) {
        this.deleteRoom(room.id);
        return;
      }

      if (player.isHost) {
        remainingHumans[0].isHost = true;
      }
      this.broadcastRoom(room);
      this.schedulePersist();
    } else {
      player.connected = false;
      this.broadcastRoom(room);
      this.schedulePersist();
    }
  }

  public attachSocket(session: PlayerSession, socket: WebSocket): void {
    const room = this.rooms.get(session.roomId);
    const player = room?.players.get(session.playerId);
    if (!room || !player) {
      socket.close(4001, 'Session invalid');
      return;
    }

    // Close older socket for same player cleanly
    if (session.socket && session.socket !== socket) {
      try {
        session.socket.close(4000, 'Replaced by newer connection');
      } catch {
        // ignore
      }
    }

    session.socket = socket;
    player.connected = true;
    this.disconnectedAt.delete(`${room.id}:${player.id}`);
    this.sendToPlayer(room.id, player.id, {
      type: 'STATE',
      state: serializeRoomForPlayer(room, player.id, Date.now()),
    });
    this.broadcastRoom(room);

    socket.on('message', (data) => {
      try {
        const parsed = JSON.parse(data.toString()) as ClientMessage;
        this.handleClientMessage(session, parsed);
      } catch {
        this.sendToSocket(socket, { type: 'ERROR', message: 'Invalid message payload.' });
      }
    });

    socket.on('close', () => {
      if (session.socket === socket) {
        session.socket = null;
        const currentRoom = this.rooms.get(session.roomId);
        const currentPlayer = currentRoom?.players.get(session.playerId);
        if (currentRoom && currentPlayer) {
          currentPlayer.connected = false;
          this.disconnectedAt.set(`${currentRoom.id}:${currentPlayer.id}`, Date.now());
          currentRoom.voicePeers.delete(currentPlayer.id);
          currentRoom.voiceSpeaking.delete(currentPlayer.id);
          this.broadcastToRoomExcept(currentRoom, currentPlayer.id, {
            type: 'VOICE_PEER_LEFT',
            peerId: currentPlayer.id,
          });
          this.broadcastRoom(currentRoom);
        }
      }
    });
  }

  private handleClientMessage(session: PlayerSession, msg: ClientMessage): void {
    const room = this.rooms.get(session.roomId);
    const player = room?.players.get(session.playerId);
    if (!room || !player) return;

    const replyError = (message: string) => {
      this.sendToPlayer(room.id, player.id, { type: 'ERROR', message });
    };

    switch (msg.type) {
      case 'PING':
        this.sendToPlayer(room.id, player.id, { type: 'PONG', serverNow: Date.now() });
        break;
      case 'ROOM_SYNC':
        this.sendToPlayer(room.id, player.id, {
          type: 'STATE',
          state: serializeRoomForPlayer(room, player.id, Date.now()),
        });
        break;
      case 'CHAT_PUBLIC': {
        const res = sendPublicChat(room, player.id, msg.text, this.callbacks);
        if (!res.ok && res.error) {
          replyError(res.error);
        } else if (res.ok && !player.isBot && room.phase === 'VOTING') {
          this.scheduleBotPublicReply(room.id, player.id, msg.text);
        }
        break;
      }
      case 'CHAT_DM': {
        const res = sendDirectMessage(room, player.id, msg.targetId, msg.text, this.callbacks);
        if (!res.ok && res.error) {
          replyError(res.error);
        } else if (res.ok && !player.isBot) {
          const recipient = room.players.get(msg.targetId);
          if (recipient && recipient.isBot && recipient.alive) {
            this.scheduleBotDmReply(room.id, recipient.id, player.id, msg.text);
          }
        }
        break;
      }
      case 'CAST_VOTE': {
        const res = castVote(room, player.id, msg.targetId, this.callbacks);
        if (!res.ok && res.error) replyError(res.error);
        break;
      }
      case 'ABILITY_DEATH_NOTE': {
        const res = castDeathNote(room, player.id, msg.targetName, this.callbacks);
        if (!res.ok && res.error) replyError(res.error);
        break;
      }
      case 'ABILITY_SHINIGAMI_EYES': {
        const res = useShinigamiEyes(room, player.id, msg.targetId, this.callbacks);
        if (!res.ok && res.error) replyError(res.error);
        break;
      }
      case 'ABILITY_SUSPICION': {
        const res = useSuspicion(room, player.id, msg.targetId, this.callbacks);
        if (!res.ok && res.error) replyError(res.error);
        break;
      }
      case 'ABILITY_DIRECT_CHALLENGE': {
        const res = useDirectChallenge(room, player.id, msg.targetId, this.callbacks);
        if (!res.ok && res.error) replyError(res.error);
        break;
      }
      case 'VOICE_JOIN': {
        if (!player.alive && room.phase !== 'LOBBY') {
          replyError('Eliminated spectators cannot join voice chat.');
          return;
        }
        room.voicePeers.add(player.id);
        this.broadcastRoom(room);
        break;
      }
      case 'VOICE_LEAVE': {
        const hadPeer = room.voicePeers.delete(player.id);
        const hadSpeak = room.voiceSpeaking.delete(player.id);
        if (hadPeer || hadSpeak) {
          this.broadcastToRoomExcept(room, player.id, {
            type: 'VOICE_PEER_LEFT',
            peerId: player.id,
          });
          this.broadcastRoom(room);
        }
        break;
      }
      case 'VOICE_SPEAKING': {
        if (!room.voicePeers.has(player.id)) return;
        const speaking = Boolean(msg.speaking) && (player.alive || room.phase === 'LOBBY');
        const changed = speaking
          ? !room.voiceSpeaking.has(player.id)
          : room.voiceSpeaking.has(player.id);
        if (changed) {
          if (speaking) room.voiceSpeaking.add(player.id);
          else room.voiceSpeaking.delete(player.id);
          this.broadcastRoom(room);
        }
        break;
      }
      case 'VOICE_SIGNAL': {
        if (!room.voicePeers.has(player.id)) return;
        if (!msg.targetId || msg.targetId === player.id) return;
        if (!room.voicePeers.has(msg.targetId)) return;
        const targetPlayer = room.players.get(msg.targetId);
        if (!targetPlayer || targetPlayer.isBot) return;
        this.sendToPlayer(room.id, msg.targetId, {
          type: 'VOICE_SIGNAL',
          fromId: player.id,
          signal: msg.signal,
        });
        break;
      }
      case 'HOST_START_GAME': {
        if (!player.isHost) {
          replyError('Only the host can start the game.');
          return;
        }
        const res = startGame(room, this.callbacks);
        if (!res.ok && res.error) replyError(res.error);
        break;
      }
      case 'HOST_FILL_BOTS': {
        if (!player.isHost) {
          replyError('Only the host can add bots.');
          return;
        }
        if (room.phase !== 'LOBBY') {
          replyError('Bots can only be added in the lobby.');
          return;
        }
        this.fillBots(room);
        break;
      }
      case 'HOST_REMOVE_BOT': {
        if (!player.isHost || room.phase !== 'LOBBY') return;
        const target = room.players.get(msg.botId);
        if (target && target.isBot) {
          room.players.delete(target.id);
          room.playerOrder = room.playerOrder.filter((id) => id !== target.id);
          this.broadcastRoom(room);
          this.schedulePersist();
        }
        break;
      }
      case 'HOST_KICK_PLAYER': {
        if (!player.isHost) {
          replyError('Only the host can kick players.');
          return;
        }
        const target = room.players.get(msg.targetId);
        if (!target || target.id === player.id) return;
        const targetName = target.name;
        const res = this.adminKickPlayer(room.code, target.id, `Removed from room by host (${player.name}).`);
        if (!res.ok) {
          replyError(res.message);
        } else {
          this.sendToPlayer(room.id, player.id, {
            type: 'TOAST',
            tone: 'brass',
            title: 'Player Kicked',
            body: `${targetName} was removed from the room.`,
          });
        }
        break;
      }
      case 'HOST_SKIP_PHASE': {
        if (!player.isHost) {
          replyError('Only the host can advance the phase.');
          return;
        }
        advanceHostSkipPhase(room, this.callbacks);
        break;
      }
      case 'HOST_RETURN_LOBBY': {
        if (!player.isHost && room.phase !== 'GAME_OVER') {
          replyError('Only the host can return an active match to the lobby.');
          return;
        }
        returnToLobby(room, this.callbacks);
        break;
      }
      case 'KIRA_VICTORY_EDIT_DONE': {
        markKiraVictoryEditDone(room, player.id, msg.matchId, this.callbacks);
        break;
      }
      default:
        replyError('Unsupported action.');
    }
  }

  private fillBots(room: ServerRoom): void {
    const usedNames = new Set([...room.players.values()].map((p) => p.name.toLowerCase()));
    let idx = 0;
    while (room.playerOrder.length < room.settings.maxPlayers) {
      let candidate = BOT_CALLSIGNS[idx % BOT_CALLSIGNS.length];
      let suffix = 1;
      while (usedNames.has(candidate.toLowerCase())) {
        suffix++;
        candidate = `${BOT_CALLSIGNS[idx % BOT_CALLSIGNS.length]} ${suffix}`;
      }
      usedNames.add(candidate.toLowerCase());
      const botId = `bot_${crypto.randomBytes(5).toString('hex')}`;
      const bot = createServerPlayer(botId, candidate, { isBot: true, connected: true });
      room.players.set(botId, bot);
      room.playerOrder.push(botId);
      idx++;
    }
    this.broadcastRoom(room);
    this.schedulePersist();
  }

  private sendToSocket(socket: WebSocket | null, message: ServerMessage): void {
    if (!socket || socket.readyState !== 1 /* WebSocket.OPEN */) return;
    try {
      socket.send(JSON.stringify(message));
    } catch {
      // ignore closed socket race
    }
  }

  private sendToPlayer(roomId: string, playerId: string, message: ServerMessage): void {
    const session = this.sessionsByPlayerKey.get(`${roomId}:${playerId}`);
    if (!session || !session.socket) return;
    this.sendToSocket(session.socket, message);
  }

  private broadcastToRoomExcept(room: ServerRoom, excludeId: string, message: ServerMessage): void {
    for (const pid of room.playerOrder) {
      if (pid === excludeId) continue;
      const p = room.players.get(pid);
      if (!p || p.isBot) continue;
      this.sendToPlayer(room.id, pid, message);
    }
  }

  public getRoomAnnouncement(roomId: string, announcementId: string): RyukAnnouncement | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    return room.announcements.find((a) => a.id === announcementId) ?? null;
  }

  public getAdminRoomsSnapshot(): Array<{
    id: string;
    code: string;
    name: string;
    phase: GamePhase;
    round: number;
    playerCount: number;
    maxPlayers: number;
    investigationSeconds: number;
    votingSeconds: number;
    phaseEndsAt: number | null;
    players: Array<{
      id: string;
      name: string;
      isHost: boolean;
      isBot: boolean;
      connected: boolean;
      alive: boolean;
      role: RoleId | null;
      roleLabel: string;
      team: Team | null;
    }>;
  }> {
    const list = [...this.rooms.values()].sort((a, b) => b.createdAt - a.createdAt);
    return list.map((room) => ({
      id: room.id,
      code: room.code,
      name: room.settings.name,
      phase: room.phase,
      round: room.round,
      playerCount: room.playerOrder.length,
      maxPlayers: room.settings.maxPlayers,
      investigationSeconds: room.settings.investigationSeconds,
      votingSeconds: room.settings.votingSeconds,
      phaseEndsAt: room.phaseEndsAt,
      players: room.playerOrder
        .map((pid) => room.players.get(pid))
        .filter((p): p is ServerPlayer => Boolean(p))
        .map((p) => ({
          id: p.id,
          name: p.name,
          isHost: p.isHost,
          isBot: p.isBot,
          connected: p.connected,
          alive: p.alive,
          role: p.role,
          roleLabel: p.role ? ROLE_DEFINITIONS[p.role].displayName : 'Unassigned',
          team: p.team,
        })),
    }));
  }

  public getAdminRoomSnapshot(rawCode: string) {
    const code = extractRoomCode(rawCode);
    if (!code) return null;
    return this.getAdminRoomsSnapshot().find((r) => r.code === code) ?? null;
  }

  private findRoomByCode(rawCode: string): ServerRoom | null {
    const code = extractRoomCode(rawCode);
    const id = code ? this.roomsByCode.get(code) : undefined;
    return id ? this.rooms.get(id) ?? null : null;
  }

  private findPlayerByNameOrId(room: ServerRoom, raw: string): ServerPlayer | null {
    const target = raw.trim().toLowerCase();
    for (const p of room.players.values()) {
      if (p.id.toLowerCase() === target || p.name.toLowerCase() === target) {
        return p;
      }
    }
    for (const p of room.players.values()) {
      if (p.name.toLowerCase().includes(target)) {
        return p;
      }
    }
    return null;
  }

  public adminStartRoom(rawCode: string): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    if (room.phase !== 'LOBBY') return { ok: false, message: `Room ${room.code} is already in ${room.phase}.` };
    if (room.playerOrder.length < room.settings.maxPlayers) {
      this.fillBots(room);
    }
    const res = startGame(room, this.callbacks);
    if (!res.ok) return { ok: false, message: res.error ?? 'Could not start game.' };
    this.persistNow();
    return { ok: true, message: `Started [${room.code}] (${room.playerOrder.length} players).` };
  }

  public adminSetPhase(rawCode: string, target: GamePhase | 'NEXT'): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    if (target === 'LOBBY') {
      returnToLobby(room, this.callbacks);
      this.persistNow();
      return { ok: true, message: `[${room.code}] returned to LOBBY.` };
    }
    if (target === 'NEXT') {
      if (room.phase === 'LOBBY') return this.adminStartRoom(room.code);
      advanceHostSkipPhase(room, this.callbacks);
      this.persistNow();
      return { ok: true, message: `[${room.code}] advanced to ${room.phase} R${room.round}.` };
    }
    if (target === 'VOTING') {
      if (room.phase === 'INVESTIGATION') {
        transitionToVoting(room, this.callbacks);
      } else {
        room.phase = 'VOTING';
        room.phaseStartedAt = Date.now();
        room.phaseEndsAt = Date.now() + room.settings.votingSeconds * 1000;
        this.broadcastRoom(room);
      }
    } else if (target === 'INVESTIGATION') {
      if (room.phase === 'RESOLUTION') {
        transitionToNextInvestigation(room, this.callbacks);
      } else {
        room.phase = 'INVESTIGATION';
        room.round = Math.max(1, room.round);
        room.phaseStartedAt = Date.now();
        room.phaseEndsAt = Date.now() + room.settings.investigationSeconds * 1000;
        this.broadcastRoom(room);
      }
    } else if (target === 'RESOLUTION') {
      room.phase = 'RESOLUTION';
      room.phaseStartedAt = Date.now();
      room.phaseEndsAt = Date.now() + 8000;
      this.broadcastRoom(room);
    }
    this.persistNow();
    return { ok: true, message: `[${room.code}] switched to ${room.phase} R${room.round}.` };
  }

  public adminSetTimer(rawCode: string, seconds: number): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    if (room.phase === 'LOBBY' || room.phase === 'GAME_OVER') {
      return { ok: false, message: `No active countdown during ${room.phase}.` };
    }
    room.phaseEndsAt = Date.now() + seconds * 1000;
    this.broadcastRoom(room);
    this.schedulePersist();
    return { ok: true, message: `[${room.code}] timer set to ${seconds}s.` };
  }

  public adminUpdateSettings(
    rawCode: string,
    key: 'inv' | 'vote' | 'max',
    value: number,
  ): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    if (key === 'inv') {
      const v = Math.max(30, Math.min(600, value));
      room.settings.investigationSeconds = v;
      this.broadcastRoom(room);
      this.persistNow();
      return { ok: true, message: `[${room.code}] Investigation time set to ${v}s.` };
    }
    if (key === 'vote') {
      const v = Math.max(20, Math.min(300, value));
      room.settings.votingSeconds = v;
      this.broadcastRoom(room);
      this.persistNow();
      return { ok: true, message: `[${room.code}] Voting time set to ${v}s.` };
    }
    const v = Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, value));
    room.settings.maxPlayers = v;
    this.broadcastRoom(room);
    this.persistNow();
    return { ok: true, message: `[${room.code}] Max players set to ${v}.` };
  }

  public adminBroadcast(rawCode: string, textRaw: string, speakWithRyuk: boolean): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    const text = textRaw.trim().slice(0, 260);
    if (!text) return { ok: false, message: 'Message cannot be empty.' };

    const ann: RyukAnnouncement = {
      id: `ryuk_adm_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: Date.now(),
      round: room.round,
      phase: room.phase,
      title: speakWithRyuk ? 'Ryuk Speaks' : 'Ryuk Console Notice',
      body: text,
      tone: 'crimson',
      ...(speakWithRyuk
        ? {
            elimination: {
              victimNames: ['Broadcast'],
              killerRole: 'Ryuk',
              cause: 'DEATH_NOTE',
              voiceText: text,
            },
          }
        : {}),
    };
    room.announcements.push(ann);
    if (room.announcements.length > 80) room.announcements = room.announcements.slice(-80);

    if (speakWithRyuk) {
      for (const pid of room.playerOrder) {
        const p = room.players.get(pid);
        if (!p || p.isBot) continue;
        this.sendToPlayer(room.id, pid, { type: 'RYUK_ANNOUNCEMENT', announcement: ann });
      }
    } else {
      for (const pid of room.playerOrder) {
        const p = room.players.get(pid);
        if (!p || p.isBot) continue;
        this.sendToPlayer(room.id, pid, {
          type: 'TOAST',
          tone: 'brass',
          title: 'Ryuk Notice',
          body: text,
        });
      }
    }

    this.broadcastRoom(room);
    this.schedulePersist();
    return {
      ok: true,
      message: speakWithRyuk
        ? `[${room.code}] Ryuk speaking: "${text}"`
        : `[${room.code}] Broadcast sent: "${text}"`,
    };
  }

  public adminBroadcastAll(textRaw: string, speakWithRyuk: boolean): number {
    let count = 0;
    for (const room of this.rooms.values()) {
      const res = this.adminBroadcast(room.code, textRaw, speakWithRyuk);
      if (res.ok) count++;
    }
    return count;
  }

  public adminKillPlayer(rawCode: string, targetRaw: string, cause: EliminationCause): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    const target = this.findPlayerByNameOrId(room, targetRaw);
    if (!target) return { ok: false, message: `Player "${targetRaw}" not found.` };
    if (!target.alive) return { ok: false, message: `${target.name} is already eliminated.` };

    target.alive = false;
    target.eliminatedPublicly = true;
    target.eliminatedRound = Math.max(1, room.round);
    target.eliminatedBy = cause;

    const killerRole =
      cause === 'DIRECT_CHALLENGE'
        ? 'L'
        : cause === 'VOTE'
          ? 'Task Force Vote'
          : 'Light Yagami (Kira)';
    const voiceText =
      cause === 'DIRECT_CHALLENGE'
        ? target.role === 'LIGHT_YAGAMI'
          ? `Checkmate. L launched an open challenge and placed Kira, ${target.name}, under arrest. Justice prevails.`
          : `L issued an open challenge, and ${target.name} has been placed under arrest and taken into custody.`
        : cause === 'VOTE'
          ? `The verdict is sealed. ${target.name} has been placed under arrest by Task Force vote.`
          : `${target.name} has been eliminated by Kira using the Death Note. Kira's true identity remains hidden in the shadows.`;
    const body =
      cause === 'DIRECT_CHALLENGE'
        ? `L stepped into the light with an open challenge and placed ${target.name} under arrest. Taken into custody.`
        : cause === 'VOTE'
          ? `The verdict is sealed. ${target.name} has been placed under arrest and taken into custody by the Task Force.`
          : `The ink has dried. ${target.name} has been eliminated by Kira using the Death Note — Kira's true identity remains hidden in the shadows.`;
    const ann: RyukAnnouncement = {
      id: `ryuk_${crypto.randomBytes(6).toString('hex')}`,
      timestamp: Date.now(),
      round: room.round,
      phase: room.phase,
      title:
        cause === 'DIRECT_CHALLENGE'
          ? `Open Challenge — ${target.name} Arrested`
          : cause === 'VOTE'
            ? `Task Force Arrest — ${target.name}`
            : `Elimination — ${target.name}`,
      body,
      tone: cause === 'DEATH_NOTE' ? 'crimson' : 'forensic',
      elimination: {
        victimNames: [target.name],
        killerRole,
        cause,
        voiceText,
      },
    };
    room.announcements.push(ann);
    this.callbacks.onRyukAnnouncement?.(room, ann);
    this.broadcastRoom(room);
    this.persistNow();
    return {
      ok: true,
      message: `${cause === 'DEATH_NOTE' ? 'Eliminated' : 'Arrested'} ${target.name} (${killerRole}).`,
    };
  }

  public adminRevivePlayer(rawCode: string, targetRaw: string): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    const target = this.findPlayerByNameOrId(room, targetRaw);
    if (!target) return { ok: false, message: `Player "${targetRaw}" not found.` };

    target.alive = true;
    target.eliminatedPublicly = false;
    target.eliminatedRound = null;
    target.eliminatedBy = null;
    room.pendingDeathAnnouncements = room.pendingDeathAnnouncements.filter((a) => a.playerId !== target.id);
    this.broadcastRoom(room);
    this.persistNow();
    return { ok: true, message: `Revived ${target.name} in [${room.code}].` };
  }

  public adminSetRole(rawCode: string, targetRaw: string, roleId: RoleId): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    const target = this.findPlayerByNameOrId(room, targetRaw);
    if (!target) return { ok: false, message: `Player "${targetRaw}" not found.` };

    const mode = getModeConfig(room.settings.maxPlayers);
    target.role = roleId;
    target.team = ROLE_DEFINITIONS[roleId].team;
    if (roleId === 'MISA_AMANE') target.shinigamiEyesRemaining = mode.misaShinigamiEyesUses;
    if (roleId === 'L') {
      target.suspicionRemaining = mode.lSuspicionUses;
      target.directChallengeRemaining = mode.lChallengeUses;
    }
    this.broadcastRoom(room);
    this.persistNow();
    return { ok: true, message: `${target.name} is now ${ROLE_DEFINITIONS[roleId].displayName}.` };
  }

  public adminGiveAbility(
    rawCode: string,
    targetRaw: string,
    ability: 'deathnote' | 'eyes' | 'suspicion' | 'challenge',
    count: number,
  ): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    const target = this.findPlayerByNameOrId(room, targetRaw);
    if (!target) return { ok: false, message: `Player "${targetRaw}" not found.` };

    if (ability === 'deathnote') {
      target.deathNoteUsedThisRound = false;
      room.pendingDeathNote = null;
    } else if (ability === 'eyes') {
      target.shinigamiEyesRemaining = count;
    } else if (ability === 'suspicion') {
      target.suspicionRemaining = count;
    } else if (ability === 'challenge') {
      target.directChallengeRemaining = count;
    }
    this.broadcastRoom(room);
    this.persistNow();
    return { ok: true, message: `Updated ${ability} for ${target.name} (${count}).` };
  }

  public adminKickPlayer(
    rawCode: string,
    targetRaw: string,
    closeReason = 'Removed from the room by host/admin.',
  ): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    const target = this.findPlayerByNameOrId(room, targetRaw);
    if (!target) return { ok: false, message: `Player "${targetRaw}" not found.` };

    const key = `${room.id}:${target.id}`;
    const sess = this.sessionsByPlayerKey.get(key);
    if (sess) {
      if (sess.socket) {
        try {
          sess.socket.send(
            JSON.stringify({
              type: 'ERROR',
              message: closeReason,
            }),
          );
          sess.socket.close(4001, closeReason);
        } catch {
          // ignore
        }
        sess.socket = null;
      }
      this.sessionsByTokenHash.delete(sess.tokenHash);
      this.sessionsByPlayerKey.delete(key);
    }
    this.disconnectedAt.delete(key);
    const hadVoice = room.voicePeers.delete(target.id);
    const hadSpeak = room.voiceSpeaking.delete(target.id);
    room.votes.delete(target.id);
    for (const [voterId, voteTarget] of room.votes.entries()) {
      if (voteTarget === target.id) {
        room.votes.delete(voterId);
      }
    }
    room.players.delete(target.id);
    room.playerOrder = room.playerOrder.filter((id) => id !== target.id);
    if (hadVoice || hadSpeak) {
      this.broadcastToRoomExcept(room, target.id, {
        type: 'VOICE_PEER_LEFT',
        peerId: target.id,
      });
    }
    if (room.playerOrder.length === 0) {
      this.deleteRoom(room.id);
      return { ok: true, message: `Kicked ${target.name}. Room [${room.code}] is now empty and closed.` };
    }
    if (target.isHost) {
      const nextHuman = room.playerOrder.map((id) => room.players.get(id)!).find((p) => !p.isBot);
      if (nextHuman) nextHuman.isHost = true;
    }
    this.broadcastRoom(room);
    this.persistNow();
    return { ok: true, message: `Kicked ${target.name} from [${room.code}].` };
  }

  public adminManageBots(rawCode: string, action: 'fill' | 'clear'): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    if (action === 'fill') {
      if (room.phase !== 'LOBBY') return { ok: false, message: 'Bots can only be filled in LOBBY.' };
      this.fillBots(room);
      this.persistNow();
      return { ok: true, message: `Filled [${room.code}] with bots (${room.playerOrder.length}/${room.settings.maxPlayers}).` };
    }
    let removed = 0;
    for (const pid of [...room.playerOrder]) {
      const p = room.players.get(pid);
      if (p?.isBot) {
        room.players.delete(pid);
        room.playerOrder = room.playerOrder.filter((id) => id !== pid);
        removed++;
      }
    }
    this.broadcastRoom(room);
    this.persistNow();
    return { ok: true, message: `Removed ${removed} bot(s) from [${room.code}].` };
  }

  public adminForceWin(rawCode: string, winner: Team): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    if (room.phase === 'LOBBY') return { ok: false, message: 'Match has not started yet.' };

    const voiceText =
      winner === 'L'
        ? 'Checkmate. L cornered Kira and placed them under arrest. Justice prevails.'
        : 'Game over. L has been eliminated by Kira using the Death Note. Kira reigns supreme.';
    const ann: RyukAnnouncement = {
      id: `ryuk_${crypto.randomBytes(6).toString('hex')}`,
      timestamp: Date.now(),
      round: Math.max(1, room.round),
      phase: room.phase,
      title: winner === 'L' ? 'Open Challenge — Kira Arrested' : 'Death Note Strike — Game Over',
      body:
        winner === 'L'
          ? 'Checkmate. L placed Kira under arrest. Team L takes custody and wins.'
          : 'L has been eliminated by Kira using the Death Note — Team Kira reigns over the New World.',
      tone: winner === 'L' ? 'forensic' : 'crimson',
      elimination: {
        victimNames: [winner === 'L' ? 'Kira' : 'L'],
        killerRole: winner === 'L' ? 'L' : 'Light Yagami (Kira)',
        cause: winner === 'L' ? 'DIRECT_CHALLENGE' : 'DEATH_NOTE',
        voiceText,
      },
    };
    room.announcements.push(ann);
    this.callbacks.onRyukAnnouncement?.(room, ann);

    finishGame(
      room,
      winner,
      `Game concluded by Ryuk Admin Console — ${winner === 'KIRA' ? 'Team Kira' : 'Team L'} wins!`,
      Date.now(),
      this.callbacks,
    );
    this.persistNow();
    return { ok: true, message: `[${room.code}] ended — ${winner === 'KIRA' ? 'Team Kira' : 'Team L'} wins.` };
  }

  public adminEndMatch(rawCode: string): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    if (room.phase === 'LOBBY') {
      return { ok: false, message: `[${room.code}] is still in lobby. Use Disband Room to close it.` };
    }
    for (const pid of room.playerOrder) {
      const p = room.players.get(pid);
      if (!p || p.isBot) continue;
      this.sendToPlayer(room.id, pid, {
        type: 'TOAST',
        tone: 'brass',
        title: 'Match Ended by Ryuk',
        body: 'The Game Owner ended the current match and returned everyone to the lobby.',
      });
    }
    returnToLobby(room, this.callbacks);
    this.persistNow();
    return { ok: true, message: `[${room.code}] match ended — all players returned to lobby.` };
  }

  public adminDisbandRoom(
    rawCode: string,
    closeReason = 'Room disbanded by Ryuk.',
  ): { ok: boolean; message: string } {
    const room = this.findRoomByCode(rawCode);
    if (!room) return { ok: false, message: 'Room not found.' };
    const code = room.code;
    const name = room.settings.name;
    for (const pid of [...room.playerOrder]) {
      const key = `${room.id}:${pid}`;
      const sess = this.sessionsByPlayerKey.get(key);
      if (sess?.socket) {
        try {
          sess.socket.send(JSON.stringify({ type: 'ERROR', message: closeReason }));
          sess.socket.close(4001, closeReason);
        } catch {
          // ignore
        }
        sess.socket = null;
      }
    }
    room.voicePeers.clear();
    room.voiceSpeaking.clear();
    this.deleteRoom(room.id);
    this.persistNow();
    return { ok: true, message: `Disbanded room [${code}] ${name} and disconnected all players.` };
  }

  private scheduleBotDmReply(
    roomId: string,
    botId: string,
    senderId: string,
    incomingText: string,
    relayDepth = 0,
  ): void {
    const delayMs = relayDepth > 0 ? 1200 + crypto.randomInt(0, 900) : 950 + crypto.randomInt(0, 1100);
    const timer = setTimeout(() => {
      const room = this.rooms.get(roomId);
      if (!room || (room.phase !== 'INVESTIGATION' && room.phase !== 'VOTING')) return;
      const bot = room.players.get(botId);
      const sender = room.players.get(senderId);
      if (!bot || !bot.isBot || !bot.alive || !sender || !sender.alive) return;

      const analysis = analyzeIncomingDmAndRelay(room, bot, sender, incomingText, (max) =>
        max > 0 ? crypto.randomInt(0, max) : 0,
      );
      sendDirectMessage(room, bot.id, sender.id, analysis.replyText, this.callbacks);

      // Execute real multi-hop teammate relay (e.g. Naomi -> Matsuda -> Watari -> L)
      if (analysis.relayAction && relayDepth < 4) {
        const relay = analysis.relayAction;
        const nextHop = room.players.get(relay.recipientId);
        if (nextHop && nextHop.alive && !nextHop.eliminatedPublicly) {
          const hopDelay = 1100 + crypto.randomInt(0, 900);
          const hopTimer = setTimeout(() => {
            const curRoom = this.rooms.get(roomId);
            if (!curRoom || (curRoom.phase !== 'INVESTIGATION' && curRoom.phase !== 'VOTING')) return;
            const curBot = curRoom.players.get(botId);
            const curHop = curRoom.players.get(relay.recipientId);
            if (!curBot || !curBot.alive || !curHop || !curHop.alive) return;
            sendDirectMessage(curRoom, curBot.id, curHop.id, relay.text, this.callbacks);
            if (curHop.isBot) {
              this.scheduleBotDmReply(roomId, curHop.id, curBot.id, relay.text, relayDepth + 1);
            }
          }, hopDelay);
          if (typeof hopTimer.unref === 'function') hopTimer.unref();
        }
      }

      // If L bot received confirmed Kira intel via teammates/Watari, issue Direct Challenge promptly!
      if (analysis.shouldTriggerLChallenge && bot.role === 'L' && bot.directChallengeRemaining > 0) {
        const targetId = analysis.shouldTriggerLChallenge;
        const challengeTimer = setTimeout(() => {
          const curRoom = this.rooms.get(roomId);
          if (!curRoom || (curRoom.phase !== 'INVESTIGATION' && curRoom.phase !== 'VOTING')) return;
          const curL = curRoom.players.get(botId);
          const target = curRoom.players.get(targetId);
          if (!curL || !curL.alive || curL.directChallengeRemaining <= 0 || !target || target.eliminatedPublicly) {
            return;
          }
          useDirectChallenge(curRoom, curL.id, target.id, this.callbacks);
        }, 1800);
        if (typeof challengeTimer.unref === 'function') challengeTimer.unref();
      }
    }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  private scheduleBotPublicReply(roomId: string, senderId: string, incomingText: string): void {
    const room = this.rooms.get(roomId);
    if (!room || room.phase !== 'VOTING') return;
    const lower = incomingText.toLowerCase();
    const aliveBots = room.playerOrder
      .map((id) => room.players.get(id))
      .filter((p): p is ServerPlayer => Boolean(p && p.isBot && p.alive && !p.eliminatedPublicly));
    if (aliveBots.length === 0) return;

    // Reply if directly mentioned, or ~45% chance for natural lively deduction
    const mentioned = aliveBots.find((b) => lower.includes(b.name.toLowerCase()));
    const responder = mentioned ?? (crypto.randomInt(0, 100) < 45 ? aliveBots[crypto.randomInt(0, aliveBots.length)] : null);
    if (!responder) return;

    const delayMs = 1400 + crypto.randomInt(0, 1600);
    const timer = setTimeout(() => {
      const currentRoom = this.rooms.get(roomId);
      if (!currentRoom || currentRoom.phase !== 'VOTING') return;
      const bot = currentRoom.players.get(responder.id);
      const sender = currentRoom.players.get(senderId);
      if (!bot || !bot.isBot || !bot.alive || !sender) return;
      const reply = generateBotReplyMessage(currentRoom, bot, sender, incomingText, (max) =>
        max > 0 ? crypto.randomInt(0, max) : 0,
      );
      sendPublicChat(currentRoom, bot.id, reply, this.callbacks);
    }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  public getCompletedMatchOutcomes(): Array<{
    matchId: string;
    winner: Team;
    players: Array<{ name: string; won: boolean; rolePlayed: string; survived: boolean }>;
  }> {
    const out: Array<{
      matchId: string;
      winner: Team;
      players: Array<{ name: string; won: boolean; rolePlayed: string; survived: boolean }>;
    }> = [];
    for (const room of this.rooms.values()) {
      if (room.phase !== 'GAME_OVER' || !room.gameOver || !room.matchId) continue;
      const winner = room.gameOver.winner;
      const players: Array<{ name: string; won: boolean; rolePlayed: string; survived: boolean }> = [];
      for (const fr of room.gameOver.finalRoles) {
        const p = room.players.get(fr.playerId);
        if (!p || p.isBot) continue;
        players.push({
          name: fr.playerName,
          won: fr.team === winner,
          rolePlayed: ROLE_DEFINITIONS[fr.role]?.displayName ?? fr.role,
          survived: Boolean(fr.alive),
        });
      }
      if (players.length > 0) {
        out.push({ matchId: room.matchId, winner, players });
      }
    }
    return out;
  }

  private broadcastRoom(room: ServerRoom): void {
    const now = Date.now();
    for (const pid of room.playerOrder) {
      const player = room.players.get(pid);
      if (!player || player.isBot) continue;
      const session = this.sessionsByPlayerKey.get(`${room.id}:${pid}`);
      if (!session || !session.socket) continue;
      const view = serializeRoomForPlayer(room, pid, now);
      this.sendToSocket(session.socket, { type: 'STATE', state: view });
    }
  }
}
