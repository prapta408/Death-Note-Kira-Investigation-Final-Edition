import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  Crown,
  MessageSquare,
  RefreshCw,
  Send,
  Star,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { isAuthorizedConsoleOwner, type PresencePlayerView } from '../../shared/protocol.ts';
import type { FriendsSummaryView } from '../../shared/profileRank.ts';
import {
  acceptFriendRequestApi,
  declineFriendRequestApi,
  fetchFriendsApi,
  fetchPresenceApi,
  removeFriendApi,
  sendFriendRequestApi,
} from '../lib/api.ts';
import { gameAudio } from '../lib/audio.ts';
import { useI18n } from '../lib/i18n.tsx';

interface PlayersDrawerProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  online: PresencePlayerView[];
  offline: PresencePlayerView[];
  selfName: string;
  currentRoomCode: string | null;
  ownerToken?: string | null;
  friendsRefreshTick?: number;
  onFriendsChanged?: (data: FriendsSummaryView) => void;
  onInvitePlayer: (targetName: string) => Promise<boolean>;
  onOpenProfile?: (targetName: string) => void;
  onOpenWhisper?: (targetName: string) => void;
  onPresenceUpdated?: (online: PresencePlayerView[], offline: PresencePlayerView[]) => void;
}

function OwnerTag() {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-[#C9A25B]/75 bg-[#2B1F0A] px-1 py-px font-mono text-[8px] font-bold uppercase tracking-wider text-[#F5C542]">
      <Crown className="h-2.5 w-2.5 fill-[#F5C542]/30" />
      Owner
    </span>
  );
}

function formatLastSeen(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

export function PlayersDrawer({
  open,
  onOpen,
  onClose,
  online,
  offline,
  selfName,
  currentRoomCode,
  ownerToken = null,
  friendsRefreshTick = 0,
  onFriendsChanged,
  onInvitePlayer,
  onOpenProfile,
  onOpenWhisper,
  onPresenceUpdated,
}: PlayersDrawerProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'ONLINE' | 'OFFLINE' | 'REQ'>('ONLINE');
  const [invitingName, setInvitingName] = useState<string | null>(null);
  const [invitedNames, setInvitedNames] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [liveNote, setLiveNote] = useState<string | null>(null);
  const [confirmRemoveName, setConfirmRemoveName] = useState<string | null>(null);
  const [friendSearchInput, setFriendSearchInput] = useState('');
  const [friendBusy, setFriendBusy] = useState(false);
  const prevOnlineRef = useRef<Set<string>>(new Set(online.map((p) => p.name.toLowerCase())));
  const [friendsData, setFriendsData] = useState<FriendsSummaryView>({
    friends: [],
    incoming: [],
    outgoing: [],
  });
  const [sentReqNames, setSentReqNames] = useState<Record<string, boolean>>({});

  const selfLower = selfName.trim().toLowerCase();

  const loadFriends = useCallback(async () => {
    if (!selfName.trim()) {
      setFriendsData({ friends: [], incoming: [], outgoing: [] });
      return;
    }
    try {
      const data = await fetchFriendsApi(selfName);
      setFriendsData(data);
      onFriendsChanged?.(data);
    } catch {
      // ignore transient errors
    }
  }, [selfName, onFriendsChanged]);

  useEffect(() => {
    void loadFriends();
  }, [open, friendsRefreshTick, loadFriends]);

  const handleManualRefresh = useCallback(async () => {
    gameAudio.playClick();
    setRefreshing(true);
    try {
      const prevSet = prevOnlineRef.current;
      const fresh = await fetchPresenceApi();
      const nextSet = new Set(fresh.online.map((p) => p.name.toLowerCase()));
      const joined = fresh.online
        .filter((p) => !prevSet.has(p.name.toLowerCase()))
        .map((p) => p.name);
      const left = Array.from(prevSet).filter((n) => !nextSet.has(n));
      prevOnlineRef.current = nextSet;
      onPresenceUpdated?.(fresh.online, fresh.offline);
      void loadFriends();

      if (joined.length > 0) {
        setLiveNote(`+${joined.length} online: ${joined.slice(0, 2).join(', ')}`);
      } else if (left.length > 0) {
        setLiveNote(`${left.length} went offline`);
      } else {
        setLiveNote(`Live · ${fresh.online.length} online, ${fresh.offline.length} offline`);
      }
    } catch {
      setLiveNote('Refresh failed. Check connection.');
    } finally {
      setRefreshing(false);
    }
  }, [loadFriends, onPresenceUpdated]);

  useEffect(() => {
    prevOnlineRef.current = new Set(online.map((p) => p.name.toLowerCase()));
  }, [online]);

  const statusLabel = (p: PresencePlayerView) => {
    if (p.status === 'IN_GAME') return p.inRoomCode ? `${t.inGame} · ${p.inRoomCode}` : t.inGame;
    if (p.status === 'LOBBY') return p.inRoomCode ? `${t.inLobby} · ${p.inRoomCode}` : t.inLobby;
    return t.inMenu;
  };

  const handleInviteClick = async (name: string) => {
    gameAudio.playClick();
    setInvitingName(name);
    try {
      const ok = await onInvitePlayer(name);
      if (ok) {
        setInvitedNames((prev) => ({ ...prev, [name.toLowerCase()]: true }));
        window.setTimeout(() => {
          setInvitedNames((prev) => {
            const copy = { ...prev };
            delete copy[name.toLowerCase()];
            return copy;
          });
        }, 4000);
      }
    } finally {
      setInvitingName(null);
    }
  };

  const handleQuickFriendReq = async (targetName: string) => {
    if (!selfName.trim()) {
      setLiveNote('Enter your player name first to add friends.');
      return;
    }
    setFriendBusy(true);
    try {
      const res = await sendFriendRequestApi(selfName, targetName, ownerToken);
      setFriendsData(res.friends);
      onFriendsChanged?.(res.friends);
      setSentReqNames((prev) => ({ ...prev, [targetName.toLowerCase()]: true }));
      gameAudio.playClick();
      setLiveNote(
        res.status === 'FRIEND'
          ? `You and ${targetName} are now friends!`
          : `Friend request sent to ${targetName}.`,
      );
    } catch (err) {
      setLiveNote(err instanceof Error ? err.message : 'Unable to send friend request.');
    } finally {
      setFriendBusy(false);
    }
  };

  const handleAddFriendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = friendSearchInput.trim();
    if (!selfName.trim()) {
      setLiveNote('Enter your player name first to add friends.');
      return;
    }
    if (target.length < 2) {
      setLiveNote('Enter a valid nickname (at least 2 characters).');
      return;
    }
    await handleQuickFriendReq(target);
    setFriendSearchInput('');
  };

  const handleAcceptFriend = async (requesterName: string) => {
    try {
      const res = await acceptFriendRequestApi(selfName, requesterName, ownerToken);
      setFriendsData(res.friends);
      onFriendsChanged?.(res.friends);
      gameAudio.playClick();
      setLiveNote(`Confirmed: ${requesterName} is now your friend!`);
    } catch (err) {
      setLiveNote(err instanceof Error ? err.message : 'Unable to confirm request.');
    }
  };

  const handleDeclineFriend = async (requesterName: string, isCancel = false) => {
    try {
      const res = await declineFriendRequestApi(selfName, requesterName, ownerToken);
      setFriendsData(res.friends);
      onFriendsChanged?.(res.friends);
      if (isCancel) {
        setSentReqNames((prev) => {
          const copy = { ...prev };
          delete copy[requesterName.toLowerCase()];
          return copy;
        });
      }
      gameAudio.playClick();
      setLiveNote(isCancel ? `Cancelled request to ${requesterName}.` : `Deleted request from ${requesterName}.`);
    } catch (err) {
      setLiveNote(err instanceof Error ? err.message : 'Unable to delete request.');
    }
  };

  const handleRemoveFriend = async (friendName: string) => {
    try {
      const res = await removeFriendApi(selfName, friendName, ownerToken);
      setFriendsData(res.friends);
      onFriendsChanged?.(res.friends);
      setConfirmRemoveName(null);
      gameAudio.playClick();
      setLiveNote(`Removed ${friendName} from friends.`);
    } catch (err) {
      setLiveNote(err instanceof Error ? err.message : 'Unable to remove friend.');
    }
  };

  const onlineLowerSet = new Set(online.map((p) => p.name.toLowerCase()));
  const friendLowerSet = new Set(friendsData.friends.map((f) => f.name.toLowerCase()));
  const outgoingLowerSet = new Set(friendsData.outgoing.map((o) => o.name.toLowerCase()));
  const otherOnlineCount = online.filter((p) => p.name.trim().toLowerCase() !== selfLower).length;

  return (
    <>
      {/* Sleek Edge Pinch / Arrow Handle Tab */}
      {!open && (
        <button
          type="button"
          onClick={() => {
            gameAudio.playClick();
            onOpen();
          }}
          aria-label={t.openDrawer}
          title={t.players}
          className="group absolute right-0 top-[42%] z-30 flex -translate-y-1/2 flex-col items-center gap-1 rounded-l-xl border border-r-0 border-[#C9A25B]/55 bg-[linear-gradient(180deg,rgba(26,12,16,0.92)_0%,rgba(8,9,13,0.94)_100%)] px-1.5 py-3 shadow-[-4px_0_20px_rgba(0,0,0,0.75)] backdrop-blur-md transition hover:border-[#E0313E]/80 hover:pr-2 active:scale-95"
        >
          <span className="relative h-2 w-2 rounded-full bg-[#34D399] shadow-[0_0_8px_rgba(52,211,153,0.95)]" />
          <ChevronLeft className="h-4 w-4 text-[#F0CF89] transition-transform group-hover:-translate-x-0.5" />
          <span className="font-mono text-[9px] font-bold tabular-nums text-white">
            {online.length}
          </span>
          {friendsData.incoming.length > 0 && (
            <span
              title={`${friendsData.incoming.length} friend request(s)`}
              className="absolute -left-2 -top-2 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-[#E0313E] px-1 font-mono text-[9px] font-bold leading-none text-white shadow-[0_0_10px_rgba(224,49,62,0.9)]"
            >
              {friendsData.incoming.length > 9 ? '9+' : friendsData.incoming.length}
            </span>
          )}
        </button>
      )}

      {/* Slide-out Online / Offline Players & Friends Drawer */}
      {open && (
        <div
          className="absolute inset-0 z-50 flex justify-end bg-black/62 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={t.players}
            onClick={(e) => e.stopPropagation()}
            className="animate-dossier-in flex h-full w-[min(88%,328px)] flex-col border-l border-[#C9A25B]/45 bg-[linear-gradient(180deg,rgba(14,12,18,0.98)_0%,rgba(6,7,10,0.99)_100%)] shadow-[-12px_0_40px_rgba(0,0,0,0.9)]"
          >
            {/* Header + Live Refresh */}
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <Users className="h-4.5 w-4.5 text-[#E0313E]" />
                <h2 className="font-display text-xl font-bold text-white">{t.players}</h2>
                <span className="rounded border border-[#34D399]/40 bg-[#0C261D] px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-[#6EE7B7]">
                  {online.length}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleManualRefresh()}
                  aria-label="Refresh online players"
                  title="Refresh live status"
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-white/14 bg-black/55 text-[#F0CF89] hover:border-[#C9A25B]/70 hover:text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  aria-label={t.closeDrawer}
                  onClick={() => {
                    gameAudio.playClick();
                    onClose();
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-white/14 bg-black/55 text-[#9499A6] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* My Profile Quick Banner */}
            {selfName.trim() && onOpenProfile && (
              <button
                type="button"
                onClick={() => {
                  gameAudio.playClick();
                  onOpenProfile(selfName.trim());
                }}
                className="flex items-center justify-between border-b border-[#C9A25B]/25 bg-[linear-gradient(90deg,rgba(42,14,18,0.85)_0%,rgba(16,14,10,0.85)_100%)] px-4 py-2 text-left transition hover:brightness-115"
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-white">{selfName.trim()}</div>
                  <div className="font-mono text-[9.5px] text-[#F0CF89]">
                    My Profile · IQ · Rank &amp; Stars
                  </div>
                </div>
                <Star className="h-4 w-4 shrink-0 fill-[#F5C542] text-[#F5C542]" />
              </button>
            )}

            {/* Live Review Diff Note */}
            {liveNote && (
              <div className="border-b border-white/8 bg-[#0C1D18] px-4 py-1.5 font-mono text-[9.5px] text-[#6EE7B7]">
                {liveNote}
              </div>
            )}

            {/* Tabs: Online | Offline | Req */}
            <div className="grid grid-cols-3 border-b border-white/10 bg-black/50">
              <button
                type="button"
                onClick={() => {
                  gameAudio.playClick();
                  setTab('ONLINE');
                }}
                className={`inline-flex h-9 items-center justify-center gap-1 border-b-2 text-[10px] font-bold uppercase tracking-wider transition ${
                  tab === 'ONLINE'
                    ? 'border-[#34D399] bg-[#0B1E17] text-[#6EE7B7]'
                    : 'border-transparent text-[#8A909E] hover:text-white'
                }`}
              >
                {t.online}
                <span className="font-mono text-[9px] opacity-80">({online.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  gameAudio.playClick();
                  setTab('OFFLINE');
                }}
                className={`inline-flex h-9 items-center justify-center gap-1 border-b-2 text-[10px] font-bold uppercase tracking-wider transition ${
                  tab === 'OFFLINE'
                    ? 'border-[#9499A6] bg-[#14161D] text-white'
                    : 'border-transparent text-[#8A909E] hover:text-white'
                }`}
              >
                {t.offline}
                <span className="font-mono text-[9px] opacity-80">({offline.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  gameAudio.playClick();
                  setTab('REQ');
                  void loadFriends();
                }}
                className={`inline-flex h-9 items-center justify-center gap-1 border-b-2 text-[10px] font-bold uppercase tracking-wider transition ${
                  tab === 'REQ'
                    ? 'border-[#E0313E] bg-[#1E0A0E] text-white'
                    : 'border-transparent text-[#8A909E] hover:text-white'
                }`}
              >
                Req
                {friendsData.incoming.length > 0 && (
                  <span className="rounded-full bg-[#E0313E] px-1.5 py-px font-mono text-[9px] font-bold leading-none text-white">
                    {friendsData.incoming.length > 9 ? '9+' : friendsData.incoming.length}
                  </span>
                )}
              </button>
            </div>

            {/* Active Room Notice */}
            {currentRoomCode && (
              <div className="border-b border-[#C9A25B]/25 bg-[#20170B]/70 px-4 py-1.5 font-mono text-[10px] text-[#F0CF89]">
                ROOM: <span className="font-bold text-white">{currentRoomCode}</span>
              </div>
            )}

            {/* Scrollable Directory */}
            <div className="flex-1 space-y-4 overflow-y-auto px-3.5 py-3.5">
              {tab === 'ONLINE' ? (
                <>
                  {/* Online Section */}
                  <section>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#6EE7B7]">
                        <UserCheck className="h-3.5 w-3.5" />
                        {t.online} ({online.length})
                      </span>
                    </div>

                    {online.length === 0 ? (
                      <p className="rounded border border-white/8 bg-black/40 px-3 py-3 text-center text-[11px] text-[#7F8694]">
                        {t.noOnlinePlayers}
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {online.map((p) => {
                          const pLower = p.name.trim().toLowerCase();
                          const isSelf = Boolean(selfLower && pLower === selfLower);
                          const alreadyInvited = Boolean(invitedNames[pLower]);
                          const isFriend = friendLowerSet.has(pLower);
                          const reqSent = sentReqNames[pLower] || outgoingLowerSet.has(pLower);
                          const busy = invitingName === p.name;
                          const sameRoom = Boolean(
                            currentRoomCode && p.inRoomCode && p.inRoomCode === currentRoomCode,
                          );
                          return (
                            <div
                              key={`on_${pLower}`}
                              className="flex items-center justify-between gap-1.5 rounded-md border border-white/12 bg-black/55 px-2.5 py-2"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  gameAudio.playClick();
                                  onOpenProfile?.(p.name);
                                }}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                              >
                                <span className="h-2 w-2 shrink-0 rounded-full bg-[#34D399] shadow-[0_0_7px_rgba(52,211,153,0.9)]" />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 truncate text-xs font-semibold text-white hover:underline">
                                    <span className="truncate">{p.name}</span>
                                    {isAuthorizedConsoleOwner(p.name) && <OwnerTag />}
                                    {isSelf && (
                                      <span className="shrink-0 font-mono text-[9px] text-[#F0CF89]">
                                        ({t.you})
                                      </span>
                                    )}
                                  </div>
                                  <div className="truncate font-mono text-[9.5px] text-[#9499A6]">
                                    {statusLabel(p)}
                                  </div>
                                </div>
                              </button>

                              {!isSelf && (
                                <div className="flex shrink-0 items-center gap-1">
                                  {onOpenWhisper && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        gameAudio.playClick();
                                        onClose();
                                        onOpenWhisper(p.name);
                                      }}
                                      aria-label={`Whisper ${p.name}`}
                                      title="Send private whisper"
                                      className="flex h-7 w-7 items-center justify-center rounded border border-white/14 bg-black/60 text-[#CBD0DA] hover:border-[#C9A25B]/70 hover:text-[#F0CF89]"
                                    >
                                      <MessageSquare className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  {!isAuthorizedConsoleOwner(p.name) && !isFriend && !reqSent && (
                                    <button
                                      type="button"
                                      onClick={() => void handleQuickFriendReq(p.name)}
                                      aria-label={`Add ${p.name} as friend`}
                                      title="Send friend request"
                                      className="flex h-7 w-7 items-center justify-center rounded border border-white/14 bg-black/60 text-[#CBD0DA] hover:border-[#C9A25B]/70 hover:text-[#F0CF89]"
                                    >
                                      <UserPlus className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  {!sameRoom && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleInviteClick(p.name)}
                                      className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[10px] font-bold uppercase tracking-wide transition ${
                                        alreadyInvited
                                          ? 'border-[#34D399]/55 bg-[#0C261D] text-[#6EE7B7]'
                                          : 'border-[#E0313E]/60 bg-[#2A0D12] text-[#FFB3B9] hover:bg-[#C81E2B] hover:text-white'
                                      } disabled:opacity-50`}
                                    >
                                      {alreadyInvited ? (
                                        <>
                                          <Check className="h-3 w-3" />
                                          {t.invited}
                                        </>
                                      ) : (
                                        <>
                                          <Send className="h-3 w-3" />
                                          {t.invite}
                                        </>
                                      )}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {online.length === 1 && otherOnlineCount === 0 && (
                          <p className="pt-1 text-center text-[10.5px] text-[#7F8694]">
                            {t.noOnlinePlayers}
                          </p>
                        )}
                      </div>
                    )}
                  </section>
                </>
              ) : tab === 'OFFLINE' ? (
                <>
                  {/* Offline Section */}
                  <section>
                    <div className="mb-2 flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#9499A6]">
                      <UserX className="h-3.5 w-3.5" />
                      {t.offline} ({offline.length})
                    </div>

                    {offline.length === 0 ? (
                      <p className="rounded border border-white/8 bg-black/35 px-3 py-3 text-center text-[11px] text-[#6F7584]">
                        {t.noOfflinePlayers}
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {offline.map((p) => {
                          const pLower = p.name.toLowerCase();
                          const isFriend = friendLowerSet.has(pLower);
                          const reqSent = sentReqNames[pLower] || outgoingLowerSet.has(pLower);
                          return (
                            <div
                              key={`off_${pLower}`}
                              className="flex items-center justify-between gap-2 rounded-md border border-white/8 bg-black/35 px-2.5 py-2 opacity-80"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  gameAudio.playClick();
                                  onOpenProfile?.(p.name);
                                }}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                              >
                                <span className="h-2 w-2 shrink-0 rounded-full bg-[#6B7280]" />
                                <span className="truncate text-xs font-medium text-[#CBD0DA] hover:text-white hover:underline">
                                  {p.name}
                                </span>
                                {isAuthorizedConsoleOwner(p.name) && <OwnerTag />}
                              </button>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <span className="font-mono text-[9.5px] text-[#7F8694]">
                                  {formatLastSeen(p.lastSeenAt)}
                                </span>
                                {onOpenWhisper && selfName.trim() && pLower !== selfLower && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      gameAudio.playClick();
                                      onClose();
                                      onOpenWhisper(p.name);
                                    }}
                                    aria-label={`Whisper ${p.name}`}
                                    title="Send private whisper"
                                    className="flex h-6 w-6 items-center justify-center rounded border border-white/12 bg-black/50 text-[#9499A6] hover:border-[#C9A25B]/70 hover:text-[#F0CF89]"
                                  >
                                    <MessageSquare className="h-3 w-3" />
                                  </button>
                                )}
                                {selfName.trim() &&
                                  pLower !== selfLower &&
                                  !isAuthorizedConsoleOwner(p.name) &&
                                  !isFriend &&
                                  !reqSent && (
                                    <button
                                      type="button"
                                      onClick={() => void handleQuickFriendReq(p.name)}
                                      aria-label={`Add ${p.name} as friend`}
                                      className="flex h-6 w-6 items-center justify-center rounded border border-white/12 bg-black/50 text-[#9499A6] hover:border-[#C9A25B]/70 hover:text-[#F0CF89]"
                                    >
                                      <UserPlus className="h-3 w-3" />
                                    </button>
                                  )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </>
              ) : (
                <>
                  {/* Add Friend by Nickname */}
                  <form onSubmit={handleAddFriendSubmit} className="space-y-1.5">
                    <label className="block font-mono text-[9.5px] font-bold uppercase tracking-wider text-[#C9A25B]">
                      Add Friend
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={friendSearchInput}
                        onChange={(e) => setFriendSearchInput(e.target.value)}
                        placeholder="Player nickname..."
                        maxLength={24}
                        className="h-8 min-w-0 flex-1 rounded border border-white/15 bg-black/60 px-2.5 text-xs text-white placeholder:text-[#6B7280] focus:border-[#C9A25B] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={friendBusy || !selfName.trim()}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded border border-[#C9A25B]/60 bg-[#C9A25B]/18 px-2.5 text-[10px] font-bold uppercase tracking-wide text-[#F6DFAC] hover:bg-[#C9A25B]/28 disabled:opacity-50"
                      >
                        <UserPlus className="h-3 w-3" />
                        Add
                      </button>
                    </div>
                  </form>

                  {/* Incoming Friend Requests */}
                  <section className="space-y-1.5">
                    <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#F0CF89]">
                      Requests ({friendsData.incoming.length})
                    </div>
                    {friendsData.incoming.length === 0 ? (
                      <p className="rounded border border-white/8 bg-black/40 px-3 py-3 text-center text-[11px] text-[#7F8694]">
                        No incoming friend requests.
                      </p>
                    ) : (
                      friendsData.incoming.map((req) => (
                        <div
                          key={req.profileId}
                          className="flex items-center justify-between gap-2 rounded-md border border-[#C9A25B]/45 bg-[#20170B]/75 px-2.5 py-2"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenProfile?.(req.name)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1.5 truncate text-xs font-bold text-white">
                              <span className="truncate">{req.name}</span>
                              {isAuthorizedConsoleOwner(req.name) && <OwnerTag />}
                            </div>
                            <div className="font-mono text-[9.5px] text-[#F0CF89]">
                              {req.rank.name} · IQ {req.iq}
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleAcceptFriend(req.name)}
                              className="inline-flex h-7 items-center rounded bg-emerald-600 px-2 text-[10px] font-bold text-white hover:bg-emerald-500"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeclineFriend(req.name, false)}
                              aria-label={`Delete request from ${req.name}`}
                              className="inline-flex h-7 items-center rounded border border-[#E0313E]/55 bg-[#2A0D12] px-2 text-[10px] font-bold text-[#FF9EA6] hover:bg-[#C81E2B] hover:text-white"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </section>

                  {/* Sent Outgoing Requests */}
                  {friendsData.outgoing.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#9499A6]">
                        Sent ({friendsData.outgoing.length})
                      </div>
                      {friendsData.outgoing.map((req) => (
                        <div
                          key={req.profileId}
                          className="flex items-center justify-between gap-2 rounded-md border border-white/10 bg-black/45 px-2.5 py-2"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenProfile?.(req.name)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-xs font-semibold text-[#E4E4E7]">{req.name}</div>
                            <div className="font-mono text-[9.5px] text-[#9499A6]">Pending approval</div>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeclineFriend(req.name, true)}
                            className="inline-flex h-7 shrink-0 items-center rounded border border-white/15 bg-black/60 px-2 text-[10px] font-bold text-[#CBD0DA] hover:border-[#E0313E]/60 hover:text-[#FF9EA6]"
                          >
                            Cancel
                          </button>
                        </div>
                      ))}
                    </section>
                  )}

                  {/* Friends List */}
                  <section className="space-y-1.5">
                    <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#CBD0DA]">
                      Friends ({friendsData.friends.length})
                    </div>
                    {friendsData.friends.length === 0 ? (
                      <p className="rounded border border-white/8 bg-black/40 px-3 py-4 text-center text-[11px] text-[#7F8694]">
                        No friends yet. Tap a player or the + icon to send a friend request.
                      </p>
                    ) : (
                      friendsData.friends.map((f) => {
                        const isOnline = onlineLowerSet.has(f.name.toLowerCase());
                        const confirming = confirmRemoveName === f.name;
                        return (
                          <div
                            key={f.profileId}
                            className="space-y-1.5 rounded-md border border-white/12 bg-black/55 px-2.5 py-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onOpenProfile?.(f.name)}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                              >
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${
                                    isOnline
                                      ? 'bg-[#34D399] shadow-[0_0_7px_rgba(52,211,153,0.9)]'
                                      : 'bg-[#6B7280]'
                                  }`}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 truncate text-xs font-semibold text-white hover:underline">
                                    <span className="truncate">{f.name}</span>
                                    {(f.isOwner || isAuthorizedConsoleOwner(f.name)) && <OwnerTag />}
                                  </div>
                                  <div className="truncate font-mono text-[9.5px] text-[#F0CF89]">
                                    {f.rank.name} · IQ {f.iq}
                                  </div>
                                </div>
                              </button>
                              <div className="flex shrink-0 items-center gap-1">
                                {onOpenWhisper && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      gameAudio.playClick();
                                      onClose();
                                      onOpenWhisper(f.name);
                                    }}
                                    aria-label={`Whisper ${f.name}`}
                                    title="Send private whisper"
                                    className="flex h-7 w-7 items-center justify-center rounded border border-white/12 bg-black/60 text-[#CBD0DA] hover:border-[#C9A25B]/70 hover:text-[#F0CF89]"
                                  >
                                    <MessageSquare className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {isOnline && (
                                  <button
                                    type="button"
                                    onClick={() => void handleInviteClick(f.name)}
                                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[#E0313E]/60 bg-[#2A0D12] px-2 text-[10px] font-bold uppercase text-[#FFB3B9] hover:bg-[#C81E2B] hover:text-white"
                                  >
                                    <Send className="h-3 w-3" />
                                    {t.invite}
                                  </button>
                                )}
                                {!f.isOwner && !isAuthorizedConsoleOwner(f.name) && (
                                  <button
                                    type="button"
                                    aria-label={`Remove ${f.name}`}
                                    onClick={() => setConfirmRemoveName(confirming ? null : f.name)}
                                    className="flex h-7 w-7 items-center justify-center rounded border border-white/12 bg-black/60 text-[#9499A6] hover:border-[#E0313E]/60 hover:text-[#FF9EA6]"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                            {confirming && (
                              <div className="flex items-center justify-between gap-2 rounded border border-[#E0313E]/40 bg-[#210A0E] px-2 py-1.5 text-[10px]">
                                <span className="text-[#FFD1D5]">Remove friend?</span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleRemoveFriend(f.name)}
                                    className="h-6 rounded bg-[#C81E2B] px-2 font-bold text-white"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveName(null)}
                                    className="h-6 rounded border border-white/15 bg-black/60 px-2 text-[#CBD0DA]"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </section>
                </>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
