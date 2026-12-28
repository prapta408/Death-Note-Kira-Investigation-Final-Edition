import crypto from 'node:crypto';
import {
  DEATH_NOTE_COUNTDOWN_SECONDS,
  KIRA_VICTORY_AUTO_LOBBY_TIMEOUT_MS,
  KIRA_VICTORY_PEER_GRACE_MS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  ROLE_DEFINITIONS,
  getModeConfig,
  type ChatMessage,
  type ClueItem,
  type EliminationCause,
  type GameOverSummary,
  type GamePhase,
  type PrivateEvent,
  type PublicPlayerView,
  type RoleId,
  type RoomSettings,
  type RoomViewState,
  type RyukAnnouncement,
  type Team,
  type VoteResultSummary,
} from '../shared/protocol.ts';
import {
  buildBotKnowledge,
  generateBotDmMessage,
  generateBotPublicMessage,
  pickBotDeathNoteTarget,
  pickBotInvestigationTarget,
  pickBotVoteTarget,
} from './botAI.ts';

export interface BotIntelEntry {
  targetId: string;
  targetName: string;
  teamClaim: 'KIRA' | 'L';
  roleClaim?: 'LIGHT_YAGAMI' | 'KIRA_TEAM' | 'L';
  sourceId: string;
  sourceName: string;
  confidence: 'CONFIRMED' | 'REPORTED';
  relayedToIds: string[];
  round: number;
}

export interface ServerPlayer {
  id: string;
  name: string;
  isHost: boolean;
  isBot: boolean;
  connected: boolean;
  role: RoleId | null;
  team: Team | null;
  /** True ground-truth alive status on the server */
  alive: boolean;
  /** True if everyone else is allowed to know this player is eliminated */
  eliminatedPublicly: boolean;
  eliminatedRound: number | null;
  eliminatedBy: EliminationCause | null;
  /** Strictly null unless publicly revealed (e.g., Direct Challenge on Team Kira) */
  publiclyRevealedRole: RoleId | null;
  publiclyRevealedTeam: Team | null;
  clues: ClueItem[];
  privateEvents: PrivateEvent[];
  deathNoteUsedThisRound: boolean;
  shinigamiEyesRemaining: number;
  shinigamiEyesUsedTargetIds?: string[];
  suspicionRemaining: number;
  suspicionUsedTargetIds?: string[];
  directChallengeRemaining: number;
  directChallengeUsedTargetIds?: string[];
  directChallengesUsedThisRound: string[];
  // Bot memory helpers
  botKnownRoles: Map<string, RoleId>;
  botKnownNotKira: Set<string>;
  botRelayedIntel: BotIntelEntry[];
}

export interface PendingDeathNote {
  casterId: string;
  targetId: string;
  targetName: string;
  round: number;
  startedAt: number;
  executesAt: number;
  executed: boolean;
}

export interface PendingAnnouncement {
  playerId: string;
  playerName: string;
  round: number;
}

export interface ServerRoom {
  id: string;
  code: string;
  matchId: string;
  passwordSalt: string | null;
  passwordHash: string | null;
  settings: RoomSettings;
  phase: GamePhase;
  round: number;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  createdAt: number;
  players: Map<string, ServerPlayer>;
  playerOrder: string[];
  publicMessages: ChatMessage[];
  dmMessages: ChatMessage[];
  announcements: RyukAnnouncement[];
  /** Active votes for the current Voting Round: voterId -> targetId | 'SKIP' */
  votes: Map<string, string>;
  lastVoteResult: VoteResultSummary | null;
  pendingDeathNote: PendingDeathNote | null;
  /** Victims killed during Investigation whose deaths stay hidden until next Voting Round */
  pendingDeathAnnouncements: PendingAnnouncement[];
  gameOver: GameOverSummary | null;
  /** Set of playerIds who already know Light's identity via trap/alert */
  alertedLightPlayerIds: Set<string>;
  /** Alive players currently connected to room voice chat */
  voicePeers: Set<string>;
  voiceSpeaking: Set<string>;
  /** Recent roles assigned per playerId (oldest -> newest, capped at 5) to prevent repeats across rematches */
  roleHistory: Map<string, RoleId[]>;
  /** Players who have finished watching the Team Kira victory edit for the current match */
  kiraVictoryDonePlayerIds: Set<string>;
  /** Round when the last bot chat or action ran */
  botNextActionAt: number;
}

export interface EngineCallbacks {
  now?: () => number;
  randomInt?: (maxExclusive: number) => number;
  onStateChanged?: (room: ServerRoom) => void;
  onToast?: (
    room: ServerRoom,
    playerId: string,
    tone: 'crimson' | 'forensic' | 'brass' | 'neutral',
    title: string,
    body: string,
  ) => void;
  onChatAlert?: (
    room: ServerRoom,
    recipientId: string,
    payload: {
      messageId: string;
      channel: 'PUBLIC' | 'DM';
      senderId: string;
      senderName: string;
      text: string;
      round: number;
    },
  ) => void;
  /** Fired whenever Ryuk issues a public elimination announcement */
  onRyukAnnouncement?: (room: ServerRoom, announcement: RyukAnnouncement) => void;
  /** Optional cross-room recent role history lookup keyed by normalized lowercase player name */
  getExternalRoleHistory?: (playerName: string) => RoleId[];
  /** Optional cross-room recent role history recorder keyed by normalized lowercase player name */
  recordExternalRoleHistory?: (playerName: string, role: RoleId) => void;
}

export function getRoleRoster(playerCount: number): RoleId[] {
  return [...getModeConfig(playerCount).roster];
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function shuffle<T>(items: T[], randomInt: (n: number) => number = defaultRandomInt): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function defaultRandomInt(maxExclusive: number): number {
  return crypto.randomInt(0, maxExclusive);
}

/**
 * Randomly assigns a unique role from `roster` to each player while:
 *  1) Strictly preventing ANY player from getting the exact same role as their immediately previous game
 *     (whenever mathematically possible — always guaranteed for >= 2 players).
 *  2) Strongly minimizing repeats across each player's last 3 games and repeated team streaks.
 *  3) Staying genuinely unpredictable by sampling uniformly random shuffled candidates.
 */
export function assignRolesAntiRepeat(
  histories: RoleId[][],
  roster: RoleId[],
  randomInt: (n: number) => number = defaultRandomInt,
): RoleId[] {
  const n = histories.length;
  if (n <= 1) return [...roster];

  const lastRoleOf = histories.map((h) => (h.length > 0 ? h[h.length - 1] : null));

  const penaltyFor = (playerIdx: number, role: RoleId): number => {
    const h = histories[playerIdx];
    if (h.length === 0) return 0;
    let score = 0;
    const len = h.length;
    // Heavy penalty for immediately previous role (plus hard check below)
    if (h[len - 1] === role) score += 10000;
    // Decaying penalties for older recent roles so players experience fresh characters
    if (len >= 2 && h[len - 2] === role) score += 400;
    if (len >= 3 && h[len - 3] === role) score += 120;
    if (len >= 4 && h[len - 4] === role) score += 40;
    // Gentle nudge against getting the same team 2+ times in a row
    const candidateTeam = ROLE_DEFINITIONS[role].team;
    if (ROLE_DEFINITIONS[h[len - 1]].team === candidateTeam) score += 18;
    if (len >= 2 && ROLE_DEFINITIONS[h[len - 2]].team === candidateTeam && ROLE_DEFINITIONS[h[len - 1]].team === candidateTeam) {
      score += 45;
    }
    return score;
  };

  // Sample many randomized derangements and keep the lowest-penalty assignment
  let bestAssignment: RoleId[] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  const maxAttempts = 64;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const candidate = shuffle(roster, randomInt);
    let score = 0;
    for (let i = 0; i < n; i++) {
      score += penaltyFor(i, candidate[i]);
    }
    if (score < bestScore) {
      bestScore = score;
      bestAssignment = candidate;
      if (bestScore === 0) return candidate;
    }
  }

  // Guarantee zero immediate-previous-role repeat via randomized backtracking if random draws missed
  if (bestAssignment && bestScore >= 10000) {
    const used = new Array<boolean>(n).fill(false);
    const picked = new Array<RoleId>(n);
    const playerOrder = shuffle(
      Array.from({ length: n }, (_, i) => i),
      randomInt,
    );

    const backtrack = (pos: number): boolean => {
      if (pos === n) return true;
      const pIdx = playerOrder[pos];
      // Shuffle candidate indices and sort lightly by lower penalty for recent history
      const roleIndices = shuffle(
        Array.from({ length: n }, (_, i) => i).filter((rIdx) => !used[rIdx]),
        randomInt,
      ).sort((a, b) => penaltyFor(pIdx, roster[a]) - penaltyFor(pIdx, roster[b]));

      for (const rIdx of roleIndices) {
        if (lastRoleOf[pIdx] === roster[rIdx]) continue;
        used[rIdx] = true;
        picked[pIdx] = roster[rIdx];
        if (backtrack(pos + 1)) return true;
        used[rIdx] = false;
      }
      return false;
    };

    if (backtrack(0)) {
      return picked;
    }
  }

  // Final deterministic-free repair swap if any player still matched lastRoleOf
  const result = bestAssignment ?? shuffle(roster, randomInt);
  for (let i = 0; i < n; i++) {
    if (lastRoleOf[i] && result[i] === lastRoleOf[i]) {
      const swapCandidates = shuffle(
        Array.from({ length: n }, (_, j) => j).filter(
          (j) =>
            j !== i &&
            result[j] !== lastRoleOf[i] &&
            (!lastRoleOf[j] || result[i] !== lastRoleOf[j]),
        ),
        randomInt,
      );
      if (swapCandidates.length > 0) {
        const j = swapCandidates[0];
        const tmp = result[i];
        result[i] = result[j];
        result[j] = tmp;
      }
    }
  }

  return result;
}

export function createServerPlayer(
  id: string,
  name: string,
  opts: { isHost?: boolean; isBot?: boolean; connected?: boolean } = {},
): ServerPlayer {
  return {
    id,
    name: name.trim(),
    isHost: Boolean(opts.isHost),
    isBot: Boolean(opts.isBot),
    connected: opts.connected ?? true,
    role: null,
    team: null,
    alive: true,
    eliminatedPublicly: false,
    eliminatedRound: null,
    eliminatedBy: null,
    publiclyRevealedRole: null,
    publiclyRevealedTeam: null,
    clues: [],
    privateEvents: [],
    deathNoteUsedThisRound: false,
    shinigamiEyesRemaining: 0,
    shinigamiEyesUsedTargetIds: [],
    suspicionRemaining: 0,
    suspicionUsedTargetIds: [],
    directChallengeRemaining: 0,
    directChallengeUsedTargetIds: [],
    directChallengesUsedThisRound: [],
    botKnownRoles: new Map(),
    botKnownNotKira: new Set(),
    botRelayedIntel: [],
  };
}

export function createServerRoom(params: {
  id?: string;
  code: string;
  settings: RoomSettings;
  passwordSalt?: string | null;
  passwordHash?: string | null;
  now?: number;
}): ServerRoom {
  const timestamp = params.now ?? Date.now();
  return {
    id: params.id ?? makeId('room'),
    code: params.code.toUpperCase(),
    matchId: makeId('match'),
    passwordSalt: params.passwordSalt ?? null,
    passwordHash: params.passwordHash ?? null,
    settings: {
      ...params.settings,
      maxPlayers: Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, params.settings.maxPlayers)),
      investigationSeconds: Math.max(30, Math.min(600, params.settings.investigationSeconds)),
      votingSeconds: Math.max(30, Math.min(300, params.settings.votingSeconds)),
    },
    phase: 'LOBBY',
    round: 0,
    phaseStartedAt: timestamp,
    phaseEndsAt: null,
    createdAt: timestamp,
    players: new Map(),
    playerOrder: [],
    publicMessages: [],
    dmMessages: [],
    announcements: [],
    votes: new Map(),
    lastVoteResult: null,
    pendingDeathNote: null,
    pendingDeathAnnouncements: [],
    gameOver: null,
    alertedLightPlayerIds: new Set(),
    voicePeers: new Set(),
    voiceSpeaking: new Set(),
    roleHistory: new Map(),
    kiraVictoryDonePlayerIds: new Set(),
    botNextActionAt: 0,
  };
}

function addAnnouncement(
  room: ServerRoom,
  now: number,
  title: string,
  body: string,
  tone: RyukAnnouncement['tone'] = 'brass',
  elimination?: RyukAnnouncement['elimination'],
): RyukAnnouncement {
  const entry: RyukAnnouncement = {
    id: makeId('ryuk'),
    timestamp: now,
    round: room.round,
    phase: room.phase,
    title,
    body,
    tone,
    ...(elimination ? { elimination } : {}),
  };
  room.announcements.push(entry);
  if (room.announcements.length > 80) {
    room.announcements = room.announcements.slice(-80);
  }
  return entry;
}

function emitEliminationAnnouncement(
  room: ServerRoom,
  now: number,
  callbacks: EngineCallbacks,
  params: {
    title: string;
    victimNames: string[];
    victimIds?: string[];
    killerRole: string;
    cause: EliminationCause;
    body: string;
    voiceText: string;
    tone: RyukAnnouncement['tone'];
  },
): RyukAnnouncement {
  const entry = addAnnouncement(room, now, params.title, params.body, params.tone, {
    victimNames: params.victimNames,
    ...(params.victimIds ? { victimIds: params.victimIds } : {}),
    killerRole: params.killerRole,
    cause: params.cause,
    voiceText: params.voiceText,
  });
  callbacks.onRyukAnnouncement?.(room, entry);
  return entry;
}

function formatNameList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? 'Unknown';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

function addPrivateEvent(
  player: ServerPlayer,
  round: number,
  now: number,
  kind: PrivateEvent['kind'],
  title: string,
  body: string,
  tone: PrivateEvent['tone'],
): PrivateEvent {
  const ev: PrivateEvent = {
    id: makeId('priv'),
    timestamp: now,
    round,
    kind,
    title,
    body,
    tone,
  };
  player.privateEvents.push(ev);
  if (player.privateEvents.length > 80) {
    player.privateEvents = player.privateEvents.slice(-80);
  }
  return ev;
}

export function findPlayerByRole(room: ServerRoom, role: RoleId): ServerPlayer | undefined {
  for (const player of room.players.values()) {
    if (player.role === role) return player;
  }
  return undefined;
}

export function buildCanonicalClues(
  room: ServerRoom,
  randomInt: (n: number) => number = defaultRandomInt,
): void {
  // Always clear clues before regenerating
  for (const player of room.players.values()) {
    player.clues = [];
  }

  // Separate mode rule: Clue distribution is completely disabled in 6-, 7-, and 8-player modes.
  const mode = getModeConfig(room.playerOrder.length);
  if (!mode.cluesEnabled) {
    return;
  }

  const byRole = (role: RoleId) => findPlayerByRole(room, role);

  const light = byRole('LIGHT_YAGAMI');
  const fakeKira = byRole('FAKE_KIRA');
  const L = byRole('L');
  const watari = byRole('WATARI');
  const soichiro = byRole('SOICHIRO_YAGAMI');
  const raye = byRole('RAYE_PENBER');
  const naomi = byRole('NAOMI_MISORA');
  const matsuda = byRole('TOUTA_MATSUDA');
  const tailor = byRole('LIND_L_TAILOR');
  const misa = byRole('MISA_AMANE');

  const pushConfirmed = (
    target: ServerPlayer | undefined,
    cluePlayer: ServerPlayer | undefined,
    roleLabel: string,
    note: string,
  ) => {
    if (!target || !cluePlayer || !cluePlayer.role) return;
    target.clues.push({
      id: makeId('clue'),
      kind: 'CONFIRMED',
      title: `Identity Clue: ${roleLabel}`,
      description: note,
      playerIds: [cluePlayer.id],
      playerNames: [cluePlayer.name],
      roleLabel,
    });
    target.botKnownRoles.set(cluePlayer.id, cluePlayer.role);
  };

  const pushUnlabeledLead = (
    target: ServerPlayer | undefined,
    cluePlayer: ServerPlayer | undefined,
    leadNumber: number,
    poolDescription: string,
  ) => {
    if (!target || !cluePlayer) return;
    target.clues.push({
      id: makeId('clue'),
      kind: 'MYSTERY',
      title: `Identity Clue ${leadNumber}`,
      description: `${cluePlayer.name} — ${poolDescription}`,
      playerIds: [cluePlayer.id],
      playerNames: [cluePlayer.name],
    });
  };

  // 1. L — Master Detective: identifies Watari
  pushConfirmed(
    L,
    watari,
    'Watari',
    `${watari?.name} is playing as Watari (Intelligent Coordinator).`,
  );

  // 2. Watari — Intelligent Coordinator: identifies L
  pushConfirmed(
    watari,
    L,
    'L',
    `${L?.name} is playing as L (Master Detective).`,
  );

  // 3. Soichiro Yagami — Chief: identifies Touta Matsuda
  pushConfirmed(
    soichiro,
    matsuda,
    'Touta Matsuda',
    `${matsuda?.name} is playing as Touta Matsuda.`,
  );

  // 4. Touta Matsuda: identifies Soichiro Yagami (Chief)
  pushConfirmed(
    matsuda,
    soichiro,
    'Soichiro Yagami',
    `${soichiro?.name} is playing as Soichiro Yagami (Chief).`,
  );

  // 5. Naomi Misora: identifies Light Yagami (Kira)
  pushConfirmed(
    naomi,
    light,
    'Light Yagami',
    `${light?.name} is playing as Light Yagami (Kira).`,
  );

  // 6. Raye Penber: identifies Misa Amane (2nd Kira)
  pushConfirmed(
    raye,
    misa,
    'Misa Amane',
    `${misa?.name} is playing as Misa Amane (2nd Kira).`,
  );

  // 7. Lind L. Tailor — Fake L (10P only; excluded in 9P): 2 separate unlabeled clues for L & Fake Kira
  if (tailor && mode.hasLindLTailorTrap) {
    const tailorTargets = shuffle(
      [L, fakeKira].filter((p): p is ServerPlayer => Boolean(p)),
      randomInt,
    );
    tailorTargets.forEach((p, idx) => {
      pushUnlabeledLead(
        tailor,
        p,
        idx + 1,
        'One of your two clues identifies L and the other identifies Fake Kira. Figure out which player holds each role.',
      );
    });
  }

  // 8. Fake Kira: 3 separate unlabeled clues for Naomi Misora, Raye Penber, and Light Yagami (Kira)
  if (fakeKira) {
    const fakeKiraTargets = shuffle(
      [naomi, raye, light].filter((p): p is ServerPlayer => Boolean(p)),
      randomInt,
    );
    fakeKiraTargets.forEach((p, idx) => {
      pushUnlabeledLead(
        fakeKira,
        p,
        idx + 1,
        'One of your three clues identifies Naomi Misora, one identifies Raye Penber, and one identifies Light Yagami (Kira). Deduce which player is which.',
      );
    });
  }

  // 9. Light Yagami — Kira: identifies Fake Kira
  pushConfirmed(
    light,
    fakeKira,
    'Fake Kira',
    `${fakeKira?.name} is playing as Fake Kira.`,
  );

  // 10. Misa Amane — 2nd Kira: NO starting clues (relies on Shinigami Eyes, communication & deduction)
}

export function startGame(
  room: ServerRoom,
  callbacks: EngineCallbacks = {},
  forcedRoles?: RoleId[],
): { ok: boolean; error?: string } {
  const now = callbacks.now?.() ?? Date.now();
  const randomInt = callbacks.randomInt ?? defaultRandomInt;

  if (room.phase !== 'LOBBY') {
    return { ok: false, error: 'Game has already started.' };
  }
  const playerCount = room.playerOrder.length;
  if (playerCount < room.settings.maxPlayers) {
    return {
      ok: false,
      error: `Waiting for players (${playerCount}/${room.settings.maxPlayers}).`,
    };
  }

  const baseRoster = getRoleRoster(playerCount);
  const histories: RoleId[][] = room.playerOrder.map((pid) => {
    const p = room.players.get(pid)!;
    const roomHist = room.roleHistory.get(pid) ?? [];
    const extHist = callbacks.getExternalRoleHistory?.(p.name) ?? [];
    // Prefer room-local history when present, otherwise fall back to cross-room history by name
    return roomHist.length > 0 ? roomHist : extHist;
  });

  const roster = forcedRoles && forcedRoles.length === playerCount
    ? [...forcedRoles]
    : assignRolesAntiRepeat(histories, baseRoster, randomInt);

  room.matchId = makeId('match');
  room.round = 1;
  room.phase = 'INVESTIGATION';
  room.phaseStartedAt = now;
  room.phaseEndsAt = now + room.settings.investigationSeconds * 1000;
  room.publicMessages = [];
  room.dmMessages = [];
  room.announcements = [];
  room.votes.clear();
  room.lastVoteResult = null;
  room.pendingDeathNote = null;
  room.pendingDeathAnnouncements = [];
  room.gameOver = null;
  room.alertedLightPlayerIds.clear();
  room.kiraVictoryDonePlayerIds.clear();

  const mode = getModeConfig(playerCount);
  for (let i = 0; i < room.playerOrder.length; i++) {
    const player = room.players.get(room.playerOrder[i])!;
    const role = roster[i];
    player.role = role;
    player.team = ROLE_DEFINITIONS[role].team;
    player.alive = true;
    player.eliminatedPublicly = false;
    player.eliminatedRound = null;
    player.eliminatedBy = null;
    player.publiclyRevealedRole = null;
    player.publiclyRevealedTeam = null;
    player.clues = [];
    player.privateEvents = [];
    player.deathNoteUsedThisRound = false;
    player.shinigamiEyesRemaining = role === 'MISA_AMANE' ? mode.misaShinigamiEyesUses : 0;
    player.shinigamiEyesUsedTargetIds = [];
    player.suspicionRemaining = role === 'L' ? mode.lSuspicionUses : 0;
    player.suspicionUsedTargetIds = [];
    player.directChallengeRemaining = role === 'L' ? mode.lChallengeUses : 0;
    player.directChallengeUsedTargetIds = [];
    player.directChallengesUsedThisRound = [];
    player.botKnownRoles = new Map();
    player.botKnownNotKira = new Set();
    player.botRelayedIntel = [];

    // Record assigned role into room + optional cross-room anti-repeat history (last 5 games)
    const nextHist = [...(room.roleHistory.get(player.id) ?? []), role].slice(-5);
    room.roleHistory.set(player.id, nextHist);
    if (!player.isBot) {
      callbacks.recordExternalRoleHistory?.(player.name, role);
    }
  }

  buildCanonicalClues(room, randomInt);

  addAnnouncement(
    room,
    now,
    'Investigation Round 1',
    `Ryuk observes ${playerCount} souls in the room. Examine your private clues, exchange direct messages, and act before the timer expires.`,
    'brass',
  );

  room.botNextActionAt = now + 2200;
  callbacks.onStateChanged?.(room);
  return { ok: true };
}

export function returnToLobby(room: ServerRoom, callbacks: EngineCallbacks = {}): void {
  const now = callbacks.now?.() ?? Date.now();
  room.phase = 'LOBBY';
  room.round = 0;
  room.phaseStartedAt = now;
  room.phaseEndsAt = null;
  room.publicMessages = [];
  room.dmMessages = [];
  room.announcements = [];
  room.votes.clear();
  room.lastVoteResult = null;
  room.pendingDeathNote = null;
  room.pendingDeathAnnouncements = [];
  room.gameOver = null;
  room.alertedLightPlayerIds.clear();
  room.kiraVictoryDonePlayerIds.clear();
  room.voicePeers.clear();
  room.voiceSpeaking.clear();

  for (const player of room.players.values()) {
    player.role = null;
    player.team = null;
    player.alive = true;
    player.eliminatedPublicly = false;
    player.eliminatedRound = null;
    player.eliminatedBy = null;
    player.publiclyRevealedRole = null;
    player.publiclyRevealedTeam = null;
    player.clues = [];
    player.privateEvents = [];
    player.deathNoteUsedThisRound = false;
    player.shinigamiEyesRemaining = 0;
    player.shinigamiEyesUsedTargetIds = [];
    player.suspicionRemaining = 0;
    player.suspicionUsedTargetIds = [];
    player.directChallengeRemaining = 0;
    player.directChallengeUsedTargetIds = [];
    player.directChallengesUsedThisRound = [];
    player.botKnownRoles.clear();
    player.botKnownNotKira.clear();
    player.botRelayedIntel = [];
  }

  callbacks.onStateChanged?.(room);
}

export function finishGame(
  room: ServerRoom,
  winner: Team,
  reason: string,
  now: number,
  callbacks: EngineCallbacks = {},
): void {
  const autoReturnLobbyAt =
    winner === 'KIRA' ? now + KIRA_VICTORY_AUTO_LOBBY_TIMEOUT_MS : null;
  room.phase = 'GAME_OVER';
  room.phaseStartedAt = now;
  room.phaseEndsAt = autoReturnLobbyAt;
  room.pendingDeathNote = null;
  room.kiraVictoryDonePlayerIds.clear();
  room.voicePeers.clear();
  room.voiceSpeaking.clear();

  const finalRoles = room.playerOrder.map((id) => {
    const p = room.players.get(id)!;
    p.publiclyRevealedRole = p.role;
    p.publiclyRevealedTeam = p.team;
    p.eliminatedPublicly = !p.alive;
    return {
      playerId: p.id,
      playerName: p.name,
      role: p.role ?? 'L',
      team: p.team ?? 'L',
      alive: p.alive,
      eliminatedBy: p.eliminatedBy,
    };
  });

  room.gameOver = {
    winner,
    reason,
    endedAt: now,
    autoReturnLobbyAt,
    finalRoles,
  };

  addAnnouncement(
    room,
    now,
    winner === 'KIRA' ? 'Team Kira Prevails' : 'Team L Prevails',
    reason,
    winner === 'KIRA' ? 'crimson' : 'forensic',
  );

  callbacks.onStateChanged?.(room);
}

/**
 * Records that a player finished (or skipped/errored past) the Team Kira victory edit clip.
 * Once all connected human players are done — or after a short peer grace window —
 * automatically transfers the entire room back to the lobby.
 */
export function markKiraVictoryEditDone(
  room: ServerRoom,
  playerId: string,
  matchId: string | undefined,
  callbacks: EngineCallbacks = {},
): { ok: boolean; returnedToLobby: boolean } {
  const now = callbacks.now?.() ?? Date.now();
  if (room.phase !== 'GAME_OVER' || room.gameOver?.winner !== 'KIRA') {
    return { ok: false, returnedToLobby: false };
  }
  if (matchId && matchId !== room.matchId) {
    return { ok: false, returnedToLobby: false };
  }
  const player = room.players.get(playerId);
  if (!player) {
    return { ok: false, returnedToLobby: false };
  }

  room.kiraVictoryDonePlayerIds.add(playerId);

  const connectedHumans = room.playerOrder
    .map((id) => room.players.get(id))
    .filter((p): p is ServerPlayer => Boolean(p && !p.isBot && p.connected));

  const allHumansDone = connectedHumans.every((p) =>
    room.kiraVictoryDonePlayerIds.has(p.id),
  );

  if (allHumansDone) {
    returnToLobby(room, callbacks);
    return { ok: true, returnedToLobby: true };
  }

  // Give remaining peers a short grace window so nobody waits forever for a stalled/backgrounded tab
  const graceDeadline = now + KIRA_VICTORY_PEER_GRACE_MS;
  if (room.phaseEndsAt === null || graceDeadline < room.phaseEndsAt) {
    room.phaseEndsAt = graceDeadline;
    room.gameOver.autoReturnLobbyAt = graceDeadline;
    callbacks.onStateChanged?.(room);
  }
  return { ok: true, returnedToLobby: false };
}

function checkWinConditions(
  room: ServerRoom,
  now: number,
  callbacks: EngineCallbacks = {},
): boolean {
  if (room.phase === 'GAME_OVER' || room.phase === 'LOBBY') return false;

  const light = findPlayerByRole(room, 'LIGHT_YAGAMI');
  const L = findPlayerByRole(room, 'L');

  if (L && !L.alive) {
    // If L fell to the Death Note before Voting Round announced it, broadcast victim real name + killer role now
    if (L.eliminatedBy === 'DEATH_NOTE' && !L.eliminatedPublicly) {
      L.eliminatedPublicly = true;
      room.pendingDeathAnnouncements = room.pendingDeathAnnouncements.filter((a) => a.playerId !== L.id);
      emitEliminationAnnouncement(room, now, callbacks, {
        title: `Death Note Strike — Game Over`,
        victimNames: [L.name],
        victimIds: [L.id],
        killerRole: 'Light Yagami (Kira)',
        cause: 'DEATH_NOTE',
        body: `${L.name} has been eliminated by Kira through the Death Note. The match is over — Team Kira claims victory! All roles and identities will be revealed after the final edit.`,
        voiceText: `${L.name} has been eliminated by Kira. The match is over, and Team Kira wins. Every player's true role and identity will now be revealed.`,
        tone: 'crimson',
      });
    }
    const reason =
      L.eliminatedBy === 'DEATH_NOTE'
        ? `L (${L.name}) was eliminated by Kira through the Death Note. Team Kira wins immediately.`
        : `L (${L.name}) was eliminated by Task Force vote. Team Kira wins.`;
    finishGame(room, 'KIRA', reason, now, callbacks);
    return true;
  }

  if (light && !light.alive) {
    const reason =
      light.eliminatedBy === 'DIRECT_CHALLENGE'
        ? `L cornered and arrested Kira (${light.name}) via an Open Challenge. Team L wins.`
        : `Light Yagami (${light.name}) was arrested and taken into custody. The Death Note stops. Team L wins.`;
    finishGame(room, 'L', reason, now, callbacks);
    return true;
  }

  // Fallback: if all alive players belong to Team Kira or Kira >= L
  let aliveKira = 0;
  let aliveL = 0;
  for (const p of room.players.values()) {
    if (!p.alive) continue;
    if (p.team === 'KIRA') aliveKira++;
    if (p.team === 'L') aliveL++;
  }
  if (aliveL === 0) {
    finishGame(room, 'KIRA', 'All Team L members have fallen. Team Kira wins.', now, callbacks);
    return true;
  }
  if (aliveKira === 0) {
    finishGame(room, 'L', 'All Team Kira members have been arrested and taken into custody. Team L wins.', now, callbacks);
    return true;
  }

  return false;
}

export function castDeathNote(
  room: ServerRoom,
  casterId: string,
  targetNameRaw: string,
  callbacks: EngineCallbacks = {},
): { ok: boolean; error?: string } {
  const now = callbacks.now?.() ?? Date.now();
  const caster = room.players.get(casterId);
  if (!caster || !caster.alive) {
    return { ok: false, error: 'You cannot use abilities while eliminated.' };
  }
  if (caster.role !== 'LIGHT_YAGAMI') {
    return { ok: false, error: 'Only Light Yagami can write in the Death Note.' };
  }
  if (room.phase !== 'INVESTIGATION') {
    return { ok: false, error: 'The Death Note can only be used during an Investigation Round.' };
  }
  if (caster.deathNoteUsedThisRound || room.pendingDeathNote) {
    return { ok: false, error: 'You already wrote a name in the Death Note this round.' };
  }

  const trimmed = targetNameRaw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter the exact player name to write in the Death Note.' };
  }

  // Match exact name (case-insensitive) among players
  let target: ServerPlayer | undefined;
  for (const p of room.players.values()) {
    if (p.name.toLowerCase() === trimmed.toLowerCase()) {
      target = p;
      break;
    }
  }
  if (!target) {
    return { ok: false, error: `No player named "${trimmed}" exists in this room.` };
  }
  if (target.id === caster.id) {
    return { ok: false, error: 'You cannot write your own name in the Death Note.' };
  }
  if (!target.alive) {
    return { ok: false, error: `${target.name} is already dead.` };
  }

  const executesAt = now + DEATH_NOTE_COUNTDOWN_SECONDS * 1000;
  caster.deathNoteUsedThisRound = true;
  room.pendingDeathNote = {
    casterId: caster.id,
    targetId: target.id,
    targetName: target.name,
    round: room.round,
    startedAt: now,
    executesAt,
    executed: false,
  };

  addPrivateEvent(
    caster,
    room.round,
    now,
    'INFO',
    'Name Written in Ink',
    `${target.name} has been inscribed in the Death Note. Heart attack strikes in ${DEATH_NOTE_COUNTDOWN_SECONDS} seconds. This action cannot be undone.`,
    'crimson',
  );

  callbacks.onToast?.(
    room,
    caster.id,
    'crimson',
    'Death Note Locked',
    `${target.name} — 40s irreversible countdown started.`,
  );

  // Lind L. Tailor — Special Notification (10P only):
  // Immediately send a private notification to L revealing Light Yagami's identity as Kira.
  const mode = getModeConfig(room.playerOrder.length);
  if (mode.hasLindLTailorTrap && target.role === 'LIND_L_TAILOR') {
    const realL = findPlayerByRole(room, 'L');
    if (realL && realL.alive && !room.alertedLightPlayerIds.has(realL.id)) {
      room.alertedLightPlayerIds.add(realL.id);
      realL.botKnownRoles.set(caster.id, 'LIGHT_YAGAMI');
      realL.clues.push({
        id: makeId('clue'),
        kind: 'ALERT',
        title: 'SECRET ALERT — Lind L. Tailor',
        description: `Light Yagami (Kira) selected Lind L. Tailor as a Death Note target. Player ${caster.name} is Kira.`,
        playerIds: [caster.id],
        playerNames: [caster.name],
        roleLabel: 'Light Yagami',
      });
      addPrivateEvent(
        realL,
        room.round,
        now,
        'TRAP_ALERT',
        'SECRET ALERT: Fake L Trap Triggered',
        `Light Yagami selected Lind L. Tailor (${target.name}) as a Death Note target. Kira is ${caster.name}.`,
        'brass',
      );
      callbacks.onToast?.(
        room,
        realL.id,
        'brass',
        'SECRET ALERT',
        `Lind L. Tailor targeted — Player ${caster.name} is Kira.`,
      );
    }
  }

  callbacks.onStateChanged?.(room);
  return { ok: true };
}

export function resolvePendingDeathNote(
  room: ServerRoom,
  callbacks: EngineCallbacks = {},
): boolean {
  const now = callbacks.now?.() ?? Date.now();
  const pending = room.pendingDeathNote;
  if (!pending || pending.executed) return false;
  if (now < pending.executesAt) return false;

  pending.executed = true;
  const target = room.players.get(pending.targetId);
  const caster = room.players.get(pending.casterId);
  room.pendingDeathNote = null;

  if (!target || !target.alive) {
    callbacks.onStateChanged?.(room);
    return false;
  }

  // Mark dead on server immediately — keep HIDDEN from other alive players until next Voting Round!
  target.alive = false;
  target.eliminatedPublicly = false;
  target.eliminatedRound = room.round;
  target.eliminatedBy = 'DEATH_NOTE';
  room.voicePeers.delete(target.id);
  room.voiceSpeaking.delete(target.id);

  // Queue victim name (ONLY name!) for next Voting Round Ryuk announcement
  room.pendingDeathAnnouncements.push({
    playerId: target.id,
    playerName: target.name,
    round: pending.round,
  });

  // 1) Immediately show Dead state to victim
  addPrivateEvent(
    target,
    room.round,
    now,
    'DEATH_NOTE_COMPLETE',
    'You Have Died',
    'Your heart stopped. Your name was written in the Death Note. Your death remains hidden from the others until the next Voting Round.',
    'crimson',
  );
  callbacks.onToast?.(
    room,
    target.id,
    'crimson',
    'Heart Attack',
    'You have been eliminated by the Death Note.',
  );

  // 2) Immediately notify Light with victim name + exact role
  if (caster && target.role) {
    const def = ROLE_DEFINITIONS[target.role];
    addPrivateEvent(
      caster,
      room.round,
      now,
      'DEATH_NOTE_COMPLETE',
      'Death Note Executed',
      `${target.name} has died. Their role was ${def.displayName} (${def.team === 'KIRA' ? 'Team Kira' : 'Team L'}). The room will not know until the next Voting Round.`,
      'crimson',
    );
    callbacks.onToast?.(
      room,
      caster.id,
      'crimson',
      'Target Eliminated',
      `${target.name} — ${def.displayName}.`,
    );
  }

  const mode = getModeConfig(room.playerOrder.length);

  // 3) Check Fake L Trap (Lind L. Tailor — 10P only, fallback if somehow not already sent on selection)
  if (mode.hasLindLTailorTrap && target.role === 'LIND_L_TAILOR' && caster) {
    const realL = findPlayerByRole(room, 'L');
    if (realL && realL.alive && !room.alertedLightPlayerIds.has(realL.id)) {
      room.alertedLightPlayerIds.add(realL.id);
      realL.botKnownRoles.set(caster.id, 'LIGHT_YAGAMI');
      realL.clues.push({
        id: makeId('clue'),
        kind: 'ALERT',
        title: 'SECRET ALERT — Lind L. Tailor',
        description: `Light Yagami (Kira) selected Lind L. Tailor as a Death Note target. Player ${caster.name} is Kira.`,
        playerIds: [caster.id],
        playerNames: [caster.name],
        roleLabel: 'Light Yagami',
      });
      addPrivateEvent(
        realL,
        room.round,
        now,
        'TRAP_ALERT',
        'SECRET ALERT: Fake L Trap Triggered',
        `Light Yagami selected Lind L. Tailor (${target.name}) as a Death Note target. Kira is ${caster.name}.`,
        'brass',
      );
      callbacks.onToast?.(
        room,
        realL.id,
        'brass',
        'SECRET ALERT',
        `Lind L. Tailor targeted — Player ${caster.name} is Kira.`,
      );
    }
  }

  // 4) Special Naomi Mechanic (6P, 7P, and 8P modes ONLY — disabled in 9P and 10P):
  // If Light Yagami kills Raye Penber, privately send "Player [Name] Is Kira." to Naomi Misora.
  if (mode.hasNaomiRayeAlert && target.role === 'RAYE_PENBER' && caster) {
    const naomi = findPlayerByRole(room, 'NAOMI_MISORA');
    if (naomi && naomi.alive) {
      const alertText = `Player ${caster.name} Is Kira.`;
      room.alertedLightPlayerIds.add(naomi.id);
      naomi.botKnownRoles.set(caster.id, 'LIGHT_YAGAMI');
      naomi.clues.push({
        id: makeId('clue'),
        kind: 'ALERT',
        title: 'Kira Identification Alert',
        description: alertText,
        playerIds: [caster.id],
        playerNames: [caster.name],
        roleLabel: 'Light Yagami',
      });
      addPrivateEvent(
        naomi,
        room.round,
        now,
        'NAOMI_ALERT',
        'Kira Identification Alert',
        alertText,
        'brass',
      );
      callbacks.onToast?.(
        room,
        naomi.id,
        'brass',
        'Kira Identified',
        alertText,
      );
    }
  }

  // 5) Check immediate win condition (e.g., L killed via Death Note => Team Kira wins immediately!)
  checkWinConditions(room, now, callbacks);

  callbacks.onStateChanged?.(room);
  return true;
}

export function useShinigamiEyes(
  room: ServerRoom,
  actorId: string,
  targetId: string,
  callbacks: EngineCallbacks = {},
): { ok: boolean; error?: string; revealedRole?: RoleId } {
  const now = callbacks.now?.() ?? Date.now();
  const actor = room.players.get(actorId);
  const target = room.players.get(targetId);

  const mode = getModeConfig(room.playerOrder.length);
  if (mode.misaShinigamiEyesUses <= 0) {
    return { ok: false, error: 'Shinigami Eyes is not available in this player mode.' };
  }
  if (!actor || !actor.alive) return { ok: false, error: 'Eliminated players cannot use abilities.' };
  if (actor.role !== 'MISA_AMANE') return { ok: false, error: 'Only Misa Amane possesses Shinigami Eyes.' };
  if (room.phase !== 'INVESTIGATION') return { ok: false, error: 'Shinigami Eyes can only be used during an Investigation Round.' };
  if (actor.shinigamiEyesRemaining <= 0) return { ok: false, error: 'No Shinigami Eyes uses remaining.' };
  if (!target || target.id === actor.id) return { ok: false, error: 'Select another player to inspect.' };
  if (!target.alive && target.eliminatedPublicly) return { ok: false, error: 'That player is already eliminated.' };

  if (!actor.shinigamiEyesUsedTargetIds) actor.shinigamiEyesUsedTargetIds = [];
  if (actor.shinigamiEyesUsedTargetIds.includes(target.id)) {
    return { ok: false, error: `You already used Shinigami Eyes on ${target.name}. Choose a different player.` };
  }

  actor.shinigamiEyesRemaining -= 1;
  actor.shinigamiEyesUsedTargetIds.push(target.id);

  if (!target.alive) {
    // Secretly dead target: inform privately without leaking to others
    addPrivateEvent(
      actor,
      room.round,
      now,
      'SHINIGAMI_EYES',
      'Shinigami Eyes — Lifespan Ended',
      `You gaze at ${target.name}. Their name is faded — their lifespan has already expired.`,
      'crimson',
    );
    callbacks.onStateChanged?.(room);
    return { ok: true };
  }

  const def = ROLE_DEFINITIONS[target.role!];
  actor.botKnownRoles.set(target.id, target.role!);
  addPrivateEvent(
    actor,
    room.round,
    now,
    'SHINIGAMI_EYES',
    `Shinigami Eyes: ${target.name}`,
    `${target.name} is ${def.displayName} (${def.team === 'KIRA' ? 'Team Kira' : 'Team L'}). Uses remaining: ${actor.shinigamiEyesRemaining}.`,
    'crimson',
  );
  callbacks.onToast?.(
    room,
    actor.id,
    'crimson',
    'Shinigami Eyes',
    `${target.name} is ${def.displayName}.`,
  );
  callbacks.onStateChanged?.(room);
  return { ok: true, revealedRole: target.role! };
}

export function useSuspicion(
  room: ServerRoom,
  actorId: string,
  targetId: string,
  callbacks: EngineCallbacks = {},
): { ok: boolean; error?: string; result?: RoleId | 'NOT_KIRA' } {
  const now = callbacks.now?.() ?? Date.now();
  const actor = room.players.get(actorId);
  const target = room.players.get(targetId);

  if (!actor || !actor.alive) return { ok: false, error: 'Eliminated players cannot use abilities.' };
  if (actor.role !== 'L') return { ok: false, error: 'Only L can use Suspicion.' };
  if (room.phase !== 'INVESTIGATION') return { ok: false, error: 'Suspicion can only be used during an Investigation Round.' };
  if (actor.suspicionRemaining <= 0) return { ok: false, error: 'No Suspicion uses remaining.' };
  if (!target || target.id === actor.id) return { ok: false, error: 'Select another player to investigate.' };
  if (!target.alive && target.eliminatedPublicly) return { ok: false, error: 'That player is already eliminated.' };

  if (!actor.suspicionUsedTargetIds) actor.suspicionUsedTargetIds = [];
  if (actor.suspicionUsedTargetIds.includes(target.id)) {
    return { ok: false, error: `You already investigated ${target.name} with Suspicion. Choose a different player.` };
  }

  actor.suspicionRemaining -= 1;
  actor.suspicionUsedTargetIds.push(target.id);

  if (!target.alive) {
    addPrivateEvent(
      actor,
      room.round,
      now,
      'SUSPICION',
      `Suspicion: ${target.name}`,
      `${target.name} did not respond to surveillance. Their status cannot be confirmed until the Voting Round.`,
      'forensic',
    );
    callbacks.onStateChanged?.(room);
    return { ok: true };
  }

  const isKira = target.team === 'KIRA';
  const def = ROLE_DEFINITIONS[target.role!];
  const verdict = isKira ? def.displayName : 'NOT KIRA';

  if (isKira) {
    actor.botKnownRoles.set(target.id, target.role!);
  } else {
    actor.botKnownNotKira.add(target.id);
  }

  addPrivateEvent(
    actor,
    room.round,
    now,
    'SUSPICION',
    `Suspicion Result: ${target.name}`,
    isKira
      ? `MATCH — ${target.name} is ${def.displayName} (Team Kira). Uses remaining: ${actor.suspicionRemaining}.`
      : `NOT KIRA — ${target.name} is not a member of Team Kira. Uses remaining: ${actor.suspicionRemaining}.`,
    isKira ? 'crimson' : 'forensic',
  );
  callbacks.onToast?.(
    room,
    actor.id,
    isKira ? 'crimson' : 'forensic',
    `Suspicion: ${target.name}`,
    verdict,
  );
  callbacks.onStateChanged?.(room);
  return { ok: true, result: isKira ? target.role! : 'NOT_KIRA' };
}

export function useDirectChallenge(
  room: ServerRoom,
  actorId: string,
  targetId: string,
  callbacks: EngineCallbacks = {},
): { ok: boolean; error?: string; hit?: boolean } {
  const now = callbacks.now?.() ?? Date.now();
  const actor = room.players.get(actorId);
  const target = room.players.get(targetId);

  if (!actor || !actor.alive) return { ok: false, error: 'Eliminated players cannot use abilities.' };
  if (actor.role !== 'L') return { ok: false, error: 'Only L can issue a Direct Challenge.' };
  if (room.phase !== 'VOTING') {
    return { ok: false, error: 'Direct Challenge can only be used during the Voting Phase.' };
  }
  if (actor.directChallengeRemaining <= 0) return { ok: false, error: 'No Direct Challenge uses remaining.' };
  if (!target || target.id === actor.id) return { ok: false, error: 'Select another player to challenge.' };
  if (target.eliminatedPublicly) return { ok: false, error: 'That player is already eliminated.' };

  if (!actor.directChallengeUsedTargetIds) actor.directChallengeUsedTargetIds = [];
  if (actor.directChallengeUsedTargetIds.includes(target.id)) {
    return { ok: false, error: `You already challenged ${target.name}. Choose a different player.` };
  }

  // Note: double-use on two different players during Voting is allowed!
  actor.directChallengeRemaining -= 1;
  actor.directChallengeUsedTargetIds.push(target.id);
  actor.directChallengesUsedThisRound.push(target.id);

  if (target.alive && target.team === 'KIRA') {
    const def = ROLE_DEFINITIONS[target.role!];
    target.alive = false;
    target.eliminatedPublicly = true;
    target.eliminatedRound = room.round;
    target.eliminatedBy = 'DIRECT_CHALLENGE';
    target.publiclyRevealedRole = target.role;
    target.publiclyRevealedTeam = target.team;
    room.voicePeers.delete(target.id);
    room.voiceSpeaking.delete(target.id);

    addPrivateEvent(
      actor,
      room.round,
      now,
      'DIRECT_CHALLENGE',
      `Direct Challenge Hit: ${target.name}`,
      `${target.name} was confirmed as ${def.displayName} (Team Kira) and placed under arrest immediately. Uses remaining: ${actor.directChallengeRemaining}.`,
      'forensic',
    );
    const caughtRealKira = target.role === 'LIGHT_YAGAMI';
    emitEliminationAnnouncement(room, now, callbacks, {
      title: caughtRealKira
        ? `Open Challenge — Kira Arrested`
        : `Open Challenge — ${target.name} Arrested`,
      victimNames: [target.name],
      killerRole: 'L',
      cause: 'DIRECT_CHALLENGE',
      body: caughtRealKira
        ? `Checkmate. L launched an open challenge and placed Kira — ${target.name} — under arrest. Justice takes custody.`
        : `L stepped into the light with an open challenge and placed ${target.name} under arrest. Taken into custody.`,
      voiceText: caughtRealKira
        ? `Checkmate. L launched an open challenge and placed Kira, ${target.name}, under arrest. Justice prevails.`
        : `L issued an open challenge, and ${target.name} has been placed under arrest and taken into custody.`,
      tone: 'forensic',
    });
    callbacks.onToast?.(
      room,
      actor.id,
      'forensic',
      'Open Challenge Arrest',
      `${target.name} arrested via Open Challenge.`,
    );

    checkWinConditions(room, now, callbacks);
    let resolvedEarly = false;
    if ((room.phase as GamePhase) === 'VOTING') {
      resolvedEarly = maybeResolveVotingEarly(room, callbacks);
    }
    if (!resolvedEarly) {
      callbacks.onStateChanged?.(room);
    }
    return { ok: true, hit: true };
  }

  // Team L target (or already secretly dead): silent no-op publicly!
  addPrivateEvent(
    actor,
    room.round,
    now,
    'DIRECT_CHALLENGE',
    `Direct Challenge — No Effect`,
    `Your secret Direct Challenge against ${target.name} did not strike Team Kira. No public announcement was made. Uses remaining: ${actor.directChallengeRemaining}.`,
    'neutral',
  );
  callbacks.onToast?.(
    room,
    actor.id,
    'neutral',
    'Direct Challenge',
    `${target.name} — no effect (silent).`,
  );
  callbacks.onStateChanged?.(room);
  return { ok: true, hit: false };
}

export function transitionToVoting(
  room: ServerRoom,
  callbacks: EngineCallbacks = {},
): void {
  const now = callbacks.now?.() ?? Date.now();
  if (room.phase !== 'INVESTIGATION') return;

  // If Death Note countdown is somehow still pending when Investigation ends, resolve it first
  if (room.pendingDeathNote && !room.pendingDeathNote.executed) {
    room.pendingDeathNote.executesAt = now;
    resolvePendingDeathNote(room, callbacks);
    if ((room.phase as GamePhase) === 'GAME_OVER') return;
  }

  room.phase = 'VOTING';
  room.phaseStartedAt = now;
  room.phaseEndsAt = now + room.settings.votingSeconds * 1000;
  room.votes.clear();
  for (const p of room.players.values()) {
    p.directChallengesUsedThisRound = [];
  }

  // Announce any Death Note victims from the preceding Investigation Round — NAME ONLY, NO ROLE!
  if (room.pendingDeathAnnouncements.length > 0) {
    const names: string[] = [];
    const ids: string[] = [];
    for (const item of room.pendingDeathAnnouncements) {
      const victim = room.players.get(item.playerId);
      if (victim) {
        victim.eliminatedPublicly = true;
        names.push(victim.name);
        ids.push(victim.id);
      }
    }
    room.pendingDeathAnnouncements = [];
    const formattedNames = formatNameList(names);
    const plural = names.length > 1;
    emitEliminationAnnouncement(room, now, callbacks, {
      title: `Voting Round ${room.round} — Death Announcement`,
      victimNames: names,
      victimIds: ids,
      killerRole: 'Light Yagami (Kira)',
      cause: 'DEATH_NOTE',
      body: `The ink has dried. ${formattedNames} ${plural ? 'have' : 'has'} been eliminated by Kira using the Death Note — Kira's true identity remains hidden in the shadows. Public chat and blind voting are now open.`,
      voiceText: `${formattedNames} ${plural ? 'have' : 'has'} been eliminated by Kira using the Death Note. Kira's true identity remains hidden in the shadows.`,
      tone: 'crimson',
    });
  } else {
    addAnnouncement(
      room,
      now,
      `Voting Round ${room.round}`,
      'No deaths were reported during the investigation. Public chat and blind voting are now open.',
      'forensic',
    );
  }

  room.botNextActionAt = now + 2000;
  callbacks.onStateChanged?.(room);
}

function maybeResolveVotingEarly(
  room: ServerRoom,
  callbacks: EngineCallbacks = {},
): boolean {
  if (room.phase !== 'VOTING') return false;
  let aliveCount = 0;
  let votesFromAlive = 0;
  for (const player of room.players.values()) {
    if (!player.alive) continue;
    aliveCount++;
    if (room.votes.has(player.id)) {
      votesFromAlive++;
    }
  }
  if (aliveCount > 0 && votesFromAlive >= aliveCount) {
    resolveVoting(room, callbacks);
    return true;
  }
  return false;
}

export function castVote(
  room: ServerRoom,
  voterId: string,
  targetId: string, // playerId or 'SKIP'
  callbacks: EngineCallbacks = {},
): { ok: boolean; error?: string; resolvedInstantly?: boolean } {
  const voter = room.players.get(voterId);
  if (!voter || !voter.alive) {
    return { ok: false, error: 'Eliminated players cannot vote.' };
  }
  if (room.phase !== 'VOTING') {
    return { ok: false, error: 'Voting is only open during the Voting Round.' };
  }
  if (targetId !== 'SKIP') {
    const target = room.players.get(targetId);
    if (!target || target.eliminatedPublicly) {
      return { ok: false, error: 'Cannot vote for an eliminated player.' };
    }
    if (target.id === voter.id) {
      return { ok: false, error: 'You cannot vote for yourself.' };
    }
  }

  room.votes.set(voter.id, targetId);
  // Instant vote resolution as soon as every alive player has voted (no cooldown wait!)
  const resolvedInstantly = maybeResolveVotingEarly(room, callbacks);
  if (!resolvedInstantly) {
    callbacks.onStateChanged?.(room);
  }
  return { ok: true, resolvedInstantly };
}

export function resolveVoting(
  room: ServerRoom,
  callbacks: EngineCallbacks = {},
): VoteResultSummary | null {
  const now = callbacks.now?.() ?? Date.now();
  if (room.phase !== 'VOTING') return null;

  const tallies: Record<string, number> = {};
  const votesByVoter: Record<string, string> = {};
  let skipCount = 0;

  for (const [voterId, targetId] of room.votes.entries()) {
    const voter = room.players.get(voterId);
    if (!voter || !voter.alive) continue;
    votesByVoter[voterId] = targetId;
    if (targetId === 'SKIP') {
      skipCount++;
    } else {
      tallies[targetId] = (tallies[targetId] ?? 0) + 1;
    }
  }

  let topTargetId: string | null = null;
  let topCount = 0;
  let tied = false;

  for (const [pid, count] of Object.entries(tallies)) {
    if (count > topCount) {
      topCount = count;
      topTargetId = pid;
      tied = false;
    } else if (count === topCount && count > 0) {
      tied = true;
    }
  }

  let outcome: VoteResultSummary['outcome'] = 'NO_VOTES';
  let eliminatedPlayer: ServerPlayer | null = null;

  if (Object.keys(votesByVoter).length === 0) {
    outcome = 'NO_VOTES';
  } else if (skipCount >= topCount && skipCount > 0) {
    outcome = 'SKIPPED';
  } else if (tied || !topTargetId) {
    outcome = 'TIE';
  } else {
    outcome = 'ELIMINATED';
    const victim = room.players.get(topTargetId);
    if (victim && victim.alive) {
      victim.alive = false;
      victim.eliminatedPublicly = true;
      victim.eliminatedRound = room.round;
      victim.eliminatedBy = 'VOTE';
      room.voicePeers.delete(victim.id);
      room.voiceSpeaking.delete(victim.id);
      eliminatedPlayer = victim;
    }
  }

  const summary: VoteResultSummary = {
    round: room.round,
    tallies,
    skipCount,
    votesByVoter,
    eliminatedPlayerId: eliminatedPlayer?.id ?? null,
    eliminatedPlayerName: eliminatedPlayer?.name ?? null,
    outcome,
  };
  room.lastVoteResult = summary;

  if (outcome === 'ELIMINATED' && eliminatedPlayer) {
    // L cannot be arrested; announce L as eliminated by Task Force vote
    const isVictimL = eliminatedPlayer.role === 'L';
    emitEliminationAnnouncement(room, now, callbacks, {
      title: isVictimL
        ? `Task Force Vote — ${eliminatedPlayer.name}`
        : `Task Force Arrest — ${eliminatedPlayer.name}`,
      victimNames: [eliminatedPlayer.name],
      killerRole: 'Task Force Vote',
      cause: 'VOTE',
      body: isVictimL
        ? `The verdict is sealed (${topCount} votes). ${eliminatedPlayer.name} has been eliminated by Task Force vote.`
        : `The verdict is sealed (${topCount} votes). ${eliminatedPlayer.name} has been placed under arrest and taken into custody by the Task Force.`,
      voiceText: isVictimL
        ? `The verdict is sealed. ${eliminatedPlayer.name} has been eliminated by Task Force vote.`
        : `The verdict is sealed. ${eliminatedPlayer.name} has been placed under arrest by Task Force vote.`,
      tone: isVictimL ? 'crimson' : 'forensic',
    });
  } else if (outcome === 'TIE') {
    addAnnouncement(
      room,
      now,
      'Vote Result — Deadlock',
      'The vote ended in a tie. No one was eliminated.',
      'neutral',
    );
  } else if (outcome === 'SKIPPED') {
    addAnnouncement(
      room,
      now,
      'Vote Result — Skipped',
      `The Task Force voted to skip (${skipCount} skip ballots). No one was eliminated.`,
      'neutral',
    );
  } else {
    addAnnouncement(
      room,
      now,
      'Vote Result — No Ballots',
      'No votes were cast before the deadline. No one was eliminated.',
      'neutral',
    );
  }

  room.votes.clear();

  if (checkWinConditions(room, now, callbacks)) {
    return summary;
  }

  // Transition briefly to RESOLUTION (8s) so players can inspect blind-vote reveal before next Investigation Round
  room.phase = 'RESOLUTION';
  room.phaseStartedAt = now;
  room.phaseEndsAt = now + 8000;
  callbacks.onStateChanged?.(room);
  return summary;
}

export function transitionToNextInvestigation(
  room: ServerRoom,
  callbacks: EngineCallbacks = {},
): void {
  const now = callbacks.now?.() ?? Date.now();
  if (room.phase !== 'RESOLUTION') return;

  room.round += 1;
  room.phase = 'INVESTIGATION';
  room.phaseStartedAt = now;
  room.phaseEndsAt = now + room.settings.investigationSeconds * 1000;
  room.pendingDeathNote = null;
  room.votes.clear();

  for (const p of room.players.values()) {
    p.deathNoteUsedThisRound = false;
    p.directChallengesUsedThisRound = [];
  }

  addAnnouncement(
    room,
    now,
    `Investigation Round ${room.round}`,
    'Private DM channels remain open among alive players. Public chat is locked until the next Voting Round.',
    'brass',
  );
  room.botNextActionAt = now + 2400;
  callbacks.onStateChanged?.(room);
}

export function sendPublicChat(
  room: ServerRoom,
  senderId: string,
  textRaw: string,
  callbacks: EngineCallbacks = {},
): { ok: boolean; error?: string } {
  const now = callbacks.now?.() ?? Date.now();
  const sender = room.players.get(senderId);
  if (!sender || !sender.alive) {
    return { ok: false, error: 'Eliminated players cannot send messages.' };
  }
  if (room.phase !== 'VOTING' && room.phase !== 'LOBBY' && room.phase !== 'RESOLUTION') {
    return { ok: false, error: 'Public chat unlocks only during the Voting Round.' };
  }
  const text = textRaw.trim().slice(0, 400);
  if (!text) return { ok: false, error: 'Message cannot be empty.' };

  const msg: ChatMessage = {
    id: makeId('pub'),
    channel: 'PUBLIC',
    senderId: sender.id,
    senderName: sender.name,
    text,
    timestamp: now,
    round: room.round,
  };
  room.publicMessages.push(msg);
  if (room.publicMessages.length > 200) {
    room.publicMessages = room.publicMessages.slice(-200);
  }
  callbacks.onStateChanged?.(room);

  // Push immediate real-time notification event to every other alive human player
  for (const pid of room.playerOrder) {
    if (pid === sender.id) continue;
    const p = room.players.get(pid);
    if (!p || p.isBot || !p.alive) continue;
    callbacks.onChatAlert?.(room, pid, {
      messageId: msg.id,
      channel: 'PUBLIC',
      senderId: sender.id,
      senderName: sender.name,
      text: msg.text,
      round: msg.round,
    });
  }

  return { ok: true };
}

export function sendDirectMessage(
  room: ServerRoom,
  senderId: string,
  targetId: string,
  textRaw: string,
  callbacks: EngineCallbacks = {},
): { ok: boolean; error?: string } {
  const now = callbacks.now?.() ?? Date.now();
  const sender = room.players.get(senderId);
  const recipient = room.players.get(targetId);

  if (!sender || !sender.alive) {
    return { ok: false, error: 'Eliminated players cannot send direct messages.' };
  }
  if (!recipient || recipient.eliminatedPublicly) {
    return { ok: false, error: 'You can only send direct messages to active players.' };
  }
  if (sender.id === recipient.id) {
    return { ok: false, error: 'Cannot message yourself.' };
  }
  if (room.phase !== 'INVESTIGATION' && room.phase !== 'VOTING' && room.phase !== 'RESOLUTION') {
    return { ok: false, error: 'Private DMs are available once the match begins.' };
  }
  const text = textRaw.trim().slice(0, 400);
  if (!text) return { ok: false, error: 'Message cannot be empty.' };

  const msg: ChatMessage = {
    id: makeId('dm'),
    channel: 'DM',
    senderId: sender.id,
    senderName: sender.name,
    recipientId: recipient.id,
    text,
    timestamp: now,
    round: room.round,
  };
  room.dmMessages.push(msg);
  if (room.dmMessages.length > 500) {
    room.dmMessages = room.dmMessages.slice(-500);
  }

  callbacks.onStateChanged?.(room);

  // Push immediate real-time notification strictly to the DM recipient (never leaks to others)
  if (!recipient.isBot && recipient.alive) {
    callbacks.onChatAlert?.(room, recipient.id, {
      messageId: msg.id,
      channel: 'DM',
      senderId: sender.id,
      senderName: sender.name,
      text: msg.text,
      round: msg.round,
    });
  }

  return { ok: true };
}

export function advanceHostSkipPhase(room: ServerRoom, callbacks: EngineCallbacks = {}): void {
  if (room.phase === 'INVESTIGATION') {
    transitionToVoting(room, callbacks);
  } else if (room.phase === 'VOTING') {
    resolveVoting(room, callbacks);
  } else if (room.phase === 'RESOLUTION') {
    transitionToNextInvestigation(room, callbacks);
  }
}

export function tickRoom(room: ServerRoom, callbacks: EngineCallbacks = {}): void {
  const now = callbacks.now?.() ?? Date.now();

  if (room.phase === 'LOBBY') return;

  if (room.phase === 'GAME_OVER') {
    if (
      room.gameOver?.winner === 'KIRA' &&
      room.phaseEndsAt !== null &&
      now >= room.phaseEndsAt
    ) {
      returnToLobby(room, callbacks);
    }
    return;
  }

  // 1) Irreversible 40s Death Note timer check
  if (room.pendingDeathNote && !room.pendingDeathNote.executed && now >= room.pendingDeathNote.executesAt) {
    resolvePendingDeathNote(room, callbacks);
    if ((room.phase as GamePhase) === 'GAME_OVER') return;
  }

  // 2) Phase timer transitions
  if (room.phaseEndsAt !== null && now >= room.phaseEndsAt) {
    if (room.phase === 'INVESTIGATION') {
      transitionToVoting(room, callbacks);
    } else if (room.phase === 'VOTING') {
      resolveVoting(room, callbacks);
    } else if (room.phase === 'RESOLUTION') {
      transitionToNextInvestigation(room, callbacks);
    }
    return;
  }

  // 3) Optional Task Force bots execute server-side actions smoothly
  if (now >= room.botNextActionAt) {
    runBotTick(room, now, callbacks);
    room.botNextActionAt = now + 4500;
  }
}

function runBotTick(room: ServerRoom, now: number, callbacks: EngineCallbacks): void {
  const randomInt = callbacks.randomInt ?? defaultRandomInt;
  const elapsedInPhase = now - room.phaseStartedAt;

  if (room.phase === 'INVESTIGATION' && elapsedInPhase > 3500) {
    for (const bot of room.players.values()) {
      if (!bot.isBot || !bot.alive) continue;

      // Note: Direct Challenge is Voting Phase only per Official Game Script.

      if (bot.role === 'LIGHT_YAGAMI' && !bot.deathNoteUsedThisRound && !room.pendingDeathNote && elapsedInPhase > 6000) {
        const target = pickBotDeathNoteTarget(room, bot, randomInt);
        if (target) {
          castDeathNote(room, bot.id, target.name, callbacks);
        }
      }

      if (bot.role === 'MISA_AMANE' && bot.shinigamiEyesRemaining > 0 && elapsedInPhase > 6500) {
        const misaChecksThisRound = bot.privateEvents.filter(
          (e) => e.round === room.round && e.kind === 'SHINIGAMI_EYES',
        ).length;
        if (misaChecksThisRound < 1 && randomInt(100) < 35) {
          const target = pickBotInvestigationTarget(room, bot, randomInt);
          if (target && !(bot.shinigamiEyesUsedTargetIds ?? []).includes(target.id)) {
            useShinigamiEyes(room, bot.id, target.id, callbacks);
          }
        }
      }

      // Average Mode L Bot: max 1 Suspicion check per round, paced naturally after 18s
      if (bot.role === 'L' && bot.suspicionRemaining > 0 && elapsedInPhase > 18000) {
        const lChecksThisRound = bot.privateEvents.filter(
          (e) => e.round === room.round && e.kind === 'SUSPICION',
        ).length;
        if (lChecksThisRound < 1 && randomInt(100) < 28) {
          const target = pickBotInvestigationTarget(room, bot, randomInt);
          if (target && !(bot.suspicionUsedTargetIds ?? []).includes(target.id)) {
            useSuspicion(room, bot.id, target.id, callbacks);
          }
        }
      }

      // Purposeful normal-IQ DM outreach: contact confirmed teammates first to share role/intel,
      // otherwise reach out to verify clues, gather info, or locate teammates.
      const mySentCount = room.dmMessages.filter((m) => m.senderId === bot.id && m.round === room.round).length;
      if (mySentCount < 1 && elapsedInPhase > 7000 && randomInt(100) < 22) {
        const kb = buildBotKnowledge(room, bot);
        const alreadyDmedThisRound = new Set(
          room.dmMessages.filter((m) => m.senderId === bot.id && m.round === room.round).map((m) => m.recipientId),
        );
        const uncontactedTeammates = kb.knownTeammateIds
          .filter((id) => !alreadyDmedThisRound.has(id))
          .map((id) => room.players.get(id))
          .filter((p): p is ServerPlayer => Boolean(p && p.alive && !p.eliminatedPublicly));

        let peer: ServerPlayer | null = null;
        if (uncontactedTeammates.length > 0) {
          peer = uncontactedTeammates[randomInt(uncontactedTeammates.length)];
        } else {
          const aliveHumans = room.playerOrder
            .map((id) => room.players.get(id))
            .filter((p): p is ServerPlayer => Boolean(p && p.alive && !p.eliminatedPublicly && p.id !== bot.id && !p.isBot));
          const pool =
            aliveHumans.length > 0
              ? aliveHumans
              : room.playerOrder
                  .map((id) => room.players.get(id))
                  .filter((p): p is ServerPlayer => Boolean(p && p.alive && !p.eliminatedPublicly && p.id !== bot.id));
          if (pool.length > 0) {
            peer = pool[randomInt(pool.length)];
          }
        }
        if (peer) {
          const text = generateBotDmMessage(room, bot, peer, randomInt);
          sendDirectMessage(room, bot.id, peer.id, text, callbacks);
        }
      }
    }
  }

  if (room.phase === 'VOTING' && elapsedInPhase > 2500) {
    let publicBotMessagesThisRound = room.publicMessages.filter(
      (m) => m.round === room.round && room.players.get(m.senderId)?.isBot,
    ).length;

    for (const bot of room.players.values()) {
      if (!bot.isBot || !bot.alive) continue;

      // L Bot in Voting: act immediately on relayed confirmed Kira intel; otherwise stay paced.
      if (bot.role === 'L' && bot.directChallengeRemaining > 0 && bot.directChallengesUsedThisRound.length === 0) {
        const usedIds = new Set(bot.directChallengeUsedTargetIds ?? []);
        const relayedKira = bot.botRelayedIntel.find((intel) => {
          if (intel.teamClaim !== 'KIRA' || intel.confidence !== 'CONFIRMED') return false;
          if (usedIds.has(intel.targetId)) return false;
          const p = room.players.get(intel.targetId);
          return Boolean(p && p.alive && !p.eliminatedPublicly && p.id !== bot.id);
        });
        if (relayedKira) {
          useDirectChallenge(room, bot.id, relayedKira.targetId, callbacks);
          if (room.phase !== 'VOTING') return;
        } else if (
          ((room.round >= 2 && elapsedInPhase > 10000) || elapsedInPhase > 45000) &&
          randomInt(100) < 32
        ) {
          const knownKira = [...bot.botKnownRoles.entries()].find(([pid, role]) => {
            if (usedIds.has(pid)) return false;
            const p = room.players.get(pid);
            return p && p.alive && ROLE_DEFINITIONS[role].team === 'KIRA';
          });
          if (knownKira) {
            useDirectChallenge(room, bot.id, knownKira[0], callbacks);
            if (room.phase !== 'VOTING') return;
          }
        }
      }

      // Share concise deduction in public chat only when bot has real intel (cap to 2 per round)
      if (publicBotMessagesThisRound < 2 && elapsedInPhase > 3500 && randomInt(100) < 28) {
        const pubText = generateBotPublicMessage(room, bot, randomInt);
        if (pubText) {
          const sent = sendPublicChat(room, bot.id, pubText, callbacks);
          if (sent.ok) publicBotMessagesThisRound += 1;
        }
      }

      // Cast smart clue-driven blind vote if not voted yet
      if (!room.votes.has(bot.id)) {
        const choice = pickBotVoteTarget(room, bot, randomInt);
        castVote(room, bot.id, choice, callbacks);
      }
    }
  }
}

/**
 * Strictly filtered server-authoritative state serializer.
 * Enforces every single role-visibility, hidden-death, blind-vote, and DM-isolation invariant.
 */
export function serializeRoomForPlayer(
  room: ServerRoom,
  viewerId: string,
  now: number = Date.now(),
): RoomViewState {
  const viewer = room.players.get(viewerId);
  if (!viewer) {
    throw new Error('Viewer not in room');
  }

  const isGameOver = room.phase === 'GAME_OVER';

  const players: PublicPlayerView[] = room.playerOrder.map((pid) => {
    const p = room.players.get(pid)!;
    // Publicly known death status:
    // Death Note victims stay `alive: true` for ALL OTHER players until next Voting Round!
    const publicAlive = isGameOver ? p.alive : !p.eliminatedPublicly;
    const revealedRole = isGameOver ? p.role : p.publiclyRevealedRole;
    const revealedTeam = isGameOver ? p.team : p.publiclyRevealedTeam;

    return {
      id: p.id,
      name: p.name,
      isHost: p.isHost,
      isBot: p.isBot,
      connected: p.connected,
      alive: publicAlive,
      eliminatedPublicly: isGameOver ? !p.alive : p.eliminatedPublicly,
      eliminatedRound: p.eliminatedPublicly || isGameOver ? p.eliminatedRound : null,
      eliminatedBy: p.eliminatedPublicly || isGameOver ? p.eliminatedBy : null,
      revealedRole,
      revealedTeam,
    };
  });

  // DM isolation: viewer ONLY receives DMs sent by them or addressed to them
  const dmThreads: Record<string, ChatMessage[]> = {};
  for (const msg of room.dmMessages) {
    if (msg.senderId === viewer.id && msg.recipientId) {
      if (!dmThreads[msg.recipientId]) dmThreads[msg.recipientId] = [];
      dmThreads[msg.recipientId].push(msg);
    } else if (msg.recipientId === viewer.id) {
      if (!dmThreads[msg.senderId]) dmThreads[msg.senderId] = [];
      dmThreads[msg.senderId].push(msg);
    }
  }

  // Only Light Yagami can see the active 40s Death Note countdown!
  const activeDeathNote =
    viewer.role === 'LIGHT_YAGAMI' &&
    room.pendingDeathNote &&
    !room.pendingDeathNote.executed
      ? {
          targetId: room.pendingDeathNote.targetId,
          targetName: room.pendingDeathNote.targetName,
          startedAt: room.pendingDeathNote.startedAt,
          executesAt: room.pendingDeathNote.executesAt,
          round: room.pendingDeathNote.round,
        }
      : null;

  // Blind voting: only reveal count of ballots cast during VOTING; tallies & voters stay hidden until VOTING ends
  const votesCastCount = room.phase === 'VOTING' ? room.votes.size : 0;
  const alivePublicCount = players.filter((p) => p.alive).length;

  return {
    id: room.id,
    code: room.code,
    matchId: room.matchId,
    settings: { ...room.settings },
    phase: room.phase,
    round: room.round,
    phaseStartedAt: room.phaseStartedAt,
    phaseEndsAt: room.phaseEndsAt,
    serverNow: now,
    players,
    self: {
      id: viewer.id,
      name: viewer.name,
      role: viewer.role,
      team: viewer.team,
      alive: viewer.alive,
      deathCause: viewer.eliminatedBy,
      diedAtRound: viewer.eliminatedRound,
      secretlyDead: !viewer.alive && !viewer.eliminatedPublicly,
      clues: viewer.clues,
      privateEvents: viewer.privateEvents,
      deathNoteUsedThisRound: viewer.deathNoteUsedThisRound,
      activeDeathNote,
      shinigamiEyesRemaining: viewer.shinigamiEyesRemaining,
      shinigamiEyesMax: viewer.role === 'MISA_AMANE' ? getModeConfig(room.playerOrder.length).misaShinigamiEyesUses : 0,
      shinigamiEyesUsedTargetIds: [...(viewer.shinigamiEyesUsedTargetIds ?? [])],
      suspicionRemaining: viewer.suspicionRemaining,
      suspicionMax: viewer.role === 'L' ? getModeConfig(room.playerOrder.length).lSuspicionUses : 0,
      suspicionUsedTargetIds: [...(viewer.suspicionUsedTargetIds ?? [])],
      directChallengeRemaining: viewer.directChallengeRemaining,
      directChallengeMax: viewer.role === 'L' ? getModeConfig(room.playerOrder.length).lChallengeUses : 0,
      directChallengeUsedTargetIds: [...(viewer.directChallengeUsedTargetIds ?? [])],
      directChallengesUsedThisRound: [...viewer.directChallengesUsedThisRound],
      myVote: room.phase === 'VOTING' ? room.votes.get(viewer.id) ?? null : null,
    },
    publicMessages: room.publicMessages,
    dmThreads,
    spectatorDmFeed: viewer.alive ? [] : room.dmMessages,
    announcements: room.announcements,
    lastVoteResult: room.phase === 'VOTING' ? null : room.lastVoteResult,
    votesCastCount,
    alivePublicCount,
    voicePeerIds: [...room.voicePeers].filter((id) => {
      const p = room.players.get(id);
      return Boolean(p && p.alive);
    }),
    voiceSpeakingIds: [...room.voiceSpeaking].filter((id) => {
      const p = room.players.get(id);
      return Boolean(p && p.alive && room.voicePeers.has(id));
    }),
    gameOver: room.gameOver,
  };
}
