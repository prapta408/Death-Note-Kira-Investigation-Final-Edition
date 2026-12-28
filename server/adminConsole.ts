import crypto from 'node:crypto';
import {
  ROLE_DEFINITIONS,
  isAuthorizedConsoleOwner,
  type EliminationCause,
  type GamePhase,
  type RoleId,
} from '../shared/protocol.ts';
import type { PlayerRegistry } from './playerRegistry.ts';
import type { RoomManager } from './roomManager.ts';

export type AdminLogLevel = 'INFO' | 'WARN' | 'SUCCESS' | 'ERROR' | 'RYUK' | 'CMD';

export interface AdminLogEntry {
  level: AdminLogLevel;
  text: string;
}

export interface AdminCommandResult {
  ok: boolean;
  clear?: boolean;
  selectedRoomCode?: string | null;
  logs: AdminLogEntry[];
}

interface AdminSession {
  tokenHash: string;
  owner: string;
  expiresAt: number;
}

const ADMIN_SESSION_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 30 * 1000;

// Final locked owner password verifier (salted scrypt digest; no reset or setup endpoint exists)
const LOCKED_PASSWORD_SALT = '33e82b01718992aa935195c2a8a88af2';
const LOCKED_PASSWORD_HASH = '41ea2fefa52ccbb2b53389b29625fcf10dfebc3854b5e1ea51226022b89e6e74';

function sha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function timingSafeMatchString(a: string, b: string): boolean {
  const bufA = Buffer.from(sha256(a), 'hex');
  const bufB = Buffer.from(sha256(b), 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function timingSafeMatchHash(password: string, salt: string, expectedHex: string): boolean {
  const derived = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

const ROLE_ALIASES: Record<string, RoleId> = {
  light: 'LIGHT_YAGAMI',
  kira: 'LIGHT_YAGAMI',
  light_yagami: 'LIGHT_YAGAMI',
  misa: 'MISA_AMANE',
  misa_amane: 'MISA_AMANE',
  fake: 'FAKE_KIRA',
  fakekira: 'FAKE_KIRA',
  fake_kira: 'FAKE_KIRA',
  l: 'L',
  watari: 'WATARI',
  soichiro: 'SOICHIRO_YAGAMI',
  chief: 'SOICHIRO_YAGAMI',
  soichiro_yagami: 'SOICHIRO_YAGAMI',
  raye: 'RAYE_PENBER',
  raye_penber: 'RAYE_PENBER',
  naomi: 'NAOMI_MISORA',
  naomi_misora: 'NAOMI_MISORA',
  matsuda: 'TOUTA_MATSUDA',
  touta_matsuda: 'TOUTA_MATSUDA',
  tailor: 'LIND_L_TAILOR',
  lind: 'LIND_L_TAILOR',
  lind_l_tailor: 'LIND_L_TAILOR',
};

export class AdminConsoleService {
  private sessions = new Map<string, AdminSession>();
  private failedAttempts = new Map<string, { count: number; lockedUntil: number }>();

  constructor() {
    // Password is permanently locked; no mutable credentials file or reset route.
  }

  private getEnvPassword(): string {
    return (process.env.ADMIN_CONSOLE_PASSWORD ?? '').trim();
  }

  public getStatus(): { configured: boolean; needsSetup: boolean; locked: boolean; ownerOnly: boolean } {
    return { configured: true, needsSetup: false, locked: true, ownerOnly: true };
  }

  private checkRateLimit(clientKey: string): string | null {
    const entry = this.failedAttempts.get(clientKey);
    if (!entry) return null;
    const now = Date.now();
    if (entry.lockedUntil > now) {
      const waitSec = Math.ceil((entry.lockedUntil - now) / 1000);
      return `Too many failed attempts. Wait ${waitSec}s before trying again.`;
    }
    return null;
  }

  private recordFailure(clientKey: string): void {
    const now = Date.now();
    const prev = this.failedAttempts.get(clientKey) ?? { count: 0, lockedUntil: 0 };
    const nextCount = prev.lockedUntil > 0 && prev.lockedUntil <= now ? 1 : prev.count + 1;
    this.failedAttempts.set(clientKey, {
      count: nextCount,
      lockedUntil: nextCount >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : 0,
    });
  }

  private issueToken(owner: string): string {
    const now = Date.now();
    // Prune expired tokens
    for (const [k, s] of this.sessions.entries()) {
      if (s.expiresAt <= now) this.sessions.delete(k);
    }
    const token = crypto.randomBytes(32).toString('base64url');
    this.sessions.set(sha256(token), {
      tokenHash: sha256(token),
      owner,
      expiresAt: now + ADMIN_SESSION_TTL_MS,
    });
    return token;
  }

  public verifyToken(rawToken: string | undefined): boolean {
    if (!rawToken || typeof rawToken !== 'string') return false;
    const sess = this.sessions.get(sha256(rawToken));
    if (!sess) return false;
    if (sess.expiresAt <= Date.now()) {
      this.sessions.delete(sess.tokenHash);
      return false;
    }
    return isAuthorizedConsoleOwner(sess.owner);
  }

  public revokeToken(rawToken: string | undefined): void {
    if (!rawToken) return;
    this.sessions.delete(sha256(rawToken));
  }

  public login(
    nicknameRaw: unknown,
    passwordRaw: unknown,
    clientKey: string,
  ): { ok: boolean; error?: string; token?: string } {
    const blocked = this.checkRateLimit(clientKey);
    if (blocked) return { ok: false, error: blocked };

    const nickname = typeof nicknameRaw === 'string' ? nicknameRaw.trim() : '';
    const password = typeof passwordRaw === 'string' ? passwordRaw.trim() : '';

    // Strictly enforce owner nickname AND password on the server (generic error prevents enumeration)
    if (!isAuthorizedConsoleOwner(nickname) || !password) {
      this.recordFailure(clientKey);
      return { ok: false, error: 'Access denied.' };
    }

    const envPass = this.getEnvPassword();
    const valid = envPass
      ? timingSafeMatchString(password, envPass)
      : timingSafeMatchHash(password, LOCKED_PASSWORD_SALT, LOCKED_PASSWORD_HASH);

    if (!valid) {
      this.recordFailure(clientKey);
      return { ok: false, error: 'Access denied.' };
    }

    this.failedAttempts.delete(clientKey);
    return { ok: true, token: this.issueToken('PRAPTA') };
  }

  public executeCommand(
    roomManager: RoomManager,
    rawInput: string,
    selectedRoomCode: string | null | undefined,
    playerRegistry?: PlayerRegistry,
  ): AdminCommandResult {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return { ok: false, logs: [{ level: 'WARN', text: 'Empty command. Type /help for commands.' }] };
    }

    const withoutSlash = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
    const parts = withoutSlash.split(/\s+/).filter(Boolean);
    const cmd = (parts[0] ?? '').toLowerCase();
    const args = parts.slice(1);
    const restText = withoutSlash.slice(cmd.length).trim();

    const headerLog: AdminLogEntry = { level: 'CMD', text: `> /${withoutSlash}` };

    const requireRoom = (explicitCode?: string | null) => {
      const targetCode = explicitCode ?? selectedRoomCode ?? null;
      if (targetCode) {
        const found = roomManager.getAdminRoomSnapshot(targetCode);
        if (found) return found;
      }
      // Fallback: if only 1 room exists, auto-target it for smooth DX
      const all = roomManager.getAdminRoomsSnapshot();
      if (all.length === 1) return all[0];
      return null;
    };

    switch (cmd) {
      case 'clear':
      case 'cls':
        return { ok: true, clear: true, logs: [] };

      case 'help':
      case '?':
        return {
          ok: true,
          logs: [
            headerLog,
            { level: 'INFO', text: '=== EssentialsX Death Note Console ===' },
            { level: 'INFO', text: '/list | /rooms — List all live rooms' },
            { level: 'INFO', text: '/use <code> — Target a room code' },
            { level: 'INFO', text: '/who [code] — Inspect players, roles & status' },
            { level: 'INFO', text: '/start [code] — Fill bots if needed & start match' },
            { level: 'INFO', text: '/phase <investigation|voting|resolution|lobby|next>' },
            { level: 'INFO', text: '/timer <seconds> — Set active round countdown' },
            { level: 'INFO', text: '/settings <inv|vote|max> <value> — Live rule edit' },
            { level: 'INFO', text: '/broadcast [all] <msg> — Send Ryuk banner notice' },
            { level: 'INFO', text: '/speak <msg> — Ryuk speaks custom English line' },
            { level: 'INFO', text: '/kill <player> [note|vote|challenge] — Eliminate' },
            { level: 'INFO', text: '/revive <player> — Restore eliminated player' },
            { level: 'INFO', text: '/role <player> <ROLE> — Reassign secret role' },
            { level: 'INFO', text: '/give <player> <deathnote|eyes|suspicion|challenge> [n]' },
            { level: 'INFO', text: '/bots <fill|clear> — Fill or clear lobby bots' },
            { level: 'INFO', text: '/kick <player> — Remove player from room' },
            { level: 'INFO', text: '/win <kira|l> — End match with winner' },
            { level: 'INFO', text: '/endmatch [code] — End active match and return to lobby' },
            { level: 'INFO', text: '/disband [code] — Disband room and disconnect all players' },
            { level: 'INFO', text: '/registered — List all registered players, IP & device' },
            { level: 'INFO', text: '/save — Flush & persist all rooms to disk' },
          ],
        };

      case 'registered':
      case 'registry': {
        if (!playerRegistry) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'Player registry unavailable.' }] };
        }
        const snap = playerRegistry.getSnapshot(roomManager);
        if (snap.players.length === 0) {
          return { ok: true, logs: [headerLog, { level: 'WARN', text: 'No registered players recorded yet.' }] };
        }
        return {
          ok: true,
          logs: [
            headerLog,
            {
              level: 'INFO',
              text: `Registered players: ${snap.summary.totalRegistered} total | ${snap.summary.onlineNow} online | ${snap.summary.uniqueIps} unique IP(s):`,
            },
            ...snap.players.slice(0, 40).map((p) => ({
              level: p.online ? ('SUCCESS' as const) : ('INFO' as const),
              text: `${p.name}${p.online ? ' [ON]' : ''} | IP: ${p.ip} | ${p.device} | ${p.location}`,
            })),
          ],
        };
      }

      case 'list':
      case 'rooms': {
        const rooms = roomManager.getAdminRoomsSnapshot();
        if (rooms.length === 0) {
          return { ok: true, logs: [headerLog, { level: 'WARN', text: 'No active rooms right now.' }] };
        }
        return {
          ok: true,
          logs: [
            headerLog,
            { level: 'INFO', text: `Active rooms (${rooms.length}):` },
            ...rooms.map((r) => ({
              level: 'INFO' as const,
              text: `[${r.code}] ${r.name} | ${r.phase} R${r.round} | ${r.playerCount}/${r.maxPlayers} players`,
            })),
          ],
        };
      }

      case 'use':
      case 'select': {
        const code = args[0];
        if (!code) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'Usage: /use <ROOM_CODE>' }] };
        }
        const snap = roomManager.getAdminRoomSnapshot(code);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: `Room "${code.toUpperCase()}" not found.` }] };
        }
        return {
          ok: true,
          selectedRoomCode: snap.code,
          logs: [
            headerLog,
            { level: 'SUCCESS', text: `Target locked: [${snap.code}] ${snap.name} (${snap.phase} R${snap.round})` },
          ],
        };
      }

      case 'who':
      case 'players': {
        const snap = requireRoom(args[0] ?? null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        return {
          ok: true,
          selectedRoomCode: snap.code,
          logs: [
            headerLog,
            { level: 'INFO', text: `[${snap.code}] ${snap.phase} R${snap.round} — ${snap.players.length} players:` },
            ...snap.players.map((p) => ({
              level: p.alive ? ('SUCCESS' as const) : ('WARN' as const),
              text: `${p.name}${p.isHost ? ' [HOST]' : ''}${p.isBot ? ' [BOT]' : ''} | ${p.roleLabel} | ${p.alive ? 'ALIVE' : 'DEAD'} | ${p.connected ? 'ON' : 'OFF'}`,
            })),
          ],
        };
      }

      case 'save':
      case 'persist':
      case 'sync': {
        roomManager.persistNow();
        const rooms = roomManager.getAdminRoomsSnapshot();
        return {
          ok: true,
          logs: [
            headerLog,
            { level: 'SUCCESS', text: `Saved ${rooms.length} live room(s) and session state to disk.` },
          ],
        };
      }

      case 'start': {
        const snap = requireRoom(args[0] ?? null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const res = roomManager.adminStartRoom(snap.code);
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'phase':
      case 'skip': {
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const rawTarget = cmd === 'skip' ? 'next' : (args[0] ?? 'next').toLowerCase();
        const phaseMap: Record<string, GamePhase | 'NEXT'> = {
          next: 'NEXT',
          skip: 'NEXT',
          investigation: 'INVESTIGATION',
          inv: 'INVESTIGATION',
          voting: 'VOTING',
          vote: 'VOTING',
          resolution: 'RESOLUTION',
          res: 'RESOLUTION',
          lobby: 'LOBBY',
        };
        const target = phaseMap[rawTarget];
        if (!target) {
          return {
            ok: false,
            logs: [headerLog, { level: 'ERROR', text: 'Usage: /phase <investigation|voting|resolution|lobby|next>' }],
          };
        }
        const res = roomManager.adminSetPhase(snap.code, target);
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'timer':
      case 'time': {
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const sec = Number(args[0]);
        if (!Number.isFinite(sec) || sec < 1 || sec > 900) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'Usage: /timer <1..900>' }] };
        }
        const res = roomManager.adminSetTimer(snap.code, Math.round(sec));
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'settings': {
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const key = (args[0] ?? '').toLowerCase();
        const val = Number(args[1]);
        if (!['inv', 'vote', 'max'].includes(key) || !Number.isFinite(val)) {
          return {
            ok: false,
            logs: [headerLog, { level: 'ERROR', text: 'Usage: /settings <inv|vote|max> <number>' }],
          };
        }
        const res = roomManager.adminUpdateSettings(snap.code, key as 'inv' | 'vote' | 'max', Math.round(val));
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'broadcast':
      case 'bc':
      case 'say': {
        if (!restText) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'Usage: /broadcast [all] <message>' }] };
        }
        if (args[0]?.toLowerCase() === 'all' && args.length > 1) {
          const text = restText.slice(3).trim();
          const count = roomManager.adminBroadcastAll(text, false);
          return {
            ok: true,
            logs: [headerLog, { level: 'RYUK', text: `Broadcast sent to ${count} room(s): "${text}"` }],
          };
        }
        const snap = requireRoom(null);
        if (!snap) {
          const count = roomManager.adminBroadcastAll(restText, false);
          return {
            ok: count > 0,
            logs: [
              headerLog,
              {
                level: count > 0 ? 'RYUK' : 'WARN',
                text: count > 0 ? `Broadcast sent to ${count} room(s): "${restText}"` : 'No active rooms.',
              },
            ],
          };
        }
        const res = roomManager.adminBroadcast(snap.code, restText, false);
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'RYUK' : 'ERROR', text: res.message }],
        };
      }

      case 'speak': {
        if (!restText) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'Usage: /speak <english message>' }] };
        }
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const res = roomManager.adminBroadcast(snap.code, restText, true);
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'RYUK' : 'ERROR', text: res.message }],
        };
      }

      case 'kill': {
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const targetName = args[0];
        if (!targetName) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'Usage: /kill <player> [note|vote|challenge]' }] };
        }
        const causeRaw = (args[1] ?? 'note').toLowerCase();
        const cause: EliminationCause =
          causeRaw === 'vote' ? 'VOTE' : causeRaw === 'challenge' ? 'DIRECT_CHALLENGE' : 'DEATH_NOTE';
        const res = roomManager.adminKillPlayer(snap.code, targetName, cause);
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'revive':
      case 'heal': {
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const targetName = args[0];
        if (!targetName) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'Usage: /revive <player>' }] };
        }
        const res = roomManager.adminRevivePlayer(snap.code, targetName);
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'role':
      case 'setrole': {
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const targetName = args[0];
        const rawRole = (args[1] ?? '').toLowerCase();
        const roleId =
          ROLE_ALIASES[rawRole] ??
          (Object.keys(ROLE_DEFINITIONS).find((r) => r.toLowerCase() === rawRole) as RoleId | undefined);
        if (!targetName || !roleId) {
          return {
            ok: false,
            logs: [
              headerLog,
              {
                level: 'ERROR',
                text: 'Usage: /role <player> <light|misa|fake|l|watari|soichiro|raye|naomi|matsuda|tailor>',
              },
            ],
          };
        }
        const res = roomManager.adminSetRole(snap.code, targetName, roleId);
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'give': {
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const targetName = args[0];
        const ability = (args[1] ?? '').toLowerCase();
        const count = args[2] !== undefined ? Math.max(0, Math.min(10, Math.round(Number(args[2]) || 1))) : 1;
        if (!targetName || !['deathnote', 'eyes', 'suspicion', 'challenge'].includes(ability)) {
          return {
            ok: false,
            logs: [headerLog, { level: 'ERROR', text: 'Usage: /give <player> <deathnote|eyes|suspicion|challenge> [count]' }],
          };
        }
        const res = roomManager.adminGiveAbility(
          snap.code,
          targetName,
          ability as 'deathnote' | 'eyes' | 'suspicion' | 'challenge',
          count,
        );
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'kick': {
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const targetName = args.join(' ');
        if (!targetName) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'Usage: /kick <player>' }] };
        }
        const res = roomManager.adminKickPlayer(snap.code, targetName);
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'bots': {
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const action = (args[0] ?? 'fill').toLowerCase();
        if (action !== 'fill' && action !== 'clear') {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'Usage: /bots <fill|clear>' }] };
        }
        const res = roomManager.adminManageBots(snap.code, action);
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'win': {
        const snap = requireRoom(null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const winnerRaw = (args[0] ?? '').toLowerCase();
        if (winnerRaw !== 'kira' && winnerRaw !== 'l') {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'Usage: /win <kira|l>' }] };
        }
        const res = roomManager.adminForceWin(snap.code, winnerRaw === 'kira' ? 'KIRA' : 'L');
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'endmatch':
      case 'end': {
        const snap = requireRoom(args[0] ?? null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const res = roomManager.adminEndMatch(snap.code);
        return {
          ok: res.ok,
          selectedRoomCode: snap.code,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      case 'disband':
      case 'close': {
        const snap = requireRoom(args[0] ?? null);
        if (!snap) {
          return { ok: false, logs: [headerLog, { level: 'ERROR', text: 'No room selected. Use /use <code>.' }] };
        }
        const res = roomManager.adminDisbandRoom(snap.code);
        return {
          ok: res.ok,
          selectedRoomCode: null,
          logs: [headerLog, { level: res.ok ? 'SUCCESS' : 'ERROR', text: res.message }],
        };
      }

      default:
        return {
          ok: false,
          logs: [headerLog, { level: 'ERROR', text: `Unknown command "/${cmd}". Type /help for all commands.` }],
        };
    }
  }
}
