import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isAuthorizedConsoleOwner } from '../shared/protocol.ts';
import {
  AVATAR_UNLOCK_TIERS,
  DEFAULT_IQ,
  MAX_IQ,
  MIN_IQ,
  OWNER_DEFAULT_IQ,
  OWNER_DEFAULT_WINS,
  OWNER_MAX_STARS,
  OWNER_MAX_XP,
  computeChessIqDelta,
  computeLevelFromXp,
  computeRankFromStars,
  computeXpGain,
  getAvatarDef,
  getIqAvatarForScore,
  getNextAvatarUnlock,
  isAvatarUnlocked,
  type AvatarId,
  type FriendsSummaryView,
  type MatchOutcomeSummary,
  type PlayerProfileView,
} from '../shared/profileRank.ts';

interface StoredProfile {
  profileId: string;
  name: string;
  verified?: boolean;
  iq: number;
  xp: number;
  stars: number;
  selectedAvatarId: AvatarId;
  customAvatarUrl: string | null;
  gamesPlayed: number;
  wins: number;
  losses: number;
  visitors: string[]; // lowercase viewer names
  likes: string[]; // lowercase viewer names
  friends: string[]; // lowercase friend names
  incomingRequests: string[]; // lowercase requester names
  outgoingRequests: string[]; // lowercase target names
  lastMatch: MatchOutcomeSummary | null;
  matchHistory: MatchOutcomeSummary[];
  createdAt: number;
  lastSeenAt: number;
}

const CUSTOM_AVATAR_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_CUSTOM_AVATAR_BYTES = 260_000;

function sanitizeName(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24);
}

function makeProfileId(nameLower: string): string {
  const hash = crypto.createHash('sha256').update(`dn-profile:${nameLower}`).digest('hex').slice(0, 6).toUpperCase();
  return `DN-${hash}`;
}

export interface MatchOutcomeInput {
  matchId?: string;
  name: string;
  won: boolean;
  rolePlayed?: string;
  survived?: boolean;
}

export class ProfileService {
  private readonly filePath: string | null;
  private profiles = new Map<string, StoredProfile>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options?: { persistPath?: string | null }) {
    this.filePath =
      options && 'persistPath' in options
        ? (options.persistPath ?? null)
        : path.resolve(process.cwd(), '.data', 'profiles.json');
    this.load();
    // Always ensure the verified owner account (PRAPTA) is pre-seeded with Ryuk avatar & max stats
    const owner = this.ensureProfile('PRAPTA');
    for (const profile of this.profiles.values()) {
      this.ensureOwnerFriendship(profile, owner);
    }
    this.saveNow();
  }

  private ensureOwnerFriendship(profile: StoredProfile, ownerArg?: StoredProfile): boolean {
    const ownerLower = 'prapta';
    const profileLower = profile.name.toLowerCase();
    if (profileLower === ownerLower) return false;
    const owner = ownerArg ?? this.profiles.get(ownerLower);
    if (!owner) return false;

    let changed = false;
    if (!profile.friends.includes(ownerLower)) {
      profile.friends.unshift(ownerLower);
      changed = true;
    }
    if (profile.incomingRequests.includes(ownerLower)) {
      profile.incomingRequests = profile.incomingRequests.filter((x) => x !== ownerLower);
      changed = true;
    }
    if (profile.outgoingRequests.includes(ownerLower)) {
      profile.outgoingRequests = profile.outgoingRequests.filter((x) => x !== ownerLower);
      changed = true;
    }
    if (!owner.friends.includes(profileLower)) {
      owner.friends.push(profileLower);
      changed = true;
    }
    if (owner.incomingRequests.includes(profileLower)) {
      owner.incomingRequests = owner.incomingRequests.filter((x) => x !== profileLower);
      changed = true;
    }
    if (owner.outgoingRequests.includes(profileLower)) {
      owner.outgoingRequests = owner.outgoingRequests.filter((x) => x !== profileLower);
      changed = true;
    }
    return changed;
  }

  private applyOwnerPerks(profile: StoredProfile): boolean {
    if (!isAuthorizedConsoleOwner(profile.name)) return false;
    let changed = false;
    if (!profile.verified) {
      profile.verified = true;
      changed = true;
    }
    if (profile.iq < OWNER_DEFAULT_IQ) {
      profile.iq = OWNER_DEFAULT_IQ;
      changed = true;
    }
    if (profile.xp < OWNER_MAX_XP) {
      profile.xp = OWNER_MAX_XP;
      changed = true;
    }
    if (profile.stars < OWNER_MAX_STARS) {
      profile.stars = OWNER_MAX_STARS;
      changed = true;
    }
    if (profile.wins < OWNER_DEFAULT_WINS) {
      profile.wins = OWNER_DEFAULT_WINS;
      changed = true;
    }
    if (profile.gamesPlayed < profile.wins) {
      profile.gamesPlayed = profile.wins;
      changed = true;
    }
    if (profile.selectedAvatarId === 'UNKNOWN') {
      profile.selectedAvatarId = 'RYUK';
      changed = true;
    }
    return changed;
  }

  private load(): void {
    if (!this.filePath) return;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown;
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const p = item as Partial<StoredProfile>;
        if (typeof p.name !== 'string' || !p.name.trim()) continue;
        const name = sanitizeName(p.name);
        const lower = name.toLowerCase();
        const isOwner = isAuthorizedConsoleOwner(name);
        const wins = typeof p.wins === 'number' ? Math.max(0, Math.floor(p.wins)) : 0;
        const iq = typeof p.iq === 'number' && Number.isFinite(p.iq) ? Math.max(MIN_IQ, Math.min(MAX_IQ, Math.round(p.iq))) : DEFAULT_IQ;
        const rawAvatar = typeof p.selectedAvatarId === 'string' ? (p.selectedAvatarId as AvatarId) : 'UNKNOWN';
        const avatarDef = getAvatarDef(rawAvatar);
        const safeAvatarId: AvatarId = isAvatarUnlocked(avatarDef, wins, iq, isOwner) ? avatarDef.id : 'UNKNOWN';
        const history = Array.isArray(p.matchHistory)
          ? (p.matchHistory.filter((x) => x && typeof x === 'object') as MatchOutcomeSummary[]).slice(0, 20)
          : [];
        const loaded: StoredProfile = {
          profileId: typeof p.profileId === 'string' && p.profileId ? p.profileId : makeProfileId(lower),
          name,
          verified: isOwner || Boolean(p.verified),
          iq,
          xp: typeof p.xp === 'number' && Number.isFinite(p.xp) ? Math.max(0, Math.floor(p.xp)) : 0,
          stars: typeof p.stars === 'number' && Number.isFinite(p.stars) ? Math.max(0, Math.floor(p.stars)) : 0,
          selectedAvatarId: safeAvatarId,
          customAvatarUrl:
            typeof p.customAvatarUrl === 'string' &&
            p.customAvatarUrl.length <= MAX_CUSTOM_AVATAR_BYTES &&
            CUSTOM_AVATAR_RE.test(p.customAvatarUrl)
              ? p.customAvatarUrl
              : null,
          gamesPlayed: typeof p.gamesPlayed === 'number' ? Math.max(0, Math.floor(p.gamesPlayed)) : 0,
          wins,
          losses: typeof p.losses === 'number' ? Math.max(0, Math.floor(p.losses)) : 0,
          visitors: Array.isArray(p.visitors) ? p.visitors.filter((v): v is string => typeof v === 'string') : [],
          likes: Array.isArray(p.likes) ? p.likes.filter((v): v is string => typeof v === 'string') : [],
          friends: Array.isArray(p.friends) ? p.friends.filter((v): v is string => typeof v === 'string') : [],
          incomingRequests: Array.isArray(p.incomingRequests) ? p.incomingRequests.filter((v): v is string => typeof v === 'string') : [],
          outgoingRequests: Array.isArray(p.outgoingRequests) ? p.outgoingRequests.filter((v): v is string => typeof v === 'string') : [],
          lastMatch: p.lastMatch && typeof p.lastMatch === 'object' ? (p.lastMatch as MatchOutcomeSummary) : null,
          matchHistory: history,
          createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
          lastSeenAt: typeof p.lastSeenAt === 'number' ? p.lastSeenAt : Date.now(),
        };
        if (isOwner) this.applyOwnerPerks(loaded);
        this.profiles.set(lower, loaded);
      }
    } catch {
      this.profiles = new Map();
    }
  }

  private scheduleSave(): void {
    if (!this.filePath || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 300);
    if (typeof this.saveTimer.unref === 'function') {
      this.saveTimer.unref();
    }
  }

  public saveNow(): void {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Array.from(this.profiles.values())), 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // ignore non-fatal persistence errors
    }
  }

  public ensureProfile(nameRaw: string): StoredProfile {
    const clean = sanitizeName(nameRaw);
    const lower = clean.toLowerCase();
    const existing = this.profiles.get(lower);
    if (existing) {
      existing.name = clean;
      existing.lastSeenAt = Date.now();
      const ownerPerkChanged = this.applyOwnerPerks(existing);
      const friendChanged = this.ensureOwnerFriendship(existing);
      if (ownerPerkChanged || friendChanged) {
        this.scheduleSave();
      }
      return existing;
    }
    const isOwner = isAuthorizedConsoleOwner(clean);
    const created: StoredProfile = {
      profileId: makeProfileId(lower),
      name: clean,
      verified: isOwner,
      iq: isOwner ? OWNER_DEFAULT_IQ : DEFAULT_IQ,
      xp: isOwner ? OWNER_MAX_XP : 0,
      stars: isOwner ? OWNER_MAX_STARS : 0,
      selectedAvatarId: isOwner ? 'RYUK' : 'UNKNOWN',
      customAvatarUrl: null,
      gamesPlayed: isOwner ? OWNER_DEFAULT_WINS : 0,
      wins: isOwner ? OWNER_DEFAULT_WINS : 0,
      losses: 0,
      visitors: [],
      likes: [],
      friends: [],
      incomingRequests: [],
      outgoingRequests: [],
      lastMatch: null,
      matchHistory: [],
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
    };
    this.profiles.set(lower, created);
    this.ensureOwnerFriendship(created);
    this.scheduleSave();
    return created;
  }

  private toView(profile: StoredProfile, viewerLower: string): PlayerProfileView {
    const isOwner = isAuthorizedConsoleOwner(profile.name);
    const friendStatus: PlayerProfileView['friendStatus'] =
      viewerLower && viewerLower === profile.name.toLowerCase()
        ? 'SELF'
        : profile.friends.includes(viewerLower)
          ? 'FRIEND'
          : profile.incomingRequests.includes(viewerLower)
            ? 'PENDING_OUT'
            : profile.outgoingRequests.includes(viewerLower)
              ? 'PENDING_IN'
              : 'NONE';

    const avatarDef = getAvatarDef(profile.selectedAvatarId);
    const safeAvatar = isAvatarUnlocked(avatarDef, profile.wins, profile.iq, isOwner)
      ? avatarDef
      : AVATAR_UNLOCK_TIERS[0];

    return {
      profileId: profile.profileId,
      name: profile.name,
      isVerified: isOwner || Boolean(profile.verified),
      isOwner,
      iq: profile.iq,
      level: computeLevelFromXp(profile.xp),
      avatarId: safeAvatar.id,
      customAvatarUrl: profile.customAvatarUrl,
      avatar: safeAvatar,
      avatarUnlocks: AVATAR_UNLOCK_TIERS.map((a) => ({
        ...a,
        unlocked: isAvatarUnlocked(a, profile.wins, profile.iq, isOwner),
        selected: safeAvatar.id === a.id,
      })),
      nextAvatarUnlock: getNextAvatarUnlock(profile.wins, profile.iq, isOwner),
      iqTierTitle: getIqAvatarForScore(profile.iq).title,
      rank: computeRankFromStars(profile.stars),
      gamesPlayed: profile.gamesPlayed,
      wins: profile.wins,
      losses: profile.losses,
      winRate: profile.gamesPlayed > 0 ? Math.round((profile.wins / profile.gamesPlayed) * 100) : 0,
      visitorsCount: profile.visitors.length,
      likesCount: profile.likes.length,
      likedByMe: Boolean(viewerLower && profile.likes.includes(viewerLower)),
      friendsCount: profile.friends.length,
      friendStatus,
      lastMatch: profile.lastMatch,
      matchHistory: profile.matchHistory,
      createdAt: profile.createdAt,
      lastSeenAt: profile.lastSeenAt,
    };
  }

  public getProfile(targetNameRaw: string, viewerNameRaw?: string | null): PlayerProfileView | null {
    const targetName = sanitizeName(targetNameRaw);
    if (!targetName) return null;
    const profile = this.ensureProfile(targetName);
    const viewerClean = viewerNameRaw ? sanitizeName(viewerNameRaw) : '';
    const viewerLower = viewerClean.toLowerCase();

    if (viewerLower && viewerLower !== profile.name.toLowerCase()) {
      if (!profile.visitors.includes(viewerLower)) {
        profile.visitors.push(viewerLower);
        this.scheduleSave();
      }
    }

    return this.toView(profile, viewerLower);
  }

  public selectAvatar(
    playerNameRaw: string,
    avatarIdRaw: string,
  ): { ok: boolean; profile?: PlayerProfileView; error?: string } {
    const clean = sanitizeName(playerNameRaw);
    if (!clean) return { ok: false, error: 'Invalid player name.' };
    const profile = this.ensureProfile(clean);
    const found = AVATAR_UNLOCK_TIERS.find((a) => a.id === avatarIdRaw);
    if (!found) {
      return { ok: false, error: 'Unknown avatar.' };
    }
    const isOwner = isAuthorizedConsoleOwner(profile.name);
    if (!isAvatarUnlocked(found, profile.wins, profile.iq, isOwner)) {
      const req = found.ownerOnly
        ? 'verified owner access'
        : found.minIq
          ? `${found.winsRequired}+ wins & ${found.minIq}+ IQ`
          : `${found.winsRequired} wins`;
      return { ok: false, error: `Requires ${req} to unlock ${found.characterName}.` };
    }
    profile.selectedAvatarId = found.id;
    profile.customAvatarUrl = null;
    this.scheduleSave();
    return { ok: true, profile: this.toView(profile, clean.toLowerCase()) };
  }

  public setCustomAvatar(
    playerNameRaw: string,
    dataUrlRaw: string,
  ): { ok: boolean; profile?: PlayerProfileView; error?: string } {
    const clean = sanitizeName(playerNameRaw);
    if (!clean) return { ok: false, error: 'Invalid player name.' };
    const url = typeof dataUrlRaw === 'string' ? dataUrlRaw.trim() : '';
    if (!CUSTOM_AVATAR_RE.test(url)) {
      return { ok: false, error: 'Only PNG, JPG, or WebP images are supported.' };
    }
    if (url.length > MAX_CUSTOM_AVATAR_BYTES) {
      return { ok: false, error: 'Image is too large. Please pick a smaller photo.' };
    }
    const profile = this.ensureProfile(clean);
    profile.customAvatarUrl = url;
    this.scheduleSave();
    return { ok: true, profile: this.toView(profile, clean.toLowerCase()) };
  }

  public unequipOrClearAvatar(playerNameRaw: string): { ok: boolean; profile?: PlayerProfileView } {
    const clean = sanitizeName(playerNameRaw);
    if (!clean) return { ok: false };
    const profile = this.ensureProfile(clean);
    profile.selectedAvatarId = 'UNKNOWN';
    profile.customAvatarUrl = null;
    this.scheduleSave();
    return { ok: true, profile: this.toView(profile, clean.toLowerCase()) };
  }

  public adminEditPlayer(
    playerNameRaw: string,
    patch: { iq?: number; stars?: number; wins?: number; verified?: boolean; resetAvatar?: boolean },
  ): PlayerProfileView | null {
    const clean = sanitizeName(playerNameRaw);
    if (!clean) return null;
    const profile = this.ensureProfile(clean);
    if (typeof patch.iq === 'number' && Number.isFinite(patch.iq)) {
      profile.iq = Math.max(MIN_IQ, Math.min(MAX_IQ, Math.round(patch.iq)));
    }
    if (typeof patch.stars === 'number' && Number.isFinite(patch.stars)) {
      profile.stars = Math.max(0, Math.min(500, Math.floor(patch.stars)));
    }
    if (typeof patch.wins === 'number' && Number.isFinite(patch.wins)) {
      profile.wins = Math.max(0, Math.min(5000, Math.floor(patch.wins)));
      if (profile.gamesPlayed < profile.wins) profile.gamesPlayed = profile.wins;
    }
    if (typeof patch.verified === 'boolean' && !isAuthorizedConsoleOwner(profile.name)) {
      profile.verified = patch.verified;
    }
    if (patch.resetAvatar) {
      profile.selectedAvatarId = isAuthorizedConsoleOwner(profile.name) ? 'RYUK' : 'UNKNOWN';
      profile.customAvatarUrl = null;
    }
    this.applyOwnerPerks(profile);
    this.scheduleSave();
    return this.toView(profile, clean.toLowerCase());
  }

  public getAdminProfilesSummary(): {
    totalProfiles: number;
    totalMatchesRecorded: number;
    totalLikes: number;
    profiles: Array<{
      name: string;
      profileId: string;
      isVerified: boolean;
      iq: number;
      stars: number;
      rankName: string;
      level: number;
      wins: number;
      losses: number;
      gamesPlayed: number;
      likes: number;
      visitors: number;
      hasCustomAvatar: boolean;
      avatarId: AvatarId;
    }>;
  } {
    const list = Array.from(this.profiles.values()).sort((a, b) => b.iq - a.iq || b.stars - a.stars);
    return {
      totalProfiles: list.length,
      totalMatchesRecorded: list.reduce((acc, p) => acc + p.gamesPlayed, 0),
      totalLikes: list.reduce((acc, p) => acc + p.likes.length, 0),
      profiles: list.map((p) => ({
        name: p.name,
        profileId: p.profileId,
        isVerified: isAuthorizedConsoleOwner(p.name) || Boolean(p.verified),
        iq: p.iq,
        stars: p.stars,
        rankName: computeRankFromStars(p.stars).name,
        level: computeLevelFromXp(p.xp).level,
        wins: p.wins,
        losses: p.losses,
        gamesPlayed: p.gamesPlayed,
        likes: p.likes.length,
        visitors: p.visitors.length,
        hasCustomAvatar: Boolean(p.customAvatarUrl),
        avatarId: p.selectedAvatarId,
      })),
    };
  }

  public toggleLike(targetNameRaw: string, likerNameRaw: string): PlayerProfileView | null {
    const targetName = sanitizeName(targetNameRaw);
    const likerName = sanitizeName(likerNameRaw);
    if (!targetName || !likerName) return null;
    const likerLower = likerName.toLowerCase();
    const profile = this.ensureProfile(targetName);
    if (likerLower === profile.name.toLowerCase()) {
      return this.toView(profile, likerLower);
    }

    if (profile.likes.includes(likerLower)) {
      profile.likes = profile.likes.filter((x) => x !== likerLower);
    } else {
      profile.likes.push(likerLower);
    }
    this.saveNow();
    return this.toView(profile, likerLower);
  }

  public sendFriendRequest(fromNameRaw: string, toNameRaw: string): { ok: boolean; status: string; error?: string } {
    const fromName = sanitizeName(fromNameRaw);
    const toName = sanitizeName(toNameRaw);
    if (!fromName || !toName) return { ok: false, status: 'INVALID', error: 'Invalid player name.' };
    const fromLower = fromName.toLowerCase();
    const toLower = toName.toLowerCase();
    if (fromLower === toLower) return { ok: false, status: 'SELF', error: 'Cannot add yourself.' };

    const from = this.ensureProfile(fromName);
    const to = this.ensureProfile(toName);

    if (from.friends.includes(toLower)) {
      return { ok: true, status: 'FRIEND' };
    }
    if (from.incomingRequests.includes(toLower)) {
      return this.acceptFriendRequest(fromName, toName);
    }
    if (!from.outgoingRequests.includes(toLower)) from.outgoingRequests.push(toLower);
    if (!to.incomingRequests.includes(fromLower)) to.incomingRequests.push(fromLower);
    this.saveNow();
    return { ok: true, status: 'PENDING_OUT' };
  }

  public acceptFriendRequest(accepterNameRaw: string, requesterNameRaw: string): { ok: boolean; status: string } {
    const accepter = this.ensureProfile(accepterNameRaw);
    const requester = this.ensureProfile(requesterNameRaw);
    const aLower = accepter.name.toLowerCase();
    const rLower = requester.name.toLowerCase();

    accepter.incomingRequests = accepter.incomingRequests.filter((x) => x !== rLower);
    accepter.outgoingRequests = accepter.outgoingRequests.filter((x) => x !== rLower);
    requester.incomingRequests = requester.incomingRequests.filter((x) => x !== aLower);
    requester.outgoingRequests = requester.outgoingRequests.filter((x) => x !== aLower);

    if (!accepter.friends.includes(rLower)) accepter.friends.push(rLower);
    if (!requester.friends.includes(aLower)) requester.friends.push(aLower);
    this.saveNow();
    return { ok: true, status: 'FRIEND' };
  }

  public declineFriendRequest(declinerNameRaw: string, otherNameRaw: string): { ok: boolean; status: string } {
    const decliner = this.ensureProfile(declinerNameRaw);
    const other = this.ensureProfile(otherNameRaw);
    const dLower = decliner.name.toLowerCase();
    const oLower = other.name.toLowerCase();

    // Clears both incoming (delete request) and outgoing (cancel sent request) cleanly
    decliner.incomingRequests = decliner.incomingRequests.filter((x) => x !== oLower);
    decliner.outgoingRequests = decliner.outgoingRequests.filter((x) => x !== oLower);
    other.incomingRequests = other.incomingRequests.filter((x) => x !== dLower);
    other.outgoingRequests = other.outgoingRequests.filter((x) => x !== dLower);
    this.saveNow();
    return { ok: true, status: 'NONE' };
  }

  public removeFriend(nameARaw: string, nameBRaw: string): { ok: boolean; status: string; error?: string } {
    const a = this.ensureProfile(nameARaw);
    const b = this.ensureProfile(nameBRaw);
    if (isAuthorizedConsoleOwner(a.name) || isAuthorizedConsoleOwner(b.name)) {
      return { ok: false, status: 'OWNER_PROTECTED', error: 'Game Owner stays in your friends list automatically.' };
    }
    const aLower = a.name.toLowerCase();
    const bLower = b.name.toLowerCase();

    a.friends = a.friends.filter((x) => x !== bLower);
    b.friends = b.friends.filter((x) => x !== aLower);
    a.incomingRequests = a.incomingRequests.filter((x) => x !== bLower);
    a.outgoingRequests = a.outgoingRequests.filter((x) => x !== bLower);
    b.incomingRequests = b.incomingRequests.filter((x) => x !== aLower);
    b.outgoingRequests = b.outgoingRequests.filter((x) => x !== aLower);
    this.saveNow();
    return { ok: true, status: 'NONE' };
  }

  public getFriendsSummary(playerNameRaw: string): FriendsSummaryView {
    const name = sanitizeName(playerNameRaw);
    if (!name) return { friends: [], incoming: [], outgoing: [] };
    const profile = this.ensureProfile(name);

    const summarize = (lower: string) => {
      const p = this.ensureProfile(lower);
      return {
        name: p.name,
        profileId: p.profileId,
        iq: p.iq,
        rank: computeRankFromStars(p.stars),
        isOwner: isAuthorizedConsoleOwner(p.name),
      };
    };

    const friends = profile.friends.map(summarize).sort((a, b) => {
      if (a.isOwner && !b.isOwner) return -1;
      if (!a.isOwner && b.isOwner) return 1;
      return a.name.localeCompare(b.name);
    });

    return {
      friends,
      incoming: profile.incomingRequests.map(summarize),
      outgoing: profile.outgoingRequests.map((lower) => {
        const p = this.ensureProfile(lower);
        return { name: p.name, profileId: p.profileId };
      }),
    };
  }

  /**
   * Updates Rank stars (+1 win / -1 loss), Level/XP, Chess-style IQ growth (fast early Lv 1-10, slower later),
   * and win-milestone avatar unlocks (every 5 wins). Returns detailed summaries for post-match animation.
   */
  public recordMatchOutcome(results: MatchOutcomeInput[]): MatchOutcomeSummary[] {
    if (!results || results.length === 0) return [];
    const summaries: MatchOutcomeSummary[] = [];
    const now = Date.now();

    for (const r of results) {
      const clean = sanitizeName(r.name);
      if (!clean) continue;
      const p = this.ensureProfile(clean);

      const starsBefore = p.stars;
      const rankBefore = computeRankFromStars(starsBefore);
      const iqBefore = p.iq;
      const levelBefore = computeLevelFromXp(p.xp);
      const prevWins = p.wins;

      const iqDelta = computeChessIqDelta(levelBefore.level, iqBefore, r.won);
      const xpGained = computeXpGain(levelBefore.level, r.won, Boolean(r.survived));

      p.gamesPlayed += 1;
      p.xp += xpGained;
      p.iq = Math.max(MIN_IQ, Math.min(MAX_IQ, p.iq + iqDelta));

      if (r.won) {
        p.wins += 1;
        p.stars += 1;
      } else {
        p.losses += 1;
        p.stars = Math.max(0, p.stars - 1);
      }

      const rankAfter = computeRankFromStars(p.stars);
      const levelAfter = computeLevelFromXp(p.xp);

      // Check if a new win-milestone (or rare 130+ IQ L Lawliet) avatar was unlocked
      const isOwner = isAuthorizedConsoleOwner(p.name);
      const newlyUnlocked =
        AVATAR_UNLOCK_TIERS.find(
          (a) =>
            !a.ownerOnly &&
            (a.winsRequired > 0 || (a.minIq ?? 0) > 0) &&
            !isAvatarUnlocked(a, prevWins, iqBefore, isOwner) &&
            isAvatarUnlocked(a, p.wins, p.iq, isOwner),
        ) ?? null;
      if (newlyUnlocked && p.selectedAvatarId === 'UNKNOWN') {
        p.selectedAvatarId = newlyUnlocked.id;
      }

      const summary: MatchOutcomeSummary = {
        matchId: r.matchId ?? `match_${now}`,
        playerName: p.name,
        won: r.won,
        rolePlayed: r.rolePlayed ?? 'Agent',
        survived: Boolean(r.survived),
        starsBefore,
        starsAfter: p.stars,
        rankBefore,
        rankAfter,
        tieredUp: rankAfter.tierIndex > rankBefore.tierIndex,
        tieredDown: rankAfter.tierIndex < rankBefore.tierIndex,
        iqBefore,
        iqAfter: p.iq,
        iqDelta: p.iq - iqBefore,
        levelBefore,
        levelAfter,
        xpGained,
        leveledUp: levelAfter.level > levelBefore.level,
        unlockedAvatar: newlyUnlocked,
        winsTotal: p.wins,
        gamesPlayed: p.gamesPlayed,
        timestamp: now,
      };

      p.lastMatch = summary;
      p.matchHistory = [summary, ...p.matchHistory].slice(0, 20);
      p.lastSeenAt = now;
      summaries.push(summary);
    }

    this.scheduleSave();
    return summaries;
  }
}
