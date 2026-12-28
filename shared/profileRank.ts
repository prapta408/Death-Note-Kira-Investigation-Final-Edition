import type { RoleId } from './protocol.ts';

export interface RankInfo {
  tierIndex: number;
  name: string;
  /** Stars filled inside the current tier (0..5; at Mythic tier can exceed 5) */
  stars: number;
  /** Total cumulative stars earned */
  totalStars: number;
  /** Max stars shown before next rank up */
  starsPerTier: number;
  /** True when player reached the highest custom rank */
  isTopTier: boolean;
  /** Accent hex color for badge framing */
  accentHex: string;
}

export interface LevelInfo {
  level: number;
  xp: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  progressPct: number;
}

export type AvatarId = 'UNKNOWN' | 'RYUK' | RoleId;

export interface AvatarUnlockDef {
  id: AvatarId;
  roleId: RoleId | null;
  characterName: string;
  title: string;
  winsRequired: number;
  /** Optional minimum IQ required (used for rare L Lawliet avatar: 130+ IQ). */
  minIq?: number;
  /** Exclusive avatar reserved for verified owner account (PRAPTA). */
  ownerOnly?: boolean;
}

export interface AvatarUnlockView extends AvatarUnlockDef {
  unlocked: boolean;
  selected: boolean;
}

export interface IqAvatarInfo {
  roleId: RoleId | null;
  characterName: string;
  title: string;
  minIq: number;
}

export interface MatchOutcomeSummary {
  matchId: string;
  playerName: string;
  won: boolean;
  rolePlayed: string;
  survived: boolean;
  starsBefore: number;
  starsAfter: number;
  rankBefore: RankInfo;
  rankAfter: RankInfo;
  tieredUp: boolean;
  tieredDown: boolean;
  iqBefore: number;
  iqAfter: number;
  iqDelta: number;
  levelBefore: LevelInfo;
  levelAfter: LevelInfo;
  xpGained: number;
  leveledUp: boolean;
  unlockedAvatar: AvatarUnlockDef | null;
  winsTotal: number;
  gamesPlayed: number;
  timestamp: number;
}

export const STARS_PER_TIER = 5;
/** Lowest normal human IQ baseline for all new players (normal human range is 85–115). */
export const DEFAULT_IQ = 85;
export const MIN_IQ = 60;
export const MAX_IQ = 260;

/** Maxed owner account (PRAPTA) defaults */
export const OWNER_DEFAULT_IQ = 240;
export const OWNER_MAX_STARS = 140; // Supreme L (Tier 9) ★100
export const OWNER_MAX_XP = 9999999; // Max Level 200
export const OWNER_DEFAULT_WINS = 100;

export const CUSTOM_RANKS: ReadonlyArray<{ name: string; accentHex: string }> = [
  { name: 'Rookie Scribe', accentHex: '#94A3B8' },
  { name: 'Street Informant', accentHex: '#60A5FA' },
  { name: 'Task Force Agent', accentHex: '#34D399' },
  { name: 'FBI Profiler', accentHex: '#2DD4BF' },
  { name: 'Shadow Strategist', accentHex: '#A78BFA' },
  { name: 'Shinigami Disciple', accentHex: '#F472B6' },
  { name: 'Kira Hunter', accentHex: '#F59E0B' },
  { name: 'God of the New World', accentHex: '#E0313E' },
  { name: 'Supreme L', accentHex: '#F6DFAC' },
];

/** Default avatar is Blank Unknown; character avatars unlock progressively every 5 wins. L Lawliet is rare (25W + 130+ IQ). Ryuk is exclusive to PRAPTA. */
export const AVATAR_UNLOCK_TIERS: ReadonlyArray<AvatarUnlockDef> = [
  { id: 'UNKNOWN', roleId: null, characterName: 'Unknown', title: 'Unranked Silhouette', winsRequired: 0 },
  { id: 'RYUK', roleId: null, characterName: 'Ryuk', title: 'Owner · Shinigami God', winsRequired: 0, ownerOnly: true },
  { id: 'TOUTA_MATSUDA', roleId: 'TOUTA_MATSUDA', characterName: 'Touta Matsuda', title: 'Rookie Detective', winsRequired: 5 },
  { id: 'LIND_L_TAILOR', roleId: 'LIND_L_TAILOR', characterName: 'Lind L. Tailor', title: 'Broadcast Bait', winsRequired: 10 },
  { id: 'RAYE_PENBER', roleId: 'RAYE_PENBER', characterName: 'Raye Penber', title: 'Field Agent', winsRequired: 15 },
  { id: 'SOICHIRO_YAGAMI', roleId: 'SOICHIRO_YAGAMI', characterName: 'Soichiro Yagami', title: 'Iron Chief', winsRequired: 20 },
  { id: 'NAOMI_MISORA', roleId: 'NAOMI_MISORA', characterName: 'Naomi Misora', title: 'Sharp Profiler', winsRequired: 25 },
  { id: 'FAKE_KIRA', roleId: 'FAKE_KIRA', characterName: 'Fake Kira', title: 'Shadow Decoy', winsRequired: 30 },
  { id: 'MISA_AMANE', roleId: 'MISA_AMANE', characterName: 'Misa Amane', title: 'Crimson Eye', winsRequired: 35 },
  { id: 'WATARI', roleId: 'WATARI', characterName: 'Watari', title: 'Grand Strategist', winsRequired: 40 },
  { id: 'LIGHT_YAGAMI', roleId: 'LIGHT_YAGAMI', characterName: 'Light Yagami', title: 'Mastermind', winsRequired: 45 },
  { id: 'L', roleId: 'L', characterName: 'L Lawliet', title: 'Rare · Supreme Detective', winsRequired: 25, minIq: 130 },
];

export const IQ_AVATAR_TIERS: ReadonlyArray<IqAvatarInfo> = [
  { roleId: 'L', characterName: 'L Lawliet', title: 'Supreme Detective', minIq: 180 },
  { roleId: 'LIGHT_YAGAMI', characterName: 'Light Yagami', title: 'Mastermind', minIq: 165 },
  { roleId: 'WATARI', characterName: 'Watari', title: 'Grand Strategist', minIq: 150 },
  { roleId: 'NAOMI_MISORA', characterName: 'Naomi Misora', title: 'Sharp Profiler', minIq: 135 },
  { roleId: 'SOICHIRO_YAGAMI', characterName: 'Soichiro Yagami', title: 'Iron Chief', minIq: 120 },
  { roleId: 'RAYE_PENBER', characterName: 'Raye Penber', title: 'Field Agent', minIq: 108 },
  { roleId: 'MISA_AMANE', characterName: 'Misa Amane', title: 'Crimson Eye', minIq: 96 },
  { roleId: 'FAKE_KIRA', characterName: 'Fake Kira', title: 'Shadow Decoy', minIq: 84 },
  { roleId: 'LIND_L_TAILOR', characterName: 'Lind L. Tailor', title: 'Broadcast Bait', minIq: 72 },
  { roleId: 'TOUTA_MATSUDA', characterName: 'Touta Matsuda', title: 'Rookie Detective', minIq: 0 },
];

export function xpRequiredForLevel(level: number): number {
  const lv = Math.max(1, Math.floor(level));
  // Fast early progression for levels 1..10, progressively steeper afterward
  if (lv <= 10) {
    return 80 + (lv - 1) * 20;
  }
  return 260 + (lv - 10) * 65;
}

export function computeLevelFromXp(rawXp: number): LevelInfo {
  const xp = Math.max(0, Math.floor(Number.isFinite(rawXp) ? rawXp : 0));
  let level = 1;
  let remaining = xp;
  while (level < 200) {
    const req = xpRequiredForLevel(level);
    if (remaining < req) {
      return {
        level,
        xp,
        xpIntoLevel: remaining,
        xpForNextLevel: req,
        progressPct: Math.min(100, Math.round((remaining / req) * 100)),
      };
    }
    remaining -= req;
    level += 1;
  }
  return { level: 200, xp, xpIntoLevel: 0, xpForNextLevel: 1, progressPct: 100 };
}

/**
 * Balanced Chess-style IQ growth:
 * - Early levels (1–5): slightly faster (+2 IQ win / -1 loss)
 * - Mid & higher levels (6+): steady (+1 IQ win / -1 loss; softens losses slightly below 100)
 * Reaching 130+ IQ from 100 takes ~25 straight wins (typically 30+ real matches).
 */
export function computeChessIqDelta(currentLevel: number, currentIq: number, won: boolean): number {
  const lv = Math.max(1, Math.floor(currentLevel));
  if (won) {
    if (lv <= 5 && currentIq < 115) return 2;
    return 1;
  }
  // Protect players from dropping below the lowest normal human IQ baseline (85)
  if (currentIq <= DEFAULT_IQ) return 0;
  return -1;
}

export function computeXpGain(currentLevel: number, won: boolean, survived = false): number {
  const lv = Math.max(1, Math.floor(currentLevel));
  const earlyBonus = lv <= 10 ? 25 : 0;
  const base = won ? 95 : 42;
  const survivalBonus = survived ? 15 : 0;
  return base + earlyBonus + survivalBonus;
}

export function computeRankFromStars(rawStars: number): RankInfo {
  const totalStars = Math.max(0, Math.floor(Number.isFinite(rawStars) ? rawStars : 0));
  const maxTierIndex = CUSTOM_RANKS.length - 1;
  const rawTier = Math.floor(totalStars / STARS_PER_TIER);
  const tierIndex = Math.min(maxTierIndex, rawTier);
  const tier = CUSTOM_RANKS[tierIndex];
  const isTopTier = tierIndex === maxTierIndex;
  const stars = isTopTier
    ? totalStars - maxTierIndex * STARS_PER_TIER
    : totalStars % STARS_PER_TIER;

  return {
    tierIndex,
    name: tier.name,
    stars,
    totalStars,
    starsPerTier: STARS_PER_TIER,
    isTopTier,
    accentHex: tier.accentHex,
  };
}

export function isAvatarUnlocked(
  def: AvatarUnlockDef,
  wins: number,
  iq: number,
  isOwner = false,
): boolean {
  if (isOwner) return true;
  if (def.ownerOnly) return false;
  const safeWins = Math.max(0, Math.floor(Number.isFinite(wins) ? wins : 0));
  const safeIq = Math.max(MIN_IQ, Math.round(Number.isFinite(iq) ? iq : DEFAULT_IQ));
  return safeWins >= def.winsRequired && safeIq >= (def.minIq ?? 0);
}

export function getUnlockedAvatars(wins: number, iq = DEFAULT_IQ, isOwner = false): AvatarUnlockDef[] {
  return AVATAR_UNLOCK_TIERS.filter((a) => isAvatarUnlocked(a, wins, iq, isOwner));
}

export function getAvatarDef(avatarId: AvatarId): AvatarUnlockDef {
  return AVATAR_UNLOCK_TIERS.find((a) => a.id === avatarId) ?? AVATAR_UNLOCK_TIERS[0];
}

export function getNextAvatarUnlock(wins: number, iq = DEFAULT_IQ, isOwner = false): AvatarUnlockDef | null {
  return AVATAR_UNLOCK_TIERS.find((a) => !isAvatarUnlocked(a, wins, iq, isOwner)) ?? null;
}

export function getIqAvatarForScore(rawIq: number): IqAvatarInfo {
  const iq = Math.max(MIN_IQ, Math.min(MAX_IQ, Math.round(Number.isFinite(rawIq) ? rawIq : DEFAULT_IQ)));
  for (const tier of IQ_AVATAR_TIERS) {
    if (iq >= tier.minIq) return tier;
  }
  return IQ_AVATAR_TIERS[IQ_AVATAR_TIERS.length - 1];
}

export interface PlayerProfileView {
  profileId: string;
  name: string;
  isVerified?: boolean;
  isOwner?: boolean;
  iq: number;
  level: LevelInfo;
  /** Currently equipped avatar ('UNKNOWN' blank silhouette by default until unlocked at 5 wins) */
  avatarId: AvatarId;
  /** Optional user-uploaded gallery image data URL (overrides character portrait when set) */
  customAvatarUrl: string | null;
  avatar: AvatarUnlockDef;
  avatarUnlocks: AvatarUnlockView[];
  nextAvatarUnlock: AvatarUnlockDef | null;
  iqTierTitle: string;
  rank: RankInfo;
  gamesPlayed: number;
  wins: number;
  losses: number;
  winRate: number;
  visitorsCount: number;
  likesCount: number;
  likedByMe: boolean;
  friendsCount: number;
  friendStatus: 'SELF' | 'NONE' | 'FRIEND' | 'PENDING_OUT' | 'PENDING_IN';
  lastMatch: MatchOutcomeSummary | null;
  matchHistory: MatchOutcomeSummary[];
  createdAt: number;
  lastSeenAt: number;
}

export interface FriendsSummaryView {
  friends: Array<{ name: string; profileId: string; iq: number; rank: RankInfo; isOwner?: boolean }>;
  incoming: Array<{ name: string; profileId: string; iq: number; rank: RankInfo; isOwner?: boolean }>;
  outgoing: Array<{ name: string; profileId: string }>;
}
