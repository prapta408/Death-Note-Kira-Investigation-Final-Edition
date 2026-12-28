export type Team = 'KIRA' | 'L';

export type RoleId =
  | 'LIGHT_YAGAMI'
  | 'MISA_AMANE'
  | 'FAKE_KIRA'
  | 'L'
  | 'WATARI'
  | 'SOICHIRO_YAGAMI'
  | 'RAYE_PENBER'
  | 'NAOMI_MISORA'
  | 'TOUTA_MATSUDA'
  | 'LIND_L_TAILOR';

export type GamePhase =
  | 'LOBBY'
  | 'INVESTIGATION'
  | 'VOTING'
  | 'RESOLUTION'
  | 'GAME_OVER';

export type EliminationCause =
  | 'DEATH_NOTE'
  | 'VOTE'
  | 'DIRECT_CHALLENGE';

export interface RoleDefinition {
  id: RoleId;
  displayName: string;
  team: Team;
  shortTitle: string;
  summary: string;
  abilityName: string | null;
  abilityDescription: string | null;
}

export const ROLE_DEFINITIONS: Record<RoleId, RoleDefinition> = {
  LIGHT_YAGAMI: {
    id: 'LIGHT_YAGAMI',
    displayName: 'Light Yagami',
    team: 'KIRA',
    shortTitle: 'Kira Leader',
    summary: 'Holds the Death Note. Eliminate L before your identity is exposed.',
    abilityName: 'Death Note',
    abilityDescription:
      'Once per Investigation Round, write an alive player’s exact name. Triggers an irreversible 40-second countdown.',
  },
  MISA_AMANE: {
    id: 'MISA_AMANE',
    displayName: 'Misa Amane',
    team: 'KIRA',
    shortTitle: 'Second Kira',
    summary: 'Supports Light without the Death Note. Starts with no clues — rely on Shinigami Eyes and deduction.',
    abilityName: 'Shinigami Eyes',
    abilityDescription:
      'Inspect different alive players privately to reveal their exact character identity (3 uses in 9P/10P, 2 uses in 8P).',
  },
  FAKE_KIRA: {
    id: 'FAKE_KIRA',
    displayName: 'Fake Kira',
    team: 'KIRA',
    shortTitle: 'Kira Informant',
    summary: 'Misdirects the Task Force and protects Kira using three unlabeled identity leads.',
    abilityName: null,
    abilityDescription:
      'No special ability. In 9P/10P, receives 3 separate unlabeled identity leads covering Naomi Misora, Raye Penber, and Light Yagami.',
  },
  L: {
    id: 'L',
    displayName: 'L',
    team: 'L',
    shortTitle: 'Lead Detective',
    summary: 'Leads the investigation. Identify and eliminate Light Yagami and Misa Amane before they eliminate you.',
    abilityName: 'Suspicion & Direct Challenge',
    abilityDescription:
      'Suspicion checks different players (3 uses in 9P/10P, 2 uses in 6P–8P). Direct Challenge strikes different players during Voting (2 uses in 8P–10P, 1 use in 6P–7P).',
  },
  WATARI: {
    id: 'WATARI',
    displayName: 'Watari',
    team: 'L',
    shortTitle: 'Handler',
    summary: 'Intelligent Coordinator who protects L’s identity.',
    abilityName: null,
    abilityDescription: 'No special ability. In 9P/10P, starts knowing who L is.',
  },
  SOICHIRO_YAGAMI: {
    id: 'SOICHIRO_YAGAMI',
    displayName: 'Soichiro Yagami',
    team: 'L',
    shortTitle: 'Chief',
    summary: 'Task Force Chief working alongside Touta Matsuda.',
    abilityName: null,
    abilityDescription: 'No special ability. In 9P/10P, starts knowing who Touta Matsuda is.',
  },
  RAYE_PENBER: {
    id: 'RAYE_PENBER',
    displayName: 'Raye Penber',
    team: 'L',
    shortTitle: 'FBI Agent',
    summary: 'Tracks Misa Amane in 9P/10P; in 6P–8P, his death alerts Naomi Misora.',
    abilityName: null,
    abilityDescription:
      'No special ability. In 9P/10P, starts knowing who Misa Amane (2nd Kira) is. In 6P–8P, dying to the Death Note reveals Kira’s name to Naomi.',
  },
  NAOMI_MISORA: {
    id: 'NAOMI_MISORA',
    displayName: 'Naomi Misora',
    team: 'L',
    shortTitle: 'Former FBI',
    summary: 'In 9P/10P, starts knowing Light Yagami (Kira). In 6P–8P, discovers Kira if Raye Penber is killed.',
    abilityName: null,
    abilityDescription:
      'No special ability in 9P/10P (starts knowing Light Yagami). In 6P–8P modes only, receives "Player [Name] Is Kira." if Light kills Raye Penber.',
  },
  TOUTA_MATSUDA: {
    id: 'TOUTA_MATSUDA',
    displayName: 'Touta Matsuda',
    team: 'L',
    shortTitle: 'Detective',
    summary: 'Supportive Task Force detective loyal to Chief Soichiro Yagami.',
    abilityName: null,
    abilityDescription: 'No special ability. In 9P/10P, starts knowing who Soichiro Yagami (Chief) is.',
  },
  LIND_L_TAILOR: {
    id: 'LIND_L_TAILOR',
    displayName: 'Lind L. Tailor',
    team: 'L',
    shortTitle: 'Fake L',
    summary: 'Decoy L exclusive to 10-Player mode. Sets a lethal trap for Light Yagami.',
    abilityName: 'Special Notification',
    abilityDescription:
      'If Light Yagami selects Lind L. Tailor as a Death Note target, a private notification immediately reveals Light’s identity as Kira to real L.',
  },
};

export const DEATH_NOTE_COUNTDOWN_SECONDS = 40;
export const KIRA_VICTORY_AUTO_LOBBY_TIMEOUT_MS = 45_000;
export const KIRA_VICTORY_PEER_GRACE_MS = 5_000;
export const MIN_PLAYERS = 6;
export const MAX_PLAYERS = 10;

export interface PlayerModeConfig {
  playerCount: number;
  label: string;
  roster: RoleId[];
  cluesEnabled: boolean;
  lSuspicionUses: number;
  lChallengeUses: number;
  misaShinigamiEyesUses: number;
  hasLindLTailorTrap: boolean;
  hasNaomiRayeAlert: boolean;
}

export const MODE_CONFIGS: Record<number, PlayerModeConfig> = {
  6: {
    playerCount: 6,
    label: '6-Player Mode',
    roster: [
      'LIGHT_YAGAMI',
      'L',
      'SOICHIRO_YAGAMI',
      'TOUTA_MATSUDA',
      'NAOMI_MISORA',
      'RAYE_PENBER',
    ],
    cluesEnabled: false,
    lSuspicionUses: 2,
    lChallengeUses: 1,
    misaShinigamiEyesUses: 0,
    hasLindLTailorTrap: false,
    hasNaomiRayeAlert: true,
  },
  7: {
    playerCount: 7,
    label: '7-Player Mode',
    roster: [
      'LIGHT_YAGAMI',
      'L',
      'SOICHIRO_YAGAMI',
      'TOUTA_MATSUDA',
      'NAOMI_MISORA',
      'RAYE_PENBER',
      'WATARI',
    ],
    cluesEnabled: false,
    lSuspicionUses: 2,
    lChallengeUses: 1,
    misaShinigamiEyesUses: 0,
    hasLindLTailorTrap: false,
    hasNaomiRayeAlert: true,
  },
  8: {
    playerCount: 8,
    label: '8-Player Mode',
    roster: [
      'LIGHT_YAGAMI',
      'L',
      'SOICHIRO_YAGAMI',
      'TOUTA_MATSUDA',
      'NAOMI_MISORA',
      'RAYE_PENBER',
      'WATARI',
      'MISA_AMANE',
    ],
    cluesEnabled: false,
    lSuspicionUses: 2,
    lChallengeUses: 2,
    misaShinigamiEyesUses: 2,
    hasLindLTailorTrap: false,
    hasNaomiRayeAlert: true,
  },
  9: {
    playerCount: 9,
    label: '9-Player Mode',
    roster: [
      'LIGHT_YAGAMI',
      'L',
      'SOICHIRO_YAGAMI',
      'TOUTA_MATSUDA',
      'NAOMI_MISORA',
      'RAYE_PENBER',
      'WATARI',
      'MISA_AMANE',
      'FAKE_KIRA',
    ],
    cluesEnabled: true,
    lSuspicionUses: 3,
    lChallengeUses: 2,
    misaShinigamiEyesUses: 3,
    hasLindLTailorTrap: false,
    hasNaomiRayeAlert: false,
  },
  10: {
    playerCount: 10,
    label: '10-Player Mode',
    roster: [
      'LIGHT_YAGAMI',
      'L',
      'SOICHIRO_YAGAMI',
      'TOUTA_MATSUDA',
      'NAOMI_MISORA',
      'RAYE_PENBER',
      'WATARI',
      'MISA_AMANE',
      'FAKE_KIRA',
      'LIND_L_TAILOR',
    ],
    cluesEnabled: true,
    lSuspicionUses: 3,
    lChallengeUses: 2,
    misaShinigamiEyesUses: 3,
    hasLindLTailorTrap: true,
    hasNaomiRayeAlert: false,
  },
};

export function getModeConfig(playerCount: number): PlayerModeConfig {
  const clamped = Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, Math.round(playerCount)));
  return MODE_CONFIGS[clamped] ?? MODE_CONFIGS[10];
}

/**
 * Extracts and normalizes a 4-10 char alphanumeric room code from raw user input
 * (handles lowercase, spaces, hyphens, leading '#', or full '?join=CODE' invite URLs).
 */
export function extractRoomCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const queryMatch = trimmed.match(/[?&]join=([A-Za-z0-9]+)/i);
  if (queryMatch) {
    return queryMatch[1].toUpperCase().slice(0, 10);
  }
  return trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
}

export interface RoomSettings {
  name: string;
  maxPlayers: number;
  investigationSeconds: number;
  votingSeconds: number;
  hasPassword: boolean;
}

export interface RoomSummary {
  id: string;
  code: string;
  name: string;
  hostName: string;
  playerCount: number;
  maxPlayers: number;
  phase: GamePhase;
  hasPassword: boolean;
  investigationSeconds: number;
  votingSeconds: number;
  createdAt: number;
}

export interface PublicPlayerView {
  id: string;
  name: string;
  isHost: boolean;
  isBot: boolean;
  connected: boolean;
  /** Reflects PUBLICly known alive status. Hidden Death Note victims remain true until next Voting Round! */
  alive: boolean;
  eliminatedPublicly: boolean;
  eliminatedRound: number | null;
  eliminatedBy: EliminationCause | null;
  /** Strictly null unless publicly revealed (Direct Challenge on Kira, or Game Over). */
  revealedRole: RoleId | null;
  revealedTeam: Team | null;
}

export interface ClueItem {
  id: string;
  kind: 'CONFIRMED' | 'PAIR' | 'GROUP' | 'MYSTERY' | 'ALERT';
  title: string;
  description: string;
  playerIds: string[];
  playerNames: string[];
  /** Optional known role label for confirmed single clues */
  roleLabel?: string;
}

export interface PrivateEvent {
  id: string;
  timestamp: number;
  round: number;
  kind:
    | 'DEATH_NOTE_COMPLETE'
    | 'SHINIGAMI_EYES'
    | 'SUSPICION'
    | 'DIRECT_CHALLENGE'
    | 'TRAP_ALERT'
    | 'NAOMI_ALERT'
    | 'INFO';
  title: string;
  body: string;
  tone: 'crimson' | 'forensic' | 'brass' | 'neutral';
}

export interface RyukEliminationMeta {
  /** Real player name(s) of eliminated player(s) — never their role */
  victimNames: string[];
  /** Optional eliminated player IDs for exact client-side victim targeting */
  victimIds?: string[];
  /** Killer's role label (e.g. "Light Yagami (Kira)", "L", "Task Force Vote") — never their real name */
  killerRole: string;
  cause: EliminationCause;
  /** English line spoken in Ryuk's voice */
  voiceText: string;
}

export interface RyukAnnouncement {
  id: string;
  timestamp: number;
  round: number;
  phase: GamePhase;
  title: string;
  body: string;
  tone: 'crimson' | 'forensic' | 'brass' | 'neutral';
  elimination?: RyukEliminationMeta;
}

export interface ChatMessage {
  id: string;
  channel: 'PUBLIC' | 'DM';
  senderId: string;
  senderName: string;
  recipientId?: string;
  text: string;
  timestamp: number;
  round: number;
}

export interface VoteResultSummary {
  round: number;
  /** Only populated once voting ends — strictly omitted while voting is active! */
  tallies: Record<string, number>;
  skipCount: number;
  votesByVoter: Record<string, string>; // voterId -> targetId | 'SKIP'
  eliminatedPlayerId: string | null;
  eliminatedPlayerName: string | null;
  outcome: 'ELIMINATED' | 'TIE' | 'SKIPPED' | 'NO_VOTES';
}

export interface ActiveDeathNoteView {
  targetId: string;
  targetName: string;
  startedAt: number;
  executesAt: number;
  round: number;
}

export interface SelfPlayerState {
  id: string;
  name: string;
  role: RoleId | null;
  team: Team | null;
  alive: boolean;
  /** True immediately after 40s Death Note timer hits 0, even while publicly hidden */
  deathCause: EliminationCause | null;
  diedAtRound: number | null;
  secretlyDead: boolean;
  clues: ClueItem[];
  privateEvents: PrivateEvent[];
  // Ability states
  deathNoteUsedThisRound: boolean;
  activeDeathNote: ActiveDeathNoteView | null;
  shinigamiEyesRemaining: number;
  shinigamiEyesMax: number;
  shinigamiEyesUsedTargetIds: string[];
  suspicionRemaining: number;
  suspicionMax: number;
  suspicionUsedTargetIds: string[];
  directChallengeRemaining: number;
  directChallengeMax: number;
  directChallengeUsedTargetIds: string[];
  directChallengesUsedThisRound: string[];
  myVote: string | null; // playerId | 'SKIP' | null
}

export interface GameOverSummary {
  winner: Team;
  reason: string;
  endedAt: number;
  /** When Team Kira wins, server timestamp deadline to auto-transfer everyone back to the room lobby */
  autoReturnLobbyAt?: number | null;
  finalRoles: Array<{
    playerId: string;
    playerName: string;
    role: RoleId;
    team: Team;
    alive: boolean;
    eliminatedBy: EliminationCause | null;
  }>;
}

export interface RoomViewState {
  id: string;
  code: string;
  /** Unique identifier generated fresh for every match start / rematch */
  matchId: string;
  settings: RoomSettings;
  phase: GamePhase;
  round: number;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  serverNow: number;
  players: PublicPlayerView[];
  self: SelfPlayerState;
  publicMessages: ChatMessage[];
  /** DM threads keyed by peer playerId — strictly only messages involving `self.id` */
  dmThreads: Record<string, ChatMessage[]>;
  /** Full room DM feed strictly populated ONLY for eliminated spectators (empty for alive players) */
  spectatorDmFeed: ChatMessage[];
  announcements: RyukAnnouncement[];
  lastVoteResult: VoteResultSummary | null;
  /** Only count of ballots cast (never who or for whom) during active Voting Round */
  votesCastCount: number;
  alivePublicCount: number;
  /** Alive players currently connected to in-game voice chat */
  voicePeerIds: string[];
  voiceSpeakingIds: string[];
  gameOver: GameOverSummary | null;
}

export interface VoiceSignalPayload {
  sdp?: { type: string; sdp?: string };
  candidate?: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null };
}

export type ClientMessage =
  | { type: 'PING' }
  | { type: 'ROOM_SYNC' }
  | { type: 'CHAT_PUBLIC'; text: string }
  | { type: 'CHAT_DM'; targetId: string; text: string }
  | { type: 'CAST_VOTE'; targetId: string } // playerId or 'SKIP'
  | { type: 'ABILITY_DEATH_NOTE'; targetName: string }
  | { type: 'ABILITY_SHINIGAMI_EYES'; targetId: string }
  | { type: 'ABILITY_SUSPICION'; targetId: string }
  | { type: 'ABILITY_DIRECT_CHALLENGE'; targetId: string }
  | { type: 'VOICE_JOIN' }
  | { type: 'VOICE_LEAVE' }
  | { type: 'VOICE_SPEAKING'; speaking: boolean }
  | { type: 'VOICE_SIGNAL'; targetId: string; signal: VoiceSignalPayload }
  | { type: 'HOST_START_GAME' }
  | { type: 'HOST_FILL_BOTS' }
  | { type: 'HOST_REMOVE_BOT'; botId: string }
  | { type: 'HOST_KICK_PLAYER'; targetId: string }
  | { type: 'HOST_SKIP_PHASE' }
  | { type: 'HOST_RETURN_LOBBY' }
  | { type: 'KIRA_VICTORY_EDIT_DONE'; matchId: string };

export type ServerMessage =
  | { type: 'PONG'; serverNow: number }
  | { type: 'STATE'; state: RoomViewState }
  | {
      type: 'CHAT_ALERT';
      messageId: string;
      channel: 'PUBLIC' | 'DM';
      senderId: string;
      senderName: string;
      text: string;
      round: number;
    }
  | {
      type: 'RYUK_ANNOUNCEMENT';
      announcement: RyukAnnouncement;
    }
  | { type: 'VOICE_SIGNAL'; fromId: string; signal: VoiceSignalPayload }
  | { type: 'VOICE_PEER_LEFT'; peerId: string }
  | { type: 'TOAST'; tone: 'crimson' | 'forensic' | 'brass' | 'neutral'; title: string; body: string }
  | { type: 'ERROR'; message: string };

/** Checks whether the given player nickname matches the exclusive Ryuk Console owner. */
export function isAuthorizedConsoleOwner(name: string | null | undefined): boolean {
  return typeof name === 'string' && name.trim().toUpperCase() === 'PRAPTA';
}

export interface HealthRegionInfo {
  ok: boolean;
  serverNow: number;
  regionCode: string;
  regionLabel: string;
  country: string;
  city: string;
}

export interface PresencePlayerView {
  name: string;
  online: boolean;
  inRoomCode: string | null;
  status: 'MENU' | 'LOBBY' | 'IN_GAME' | 'OFFLINE';
  lastSeenAt: number;
}

export interface RoomInvitePayload {
  id: string;
  roomCode: string;
  roomName: string;
  fromName: string;
  hasPassword: boolean;
  createdAt: number;
}

export interface MenuDirectMessage {
  id: string;
  fromName: string;
  toName: string;
  text: string;
  createdAt: number;
  read: boolean;
}

export interface MenuDmThreadSummary {
  peerName: string;
  peerIsOwner: boolean;
  lastMessage: MenuDirectMessage | null;
  unreadCount: number;
}
