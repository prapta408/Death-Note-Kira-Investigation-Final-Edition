import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import type { MenuDirectMessage, PresencePlayerView, RoomInvitePayload } from '../shared/protocol.ts';
import type { PlayerRegistry } from './playerRegistry.ts';
import type { RoomManager } from './roomManager.ts';

interface PresenceClient {
  id: string;
  name: string;
  nameLower: string;
  ws: WebSocket;
  connectedAt: number;
}

const INVITE_TTL_MS = 90 * 1000;

export class PresenceService {
  private clients = new Map<string, PresenceClient>();
  private recentInvites = new Map<string, RoomInvitePayload[]>(); // toNameLower -> invites

  public attachSocket(nameRaw: string, ws: WebSocket): string {
    const name = nameRaw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24);
    const id = `pres_${crypto.randomBytes(6).toString('hex')}`;
    const nameLower = name.toLowerCase();

    const client: PresenceClient = {
      id,
      name,
      nameLower,
      ws,
      connectedAt: Date.now(),
    };
    this.clients.set(id, client);

    ws.on('close', () => {
      this.clients.delete(id);
    });
    ws.on('error', () => {
      this.clients.delete(id);
    });

    // Deliver any fresh pending invites waiting for this player name
    const pending = this.recentInvites.get(nameLower);
    if (pending && pending.length > 0) {
      const now = Date.now();
      const fresh = pending.filter((inv) => now - inv.createdAt < INVITE_TTL_MS);
      if (fresh.length > 0) {
        for (const invite of fresh.slice(-3)) {
          this.sendJson(ws, { type: 'ROOM_INVITE', invite });
        }
      }
      this.recentInvites.delete(nameLower);
    }

    return id;
  }

  public getDirectory(
    roomManager: RoomManager,
    playerRegistry: PlayerRegistry,
  ): { online: PresencePlayerView[]; offline: PresencePlayerView[] } {
    const onlineMap = new Map<string, PresencePlayerView>();

    // 1) All players currently connected on Menu / App presence socket
    for (const c of this.clients.values()) {
      if (!c.name) continue;
      if (c.ws.readyState !== 1 /* WebSocket.OPEN */) continue;
      if (!onlineMap.has(c.nameLower)) {
        onlineMap.set(c.nameLower, {
          name: c.name,
          online: true,
          inRoomCode: null,
          status: 'MENU',
          lastSeenAt: c.connectedAt,
        });
      }
    }

    // 2) All connected human players currently inside rooms/matches (takes status precedence)
    for (const room of roomManager.getAdminRoomsSnapshot()) {
      for (const p of room.players) {
        if (p.isBot || !p.connected) continue;
        const clean = p.name.trim();
        if (!clean) continue;
        const lower = clean.toLowerCase();
        onlineMap.set(lower, {
          name: clean,
          online: true,
          inRoomCode: room.code,
          status: room.phase === 'LOBBY' ? 'LOBBY' : 'IN_GAME',
          lastSeenAt: Date.now(),
        });
      }
    }

    const online = Array.from(onlineMap.values()).sort((a, b) => a.name.localeCompare(b.name));
    const onlineLower = new Set(onlineMap.keys());

    const offlineRaw = playerRegistry.getOfflinePlayers(onlineLower);
    const offline: PresencePlayerView[] = offlineRaw.slice(0, 120).map((p) => ({
      name: p.name,
      online: false,
      inRoomCode: null,
      status: 'OFFLINE',
      lastSeenAt: p.lastSeenAt,
    }));

    return { online, offline };
  }

  public broadcastDirectory(roomManager: RoomManager, playerRegistry: PlayerRegistry): void {
    const payload = {
      type: 'PRESENCE_LIST',
      ...this.getDirectory(roomManager, playerRegistry),
    };
    for (const c of this.clients.values()) {
      this.sendJson(c.ws, payload);
    }
  }

  public sendInvite(params: {
    fromName: string;
    toName: string;
    roomCode: string;
    roomName: string;
    hasPassword: boolean;
  }): { ok: boolean; deliveredLive: boolean; invite: RoomInvitePayload } {
    const cleanTo = params.toName.trim();
    const toLower = cleanTo.toLowerCase();
    const invite: RoomInvitePayload = {
      id: `inv_${crypto.randomBytes(6).toString('hex')}`,
      roomCode: params.roomCode.toUpperCase(),
      roomName: params.roomName.slice(0, 48),
      fromName: params.fromName.slice(0, 24),
      hasPassword: Boolean(params.hasPassword),
      createdAt: Date.now(),
    };

    let deliveredLive = false;
    for (const c of this.clients.values()) {
      if (c.nameLower === toLower && c.ws.readyState === 1 /* WebSocket.OPEN */) {
        this.sendJson(c.ws, { type: 'ROOM_INVITE', invite });
        deliveredLive = true;
      }
    }

    // Store briefly in memory in case target is between menu/lobby socket reconnects
    const list = this.recentInvites.get(toLower) ?? [];
    const now = Date.now();
    const next = [...list.filter((i) => now - i.createdAt < INVITE_TTL_MS), invite].slice(-5);
    this.recentInvites.set(toLower, next);

    return { ok: true, deliveredLive, invite };
  }

  public sendRankUpdate(playerName: string, summary: unknown): boolean {
    const toLower = playerName.trim().toLowerCase();
    let delivered = false;
    for (const c of this.clients.values()) {
      if (c.nameLower === toLower && c.ws.readyState === 1 /* WebSocket.OPEN */) {
        this.sendJson(c.ws, { type: 'RANK_UPDATE', summary });
        delivered = true;
      }
    }
    return delivered;
  }

  public notifyFriendUpdate(playerNames: string[], payload?: { kind?: string; fromName?: string }): void {
    const targets = new Set(playerNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
    if (targets.size === 0) return;
    for (const c of this.clients.values()) {
      if (targets.has(c.nameLower) && c.ws.readyState === 1 /* WebSocket.OPEN */) {
        this.sendJson(c.ws, {
          type: 'FRIEND_UPDATE',
          kind: payload?.kind ?? 'SYNC',
          fromName: payload?.fromName ?? '',
        });
      }
    }
  }

  public sendDirectMessage(message: MenuDirectMessage): void {
    const targets = new Set([message.fromName.toLowerCase(), message.toName.toLowerCase()]);
    for (const c of this.clients.values()) {
      if (targets.has(c.nameLower) && c.ws.readyState === 1 /* WebSocket.OPEN */) {
        this.sendJson(c.ws, {
          type: 'MENU_DM',
          message,
        });
      }
    }
  }

  private sendJson(ws: WebSocket, payload: unknown): void {
    try {
      if (ws.readyState === 1 /* WebSocket.OPEN */) {
        ws.send(JSON.stringify(payload));
      }
    } catch {
      // ignore transient socket errors
    }
  }
}
