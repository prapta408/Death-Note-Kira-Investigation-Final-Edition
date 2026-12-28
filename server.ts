import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { WebSocketServer } from 'ws';
import { AccountService } from './server/accountService.ts';
import { AdminConsoleService } from './server/adminConsole.ts';
import { DmService } from './server/dmService.ts';
import { PlayerRegistry } from './server/playerRegistry.ts';
import { PresenceService } from './server/presenceService.ts';
import { ProfileService } from './server/profileService.ts';
import { RoomManager } from './server/roomManager.ts';
import { getOrSynthesizeRyukVoice } from './server/ryukVoice.ts';
import { isAuthorizedConsoleOwner } from './shared/protocol.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function bootstrap() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '350kb' }));

  const roomManager = new RoomManager();
  roomManager.startTicker();
  const playerRegistry = new PlayerRegistry();
  playerRegistry.backfillFromRooms(roomManager);
  const presenceService = new PresenceService();
  const profileService = new ProfileService();
  const dmService = new DmService();
  const accountService = new AccountService();
  const adminConsole = new AdminConsoleService();
  const recordedMatchIds = new Set<string>();

  const matchSyncTimer = setInterval(() => {
    for (const outcome of roomManager.getCompletedMatchOutcomes()) {
      if (recordedMatchIds.has(outcome.matchId)) continue;
      recordedMatchIds.add(outcome.matchId);
      const summaries = profileService.recordMatchOutcome(
        outcome.players.map((p) => ({
          matchId: outcome.matchId,
          name: p.name,
          won: p.won,
          rolePlayed: p.rolePlayed,
          survived: p.survived,
        })),
      );
      for (const summary of summaries) {
        presenceService.sendRankUpdate(summary.playerName, summary);
      }
    }
  }, 1500);
  if (typeof matchSyncTimer.unref === 'function') {
    matchSyncTimer.unref();
  }

  const extractBearer = (req: express.Request): string | undefined => {
    const authHeader = req.headers.authorization;
    return authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  };

  const extractOwnerToken = (req: express.Request): string | undefined => {
    const bearer = extractBearer(req);
    if (bearer) return bearer;
    const raw = typeof req.body?.ownerToken === 'string' ? req.body.ownerToken.trim() : '';
    return raw || undefined;
  };

  const requireOwnerIfPrapta = (
    req: express.Request,
    res: express.Response,
    name: unknown,
  ): boolean => {
    if (typeof name === 'string' && isAuthorizedConsoleOwner(name)) {
      if (!adminConsole.verifyToken(extractOwnerToken(req))) {
        res.status(401).json({
          error: 'PRAPTA is a protected account. Enter the owner password to sign in.',
          requiresOwnerAuth: true,
        });
        return false;
      }
    }
    return true;
  };

  // REST API for Lobby Discovery & Session Creation
  app.get('/api/health', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const region = playerRegistry.getRegionInfoForRequest(req);
    res.json({ ok: true, serverNow: Date.now(), ...region });
  });

  app.get('/api/auth/verify', (req, res) => {
    const ok = adminConsole.verifyToken(extractBearer(req));
    res.json({ ok, owner: ok ? 'PRAPTA' : null });
  });

  app.get('/api/presence', (_req, res) => {
    res.json(presenceService.getDirectory(roomManager, playerRegistry));
  });

  app.post('/api/presence/invite', (req, res) => {
    const fromName = typeof req.body?.fromName === 'string' ? req.body.fromName.trim() : '';
    const toName = typeof req.body?.toName === 'string' ? req.body.toName.trim() : '';
    const roomCode = typeof req.body?.roomCode === 'string' ? req.body.roomCode.trim().toUpperCase() : '';
    if (!fromName || !toName || !roomCode) {
      res.status(400).json({ error: 'Missing invite details.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, fromName)) return;
    const room = roomManager.getRoomSummaryByCode(roomCode);
    if (!room) {
      res.status(404).json({ error: 'Room is no longer open.' });
      return;
    }
    const result = presenceService.sendInvite({
      fromName,
      toName,
      roomCode: room.code,
      roomName: room.name,
      hasPassword: room.hasPassword,
    });
    res.json(result);
  });

  // Player Profile ID, IQ, Rank (5-star tiers), Visitors, Likes & Friends API
  app.get('/api/profile/:name', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const targetName = typeof req.params.name === 'string' ? req.params.name : '';
    const viewerName = typeof req.query.viewer === 'string' ? req.query.viewer : '';
    const profile = profileService.getProfile(targetName, viewerName || null);
    if (!profile) {
      res.status(400).json({ error: 'Invalid player name.' });
      return;
    }
    res.json({ profile });
  });

  app.post('/api/profile/:name/like', (req, res) => {
    const targetName = typeof req.params.name === 'string' ? req.params.name : '';
    const viewerName = typeof req.body?.viewerName === 'string' ? req.body.viewerName.trim() : '';
    if (!viewerName) {
      res.status(400).json({ error: 'Enter your name first to like a profile.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, viewerName)) return;
    const profile = profileService.toggleLike(targetName, viewerName);
    if (!profile) {
      res.status(400).json({ error: 'Invalid player name.' });
      return;
    }
    presenceService.notifyFriendUpdate([targetName], { kind: 'LIKE', fromName: viewerName });
    res.json({ profile });
  });

  app.post('/api/profile/avatar', (req, res) => {
    const playerName = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    const avatarId = typeof req.body?.avatarId === 'string' ? req.body.avatarId.trim() : '';
    if (!playerName || !avatarId) {
      res.status(400).json({ error: 'Missing player name or avatar ID.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, playerName)) return;
    const result = profileService.selectAvatar(playerName, avatarId);
    if (!result.ok) {
      res.status(403).json({ error: result.error ?? 'Avatar locked.' });
      return;
    }
    res.json({ ok: true, profile: result.profile });
  });

  app.post('/api/profile/custom-avatar', (req, res) => {
    const playerName = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
    if (!playerName || !dataUrl) {
      res.status(400).json({ error: 'Missing player name or image.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, playerName)) return;
    const result = profileService.setCustomAvatar(playerName, dataUrl);
    if (!result.ok) {
      res.status(400).json({ error: result.error ?? 'Invalid image.' });
      return;
    }
    res.json({ ok: true, profile: result.profile });
  });

  app.post('/api/profile/unequip-avatar', (req, res) => {
    const playerName = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    if (!playerName) {
      res.status(400).json({ error: 'Missing player name.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, playerName)) return;
    const result = profileService.unequipOrClearAvatar(playerName);
    res.json({ ok: result.ok, profile: result.profile });
  });

  // Local Offline Accounts (Nickname + Password) & Quick Guest — stored locally in .data/accounts.json (zero paid cloud required)
  app.post('/api/account/register', (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const device = String(req.headers['user-agent'] ?? 'Unknown');
    const result = accountService.registerLocal({
      playerName: String(req.body?.playerName ?? ''),
      password: String(req.body?.password ?? ''),
      ip,
      device,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error ?? 'Registration failed.' });
      return;
    }
    profileService.ensureProfile(result.account!.playerName);
    res.json({ ok: true, account: result.account });
  });

  app.post('/api/account/login', (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const device = String(req.headers['user-agent'] ?? 'Unknown');
    const result = accountService.loginLocal({
      playerName: String(req.body?.playerName ?? ''),
      password: String(req.body?.password ?? ''),
      ip,
      device,
    });
    if (!result.ok) {
      res.status(401).json({ error: result.error ?? 'Sign in failed.' });
      return;
    }
    profileService.ensureProfile(result.account!.playerName);
    res.json({ ok: true, account: result.account });
  });

  app.post('/api/account/guest', (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const device = String(req.headers['user-agent'] ?? 'Unknown');
    const result = accountService.createOrResumeGuest({
      playerName: String(req.body?.playerName ?? ''),
      ip,
      device,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error ?? 'Could not create guest account.' });
      return;
    }
    profileService.ensureProfile(result.account!.playerName);
    res.json({ ok: true, account: result.account });
  });

  app.post('/api/account/permissions', (req, res) => {
    const playerName = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    if (!playerName) {
      res.status(400).json({ error: 'Missing player name.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, playerName)) return;
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const device = String(req.headers['user-agent'] ?? 'Unknown');
    const account = accountService.updatePermissions({
      playerName,
      mic: req.body?.mic,
      notifications: req.body?.notifications,
      ip,
      device,
    });
    res.json({ ok: Boolean(account), account });
  });

  app.get('/api/friends', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const playerName = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    if (!playerName) {
      res.json({ friends: [], incoming: [], outgoing: [] });
      return;
    }
    res.json(profileService.getFriendsSummary(playerName));
  });

  app.post('/api/friends/request', (req, res) => {
    const fromName = typeof req.body?.fromName === 'string' ? req.body.fromName.trim() : '';
    const toName = typeof req.body?.toName === 'string' ? req.body.toName.trim() : '';
    if (!fromName || !toName) {
      res.status(400).json({ error: 'Missing player name.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, fromName)) return;
    const result = profileService.sendFriendRequest(fromName, toName);
    if (!result.ok) {
      res.status(400).json({ error: result.error ?? 'Could not send request.' });
      return;
    }
    presenceService.notifyFriendUpdate([fromName, toName], {
      kind: result.status === 'FRIEND' ? 'ACCEPT' : 'REQUEST',
      fromName,
    });
    res.json({ ...result, friends: profileService.getFriendsSummary(fromName) });
  });

  app.post('/api/friends/accept', (req, res) => {
    const playerName = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    const requesterName = typeof req.body?.requesterName === 'string' ? req.body.requesterName.trim() : '';
    if (!playerName || !requesterName) {
      res.status(400).json({ error: 'Missing player name.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, playerName)) return;
    const result = profileService.acceptFriendRequest(playerName, requesterName);
    presenceService.notifyFriendUpdate([playerName, requesterName], {
      kind: 'ACCEPT',
      fromName: playerName,
    });
    res.json({ ...result, friends: profileService.getFriendsSummary(playerName) });
  });

  app.post('/api/friends/decline', (req, res) => {
    const playerName = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    const requesterName =
      typeof req.body?.requesterName === 'string'
        ? req.body.requesterName.trim()
        : typeof req.body?.targetName === 'string'
          ? req.body.targetName.trim()
          : '';
    if (!playerName || !requesterName) {
      res.status(400).json({ error: 'Missing player name.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, playerName)) return;
    const result = profileService.declineFriendRequest(playerName, requesterName);
    presenceService.notifyFriendUpdate([playerName, requesterName], {
      kind: 'DECLINE',
      fromName: playerName,
    });
    res.json({ ...result, friends: profileService.getFriendsSummary(playerName) });
  });

  app.post('/api/friends/remove', (req, res) => {
    const playerName = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    const friendName = typeof req.body?.friendName === 'string' ? req.body.friendName.trim() : '';
    if (!playerName || !friendName) {
      res.status(400).json({ error: 'Missing player name.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, playerName)) return;
    const result = profileService.removeFriend(playerName, friendName);
    if (!result.ok) {
      res.status(400).json({ error: result.error ?? 'Could not remove friend.' });
      return;
    }
    presenceService.notifyFriendUpdate([playerName, friendName], {
      kind: 'REMOVE',
      fromName: playerName,
    });
    res.json({ ...result, friends: profileService.getFriendsSummary(playerName) });
  });

  // Menu Whispers & Private Direct Messages
  app.get('/api/dms/threads', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    if (!name) {
      res.json({ threads: [], totalUnread: 0 });
      return;
    }
    res.json(dmService.getThreads(name));
  });

  app.get('/api/dms/thread', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    const peer = typeof req.query.peer === 'string' ? req.query.peer.trim() : '';
    if (!name || !peer) {
      res.json({ messages: [] });
      return;
    }
    const messages = dmService.getConversation(name, peer, true);
    res.json({ messages });
  });

  app.post('/api/dms/send', (req, res) => {
    const fromName = typeof req.body?.fromName === 'string' ? req.body.fromName.trim() : '';
    const toName = typeof req.body?.toName === 'string' ? req.body.toName.trim() : '';
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    if (!fromName || !toName) {
      res.status(400).json({ error: 'Missing sender or recipient name.' });
      return;
    }
    if (!requireOwnerIfPrapta(req, res, fromName)) return;
    const result = dmService.sendMessage({ fromName, toName, text });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    profileService.ensureProfile(result.message.fromName);
    profileService.ensureProfile(result.message.toName);
    presenceService.sendDirectMessage(result.message);
    res.status(201).json({ ok: true, message: result.message });
  });

  app.get('/api/rooms', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ rooms: roomManager.getRoomSummaries(q) });
  });

  app.get('/api/rooms/session', (req, res) => {
    const token = extractBearer(req);
    const result = roomManager.getSessionState(token);
    if (!result.ok) {
      res.status(401).json({ error: 'Session expired or room closed.' });
      return;
    }
    res.json(result);
  });

  app.get('/api/rooms/:code', (req, res) => {
    const summary = roomManager.getRoomSummaryByCode(req.params.code);
    if (!summary) {
      res.status(404).json({
        error:
          'Room code not found. Make sure all players open the exact same app link (use Copy Invite Link) and that the lobby is still open.',
      });
      return;
    }
    res.json({ room: summary });
  });

  const recordRoomEntry = (
    req: express.Request,
    result: { roomCode?: string; state?: unknown },
    fallbackName: unknown,
    action: 'CREATE' | 'JOIN' | 'QUICK_MATCH' | 'RECONNECT',
  ) => {
    const st = result.state as { code?: string; self?: { name?: string } } | undefined;
    const name =
      typeof st?.self?.name === 'string'
        ? st.self.name
        : typeof fallbackName === 'string'
          ? fallbackName
          : '';
    const roomCode = typeof result.roomCode === 'string' ? result.roomCode : st?.code ?? null;
    playerRegistry.recordFromRequest(req, { name, roomCode, action });
  };

  app.post('/api/rooms', (req, res) => {
    if (!requireOwnerIfPrapta(req, res, req.body?.playerName)) return;
    const result = roomManager.createRoom({
      playerName: req.body?.playerName,
      roomName: req.body?.roomName,
      maxPlayers: req.body?.maxPlayers,
      investigationSeconds: req.body?.investigationSeconds,
      votingSeconds: req.body?.votingSeconds,
      password: req.body?.password,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    recordRoomEntry(req, result, req.body?.playerName, 'CREATE');
    presenceService.broadcastDirectory(roomManager, playerRegistry);
    res.status(201).json(result);
  });

  app.post('/api/rooms/join', (req, res) => {
    if (!requireOwnerIfPrapta(req, res, req.body?.playerName)) return;
    const result = roomManager.joinRoom({
      code: req.body?.code,
      playerName: req.body?.playerName,
      password: req.body?.password,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    recordRoomEntry(req, result, req.body?.playerName, 'JOIN');
    presenceService.broadcastDirectory(roomManager, playerRegistry);
    res.json(result);
  });

  app.post('/api/rooms/quick-match', (req, res) => {
    if (!requireOwnerIfPrapta(req, res, req.body?.playerName)) return;
    const result = roomManager.quickMatch(req.body?.playerName);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    recordRoomEntry(req, result, req.body?.playerName, 'QUICK_MATCH');
    presenceService.broadcastDirectory(roomManager, playerRegistry);
    res.json(result);
  });

  app.post('/api/rooms/reconnect', (req, res) => {
    if (!requireOwnerIfPrapta(req, res, req.body?.playerName)) return;
    const result = roomManager.reconnectRoom({
      code: req.body?.code,
      playerName: req.body?.playerName,
      password: req.body?.password,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    recordRoomEntry(req, result, req.body?.playerName, 'RECONNECT');
    presenceService.broadcastDirectory(roomManager, playerRegistry);
    res.json(result);
  });

  app.post('/api/rooms/leave', (req, res) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const session = roomManager.resolveSession(token);
    if (session) {
      roomManager.leaveRoom(session);
    }
    res.json({ ok: true });
  });

  // Server-side creepy Ryuk TTS announcement audio (cached per announcementId; graceful 503 fallback if key absent)
  app.post('/api/ryuk-voice', async (req, res) => {
    const token = extractBearer(req);
    const session = roomManager.resolveSession(token);
    if (!session) {
      res.status(401).json({ error: 'Invalid or expired room session.' });
      return;
    }
    const announcementId =
      typeof req.body?.announcementId === 'string' ? req.body.announcementId.trim() : '';
    if (!announcementId) {
      res.status(400).json({ error: 'Missing announcementId.' });
      return;
    }
    const ann = roomManager.getRoomAnnouncement(session.roomId, announcementId);
    const voiceText = ann?.elimination?.voiceText ?? '';
    if (!ann || !voiceText) {
      res.status(404).json({ error: 'Announcement narration not found.' });
      return;
    }
    const result = await getOrSynthesizeRyukVoice(announcementId, voiceText);
    if (!result.ok) {
      res.status(result.reason === 'missing_key' ? 503 : 502).json({
        error: result.message,
        fallback: true,
      });
      return;
    }
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.status(200).send(result.wav);
  });

  // Hidden Ryuk Admin Console API (owner-locked to PRAPTA + final scrypt-hashed password; no reset route)
  app.get('/api/admin/status', (_req, res) => {
    res.json(adminConsole.getStatus());
  });

  app.post('/api/admin/login', (req, res) => {
    const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
    const result = adminConsole.login(req.body?.nickname, req.body?.password, clientKey);
    if (!result.ok) {
      res.status(401).json({ error: result.error });
      return;
    }
    res.json({ ok: true, token: result.token });
  });

  app.post('/api/admin/logout', (req, res) => {
    adminConsole.revokeToken(extractBearer(req));
    res.json({ ok: true });
  });

  app.get('/api/admin/players', (req, res) => {
    if (!adminConsole.verifyToken(extractBearer(req))) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }
    res.json(playerRegistry.getSnapshot(roomManager));
  });

  app.get('/api/admin/accounts', (req, res) => {
    if (!adminConsole.verifyToken(extractBearer(req))) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }
    res.json({
      accounts: accountService.getAdminAccountsSnapshot(),
      profiles: profileService.getAdminProfilesSummary(),
      roomsCount: roomManager.getAdminRoomsSnapshot().length,
    });
  });

  app.post('/api/admin/player/edit', (req, res) => {
    if (!adminConsole.verifyToken(extractBearer(req))) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }
    const name = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    if (!name) {
      res.status(400).json({ error: 'Missing player name.' });
      return;
    }
    const updated = profileService.adminEditPlayer(name, {
      iq: typeof req.body?.iq === 'number' ? req.body.iq : undefined,
      stars: typeof req.body?.stars === 'number' ? req.body.stars : undefined,
      wins: typeof req.body?.wins === 'number' ? req.body.wins : undefined,
      verified: typeof req.body?.verified === 'boolean' ? req.body.verified : undefined,
      resetAvatar: Boolean(req.body?.resetAvatar),
    });
    res.json({ ok: Boolean(updated), profile: updated });
  });

  app.post('/api/admin/account/role', (req, res) => {
    if (!adminConsole.verifyToken(extractBearer(req))) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }
    const name = typeof req.body?.playerName === 'string' ? req.body.playerName.trim() : '';
    const role = req.body?.role === 'ADMIN' ? 'ADMIN' : 'PLAYER';
    const ok = accountService.setRole(name, role);
    res.json({ ok });
  });

  app.get('/api/admin/export', (req, res) => {
    if (!adminConsole.verifyToken(extractBearer(req))) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }
    res.json({
      exportedAt: new Date().toISOString(),
      accounts: accountService.getAdminAccountsSnapshot(),
      profiles: profileService.getAdminProfilesSummary(),
      registry: playerRegistry.getSnapshot(roomManager),
      rooms: roomManager.getAdminRoomsSnapshot(),
    });
  });

  app.get('/api/admin/rooms', (req, res) => {
    if (!adminConsole.verifyToken(extractBearer(req))) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }
    res.json({ rooms: roomManager.getAdminRoomsSnapshot() });
  });

  app.post('/api/admin/command', (req, res) => {
    if (!adminConsole.verifyToken(extractBearer(req))) {
      res.status(401).json({ error: 'Admin authorization required.' });
      return;
    }
    const command = typeof req.body?.command === 'string' ? req.body.command : '';
    const selectedRoomCode =
      typeof req.body?.selectedRoomCode === 'string' ? req.body.selectedRoomCode : null;
    const result = adminConsole.executeCommand(roomManager, command, selectedRoomCode, playerRegistry);
    presenceService.broadcastDirectory(roomManager, playerRegistry);
    res.json({
      ...result,
      rooms: roomManager.getAdminRoomsSnapshot(),
    });
  });

  // Catch malformed JSON payloads & unknown /api routes with clean JSON responses
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const server = http.createServer(app);
  // Keep TCP/TLS connections warm across worldwide clients to avoid repeated handshake spikes
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  // Compress only larger payloads (e.g. STATE snapshots) at low CPU level; keep small PING/vote/chat frames instant
  const wsDeflateOptions = {
    threshold: 1024,
    serverNoContextTakeover: true,
    clientNoContextTakeover: true,
    zlibDeflateOptions: { level: 1 },
  };
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: wsDeflateOptions });
  const presenceWss = new WebSocketServer({ noServer: true, perMessageDeflate: wsDeflateOptions });

  const tuneRealtimeSocket = (rawSocket: unknown) => {
    if (rawSocket && typeof rawSocket === 'object') {
      const tcp = rawSocket as {
        setNoDelay?: (noDelay?: boolean) => void;
        setKeepAlive?: (enable?: boolean, initialDelay?: number) => void;
      };
      tcp.setNoDelay?.(true);
      tcp.setKeepAlive?.(true, 10000);
    }
  };

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);

    if (url.pathname === '/ws-presence') {
      tuneRealtimeSocket(socket);
      const rawName = (url.searchParams.get('name') ?? '').trim().slice(0, 24);
      const ownerToken = url.searchParams.get('ownerToken') ?? undefined;
      const safeName =
        rawName && isAuthorizedConsoleOwner(rawName) && !adminConsole.verifyToken(ownerToken)
          ? ''
          : rawName;
      presenceWss.handleUpgrade(request, socket, head, (ws) => {
        const tracked = ws as typeof ws & { isAlive?: boolean };
        tracked.isAlive = true;
        tracked.on('pong', () => {
          tracked.isAlive = true;
        });
        tracked.on('message', (raw) => {
          try {
            const parsed = JSON.parse(String(raw)) as { type?: string };
            if (parsed?.type === 'PING' && tracked.readyState === 1) {
              tracked.send(JSON.stringify({ type: 'PONG', serverNow: Date.now() }));
            }
          } catch {
            // ignore non-JSON messages
          }
        });
        presenceService.attachSocket(safeName, ws);
        try {
          ws.send(
            JSON.stringify({
              type: 'PRESENCE_LIST',
              ...presenceService.getDirectory(roomManager, playerRegistry),
            }),
          );
        } catch {
          // ignore
        }
        presenceService.broadcastDirectory(roomManager, playerRegistry);
        ws.on('close', () => {
          presenceService.broadcastDirectory(roomManager, playerRegistry);
        });
      });
      return;
    }

    if (url.pathname !== '/ws') {
      // Let Vite handle any other upgrade requests if needed
      return;
    }

    const token = url.searchParams.get('token') ?? undefined;
    const session = roomManager.resolveSession(token);
    if (!session) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    tuneRealtimeSocket(socket);
    wss.handleUpgrade(request, socket, head, (ws) => {
      const tracked = ws as typeof ws & { isAlive?: boolean };
      tracked.isAlive = true;
      tracked.on('pong', () => {
        tracked.isAlive = true;
      });
      roomManager.attachSocket(session, ws);
      presenceService.broadcastDirectory(roomManager, playerRegistry);
      ws.on('close', () => {
        presenceService.broadcastDirectory(roomManager, playerRegistry);
      });
    });
  });

  // Server-side WebSocket keepalive prevents idle disconnects on mobile / Cloud Run proxies
  const wsKeepalive = setInterval(() => {
    for (const client of [...wss.clients, ...presenceWss.clients]) {
      const tracked = client as typeof client & { isAlive?: boolean };
      if (tracked.isAlive === false) {
        try {
          tracked.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      tracked.isAlive = false;
      try {
        tracked.ping();
      } catch {
        // ignore
      }
    }
    presenceService.broadcastDirectory(roomManager, playerRegistry);
  }, 15000);
  if (typeof wsKeepalive.unref === 'function') {
    wsKeepalive.unref();
  }

  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    const immutableExtRe = /\.(?:js|mjs|css|jpg|jpeg|png|webp|svg|ico|wav|mp4|woff2?|ttf)$/i;
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (base === 'index.html' || base === 'sw.js' || filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          } else if (immutableExtRe.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.use((req, res, next) => {
      if (
        req.path.startsWith('/assets/audio/') ||
        req.path.startsWith('/assets/aistudio/')
      ) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
      next();
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    app.get('*', async (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      try {
        const indexPath = path.resolve(process.cwd(), 'index.html');
        if (!fs.existsSync(indexPath)) {
          next();
          return;
        }
        const template = fs.readFileSync(indexPath, 'utf-8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  }

  const flushAndExit = () => {
    playerRegistry.saveNow();
    profileService.saveNow();
    accountService.saveNow();
    roomManager.stopTicker();
    process.exit(0);
  };
  process.once('SIGTERM', flushAndExit);
  process.once('SIGINT', flushAndExit);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Death Note server listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
