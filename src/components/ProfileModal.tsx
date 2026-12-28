import { useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Brain,
  Check,
  Copy,
  Eye,
  Gamepad2,
  Heart,
  History,
  Lock,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingUp,
  Trophy,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AvatarId, PlayerProfileView } from '../../shared/profileRank.ts';
import {
  acceptFriendRequestApi,
  declineFriendRequestApi,
  fetchProfileApi,
  removeFriendApi,
  selectAvatarApi,
  sendFriendRequestApi,
  toggleProfileLikeApi,
  unequipAvatarApi,
  uploadCustomAvatarApi,
} from '../lib/api.ts';
import { gameAudio } from '../lib/audio.ts';
import { AvatarFrame } from './AvatarFrame.tsx';

type ProfileTab = 'OVERVIEW' | 'AVATARS' | 'HISTORY';

interface ProfileModalProps {
  targetName: string | null;
  viewerName: string;
  ownerToken: string | null;
  onClose: () => void;
  onOpenAccount?: () => void;
  onProfileUpdated?: (profile: PlayerProfileView) => void;
  onNotify?: (tone: 'crimson' | 'forensic' | 'brass' | 'neutral', title: string, body: string) => void;
}

function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const size = 192;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable.'));
          return;
        }
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.fillStyle = '#07080B';
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        const out = canvas.toDataURL('image/jpeg', 0.82);
        if (out.length > 250000) {
          reject(new Error('Compressed image is still too large. Pick a smaller photo.'));
          return;
        }
        resolve(out);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function formatMatchTime(ts: number): string {
  const diffMin = Math.floor(Math.max(0, Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export function ProfileModal({
  targetName,
  viewerName,
  ownerToken,
  onClose,
  onOpenAccount,
  onProfileUpdated,
  onNotify,
}: ProfileModalProps) {
  const [tab, setTab] = useState<ProfileTab>('OVERVIEW');
  const [profile, setProfile] = useState<PlayerProfileView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [confirmRemoveFriend, setConfirmRemoveFriend] = useState(false);
  const onProfileUpdatedRef = useRef(onProfileUpdated);
  onProfileUpdatedRef.current = onProfileUpdated;

  useEffect(() => {
    setConfirmRemoveFriend(false);
    if (!targetName) {
      setProfile(null);
      setTab('OVERVIEW');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchProfileApi(targetName, viewerName || null)
      .then((data) => {
        if (!cancelled) {
          setProfile(data);
          if (viewerName && data.name.toLowerCase() === viewerName.trim().toLowerCase()) {
            onProfileUpdatedRef.current?.(data);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load profile.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [targetName, viewerName]);

  if (!targetName) return null;

  const isSelf = profile?.friendStatus === 'SELF';

  const handleCopyId = () => {
    if (!profile) return;
    navigator.clipboard?.writeText(profile.profileId).catch(() => {});
    gameAudio.playClick();
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 1600);
  };

  const handleToggleLike = async () => {
    if (!profile) return;
    if (!viewerName.trim()) {
      onNotify?.('brass', 'Profile', 'Enter your player name first to like profiles.');
      return;
    }
    if (isSelf) return;
    setBusyAction(true);
    try {
      const updated = await toggleProfileLikeApi(profile.name, viewerName, ownerToken);
      gameAudio.playClick();
      setProfile(updated);
      onProfileUpdated?.(updated);
      onNotify?.(
        updated.likedByMe ? 'forensic' : 'neutral',
        'Profile Like',
        updated.likedByMe
          ? `You liked ${profile.name} (${updated.likesCount} likes).`
          : `Removed like from ${profile.name} (${updated.likesCount} likes).`,
      );
    } catch (err) {
      onNotify?.('crimson', 'Profile', err instanceof Error ? err.message : 'Could not update like.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleFriendAction = async (action?: 'ACCEPT' | 'DECLINE' | 'CANCEL' | 'REMOVE' | 'ADD') => {
    if (!profile) return;
    if (!viewerName.trim()) {
      onNotify?.('brass', 'Friends', 'Enter your player name first to add friends.');
      return;
    }
    setBusyAction(true);
    try {
      const op =
        action ??
        (profile.friendStatus === 'PENDING_IN'
          ? 'ACCEPT'
          : profile.friendStatus === 'PENDING_OUT'
            ? 'CANCEL'
            : profile.friendStatus === 'FRIEND'
              ? 'REMOVE'
              : 'ADD');

      if (op === 'ACCEPT') {
        await acceptFriendRequestApi(viewerName, profile.name, ownerToken);
        const next = { ...profile, friendStatus: 'FRIEND' as const, friendsCount: profile.friendsCount + 1 };
        setProfile(next);
        setConfirmRemoveFriend(false);
        onProfileUpdated?.(next);
        gameAudio.playClick();
        onNotify?.('forensic', 'Friend Added', `You and ${profile.name} are now friends!`);
      } else if (op === 'DECLINE') {
        await declineFriendRequestApi(viewerName, profile.name, ownerToken);
        const next = { ...profile, friendStatus: 'NONE' as const };
        setProfile(next);
        onProfileUpdated?.(next);
        gameAudio.playClick();
        onNotify?.('neutral', 'Request Deleted', `Deleted friend request from ${profile.name}.`);
      } else if (op === 'CANCEL') {
        await declineFriendRequestApi(viewerName, profile.name, ownerToken);
        const next = { ...profile, friendStatus: 'NONE' as const };
        setProfile(next);
        onProfileUpdated?.(next);
        gameAudio.playClick();
        onNotify?.('neutral', 'Request Cancelled', `Cancelled request to ${profile.name}.`);
      } else if (op === 'REMOVE') {
        await removeFriendApi(viewerName, profile.name, ownerToken);
        const next = {
          ...profile,
          friendStatus: 'NONE' as const,
          friendsCount: Math.max(0, profile.friendsCount - 1),
        };
        setProfile(next);
        setConfirmRemoveFriend(false);
        onProfileUpdated?.(next);
        gameAudio.playClick();
        onNotify?.('neutral', 'Friend Removed', `Removed ${profile.name} from friends.`);
      } else {
        const res = await sendFriendRequestApi(viewerName, profile.name, ownerToken);
        const next = {
          ...profile,
          friendStatus: (res.status === 'FRIEND' ? 'FRIEND' : 'PENDING_OUT') as PlayerProfileView['friendStatus'],
        };
        setProfile(next);
        onProfileUpdated?.(next);
        gameAudio.playClick();
        onNotify?.(
          'forensic',
          res.status === 'FRIEND' ? 'Friend Added' : 'Friend Request',
          res.status === 'FRIEND'
            ? `You and ${profile.name} are now friends!`
            : `Sent friend request to ${profile.name}.`,
        );
      }
    } catch (err) {
      onNotify?.('crimson', 'Friends', err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSelectAvatar = async (
    avatarId: AvatarId,
    unlocked: boolean,
    winsReq: number,
    minIq: number | undefined,
    label: string,
  ) => {
    if (!profile || !isSelf || busyAction) return;
    if (!unlocked) {
      const reqText = minIq ? `${winsReq}+ wins & ${minIq}+ IQ` : `${winsReq} wins`;
      onNotify?.('brass', 'Avatar Locked', `Requires ${reqText} to unlock ${label}.`);
      return;
    }
    setBusyAction(true);
    try {
      const updated = await selectAvatarApi(profile.name, avatarId, ownerToken);
      gameAudio.playClick();
      setProfile(updated);
      onProfileUpdated?.(updated);
    } catch (err) {
      onNotify?.('crimson', 'Avatar', err instanceof Error ? err.message : 'Could not equip avatar.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleUploadCustomAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !profile || !isSelf || busyAction) return;
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) {
      onNotify?.('brass', 'Avatar', 'Please choose a PNG, JPG, or WebP photo.');
      return;
    }
    setBusyAction(true);
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      const updated = await uploadCustomAvatarApi(profile.name, dataUrl, ownerToken);
      gameAudio.playClick();
      setProfile(updated);
      onProfileUpdated?.(updated);
      onNotify?.('forensic', 'Custom Avatar', 'Your gallery avatar is now equipped!');
    } catch (err) {
      onNotify?.('crimson', 'Avatar Upload', err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleUnequipAvatar = async () => {
    if (!profile || !isSelf || busyAction) return;
    setBusyAction(true);
    try {
      const updated = await unequipAvatarApi(profile.name, ownerToken);
      gameAudio.playClick();
      setProfile(updated);
      onProfileUpdated?.(updated);
      onNotify?.('neutral', 'Avatar', 'Avatar unequipped. Showing Blank Unknown.');
    } catch (err) {
      onNotify?.('crimson', 'Avatar', err instanceof Error ? err.message : 'Could not unequip avatar.');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div
      className="absolute inset-0 z-[85] flex items-center justify-center overflow-y-auto bg-black/88 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${targetName} Profile`}
        onClick={(e) => e.stopPropagation()}
        className="animate-dossier-in flex max-h-[90%] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#C9A25B]/55 bg-[linear-gradient(165deg,rgba(26,13,18,0.99)_0%,rgba(8,9,14,1)_60%,rgba(20,16,9,0.99)_100%)] shadow-[0_24px_56px_rgba(0,0,0,0.92)]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-5 py-3.5">
          <span className="font-mono text-[11px] font-bold tracking-[0.18em] uppercase text-[#F0CF89]">
            Detective Profile
          </span>
          <button
            type="button"
            aria-label="Close profile"
            onClick={() => {
              gameAudio.playClick();
              onClose();
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/14 bg-black/55 text-[#9499A6] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Clean 3-Tab Switcher so the profile never feels cramped */}
        <div className="grid shrink-0 grid-cols-3 border-b border-white/10 bg-black/45">
          {(
            [
              { id: 'OVERVIEW', label: 'Overview', Icon: Trophy },
              { id: 'AVATARS', label: 'Avatars', Icon: Sparkles },
              { id: 'HISTORY', label: `History (${profile?.matchHistory.length ?? 0})`, Icon: History },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  gameAudio.playClick();
                  setTab(id);
                }}
                className={`flex h-10 items-center justify-center gap-1.5 border-b-2 text-[10.5px] font-bold tracking-wider uppercase transition ${
                  active
                    ? 'border-[#C9A25B] bg-[#241A0B]/70 text-[#F6DFAC]'
                    : 'border-transparent text-[#8A909E] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-[#9499A6]">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#C81E2B]/30 border-t-[#E0313E]" />
              Loading dossier...
            </div>
          ) : error || !profile ? (
            <p className="rounded-lg border border-[#E0313E]/45 bg-[#2A0D12] px-4 py-3 text-center text-xs text-[#FFC4C9]">
              {error ?? 'Profile unavailable.'}
            </p>
          ) : tab === 'OVERVIEW' ? (
            <>
              {/* Hero Identity Row */}
              <div className="flex items-center gap-4">
                <div className="relative shrink-0">
                  <AvatarFrame
                    avatarId={profile.avatarId}
                    customAvatarUrl={profile.customAvatarUrl}
                    alt={profile.customAvatarUrl ? `${profile.name} Avatar` : profile.avatar.characterName}
                    sizeClass="h-20 w-20"
                    borderColor={profile.rank.accentHex}
                  />
                  <span className="absolute -bottom-2 -right-2 inline-flex items-center gap-0.5 rounded-full border border-[#C9A25B]/70 bg-[#090A0E] px-2 py-0.5 font-mono text-[10px] font-bold text-[#F0CF89] shadow">
                    Lv.{profile.level.level}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h2 className="truncate font-display text-2xl leading-tight font-bold text-white">
                      {profile.name}
                    </h2>
                    {profile.isVerified && (
                      <span
                        title="Verified Account"
                        aria-label="Verified Account"
                        className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-[#38BDF8]/60 bg-[#0C2536] px-1.5 py-0.5 font-mono text-[8.5px] font-bold uppercase tracking-wider text-[#7DD3FC]"
                      >
                        <BadgeCheck className="h-3 w-3 fill-[#38BDF8]/25 text-[#38BDF8]" />
                        Verified
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs font-medium text-[#CBD0DA]">
                    {profile.customAvatarUrl
                      ? 'Custom Gallery Avatar'
                      : profile.avatarId === 'UNKNOWN'
                        ? 'Blank Unknown'
                        : profile.avatar.characterName}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyId}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-black/60 px-2.5 py-1 font-mono text-[10px] font-semibold text-[#D4D7DF] hover:border-[#C9A25B]/60 hover:text-white"
                  >
                    ID: {profile.profileId}
                    {copiedId ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3 text-[#C9A25B]" />
                    )}
                  </button>
                </div>
              </div>

              {/* Level XP Bar */}
              <div className="rounded-xl border border-white/10 bg-black/45 p-3 font-mono">
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="flex items-center gap-1.5 font-bold text-white">
                    <TrendingUp className="h-3.5 w-3.5 text-[#7BA7D7]" />
                    Level {profile.level.level}
                  </span>
                  <span className="text-[#9BC4F0]">
                    {profile.level.xpIntoLevel} / {profile.level.xpForNextLevel} XP
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-[linear-gradient(90deg,#7BA7D7_0%,#F0CF89_100%)] transition-all duration-500"
                    style={{ width: `${profile.level.progressPct}%` }}
                  />
                </div>
              </div>

              {/* MLBB-Style 5-Star Rank Card */}
              <div
                className="rounded-xl border bg-black/55 p-4"
                style={{ borderColor: `${profile.rank.accentHex}66` }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Trophy className="h-5 w-5 shrink-0" style={{ color: profile.rank.accentHex }} />
                    <span
                      className="font-display text-xl font-bold tracking-wide"
                      style={{ color: profile.rank.accentHex }}
                    >
                      {profile.rank.name}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] font-bold text-[#9499A6]">
                    TIER {profile.rank.tierIndex + 1}
                  </span>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {Array.from({ length: profile.rank.starsPerTier }).map((_, idx) => {
                      const filled = profile.rank.isTopTier ? true : idx < profile.rank.stars;
                      return (
                        <Star
                          key={idx}
                          className={`h-5 w-5 transition ${
                            filled
                              ? 'fill-[#F5C542] text-[#F5C542] drop-shadow-[0_0_6px_rgba(245,197,66,0.7)]'
                              : 'text-white/22'
                          }`}
                        />
                      );
                    })}
                  </div>
                  <span className="font-mono text-[11px] font-bold tabular-nums text-[#F0CF89]">
                    {profile.rank.isTopTier
                      ? `★ ${profile.rank.stars}`
                      : `${profile.rank.stars}/${profile.rank.starsPerTier} ★`}
                  </span>
                </div>
              </div>

              {/* Stats Grid */}
              <div className="grid grid-cols-2 gap-2.5 font-mono text-xs">
                <div className="rounded-lg border border-white/10 bg-black/50 p-3">
                  <div className="flex items-center gap-1 text-[9.5px] uppercase text-[#8A909E]">
                    <Gamepad2 className="h-3.5 w-3.5 text-[#7BA7D7]" />
                    Matches
                  </div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-white">
                    {profile.gamesPlayed}
                    <span className="ml-1.5 text-[10.5px] font-medium text-[#6EE7B7]">
                      {profile.winRate}% W
                    </span>
                  </div>
                </div>
                <div className="rounded-lg border border-white/10 bg-black/50 p-3">
                  <div className="flex items-center gap-1 text-[9.5px] uppercase text-[#8A909E]">
                    <Brain className="h-3.5 w-3.5 text-[#E0313E]" />
                    Detective IQ
                  </div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-[#F0CF89]">
                    {profile.iq}
                  </div>
                </div>
                <div className="rounded-lg border border-white/10 bg-black/50 p-3">
                  <div className="flex items-center gap-1 text-[9.5px] uppercase text-[#8A909E]">
                    <Eye className="h-3.5 w-3.5 text-[#C9A25B]" />
                    Visitors
                  </div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-white">
                    {profile.visitorsCount}
                  </div>
                </div>
                <div className="rounded-lg border border-white/10 bg-black/50 p-3">
                  <div className="flex items-center gap-1 text-[9.5px] uppercase text-[#8A909E]">
                    <Heart className="h-3.5 w-3.5 text-[#FF6B7B]" />
                    Likes
                  </div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-white">
                    {profile.likesCount}
                  </div>
                </div>
              </div>

              {/* Action Buttons (Like + Friend Request / Confirm / Delete / Remove) */}
              {!isSelf && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleToggleLike()}
                      className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border text-xs font-bold transition disabled:opacity-50 ${
                        profile.likedByMe
                          ? 'border-[#E0313E] bg-[#360E15] text-[#FF9EA6]'
                          : 'border-white/15 bg-black/60 text-white hover:border-[#E0313E]/60'
                      }`}
                    >
                      <Heart
                        className={`h-4 w-4 ${profile.likedByMe ? 'fill-[#FF4D63] text-[#FF4D63]' : ''}`}
                      />
                      <span>{profile.likedByMe ? 'Liked' : 'Like'}</span>
                      <span className="rounded bg-black/45 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#F0CF89]">
                        {profile.likesCount}
                      </span>
                    </button>

                    {profile.friendStatus === 'FRIEND' ? (
                      <button
                        type="button"
                        disabled={busyAction || profile.isOwner}
                        onClick={() => {
                          if (!profile.isOwner) setConfirmRemoveFriend((prev) => !prev);
                        }}
                        className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-950/50 text-xs font-bold text-emerald-200 ${
                          profile.isOwner ? 'cursor-default opacity-90' : 'hover:border-[#E0313E]/60'
                        }`}
                      >
                        <UserCheck className="h-4 w-4" />
                        {profile.isOwner ? 'Owner · Friend' : 'Friends'}
                      </button>
                    ) : profile.friendStatus === 'PENDING_OUT' ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleFriendAction('CANCEL')}
                        className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-[#C9A25B]/55 bg-[#241B0B] text-xs font-bold text-[#F0CF89] hover:border-[#E0313E]/70 hover:text-[#FF9EA6] disabled:opacity-50"
                      >
                        <X className="h-4 w-4" />
                        Cancel Req
                      </button>
                    ) : profile.friendStatus === 'PENDING_IN' ? (
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handleFriendAction('ACCEPT')}
                          className="inline-flex h-11 items-center justify-center rounded-lg bg-emerald-600 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handleFriendAction('DECLINE')}
                          className="inline-flex h-11 items-center justify-center rounded-lg border border-[#E0313E]/55 bg-[#2A0D12] text-[11px] font-bold text-[#FF9EA6] hover:bg-[#C81E2B] hover:text-white disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleFriendAction('ADD')}
                        className="dn-btn-crimson inline-flex h-11 items-center justify-center gap-1.5 rounded-lg text-xs font-bold text-white disabled:opacity-50"
                      >
                        <UserPlus className="h-4 w-4" />
                        Add Friend
                      </button>
                    )}
                  </div>

                  {profile.friendStatus === 'FRIEND' && confirmRemoveFriend && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E0313E]/45 bg-[#210A0E] px-3 py-2 text-[11px]">
                      <span className="text-[#FFD1D5]">Remove {profile.name} from friends?</span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handleFriendAction('REMOVE')}
                          className="h-7 rounded bg-[#C81E2B] px-2.5 text-[10px] font-bold text-white hover:bg-[#E0313E]"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveFriend(false)}
                          className="h-7 rounded border border-white/15 bg-black/60 px-2 text-[10px] text-[#CBD0DA]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {isSelf && onOpenAccount && (
                <button
                  type="button"
                  onClick={() => {
                    gameAudio.playClick();
                    onClose();
                    onOpenAccount();
                  }}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-[#C9A25B]/45 bg-[#1B140A] text-xs font-bold uppercase tracking-wider text-[#F0CF89] hover:border-[#F0CF89]"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Account &amp; Login (Nickname / Password)
                </button>
              )}
            </>
          ) : tab === 'AVATARS' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between font-mono text-[10.5px]">
                <span className="font-bold uppercase tracking-wider text-[#F0CF89]">
                  {profile.wins} Wins · {profile.iq} IQ
                </span>
                <span className="text-[#9499A6]">Blank default → 5W steps</span>
              </div>

              {isSelf && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#C9A25B]/55 bg-[#241B0B] text-[10.5px] font-bold uppercase tracking-wider text-[#F6DFAC] transition hover:border-[#F0CF89]">
                    <Upload className="h-3.5 w-3.5" />
                    Gallery Upload
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      disabled={busyAction}
                      onChange={(e) => void handleUploadCustomAvatar(e)}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busyAction || (profile.avatarId === 'UNKNOWN' && !profile.customAvatarUrl)}
                    onClick={() => void handleUnequipAvatar()}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-black/60 text-[10.5px] font-bold uppercase tracking-wider text-[#D4D7DF] hover:border-[#E0313E]/60 hover:text-white disabled:opacity-40"
                  >
                    Unequip
                  </button>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2.5">
                {profile.avatarUnlocks.map((item) => {
                  const isRareL = item.id === 'L';
                  const isOwnerRyuk = item.id === 'RYUK';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        void handleSelectAvatar(
                          item.id,
                          item.unlocked,
                          item.winsRequired,
                          item.minIq,
                          item.characterName,
                        )
                      }
                      className={`relative flex flex-col items-center gap-1.5 rounded-xl border p-2.5 text-center transition ${
                        item.selected && !profile.customAvatarUrl
                          ? 'border-[#F5C542] bg-[#2D230B]/85 shadow-[0_0_16px_rgba(245,197,66,0.28)]'
                          : isOwnerRyuk
                            ? 'border-[#E0313E]/65 bg-[#260B10]/85'
                            : isRareL
                              ? 'border-[#7BA7D7]/55 bg-[#0D1A2B]/80'
                              : item.unlocked
                                ? 'border-white/15 bg-black/55 hover:border-[#C9A25B]/60'
                                : 'border-white/10 bg-black/40 opacity-60'
                      }`}
                    >
                      {isOwnerRyuk && (
                        <span className="absolute -top-2 right-1.5 rounded border border-[#E0313E]/80 bg-[#1A0508] px-1.5 py-0.5 font-mono text-[7.5px] font-bold uppercase tracking-wider text-[#FF9EA6]">
                          OWNER
                        </span>
                      )}
                      {isRareL && (
                        <span className="absolute -top-2 right-1.5 rounded border border-[#F0CF89]/70 bg-[#0A0E17] px-1.5 py-0.5 font-mono text-[7.5px] font-bold uppercase tracking-wider text-[#F0CF89]">
                          RARE
                        </span>
                      )}
                      <div className="relative">
                        <AvatarFrame
                          avatarId={item.unlocked ? item.id : 'UNKNOWN'}
                          alt={item.characterName}
                          sizeClass="h-14 w-14"
                          borderColor={
                            item.selected
                              ? '#F5C542'
                              : isOwnerRyuk
                                ? '#E0313E'
                                : isRareL
                                  ? '#7BA7D7'
                                  : item.unlocked
                                    ? 'rgba(201,162,91,0.5)'
                                    : 'rgba(255,255,255,0.12)'
                          }
                        />
                        {!item.unlocked && (
                          <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/55 text-[#CBD0DA]">
                            <Lock className="h-4 w-4" />
                          </span>
                        )}
                      </div>
                      <div className="w-full truncate text-[10px] font-bold text-white">
                        {item.characterName}
                      </div>
                      <div className="font-mono text-[8.5px] text-[#9499A6]">
                        {isOwnerRyuk
                          ? 'Owner'
                          : item.winsRequired === 0
                            ? 'Default'
                            : item.minIq
                              ? `${item.winsRequired}W · ${item.minIq}+ IQ`
                              : `${item.winsRequired} Wins`}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {profile.matchHistory.length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-black/45 p-8 text-center text-xs text-[#8A909E]">
                  No ranked matches played yet. Jump into Rank Mode to build your match history!
                </div>
              ) : (
                profile.matchHistory.map((m, idx) => (
                  <div
                    key={`${m.matchId}-${idx}`}
                    className={`rounded-xl border p-3 ${
                      m.won
                        ? 'border-emerald-500/35 bg-[linear-gradient(135deg,rgba(12,34,26,0.65)_0%,rgba(9,11,15,0.92)_100%)]'
                        : 'border-[#E0313E]/35 bg-[linear-gradient(135deg,rgba(42,12,18,0.65)_0%,rgba(9,10,14,0.92)_100%)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[9.5px] font-bold uppercase ${
                            m.won
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-[#E0313E]/25 text-[#FF9EA6]'
                          }`}
                        >
                          {m.won ? 'WIN' : 'LOSS'}
                        </span>
                        <span className="truncate text-xs font-bold text-white">{m.rolePlayed}</span>
                      </div>
                      <span className="shrink-0 font-mono text-[9.5px] text-[#8A909E]">
                        {formatMatchTime(m.timestamp)}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/8 pt-2 font-mono text-[10px]">
                      <span className={m.won ? 'font-bold text-[#F5C542]' : 'font-bold text-[#FF8C94]'}>
                        {m.starsAfter > m.starsBefore
                          ? '+1 ★'
                          : m.starsAfter < m.starsBefore
                            ? '-1 ★'
                            : '0 ★'}{' '}
                        · {m.rankAfter.name}
                      </span>
                      <div className="flex items-center gap-2.5">
                        <span className={m.iqDelta >= 0 ? 'text-emerald-300' : 'text-[#FF8C94]'}>
                          {m.iqDelta >= 0 ? `+${m.iqDelta}` : m.iqDelta} IQ
                        </span>
                        <span className="text-[#9BC4F0]">+{m.xpGained} XP</span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
