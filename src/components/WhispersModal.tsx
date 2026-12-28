import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  MessageSquare,
  Search,
  Send,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  isAuthorizedConsoleOwner,
  type MenuDirectMessage,
  type MenuDmThreadSummary,
  type PresencePlayerView,
} from '../../shared/protocol.ts';
import {
  fetchDmThreadApi,
  fetchDmThreadsApi,
  sendMenuDmApi,
} from '../lib/api.ts';
import { gameAudio } from '../lib/audio.ts';

interface WhispersModalProps {
  open: boolean;
  selfName: string;
  initialPeerName?: string | null;
  ownerToken?: string | null;
  onlinePlayers: PresencePlayerView[];
  offlinePlayers?: PresencePlayerView[];
  refreshTick?: number;
  onClose: () => void;
  onOpenProfile?: (name: string) => void;
  onUnreadChange?: (count: number) => void;
}

function formatDmTime(ts: number): string {
  const diffMin = Math.floor(Math.max(0, Date.now() - ts) / 60000);
  if (diffMin < 1) return 'now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return `${Math.floor(diffHr / 24)}d`;
}

export function WhispersModal({
  open,
  selfName,
  initialPeerName = null,
  ownerToken = null,
  onlinePlayers,
  offlinePlayers = [],
  refreshTick = 0,
  onClose,
  onOpenProfile,
  onUnreadChange,
}: WhispersModalProps) {
  const [threads, setThreads] = useState<MenuDmThreadSummary[]>([]);
  const [listTab, setListTab] = useState<'chats' | 'players'>('chats');
  const [playerQuery, setPlayerQuery] = useState('');
  const [activePeer, setActivePeer] = useState<string | null>(initialPeerName);
  const [messages, setMessages] = useState<MenuDirectMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [newPeerInput, setNewPeerInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const cleanSelf = selfName.trim();
  const selfLower = cleanSelf.toLowerCase();
  const onlineSet = new Set(onlinePlayers.map((p) => p.name.toLowerCase()));

  // Build deduplicated All Players directory (online first, owner prioritized, excluding self)
  const seenNames = new Set<string>();
  const allPlayersDirectory: Array<PresencePlayerView & { isOnline: boolean }> = [];
  const pushPlayer = (p: PresencePlayerView, isOnline: boolean) => {
    const key = p.name.trim().toLowerCase();
    if (!key || key === selfLower || seenNames.has(key)) return;
    seenNames.add(key);
    allPlayersDirectory.push({ ...p, isOnline });
  };
  for (const p of onlinePlayers) pushPlayer(p, true);
  for (const p of offlinePlayers) pushPlayer(p, false);
  // Always ensure the Game Owner is visible in All Players for non-owners
  if (!isAuthorizedConsoleOwner(cleanSelf) && !seenNames.has('prapta')) {
    const ownerOnline = onlineSet.has('prapta');
    allPlayersDirectory.push({
      name: 'PRAPTA',
      online: ownerOnline,
      status: ownerOnline ? 'MENU' : 'OFFLINE',
      inRoomCode: null,
      lastSeenAt: Date.now(),
      isOnline: ownerOnline,
    });
  }
  allPlayersDirectory.sort((a, b) => {
    if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
    const aOwner = isAuthorizedConsoleOwner(a.name);
    const bOwner = isAuthorizedConsoleOwner(b.name);
    if (aOwner !== bOwner) return aOwner ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const normalizedQuery = playerQuery.trim().toLowerCase();
  const filteredPlayers = normalizedQuery
    ? allPlayersDirectory.filter((p) => p.name.toLowerCase().includes(normalizedQuery))
    : allPlayersDirectory;

  const loadThreads = useCallback(async () => {
    if (!cleanSelf) {
      setThreads([]);
      onUnreadChange?.(0);
      return;
    }
    try {
      const res = await fetchDmThreadsApi(cleanSelf);
      setThreads(res.threads);
      onUnreadChange?.(res.totalUnread);
    } catch {
      // keep previous threads quietly
    }
  }, [cleanSelf, onUnreadChange]);

  const loadConversation = useCallback(
    async (peerName: string) => {
      if (!cleanSelf || !peerName.trim()) {
        setMessages([]);
        return;
      }
      setLoadingThread(true);
      setError(null);
      try {
        const res = await fetchDmThreadApi(cleanSelf, peerName);
        setMessages(res.messages);
        void loadThreads();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load whispers.');
      } finally {
        setLoadingThread(false);
      }
    },
    [cleanSelf, loadThreads],
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    void loadThreads();
    if (initialPeerName && initialPeerName.trim().toLowerCase() !== selfLower) {
      setActivePeer(initialPeerName.trim());
    }
  }, [open, initialPeerName, selfLower, loadThreads]);

  useEffect(() => {
    if (!open || !activePeer) return;
    void loadConversation(activePeer);
  }, [open, activePeer, refreshTick, loadConversation]);

  useEffect(() => {
    if (!open) {
      void loadThreads();
    }
  }, [open, refreshTick, loadThreads]);

  useEffect(() => {
    if (open && activePeer) {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, open, activePeer]);

  if (!open) return null;

  const handleStartNewWhisper = (e: React.FormEvent) => {
    e.preventDefault();
    const target = newPeerInput.trim();
    if (!cleanSelf) {
      setError('Enter your player name first to send whispers.');
      return;
    }
    if (target.length < 2) {
      setError('Enter a valid nickname (at least 2 characters).');
      return;
    }
    if (target.toLowerCase() === selfLower) {
      setError('You cannot whisper to yourself.');
      return;
    }
    gameAudio.playClick();
    setError(null);
    setNewPeerInput('');
    setActivePeer(isAuthorizedConsoleOwner(target) ? 'PRAPTA' : target);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePeer || !cleanSelf) return;
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setError(null);
    try {
      const res = await sendMenuDmApi({
        fromName: cleanSelf,
        toName: activePeer,
        text,
        ownerToken,
      });
      gameAudio.playClick();
      setDraft('');
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message],
      );
      void loadThreads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send whisper.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Whispers and Private DMs"
        onClick={(e) => e.stopPropagation()}
        className="animate-dossier-in flex h-[min(86vh,560px)] w-full max-w-md flex-col overflow-hidden rounded-xl border border-[#C9A25B]/50 bg-[#0A0B0F] shadow-[0_0_45px_rgba(0,0,0,0.95)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 bg-[linear-gradient(90deg,rgba(26,12,16,0.95)_0%,rgba(12,12,18,0.98)_100%)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {activePeer && (
              <button
                type="button"
                aria-label="Back to conversations"
                onClick={() => {
                  gameAudio.playClick();
                  setActivePeer(null);
                  setError(null);
                }}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/12 bg-black/50 text-[#C8CCD6] hover:text-white"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <MessageSquare className="h-4.5 w-4.5 shrink-0 text-[#E0313E]" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate font-display text-lg font-semibold leading-tight text-white">
                  {activePeer ? activePeer : 'Whispers & Private DMs'}
                </h2>
                {activePeer && isAuthorizedConsoleOwner(activePeer) && (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-[#C9A25B]/75 bg-[#2B1F0A] px-1 py-px font-mono text-[8px] font-bold uppercase tracking-wider text-[#F5C542]">
                    <Crown className="h-2.5 w-2.5 fill-[#F5C542]/30" />
                    Owner
                  </span>
                )}
              </div>
              {activePeer && (
                <div className="flex items-center gap-1.5 font-mono text-[9.5px] text-[#9499A6]">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      onlineSet.has(activePeer.toLowerCase()) ? 'bg-[#34D399]' : 'bg-[#6B7280]'
                    }`}
                  />
                  {onlineSet.has(activePeer.toLowerCase()) ? 'Online now' : 'Offline · delivered to inbox'}
                  {onOpenProfile && (
                    <button
                      type="button"
                      onClick={() => onOpenProfile(activePeer)}
                      className="ml-1 text-[#F0CF89] hover:underline"
                    >
                      Profile
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            aria-label="Close whispers"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#9499A6] hover:bg-white/5 hover:text-white"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Error banner */}
        {error && (
          <div
            role="alert"
            className="border-b border-[#C81E2B]/40 bg-[#C81E2B]/14 px-4 py-2 text-xs text-[#F5B7BC]"
          >
            {error}
          </div>
        )}

        {!cleanSelf ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[#9499A6]">
            <MessageSquare className="h-8 w-8 text-[#C9A25B]/60" />
            <p>Enter your player name first to open private whispers and DMs.</p>
          </div>
        ) : !activePeer ? (
          /* Thread List & All Players View */
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Sub-tab toggle: Chats | All Players */}
            <div className="grid grid-cols-2 border-b border-white/10 bg-black/50 p-1">
              <button
                type="button"
                onClick={() => {
                  gameAudio.playClick();
                  setListTab('chats');
                }}
                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md font-mono text-[10.5px] font-bold uppercase tracking-wider transition ${
                  listTab === 'chats'
                    ? 'bg-[#2A0D12] text-[#F6DFAC] border border-[#C9A25B]/50'
                    : 'text-[#8E93A1] hover:text-white'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Chats ({threads.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  gameAudio.playClick();
                  setListTab('players');
                }}
                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md font-mono text-[10.5px] font-bold uppercase tracking-wider transition ${
                  listTab === 'players'
                    ? 'bg-[#102033] text-[#CBE0F7] border border-[#7BA7D7]/50'
                    : 'text-[#8E93A1] hover:text-white'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                All Players ({allPlayersDirectory.length})
              </button>
            </div>

            {listTab === 'chats' ? (
              <>
                <form onSubmit={handleStartNewWhisper} className="border-b border-white/10 p-3">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={newPeerInput}
                      onChange={(e) => setNewPeerInput(e.target.value)}
                      placeholder="Whisper to nickname..."
                      maxLength={24}
                      className="h-9 min-w-0 flex-1 rounded-md border border-white/14 bg-black/60 px-3 text-xs text-white placeholder:text-[#6B7280] focus:border-[#C9A25B] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-[#C9A25B]/60 bg-[#C9A25B]/18 px-3 text-[11px] font-bold uppercase tracking-wider text-[#F6DFAC] hover:bg-[#C9A25B]/28"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Chat
                    </button>
                  </div>
                </form>

                <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
                  {threads.length === 0 ? (
                    <div className="rounded-lg border border-white/10 bg-black/40 px-4 py-8 text-center text-xs text-[#7F8694]">
                      No whispers yet. Start a private chat above or switch to All Players.
                    </div>
                  ) : (
                    threads.map((th) => {
                      const isOnline = onlineSet.has(th.peerName.toLowerCase());
                      return (
                        <button
                          key={th.peerName.toLowerCase()}
                          type="button"
                          onClick={() => {
                            gameAudio.playClick();
                            setActivePeer(th.peerName);
                          }}
                          className={`flex w-full items-center justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-left transition ${
                            th.unreadCount > 0
                              ? 'border-[#E0313E]/55 bg-[#200B10] hover:bg-[#2A0E15]'
                              : 'border-white/10 bg-[#101217] hover:border-[#C9A25B]/45'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${
                                  isOnline ? 'bg-[#34D399]' : 'bg-[#525663]'
                                }`}
                              />
                              <span className="truncate text-xs font-bold text-white">
                                {th.peerName}
                              </span>
                              {th.peerIsOwner && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-[#C9A25B]/75 bg-[#2B1F0A] px-1 py-px font-mono text-[8px] font-bold uppercase tracking-wider text-[#F5C542]">
                                  <Crown className="h-2.5 w-2.5 fill-[#F5C542]/30" />
                                  Owner
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-[#9499A6]">
                              {th.lastMessage
                                ? `${th.lastMessage.fromName.toLowerCase() === selfLower ? 'You: ' : ''}${th.lastMessage.text}`
                                : th.peerIsOwner
                                  ? 'Whisper privately to the Game Owner'
                                  : 'Start a private whisper'}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            {th.lastMessage && (
                              <span className="font-mono text-[9px] text-[#7F8694]">
                                {formatDmTime(th.lastMessage.createdAt)}
                              </span>
                            )}
                            {th.unreadCount > 0 && (
                              <span className="flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-[#E0313E] px-1 font-mono text-[9px] font-bold leading-none text-white">
                                {th.unreadCount > 9 ? '9+' : th.unreadCount}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="border-b border-white/10 p-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
                    <input
                      type="text"
                      value={playerQuery}
                      onChange={(e) => setPlayerQuery(e.target.value)}
                      placeholder="Filter players..."
                      maxLength={24}
                      className="h-9 w-full rounded-md border border-white/14 bg-black/60 pr-3 pl-8 text-xs text-white placeholder:text-[#6B7280] focus:border-[#7BA7D7] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
                  {filteredPlayers.length === 0 ? (
                    <div className="rounded-lg border border-white/10 bg-black/40 px-4 py-8 text-center text-xs text-[#7F8694]">
                      No players match your search.
                    </div>
                  ) : (
                    filteredPlayers.map((p) => {
                      const isOwner = isAuthorizedConsoleOwner(p.name);
                      const statusLabel = !p.isOnline
                        ? 'Offline'
                        : p.status === 'IN_GAME'
                          ? `In Match${p.inRoomCode ? ` · ${p.inRoomCode}` : ''}`
                          : p.status === 'LOBBY'
                            ? `In Lobby${p.inRoomCode ? ` · ${p.inRoomCode}` : ''}`
                            : 'Online · Menu';
                      return (
                        <button
                          key={p.name.toLowerCase()}
                          type="button"
                          onClick={() => {
                            gameAudio.playClick();
                            setError(null);
                            setActivePeer(isOwner ? 'PRAPTA' : p.name);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#101217] px-3 py-2 text-left transition hover:border-[#C9A25B]/55 hover:bg-[#171923]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${
                                  p.isOnline ? 'bg-[#34D399]' : 'bg-[#525663]'
                                }`}
                              />
                              <span className="truncate text-xs font-bold text-white">
                                {p.name}
                              </span>
                              {isOwner && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-[#C9A25B]/75 bg-[#2B1F0A] px-1 py-px font-mono text-[8px] font-bold uppercase tracking-wider text-[#F5C542]">
                                  <Crown className="h-2.5 w-2.5 fill-[#F5C542]/30" />
                                  Owner
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 truncate font-mono text-[10px] text-[#8E93A1]">
                              {statusLabel}
                            </p>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[#C9A25B]/40 bg-[#C9A25B]/10 px-2 py-1 font-mono text-[9.5px] font-bold uppercase text-[#F6DFAC]">
                            <MessageSquare className="h-3 w-3" />
                            Whisper
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        ) : (
          /* Active Conversation View */
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 space-y-2 overflow-y-auto px-3.5 py-3">
              {loadingThread && messages.length === 0 ? (
                <div className="py-8 text-center font-mono text-[10.5px] text-[#8E93A1]">
                  Loading whispers...
                </div>
              ) : messages.length === 0 ? (
                <div className="rounded-lg border border-white/8 bg-black/40 px-4 py-6 text-center text-xs text-[#8E93A1]">
                  Send a private whisper to <span className="font-semibold text-white">{activePeer}</span>. Only you two can read this thread.
                </div>
              ) : (
                messages.map((m) => {
                  const isMine = m.fromName.toLowerCase() === selfLower;
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[82%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                          isMine
                            ? 'rounded-br-sm border border-[#E0313E]/45 bg-[#2B0E14] text-white'
                            : 'rounded-bl-sm border border-[#C9A25B]/35 bg-[#14161D] text-[#EAE4D7]'
                        }`}
                      >
                        <div className="break-words">{m.text}</div>
                        <div className="mt-1 text-right font-mono text-[8.5px] opacity-65">
                          {formatDmTime(m.createdAt)}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
            </div>

            <form
              onSubmit={handleSend}
              className="flex items-center gap-2 border-t border-white/10 bg-[#08090C] p-3"
            >
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={`Whisper to ${activePeer}...`}
                maxLength={400}
                className="h-10 min-w-0 flex-1 rounded-md border border-white/15 bg-black/70 px-3 text-xs text-white placeholder:text-[#6B7280] focus:border-[#E0313E] focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                aria-label="Send whisper"
                className="inline-flex h-10 shrink-0 items-center gap-1 rounded-md bg-[#C81E2B] px-3.5 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-[#E0313E] disabled:opacity-45"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
