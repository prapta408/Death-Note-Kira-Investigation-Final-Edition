import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Crown,
  Headphones,
  Link2,
  Lock,
  LogOut,
  Mic,
  MicOff,
  Play,
  Send,
  Settings,
  Trash2,
  UserMinus,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import { getModeConfig, type ClientMessage, type PresencePlayerView, type RoomViewState } from '../../shared/protocol.ts';
import { gameAudio, type AudioVolumes } from '../lib/audio.ts';
import { useI18n } from '../lib/i18n.tsx';
import { useHiddenTapTrigger } from '../lib/useHiddenTapTrigger.ts';
import type { VoiceChatController } from '../lib/useVoiceChat.ts';
import { AudioSettingsPanel } from './AudioSettingsPanel.tsx';
import { NetworkPingBadge } from './NetworkPingBadge.tsx';
import { PlayersDrawer } from './PlayersDrawer.tsx';
import { ShinigamiThemeBg } from './ShinigamiThemeBg.tsx';

interface LobbyViewProps {
  state: RoomViewState;
  sendMessage: (msg: ClientMessage) => void;
  onLeave: () => void;
  muted: boolean;
  onToggleMute: () => void;
  volumes: AudioVolumes;
  onChangeVolumes: (partial: Partial<AudioVolumes>) => void;
  voiceChat: VoiceChatController;
  onOpenAdmin?: () => void;
  wsPingMs?: number | null;
  onlinePlayers: PresencePlayerView[];
  offlinePlayers: PresencePlayerView[];
  ownerToken?: string | null;
  onInvitePlayer: (targetName: string) => Promise<boolean>;
  onOpenProfile?: (targetName: string) => void;
  onPresenceUpdated?: (online: PresencePlayerView[], offline: PresencePlayerView[]) => void;
}

function fmt(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function LobbyView({
  state,
  sendMessage,
  onLeave,
  muted,
  onToggleMute,
  volumes,
  onChangeVolumes,
  voiceChat,
  onOpenAdmin,
  wsPingMs = null,
  onlinePlayers,
  offlinePlayers,
  ownerToken = null,
  onInvitePlayer,
  onOpenProfile,
  onPresenceUpdated,
}: LobbyViewProps) {
  const { lang, setLang, t } = useI18n();
  const handleHiddenAdminTap = useHiddenTapTrigger(onOpenAdmin, 5, 3000);
  const [copied, setCopied] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmKickId, setConfirmKickId] = useState<string | null>(null);
  const [chatText, setChatText] = useState('');
  const [msgFlashCount, setMsgFlashCount] = useState(0);
  const seenMsgIdsRef = useRef<Set<string> | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const kickTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (kickTimerRef.current) window.clearTimeout(kickTimerRef.current);
    };
  }, []);

  const handleKickTap = (playerId: string) => {
    gameAudio.playClick();
    if (confirmKickId === playerId) {
      if (kickTimerRef.current) window.clearTimeout(kickTimerRef.current);
      setConfirmKickId(null);
      sendMessage({ type: 'HOST_KICK_PLAYER', targetId: playerId });
      return;
    }
    setConfirmKickId(playerId);
    if (kickTimerRef.current) window.clearTimeout(kickTimerRef.current);
    kickTimerRef.current = window.setTimeout(() => {
      setConfirmKickId((prev) => (prev === playerId ? null : prev));
    }, 3200);
  };

  useEffect(() => {
    if (seenMsgIdsRef.current === null) {
      seenMsgIdsRef.current = new Set(state.publicMessages.map((m) => m.id));
      return;
    }
    let incomingCount = 0;
    for (const msg of state.publicMessages) {
      if (seenMsgIdsRef.current.has(msg.id)) continue;
      seenMsgIdsRef.current.add(msg.id);
      if (msg.senderId !== state.self.id) {
        incomingCount += 1;
      }
    }
    if (incomingCount > 0) {
      gameAudio.playMessagePing(false, false);
      setMsgFlashCount((c) => c + incomingCount);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => {
        setMsgFlashCount(0);
      }, 4500);
    }
  }, [state.publicMessages, state.self.id]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [state.publicMessages.length]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  const selfPlayer = state.players.find((p) => p.id === state.self.id);
  const isHost = Boolean(selfPlayer?.isHost);
  const count = state.players.length;
  const max = state.settings.maxPlayers;
  const canStart = isHost && count === max;

  const copyTextSafe = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fall through to textarea fallback for restricted iframe contexts
    }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  };

  const handleCopyCode = async () => {
    const ok = await copyTextSafe(state.code);
    if (ok) {
      setCopied(true);
      gameAudio.playClick();
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleCopyInviteLink = async () => {
    const inviteUrl = `${window.location.origin}/?join=${encodeURIComponent(state.code)}`;
    const ok = await copyTextSafe(inviteUrl);
    if (ok) {
      setCopiedLink(true);
      gameAudio.playClick();
      window.setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatText.trim();
    if (!trimmed) return;
    sendMessage({ type: 'CHAT_PUBLIC', text: trimmed });
    setChatText('');
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#040406] text-[#E4E4E7]">
      <ShinigamiThemeBg />

      {/* Dramatic Lobby Header Ribbon */}
      <header className="dn-header-ribbon relative z-10 shrink-0 px-3 py-2 sm:px-4 sm:py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              onClick={handleHiddenAdminTap}
              className="truncate cursor-default whitespace-nowrap font-mono text-[10px] font-semibold tracking-[0.14em] uppercase text-[#D8B978] select-none"
            >
              {t.briefingRoom}
            </span>
            <NetworkPingBadge compact wsPingMs={wsPingMs} />
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleCopyCode}
              title="Copy room code"
              className="dn-game-card-brass inline-flex h-7 items-center gap-1 px-2 font-mono text-[10.5px] font-semibold tracking-wider text-[#F6DFAC]"
            >
              {state.code}
              {copied ? <Check className="h-3 w-3 text-[#7BA7D7]" /> : <Copy className="h-3 w-3 text-[#C9A25B]" />}
            </button>
            <button
              type="button"
              onClick={onLeave}
              aria-label={isHost ? 'Exit or disband lobby' : 'Leave lobby'}
              title={isHost ? 'Exit room' : 'Leave lobby'}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[#C81E2B]/55 bg-[#240B10] px-2 font-mono text-[10px] font-bold uppercase tracking-wider text-[#FFB3B9] transition-colors hover:border-[#E0313E] hover:bg-[#361018] hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span>Exit</span>
            </button>
          </div>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-white/8 pt-1.5">
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-lg leading-tight font-bold tracking-wide text-[#F4F4F5] sm:text-xl">
              {state.settings.name}
            </h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[10px] tabular-nums text-[#A1A7B3]">
              <span>{count}/{max} seats</span>
              <span aria-hidden="true" className="text-[#C9A25B]/60">·</span>
              <span>{fmt(state.settings.investigationSeconds)} / {fmt(state.settings.votingSeconds)}</span>
              <span aria-hidden="true" className="text-[#C9A25B]/60">·</span>
              <span className="text-[#E7C988]">
                {(() => {
                  const mc = getModeConfig(max);
                  return `${mc.cluesEnabled ? 'Clues' : 'No Clues'} · L ${mc.lSuspicionUses}/${mc.lChallengeUses}${
                    mc.misaShinigamiEyesUses > 0 ? ` · Misa ${mc.misaShinigamiEyesUses}` : ''
                  }`;
                })()}
              </span>
              {state.settings.hasPassword && (
                <>
                  <span aria-hidden="true" className="text-[#C9A25B]/60">·</span>
                  <Lock className="h-3 w-3 text-[#C9A25B]" />
                </>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleCopyInviteLink}
              title="Copy invite link for friends"
              aria-label="Copy invite link"
              className={`flex h-7 w-7 items-center justify-center rounded border transition-colors ${
                copiedLink
                  ? 'border-[#7BA7D7]/70 bg-[#142538] text-[#CBE0F7]'
                  : 'border-[#C81E2B]/45 bg-[#1D0B0E] text-[#FFB3B9] hover:border-[#E0313E]'
              }`}
            >
              {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              disabled={voiceChat.connecting}
              onClick={() => void voiceChat.toggleMicJoin()}
              title={
                !voiceChat.micJoined
                  ? 'Join voice chat microphone'
                  : voiceChat.micMuted
                    ? 'Unmute microphone'
                    : 'Mute microphone'
              }
              aria-label={
                !voiceChat.micJoined
                  ? 'Join voice chat microphone'
                  : voiceChat.micMuted
                    ? 'Unmute microphone'
                    : 'Mute microphone'
              }
              className={`flex h-7 w-7 items-center justify-center rounded border transition-colors disabled:opacity-50 ${
                voiceChat.micJoined && !voiceChat.micMuted
                  ? voiceChat.isSpeaking
                    ? 'dn-speaking-ring border-emerald-400 bg-emerald-950/75 text-emerald-200'
                    : 'border-emerald-400/70 bg-emerald-950/60 text-emerald-200'
                  : voiceChat.micJoined && voiceChat.micMuted
                    ? 'border-[#E0313E]/65 bg-[#2A0D12] text-[#FFB3B9]'
                    : 'border-white/12 bg-black/45 text-[#9499A6] hover:text-white'
              }`}
            >
              {voiceChat.micJoined && !voiceChat.micMuted ? (
                <Mic className="h-3.5 w-3.5" />
              ) : (
                <MicOff className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={voiceChat.toggleSpeaker}
              title={voiceChat.speakerEnabled && !muted ? 'Turn speaker off' : 'Turn speaker on'}
              aria-label={voiceChat.speakerEnabled && !muted ? 'Turn speaker off' : 'Turn speaker on'}
              className={`flex h-7 w-7 items-center justify-center rounded border transition-colors ${
                voiceChat.speakerEnabled && !muted
                  ? 'border-[#7BA7D7]/60 bg-[#102033] text-[#CBE0F7]'
                  : 'border-[#E0313E]/55 bg-[#250C10] text-[#FFB3B9]'
              }`}
            >
              {voiceChat.speakerEnabled && !muted ? (
                <Headphones className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Audio and voice settings"
              title="Audio & volume settings"
              className="flex h-7 w-7 items-center justify-center rounded border border-white/12 bg-black/45 text-[#9499A6] hover:text-white"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Scrollable Seat Grid */}
      <div className="relative z-10 flex-1 overflow-y-auto px-4 py-4">
        <div className="mb-3 flex items-center justify-between text-xs text-[#9499A6]">
          <span className="inline-flex items-center gap-1.5 font-semibold tracking-wide uppercase text-[#F4F4F5]">
            <Users className="h-3.5 w-3.5 text-[#E0313E]" />
            Agents ({count}/{max})
          </span>
          <span className="text-[10px] tracking-wider uppercase text-[#7F8694]">
            Roles Classified
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {Array.from({ length: max }).map((_, idx) => {
            const player = state.players[idx];
            if (!player) {
              return (
                <div
                  key={`empty_${idx}`}
                  className="flex h-14 items-center justify-between rounded-sm border border-dashed border-white/12 bg-black/35 px-3 text-[11px] text-[#59606F]"
                >
                  <span className="font-mono uppercase">Seat {idx + 1}</span>
                  <span>Open</span>
                </div>
              );
            }
            const isMe = player.id === state.self.id;
            const inVoice = state.voicePeerIds.includes(player.id);
            const isSpeaking = state.voiceSpeakingIds.includes(player.id);

            return (
              <div
                key={player.id}
                className={`flex h-14 items-center justify-between gap-2 px-3 transition-shadow ${
                  isMe ? 'dn-game-card-l' : 'dn-game-card'
                } ${isSpeaking ? 'dn-speaking-ring' : ''}`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded border font-display text-sm font-bold ${
                      isSpeaking
                        ? 'border-emerald-400 bg-emerald-950/70 text-emerald-200'
                        : isMe
                          ? 'border-[#7BA7D7]/60 bg-[#102033] text-[#CBE0F7]'
                          : 'border-white/14 bg-black/60 text-[#CBD0DA]'
                    }`}
                  >
                    {player.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="truncate text-xs font-semibold text-[#F4F4F5]">
                        {player.name}
                      </span>
                      {player.isHost && <Crown className="h-3 w-3 shrink-0 text-[#C9A25B]" />}
                      {inVoice && (
                        <Mic
                          className={`h-3 w-3 shrink-0 ${
                            isSpeaking ? 'text-emerald-400' : 'text-[#7BA7D7]'
                          }`}
                        />
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-[10px] text-[#8A909E]">
                      <span>
                        {isSpeaking
                          ? 'Speaking...'
                          : isMe
                            ? 'You'
                            : player.isBot
                              ? 'Bot'
                              : player.connected
                                ? 'Ready'
                                : 'Offline'}
                      </span>
                    </div>
                  </div>
                </div>

                {isHost && player.isBot && (
                  <button
                    type="button"
                    onClick={() => sendMessage({ type: 'HOST_REMOVE_BOT', botId: player.id })}
                    aria-label={`Remove ${player.name}`}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#6F7584] hover:text-[#E0313E]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                {isHost && !isMe && !player.isBot && (
                  <button
                    type="button"
                    onClick={() => handleKickTap(player.id)}
                    title={confirmKickId === player.id ? `Tap again to kick ${player.name}` : `Kick ${player.name}`}
                    aria-label={confirmKickId === player.id ? `Confirm kick ${player.name}` : `Kick ${player.name}`}
                    className={`flex h-7 shrink-0 items-center justify-center gap-1 rounded border text-[10px] font-bold uppercase transition-colors ${
                      confirmKickId === player.id
                        ? 'border-[#E0313E] bg-[#C81E2B] px-2 text-white shadow-[0_0_12px_rgba(224,49,62,0.55)]'
                        : 'w-7 border-[#E0313E]/45 bg-[#2A0D12] text-[#FFB3B9] hover:bg-[#C81E2B]/40'
                    }`}
                  >
                    <UserMinus className="h-3.5 w-3.5" />
                    {confirmKickId === player.id && <span>Kick?</span>}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Host Action Controls */}
        <div className="mt-5 space-y-2.5 border-t border-[#C81E2B]/20 pt-4">
          {isHost ? (
            <>
              <button
                type="button"
                disabled={!canStart}
                onClick={() => {
                  gameAudio.playIntroImpact();
                  sendMessage({ type: 'HOST_START_GAME' });
                }}
                className={`inline-flex h-12 w-full items-center justify-center gap-2 text-sm font-bold tracking-wider uppercase text-white ${
                  canStart
                    ? 'dn-btn-crimson'
                    : 'dn-game-card cursor-not-allowed opacity-55'
                }`}
              >
                <Play className="h-4 w-4" />
                {canStart ? 'Begin Investigation' : `Waiting for Players (${count}/${max})`}
              </button>
              {count < max && (
                <button
                  type="button"
                  onClick={() => {
                    gameAudio.playClick();
                    sendMessage({ type: 'HOST_FILL_BOTS' });
                  }}
                  className="dn-game-card-brass inline-flex h-10 w-full items-center justify-center gap-2 text-xs font-semibold tracking-wide text-[#F0CF89] transition-all hover:brightness-110"
                >
                  <Bot className="h-4 w-4 text-[#C9A25B]" />
                  Fill Empty Seats with Task Force Bots
                </button>
              )}
            </>
          ) : (
            <div className="dn-game-card px-4 py-3 text-center text-xs text-[#CBD0DA]">
              Waiting for the host to begin once <span className="font-mono text-white">{max}</span> agents assemble.
            </div>
          )}
        </div>
      </div>

      {/* Compact Lobby Chat Footer */}
      <section
        className={`relative z-10 flex h-48 shrink-0 flex-col border-t transition-colors ${
          msgFlashCount > 0
            ? 'animate-msg-highlight border-[#E0313E]'
            : 'border-[#C81E2B]/30 bg-[linear-gradient(180deg,rgba(11,10,15,0.92)_0%,rgba(6,6,9,0.96)_100%)]'
        }`}
      >
        <div className="flex items-center justify-between border-b border-white/8 px-4 py-1.5">
          <span className="text-[10px] font-bold tracking-[0.14em] uppercase text-[#9499A6]">
            Briefing Chat
          </span>
          {msgFlashCount > 0 && (
            <span className="animate-badge-pop inline-flex items-center gap-1 rounded-full bg-[#E0313E] px-2 py-0.5 font-mono text-[10px] font-bold text-white shadow-[0_0_12px_rgba(224,49,62,0.85)]">
              +{msgFlashCount} NEW
            </span>
          )}
        </div>
        <div
          className="flex-1 space-y-2 overflow-y-auto px-4 py-2"
          onClick={() => msgFlashCount > 0 && setMsgFlashCount(0)}
        >
          {state.publicMessages.length === 0 ? (
            <p className="py-4 text-center text-[11px] leading-relaxed text-[#7F8694]">
              Share <span className="font-mono font-semibold text-[#F0CF89]">{state.code}</span> or tap{' '}
              <span className="font-semibold text-[#FFB3B9]">Invite</span> so friends open this exact same link.
            </p>
          ) : (
            state.publicMessages.map((msg) => (
              <div key={msg.id} className="text-xs leading-snug">
                <span className="font-semibold text-[#F0CF89]">{msg.senderName}: </span>
                <span className="text-[#E4E4E7]">{msg.text}</span>
              </div>
            ))
          )}
          <div ref={chatEndRef} />
        </div>
        <form onSubmit={handleSendChat} className="flex items-center gap-2 border-t border-white/10 px-3 py-2">
          <input
            type="text"
            maxLength={400}
            value={chatText}
            onFocus={() => msgFlashCount > 0 && setMsgFlashCount(0)}
            onChange={(e) => setChatText(e.target.value)}
            placeholder="Briefing chat..."
            className="h-10 flex-1 rounded border border-white/14 bg-black/75 px-3 text-xs text-white placeholder-[#646B7A] focus:border-[#E0313E]/60 focus:outline-none"
          />
          <button
            type="submit"
            aria-label="Send message"
            className="dn-btn-crimson flex h-10 w-11 items-center justify-center text-white"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </section>

      {/* Audio & Voice Settings Modal */}
      {settingsOpen && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/82 p-4"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-dossier-in w-full max-w-sm rounded-lg border border-white/14 bg-[#101216] p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
              <h2 className="font-display text-xl font-bold text-white">Audio &amp; Voice Settings</h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close settings"
                className="flex h-8 w-8 items-center justify-center rounded border border-white/12 text-[#9499A6] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mb-3 space-y-1.5">
              <span className="block text-xs text-[#9499A6]">{t.language}</span>
              <div className="grid grid-cols-2 gap-1.5 rounded border border-white/12 bg-black/50 p-1">
                <button
                  type="button"
                  onClick={() => {
                    gameAudio.playClick();
                    setLang('en');
                  }}
                  className={`h-8 rounded text-xs font-bold transition ${
                    lang === 'en' ? 'dn-btn-crimson text-white' : 'text-[#9499A6] hover:text-white'
                  }`}
                >
                  {t.english}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    gameAudio.playClick();
                    setLang('bn');
                  }}
                  className={`h-8 rounded text-xs font-bold transition ${
                    lang === 'bn' ? 'dn-btn-crimson text-white' : 'text-[#9499A6] hover:text-white'
                  }`}
                >
                  {t.bangla}
                </button>
              </div>
            </div>
            <AudioSettingsPanel
              muted={muted}
              onToggleMute={onToggleMute}
              volumes={volumes}
              onChangeVolumes={onChangeVolumes}
              onTestSound={() => gameAudio.playMessagePing(true, false)}
              micJoined={voiceChat.micJoined}
              micMuted={voiceChat.micMuted}
              speakerEnabled={voiceChat.speakerEnabled}
              connecting={voiceChat.connecting}
              canUseMic
              peerCount={voiceChat.peerCount}
              onToggleMicJoin={() => void voiceChat.toggleMicJoin()}
              onToggleSpeaker={voiceChat.toggleSpeaker}
              onLeaveVoice={voiceChat.leaveVoice}
            />
          </div>
        </div>
      )}

      {/* Side Edge Online / Offline Players Drawer for Live Invites */}
      <PlayersDrawer
        open={drawerOpen}
        onOpen={() => setDrawerOpen(true)}
        onClose={() => setDrawerOpen(false)}
        online={onlinePlayers}
        offline={offlinePlayers}
        selfName={state.self.name}
        currentRoomCode={state.code}
        ownerToken={ownerToken}
        onInvitePlayer={onInvitePlayer}
        onOpenProfile={onOpenProfile}
        onPresenceUpdated={onPresenceUpdated}
      />
    </div>
  );
}
