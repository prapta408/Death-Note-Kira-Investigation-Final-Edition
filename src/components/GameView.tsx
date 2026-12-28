import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Crosshair,
  Eye,
  FastForward,
  FileText,
  Headphones,
  IdCard,
  Lock,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Moon,
  Scale,
  Search,
  Send,
  Settings,
  Shield,
  Skull,
  Sun,
  Users,
  Vote,
  VolumeX,
  X,
} from 'lucide-react';
import {
  DEATH_NOTE_COUNTDOWN_SECONDS,
  getModeConfig,
  ROLE_DEFINITIONS,
  type ClientMessage,
  type GamePhase,
  type RoleId,
  type RoomViewState,
} from '../../shared/protocol.ts';
import { gameAudio, type AudioVolumes } from '../lib/audio.ts';
import {
  computePhaseCountdownVisual,
  createPhaseTransitionCue,
  getPhaseDisplayLabel,
  getPhaseMood,
  type PhaseTransitionCue,
} from '../lib/phaseTransition.ts';
import { getPortraitFromLabel, getRolePortrait } from '../lib/roleArt.ts';
import type { RyukVoiceSnapshot } from '../lib/ryukVoice.ts';
import { useHiddenTapTrigger } from '../lib/useHiddenTapTrigger.ts';
import type { VoiceChatController } from '../lib/useVoiceChat.ts';
import { AudioSettingsPanel } from './AudioSettingsPanel.tsx';
import { PhaseTransitionOverlay } from './PhaseTransitionOverlay.tsx';
import { RoleRevealOverlay } from './RoleRevealOverlay.tsx';
import { RyukAnnouncementCard } from './RyukAnnouncementBanner.tsx';
import { ShinigamiThemeBg } from './ShinigamiThemeBg.tsx';
import type { ActiveChatViewInfo, OpenChatRequest } from '../App.tsx';

interface GameViewProps {
  state: RoomViewState;
  clockOffsetMs: number;
  sendMessage: (msg: ClientMessage) => void;
  onLeave: () => void;
  muted: boolean;
  onToggleMute: () => void;
  volumes: AudioVolumes;
  onChangeVolumes: (partial: Partial<AudioVolumes>) => void;
  voiceChat: VoiceChatController;
  openChatRequest?: OpenChatRequest | null;
  onActiveChatViewChange?: (info: ActiveChatViewInfo) => void;
  onTotalUnreadChange?: (count: number) => void;
  ryukVoiceState: RyukVoiceSnapshot;
  onPlayRyukVoice: (announcementId: string, voiceText?: string) => void;
  onOpenAdmin?: () => void;
}

type MobileTab = 'DOSSIER' | 'PLAYERS' | 'CHAT';
type ChatMode = 'DM' | 'PUBLIC';

function formatClock(msRemaining: number): string {
  const clamped = Math.max(0, Math.ceil(msRemaining / 1000));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function GameView({
  state,
  clockOffsetMs,
  sendMessage,
  onLeave,
  muted,
  onToggleMute,
  volumes,
  onChangeVolumes,
  voiceChat,
  openChatRequest,
  onActiveChatViewChange,
  onTotalUnreadChange,
  ryukVoiceState,
  onPlayRyukVoice,
  onOpenAdmin,
}: GameViewProps) {
  const handleHiddenAdminTap = useHiddenTapTrigger(onOpenAdmin, 5, 3000);
  const [nowMs, setNowMs] = useState(() => Date.now() + clockOffsetMs);
  const [mobileTab, setMobileTab] = useState<MobileTab>('DOSSIER');
  const [chatMode, setChatMode] = useState<ChatMode>('DM');
  const [activePeerId, setActivePeerId] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');

  // Ability inputs
  const [deathNoteInput, setDeathNoteInput] = useState('');
  const [abilityTargetId, setAbilityTargetId] = useState('');
  const [confirmDeathNote, setConfirmDeathNote] = useState(false);
  const [zoomRole, setZoomRole] = useState<RoleId | null>(null);
  const [showRoleCard, setShowRoleCard] = useState(false);
  const [initialRevealDone, setInitialRevealDone] = useState<string | null>(null);
  const [spectatingMatchId, setSpectatingMatchId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Unread chat notification counters (strictly incoming messages from other players)
  const [unreadPublicCount, setUnreadPublicCount] = useState(0);
  const [unreadDmByPeer, setUnreadDmByPeer] = useState<Record<string, number>>({});
  const seenPublicIdsRef = useRef<Set<string>>(new Set());
  const seenDmIdsRef = useRef<Set<string>>(new Set());
  const messageTrackingSeededRef = useRef<string | null>(null);
  const mobileTabRef = useRef<MobileTab>(mobileTab);
  const chatModeRef = useRef<ChatMode>(chatMode);
  const activePeerIdRef = useRef<string | null>(activePeerId);

  mobileTabRef.current = mobileTab;
  chatModeRef.current = chatMode;
  activePeerIdRef.current = activePeerId;

  const lastTickSecRef = useRef<number>(-1);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const lastHandledOpenSeqRef = useRef<number>(0);
  const prevPhaseRef = useRef<GamePhase | null>(null);
  const prevRoundRef = useRef<number | null>(null);
  const prevMatchRef = useRef<string | null>(null);
  const [transitionCue, setTransitionCue] = useState<PhaseTransitionCue | null>(null);
  const matchIdKey = state.matchId || `${state.id}:${state.round}`;
  const matchRevealKey = `${matchIdKey}:${state.self.role ?? ''}`;

  const handleTransitionComplete = useCallback(() => {
    setTransitionCue(null);
  }, []);

  // Report current open chat thread back to App.tsx so banners know whether player is reading it
  useEffect(() => {
    onActiveChatViewChange?.({ tab: mobileTab, mode: chatMode, peerId: activePeerId });
  }, [mobileTab, chatMode, activePeerId, onActiveChatViewChange]);

  // Jump straight to a DM thread or Public Chat when user taps a top message notification banner
  useEffect(() => {
    if (!openChatRequest || openChatRequest.seq === lastHandledOpenSeqRef.current) return;
    lastHandledOpenSeqRef.current = openChatRequest.seq;
    setShowRoleCard(false);
    setZoomRole(null);
    setChatMode(openChatRequest.mode);
    if (openChatRequest.mode === 'DM' && openChatRequest.peerId) {
      setActivePeerId(openChatRequest.peerId);
    }
    setMobileTab('CHAT');
  }, [openChatRequest]);

  // Automatically reveal the player's secret Role Info Card once right after roles are distributed (including rematches)
  useEffect(() => {
    if (
      state.self.role &&
      state.phase === 'INVESTIGATION' &&
      state.round === 1 &&
      initialRevealDone !== matchRevealKey
    ) {
      setShowRoleCard(true);
    }
  }, [state.phase, state.round, state.self.role, initialRevealDone, matchRevealKey]);

  // Smooth server-synced clock ticker (updates Death Note 40s bar & phase timer)
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now() + clockOffsetMs);
    }, 250);
    return () => window.clearInterval(id);
  }, [clockOffsetMs]);

  const phaseRemainingMs = state.phaseEndsAt ? state.phaseEndsAt - nowMs : 0;
  const dnRemainingMs = state.self.activeDeathNote
    ? state.self.activeDeathNote.executesAt - nowMs
    : 0;

  // Audio tick during final 5 seconds of phase
  useEffect(() => {
    const sec = Math.ceil(phaseRemainingMs / 1000);
    if (sec > 0 && sec <= 5 && sec !== lastTickSecRef.current) {
      lastTickSecRef.current = sec;
      gameAudio.playTick();
    }
  }, [phaseRemainingMs]);

  // Reset transient selection & countdown tick state on phase/round transitions and launch cinematic curtain
  useEffect(() => {
    const isNewMatch = prevMatchRef.current !== matchIdKey;
    const prevPhase = isNewMatch ? null : prevPhaseRef.current;
    const prevRound = isNewMatch ? null : prevRoundRef.current;

    prevMatchRef.current = matchIdKey;
    prevPhaseRef.current = state.phase;
    prevRoundRef.current = state.round;
    document.body.dataset.phase = state.phase;

    const cue = createPhaseTransitionCue(
      prevPhase,
      prevRound,
      state.phase,
      state.round,
      matchIdKey,
    );
    if (cue) {
      setTransitionCue(cue);
    }

    setAbilityTargetId('');
    setConfirmDeathNote(false);
    lastTickSecRef.current = -1;
    if (state.phase === 'VOTING') {
      setChatMode('PUBLIC');
    }
  }, [matchIdKey, state.phase, state.round]);

  const otherPublicAlivePlayers = useMemo(
    () => state.players.filter((p) => p.id !== state.self.id && p.alive),
    [state.players, state.self.id],
  );

  // Keep activePeerId pointing to an alive player if the selected peer dies publicly
  useEffect(() => {
    const stillAlive = activePeerId
      ? otherPublicAlivePlayers.some((p) => p.id === activePeerId)
      : false;
    if (!stillAlive) {
      setActivePeerId(otherPublicAlivePlayers[0]?.id ?? null);
    }
  }, [activePeerId, otherPublicAlivePlayers]);

  // Detect newly arrived public & DM messages from other players -> increment unread badges + play ting sound
  useEffect(() => {
    // On first snapshot for a match (e.g. reconnecting mid-game), seed seen IDs so old history doesn't spam pings.
    // Round 1 starts with 0 messages, so the very first message still alerts immediately.
    if (messageTrackingSeededRef.current !== matchIdKey) {
      messageTrackingSeededRef.current = matchIdKey;
      seenPublicIdsRef.current = new Set(state.publicMessages.map((m) => m.id));
      const initialDm = new Set<string>();
      for (const list of Object.values(state.dmThreads)) {
        for (const m of list) initialDm.add(m.id);
      }
      seenDmIdsRef.current = initialDm;
      setUnreadPublicCount(0);
      setUnreadDmByPeer({});
      return;
    }

    let newPublicUnread = 0;
    let newPublicFromOther = false;
    const viewingPublic = mobileTabRef.current === 'CHAT' && chatModeRef.current === 'PUBLIC';

    for (const msg of state.publicMessages) {
      if (seenPublicIdsRef.current.has(msg.id)) continue;
      seenPublicIdsRef.current.add(msg.id);
      if (msg.senderId === state.self.id) continue;
      newPublicFromOther = true;
      if (!viewingPublic) {
        newPublicUnread += 1;
      }
    }

    const dmIncrements: Record<string, number> = {};
    let newDmFromOther = false;
    const viewingDm = mobileTabRef.current === 'CHAT' && chatModeRef.current === 'DM';

    for (const [peerId, list] of Object.entries(state.dmThreads)) {
      for (const msg of list) {
        if (seenDmIdsRef.current.has(msg.id)) continue;
        seenDmIdsRef.current.add(msg.id);
        if (msg.senderId === state.self.id) continue;
        newDmFromOther = true;
        if (!(viewingDm && activePeerIdRef.current === peerId)) {
          dmIncrements[peerId] = (dmIncrements[peerId] ?? 0) + 1;
        }
      }
    }

    if (newPublicUnread > 0) {
      setUnreadPublicCount((prev) => prev + newPublicUnread);
    }

    if (Object.keys(dmIncrements).length > 0) {
      setUnreadDmByPeer((prev) => {
        const next = { ...prev };
        for (const [pid, inc] of Object.entries(dmIncrements)) {
          next[pid] = (next[pid] ?? 0) + inc;
        }
        return next;
      });
    }

    // Fallback chime (throttled in audio engine) in case a message arrived via STATE sync without CHAT_ALERT
    if (newDmFromOther) {
      gameAudio.playMessagePing(true, viewingDm && newPublicUnread === 0);
    } else if (newPublicFromOther) {
      gameAudio.playMessagePing(false, viewingPublic);
    }
  }, [matchIdKey, state.publicMessages, state.dmThreads, state.self.id]);

  // Clear unread counts immediately as soon as the player opens that exact chat channel
  useEffect(() => {
    if (mobileTab !== 'CHAT') return;
    if (chatMode === 'PUBLIC') {
      setUnreadPublicCount((prev) => (prev === 0 ? prev : 0));
    } else if (activePeerId) {
      setUnreadDmByPeer((prev) => {
        if (!prev[activePeerId]) return prev;
        const next = { ...prev };
        delete next[activePeerId];
        return next;
      });
    }
  }, [mobileTab, chatMode, activePeerId]);

  const unreadDmTotal = useMemo(
    () => Object.values(unreadDmByPeer).reduce((sum, n) => sum + n, 0),
    [unreadDmByPeer],
  );
  const totalUnreadMessages = unreadDmTotal + unreadPublicCount;

  useEffect(() => {
    onTotalUnreadChange?.(totalUnreadMessages);
  }, [totalUnreadMessages, onTotalUnreadChange]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [state.publicMessages.length, activePeerId, state.dmThreads]);

  const selfPlayerPublic = state.players.find((p) => p.id === state.self.id);
  const isHost = Boolean(selfPlayerPublic?.isHost);
  const modeConfig = getModeConfig(state.players.length || state.settings.maxPlayers);
  const myRoleDef = state.self.role ? ROLE_DEFINITIONS[state.self.role] : null;
  const isAlive = state.self.alive;
  const isSpectating = !isAlive && spectatingMatchId === matchIdKey;
  const isVoting = state.phase === 'VOTING';
  const isInvestigation = state.phase === 'INVESTIGATION';
  const isResolution = state.phase === 'RESOLUTION';

  const usedShinigamiTargets = useMemo(
    () => new Set(state.self.shinigamiEyesUsedTargetIds ?? []),
    [state.self.shinigamiEyesUsedTargetIds],
  );
  const usedSuspicionTargets = useMemo(
    () => new Set(state.self.suspicionUsedTargetIds ?? []),
    [state.self.suspicionUsedTargetIds],
  );
  const usedChallengeTargets = useMemo(
    () => new Set(state.self.directChallengeUsedTargetIds ?? []),
    [state.self.directChallengeUsedTargetIds],
  );

  const playerNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of state.players) map.set(p.id, p.name);
    return map;
  }, [state.players]);

  const activeDmList = activePeerId ? state.dmThreads[activePeerId] ?? [] : [];
  const activePeer = state.players.find((p) => p.id === activePeerId);

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAlive) return;
    const text = chatInput.trim();
    if (!text) return;
    if (chatMode === 'PUBLIC') {
      sendMessage({ type: 'CHAT_PUBLIC', text });
    } else if (activePeerId) {
      sendMessage({ type: 'CHAT_DM', targetId: activePeerId, text });
    }
    setChatInput('');
  };

  const handleSubmitDeathNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAlive || !deathNoteInput.trim()) return;
    if (!confirmDeathNote) {
      setConfirmDeathNote(true);
      return;
    }
    gameAudio.playDeathNoteLock();
    sendMessage({ type: 'ABILITY_DEATH_NOTE', targetName: deathNoteInput.trim() });
    setDeathNoteInput('');
    setConfirmDeathNote(false);
  };

  const phaseMood = getPhaseMood(state.phase);
  const phaseTitle = getPhaseDisplayLabel(state.phase);
  const phaseTotalSeconds =
    state.phase === 'INVESTIGATION'
      ? state.settings.investigationSeconds
      : state.phase === 'VOTING'
        ? state.settings.votingSeconds
        : 10;
  const countdownVisual = computePhaseCountdownVisual(phaseRemainingMs, phaseTotalSeconds);
  const timerUrgent = countdownVisual.isUrgent;

  const latestElimination = useMemo(
    () => [...state.announcements].reverse().find((a) => Boolean(a.elimination)) ?? null,
    [state.announcements],
  );

  // Render Dossier & Abilities Panel
  const dossierPanel = (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      {latestElimination && (
        <RyukAnnouncementCard
          announcement={latestElimination}
          voiceState={ryukVoiceState}
          muted={muted}
          onPlayVoice={onPlayRyukVoice}
          compact
        />
      )}

      {/* Classified Identity Card (Strictly self only) */}
      {myRoleDef && state.self.role && (
        <section
          className={`p-3.5 ${
            myRoleDef.team === 'KIRA' ? 'dn-game-card-kira' : 'dn-game-card-l'
          }`}
        >
          <div className="flex items-start gap-3.5">
            <button
              type="button"
              onClick={() => setZoomRole(state.self.role)}
              aria-label={`View full portrait of ${myRoleDef.displayName}`}
              className={`relative h-24 w-24 shrink-0 overflow-hidden rounded border-2 bg-black shadow-xl transition-transform active:scale-95 ${
                myRoleDef.team === 'KIRA'
                  ? 'border-[#E0313E]/85 shadow-[0_0_18px_rgba(224,49,62,0.35)]'
                  : 'border-[#7BA7D7]/80 shadow-[0_0_18px_rgba(123,167,215,0.28)]'
              }`}
            >
              <img
                src={getRolePortrait(state.self.role) ?? ''}
                alt={myRoleDef.displayName}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover object-top"
              />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span
                  className={`text-[10px] font-bold tracking-[0.16em] uppercase ${
                    myRoleDef.team === 'KIRA' ? 'text-[#FF7A85]' : 'text-[#9BC4F0]'
                  }`}
                >
                  {myRoleDef.team === 'KIRA' ? 'Team Kira' : 'Team L'}
                </span>
                <span className="text-[10px] font-medium uppercase tracking-wider text-[#9499A6]">
                  {myRoleDef.shortTitle}
                </span>
              </div>
              <h2 className="mt-1 font-display text-2xl leading-none font-bold tracking-wide text-white">
                {myRoleDef.displayName}
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-[#D8DCE5]">
                {myRoleDef.summary}
              </p>
              <button
                type="button"
                onClick={() => {
                  gameAudio.playClick();
                  setShowRoleCard(true);
                }}
                className="mt-2.5 inline-flex h-8 items-center gap-1.5 rounded border border-white/20 bg-black/60 px-2.5 text-[10px] font-bold tracking-wider uppercase text-[#F4F4F5] transition-colors hover:border-[#E0313E]/70 hover:text-white"
              >
                <IdCard className="h-3.5 w-3.5 text-[#E7C988]" />
                View Full Role Card
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Active Death Note 40s Countdown (ONLY visible to Light Yagami!) */}
      {state.self.activeDeathNote && (
        <section className="dn-notebook-panel p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-bold tracking-wider uppercase text-[#FF8C94]">
              <Skull className="h-3.5 w-3.5" />
              Death Note Active
            </span>
            <span className="animate-urgent-pulse font-mono text-base font-bold tabular-nums text-[#E0313E]">
              {Math.max(0, dnRemainingMs / 1000).toFixed(1)}s
            </span>
          </div>
          <p className="mt-1.5 text-xs text-[#F4F4F5]">
            Inscribed: <span className="font-bold text-[#FF9EA6]">{state.self.activeDeathNote.targetName}</span> · Heart attack imminent
          </p>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full border border-[#E0313E]/30 bg-black/70">
            <div
              className="h-full bg-[linear-gradient(90deg,#7F0E17_0%,#E0313E_75%,#FF8C94_100%)] transition-[width] duration-200"
              style={{
                width: `${Math.max(
                  0,
                  Math.min(100, (dnRemainingMs / (DEATH_NOTE_COUNTDOWN_SECONDS * 1000)) * 100),
                )}%`,
              }}
            />
          </div>
        </section>
      )}

      {/* Active Ability Consoles */}
      {isAlive && state.self.role === 'LIGHT_YAGAMI' && isInvestigation && !state.self.deathNoteUsedThisRound && (
        <section className="dn-notebook-panel space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-display text-lg font-bold tracking-wide text-white">
              <Skull className="h-4 w-4 text-[#E0313E]" />
              Death Note
            </h3>
            <span className="font-mono text-[10px] tracking-wider uppercase text-[#FF8C94]">
              1 / round · 40s delay
            </span>
          </div>

          <form onSubmit={handleSubmitDeathNote} className="space-y-2.5">
            <input
              type="text"
              value={deathNoteInput}
              onChange={(e) => {
                setDeathNoteInput(e.target.value);
                setConfirmDeathNote(false);
              }}
              placeholder="Inscribe exact player name..."
              className="h-11 w-full rounded border border-[#E0313E]/45 bg-black/80 px-3 font-display text-base tracking-wide text-[#F4F4F5] placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5">
              {otherPublicAlivePlayers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setDeathNoteInput(p.name);
                    setConfirmDeathNote(false);
                  }}
                  className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors ${
                    deathNoteInput.toLowerCase() === p.name.toLowerCase()
                      ? 'border-[#E0313E] bg-[#C81E2B]/35 text-white'
                      : 'border-white/12 bg-black/60 text-[#CBD0DA] hover:border-[#E0313E]/55'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
            <button
              type="submit"
              disabled={!deathNoteInput.trim()}
              className="dn-btn-crimson h-11 w-full text-xs font-bold tracking-wider uppercase text-white disabled:opacity-40"
            >
              {confirmDeathNote
                ? `Seal Fate: ${deathNoteInput.trim()}`
                : 'Write Name in Death Note'}
            </button>
          </form>
        </section>
      )}

      {isAlive && state.self.role === 'MISA_AMANE' && isInvestigation && (state.self.shinigamiEyesMax ?? modeConfig.misaShinigamiEyesUses) > 0 && (
        <section className="dn-game-card-kira dn-panel-glow space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-display text-lg font-bold text-white">
              <Eye className="h-4 w-4 text-[#E0313E]" />
              Shinigami Eyes
            </h3>
            <span className="font-mono text-xs font-semibold tabular-nums text-[#FF9EA6]">
              {state.self.shinigamiEyesRemaining}/{state.self.shinigamiEyesMax ?? modeConfig.misaShinigamiEyesUses} left
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-[#D8DCE5]">
            Reveals a different player&apos;s exact character identity privately.
          </p>
          <div className="flex gap-2">
            <select
              value={abilityTargetId}
              onChange={(e) => setAbilityTargetId(e.target.value)}
              className="h-11 flex-1 rounded border border-[#E0313E]/35 bg-black/80 px-3 text-xs text-[#F4F4F5] focus:outline-none"
            >
              <option value="">Select new player to inspect...</option>
              {otherPublicAlivePlayers
                .filter((p) => !usedShinigamiTargets.has(p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={!abilityTargetId || state.self.shinigamiEyesRemaining <= 0}
              onClick={() => {
                gameAudio.playClick();
                sendMessage({ type: 'ABILITY_SHINIGAMI_EYES', targetId: abilityTargetId });
                setAbilityTargetId('');
              }}
              className="dn-btn-crimson h-11 whitespace-nowrap px-4 text-xs font-bold uppercase text-white disabled:opacity-40"
            >
              Inspect
            </button>
          </div>
        </section>
      )}

      {isAlive && state.self.role === 'L' && isInvestigation && (
        <section className="dn-game-card-l dn-panel-glow space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-display text-lg font-bold text-white">
              <Search className="h-4 w-4 text-[#7BA7D7]" />
              Suspicion Check
            </h3>
            <span className="font-mono text-xs font-semibold tabular-nums text-[#9BC4F0]">
              {state.self.suspicionRemaining}/{state.self.suspicionMax ?? modeConfig.lSuspicionUses} left
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-[#D8DCE5]">
            Investigate a different player privately during this round.
          </p>
          <div className="flex gap-2">
            <select
              value={abilityTargetId}
              onChange={(e) => setAbilityTargetId(e.target.value)}
              className="h-11 flex-1 rounded border border-[#7BA7D7]/35 bg-black/80 px-3 text-xs text-[#F4F4F5] focus:outline-none"
            >
              <option value="">Select new player to check...</option>
              {otherPublicAlivePlayers
                .filter((p) => !usedSuspicionTargets.has(p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={!abilityTargetId || state.self.suspicionRemaining <= 0}
              onClick={() => {
                gameAudio.playClick();
                sendMessage({ type: 'ABILITY_SUSPICION', targetId: abilityTargetId });
                setAbilityTargetId('');
              }}
              className="dn-btn-forensic h-11 whitespace-nowrap px-4 text-xs font-bold uppercase text-white disabled:opacity-40"
            >
              Check
            </button>
          </div>
        </section>
      )}

      {isAlive && state.self.role === 'L' && isVoting && (
        <section className="dn-game-card-l dn-panel-glow space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-display text-lg font-bold text-white">
              <Crosshair className="h-4 w-4 text-[#7BA7D7]" />
              Direct Challenge
            </h3>
            <span className="font-mono text-xs font-semibold tabular-nums text-[#9BC4F0]">
              {state.self.directChallengeRemaining}/{state.self.directChallengeMax ?? modeConfig.lChallengeUses} left
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[#CBD0DA]">
            During Voting Phase only. Strike a different suspect: Team Kira is eliminated &amp; publicly exposed; Team L causes a silent no-op.
          </p>
          <div className="flex gap-2">
            <select
              value={abilityTargetId}
              onChange={(e) => setAbilityTargetId(e.target.value)}
              className="h-11 flex-1 rounded border border-[#7BA7D7]/35 bg-black/80 px-3 text-xs text-[#F4F4F5] focus:outline-none"
            >
              <option value="">Select new suspect to challenge...</option>
              {otherPublicAlivePlayers
                .filter((p) => !usedChallengeTargets.has(p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={!abilityTargetId || state.self.directChallengeRemaining <= 0}
              onClick={() => {
                gameAudio.playAlert('forensic');
                sendMessage({ type: 'ABILITY_DIRECT_CHALLENGE', targetId: abilityTargetId });
                setAbilityTargetId('');
              }}
              className="dn-btn-forensic h-11 whitespace-nowrap px-4 text-xs font-bold uppercase text-white disabled:opacity-40"
            >
              Strike
            </button>
          </div>
        </section>
      )}

      {/* Starting Clues & Secret Alerts */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-xs font-bold tracking-[0.14em] uppercase text-[#E7C988]">
            <Shield className="h-3.5 w-3.5 text-[#C9A25B]" />
            Case Clues &amp; Alerts
          </h3>
          <div className="flex items-center gap-2">
            <span className="rounded border border-white/12 bg-black/55 px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-wider text-[#B8BEC9]">
              {modeConfig.playerCount}P · {modeConfig.cluesEnabled ? 'Script Clues' : 'No Clues'}
            </span>
            <span className="font-mono text-xs tabular-nums text-[#9499A6]">
              {state.self.clues.length}
            </span>
          </div>
        </div>

        {state.self.clues.length === 0 ? (
          <div className="dn-game-card p-3.5 text-xs leading-relaxed text-[#9499A6]">
            {modeConfig.cluesEnabled
              ? 'No starting clues are assigned to your role in this mode. Rely on communication, abilities, observation, and deduction.'
              : `No starting clues in ${modeConfig.playerCount}-Player Mode. Rely on voice comms, private DMs, voting patterns, and Ryuk alerts.`}
          </div>
        ) : (
          <div className="space-y-2.5">
            {state.self.clues.map((clue) => {
              const isAlert = clue.kind === 'ALERT';
              const isPair = clue.kind === 'PAIR';
              const isGroup = clue.kind === 'GROUP';
              const isMystery = clue.kind === 'MYSTERY';
              const clueArt = isMystery ? null : getPortraitFromLabel(clue.roleLabel);
              const isConfirmedKira =
                !isMystery &&
                (clue.roleLabel === 'Light Yagami' ||
                  clue.roleLabel === 'Misa Amane' ||
                  clue.roleLabel === 'Fake Kira');

              return (
                <div
                  key={clue.id}
                  className={`p-3.5 transition-transform duration-150 ${
                    isAlert || isConfirmedKira
                      ? 'dn-game-card-kira'
                      : isPair || isMystery
                        ? 'dn-game-card-brass'
                        : 'dn-game-card-l'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {clueArt ? (
                      <img
                        src={clueArt}
                        alt={clue.roleLabel ?? clue.title}
                        referrerPolicy="no-referrer"
                        className="h-14 w-14 shrink-0 rounded border border-white/25 bg-black object-cover object-top shadow-md"
                      />
                    ) : (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded border border-[#C9A25B]/50 bg-black/80 font-display text-lg font-bold text-[#F0CF89] shadow-[inset_0_0_14px_rgba(201,162,91,0.16)]">
                        {isPair ? '1/2' : isGroup ? '1/3' : '?'}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate text-xs font-bold tracking-wide ${
                            isAlert
                              ? 'text-[#FF8C94]'
                              : isPair || isMystery
                                ? 'text-[#F0CF89]'
                                : isGroup
                                  ? 'text-[#A8CBEF]'
                                  : isConfirmedKira
                                    ? 'text-[#FFB3B9]'
                                    : 'text-[#B8D4F2]'
                          }`}
                        >
                          {clue.title}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] uppercase text-[#9499A6]">
                          {isPair
                            ? 'Pair'
                            : isGroup
                              ? 'Group'
                              : isMystery
                                ? 'Lead'
                                : isAlert
                                  ? 'Alert'
                                  : 'Confirmed'}
                        </span>
                      </div>

                      {isPair && clue.playerNames.length === 2 ? (
                        <div className="mt-2 flex items-center gap-2 text-sm font-semibold text-white">
                          <span className="flex-1 truncate rounded border border-white/15 bg-black/60 px-2 py-1 text-center">
                            {clue.playerNames[0]}
                          </span>
                          <span className="text-[10px] font-bold text-[#E7C988]">OR</span>
                          <span className="flex-1 truncate rounded border border-white/15 bg-black/60 px-2 py-1 text-center">
                            {clue.playerNames[1]}
                          </span>
                        </div>
                      ) : isGroup ? (
                        <div className="mt-2 grid grid-cols-1 gap-1">
                          {clue.playerNames.map((name, idx) => (
                            <div
                              key={`${clue.id}_${idx}`}
                              className="flex items-center gap-2 rounded border border-white/12 bg-black/55 px-2.5 py-1 text-xs font-medium text-[#F4F4F5]"
                            >
                              <span className="font-mono text-[10px] text-[#7BA7D7]">{idx + 1}.</span>
                              <span className="truncate">{name}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2">
                          <span className="text-base font-bold text-white">
                            {clue.playerNames[0]}
                          </span>
                          {!isMystery && clue.roleLabel && (
                            <span
                              className={`text-xs font-semibold ${
                                isConfirmedKira ? 'text-[#FF7A85]' : 'text-[#8EC0F5]'
                              }`}
                            >
                              is {clue.roleLabel}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <p className="mt-2.5 border-t border-white/10 pt-2 text-xs leading-relaxed text-[#D8DCE5]">
                    {clue.description}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Private Event Log */}
      {state.self.privateEvents.length > 0 && (
        <section className="space-y-2 border-t border-white/10 pt-4">
          <h3 className="text-xs font-bold tracking-[0.14em] uppercase text-[#CBD0DA]">
            Private Intelligence Log
          </h3>
          <div className="space-y-2">
            {[...state.self.privateEvents].reverse().map((ev) => (
              <div
                key={ev.id}
                className={`px-3.5 py-2.5 text-xs ${
                  ev.tone === 'crimson'
                    ? 'dn-game-card-kira text-[#FFB3B9]'
                    : ev.tone === 'brass'
                      ? 'dn-game-card-brass text-[#F2D99D]'
                      : ev.tone === 'forensic'
                        ? 'dn-game-card-l text-[#CBE0F7]'
                        : 'dn-game-card text-[#CBD0DA]'
                }`}
              >
                <div className="font-semibold text-[#F4F4F5]">{ev.title}</div>
                <p className="mt-0.5 leading-relaxed">{ev.body}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );

  // Render Task Force Players, Blind Voting & Ryuk Announcements
  const playersPanel = (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      {latestElimination && (
        <RyukAnnouncementCard
          announcement={latestElimination}
          voiceState={ryukVoiceState}
          muted={muted}
          onPlayVoice={onPlayRyukVoice}
          compact
        />
      )}

      {/* Blind Vote Status Bar during Voting Round */}
      {isVoting && (
        <div className="dn-game-card-kira flex flex-wrap items-center justify-between gap-3 p-3.5">
          <div>
            <h3 className="font-display text-2xl leading-none font-bold text-white">
              Blind Voting Open
            </h3>
            <p className="mt-1 text-[11px] tabular-nums text-[#FFB3B9]">
              {state.votesCastCount}/{state.alivePublicCount} cast · Resolves instantly when all vote
            </p>
          </div>
          {isAlive && (
            <button
              type="button"
              onClick={() => {
                gameAudio.playClick();
                sendMessage({ type: 'CAST_VOTE', targetId: 'SKIP' });
              }}
              className={`h-10 whitespace-nowrap rounded border px-3.5 text-xs font-bold tracking-wide uppercase transition-colors ${
                state.self.myVote === 'SKIP'
                  ? 'border-[#7BA7D7] bg-[#7BA7D7]/30 text-white'
                  : 'border-white/20 bg-black/60 text-[#E4E4E7] hover:border-white/40'
              }`}
            >
              {state.self.myVote === 'SKIP' ? 'Skipped' : 'Skip Vote'}
            </button>
          )}
        </div>
      )}

      {/* Revealed Vote Tally Summary (ONLY shown after Voting Round ends) */}
      {!isVoting && state.lastVoteResult && (
        <section className="dn-game-card-brass p-3.5">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-bold text-[#F4F4F5]">
              Round {state.lastVoteResult.round} Verdict
            </h3>
            <span className="text-xs font-semibold text-[#F0CF89]">
              {state.lastVoteResult.outcome === 'ELIMINATED'
                ? `${state.lastVoteResult.eliminatedPlayerName} eliminated`
                : state.lastVoteResult.outcome === 'SKIPPED'
                  ? 'Skipped'
                  : state.lastVoteResult.outcome === 'TIE'
                    ? 'Tie — no elimination'
                    : 'No votes cast'}
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-[#D8DCE5]">
            {Object.entries(state.lastVoteResult.tallies).map(([pid, count]) => {
              const p = state.players.find((pl) => pl.id === pid);
              return (
                <span key={pid}>
                  {p?.name ?? 'Unknown'}: <strong className="text-white">{count}</strong>
                </span>
              );
            })}
            <span>
              Skip: <strong className="text-white">{state.lastVoteResult.skipCount}</strong>
            </span>
          </div>
        </section>
      )}

      {/* Player Roster Grid */}
      <section className="grid grid-cols-1 gap-2">
        {state.players.map((p) => {
          const isMe = p.id === state.self.id;
          const isVoted = state.self.myVote === p.id;
          const visibleRole = p.revealedRole ?? (isMe ? state.self.role : null);
          const revealedDef = visibleRole ? ROLE_DEFINITIONS[visibleRole] : null;
          const visiblePortrait = getRolePortrait(visibleRole);
          const inVoice = state.voicePeerIds.includes(p.id);
          const isSpeaking = state.voiceSpeakingIds.includes(p.id);

          return (
            <div
              key={p.id}
              className={`flex items-center justify-between gap-3 px-3 py-2.5 transition-shadow ${
                !p.alive
                  ? 'rounded border border-white/6 bg-[#08090C]/75 opacity-60'
                  : isVoted
                    ? 'dn-game-card-kira'
                    : isMe
                      ? 'dn-game-card-l'
                      : 'dn-game-card'
              } ${p.alive && isSpeaking ? 'dn-speaking-ring' : ''}`}
            >
              <div className="flex min-w-0 items-center gap-3">
                {visiblePortrait ? (
                  <button
                    type="button"
                    onClick={() => visibleRole && setZoomRole(visibleRole)}
                    className={`h-11 w-11 shrink-0 overflow-hidden rounded border bg-black ${
                      isSpeaking ? 'border-emerald-400' : 'border-white/25'
                    }`}
                  >
                    <img
                      src={visiblePortrait}
                      alt={revealedDef?.displayName ?? p.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover object-top"
                    />
                  </button>
                ) : (
                  <div
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded border bg-black/75 font-display text-base font-bold ${
                      isSpeaking ? 'border-emerald-400 text-emerald-200' : 'border-white/15 text-[#9499A6]'
                    }`}
                  >
                    {p.name.slice(0, 1).toUpperCase()}
                  </div>
                )}

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`truncate text-sm font-semibold ${
                        !p.alive ? 'line-through text-[#7F8694]' : 'text-[#F4F4F5]'
                      }`}
                    >
                      {p.name}
                    </span>
                    {isMe && <span className="text-[10px] font-semibold uppercase text-[#7BA7D7]">You</span>}
                    {p.isBot && <span className="text-[10px] text-[#6F7584]">Bot</span>}
                    {inVoice && (
                      <Mic
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSpeaking ? 'text-emerald-400' : 'text-[#7BA7D7]'
                        }`}
                      />
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#8A909E]">
                    {!p.alive
                      ? p.eliminatedBy === 'DIRECT_CHALLENGE'
                        ? 'Arrested · By L (Open Challenge)'
                        : p.eliminatedBy === 'VOTE'
                          ? 'Arrested · Task Force Vote'
                          : 'Eliminated · Kira (Death Note)'
                      : isSpeaking
                        ? 'Speaking in voice chat...'
                        : isMe && myRoleDef
                          ? myRoleDef.displayName
                          : !p.isBot && !p.connected
                            ? 'Offline'
                            : 'Active'}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {!isMe && p.alive && isAlive && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setActivePeerId(p.id);
                      setChatMode('DM');
                      setMobileTab('CHAT');
                    }}
                    aria-label={`Direct message ${p.name}`}
                    className={`relative flex h-10 w-10 items-center justify-center rounded border transition-colors ${
                      unreadDmByPeer[p.id]
                        ? 'border-[#E0313E]/85 bg-[#2E0E13] text-[#FFD2D6] shadow-[0_0_12px_rgba(224,49,62,0.45)]'
                        : 'border-white/14 bg-black/50 text-[#CBD0DA] hover:border-[#7BA7D7]/60 hover:text-white'
                    }`}
                  >
                    <MessageSquare className="h-4 w-4" />
                    {unreadDmByPeer[p.id] > 0 && (
                      <span
                        aria-label={`${unreadDmByPeer[p.id]} unread messages`}
                        className="animate-badge-pop absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-[#0A0B0F] bg-[#E0313E] px-1 font-mono text-[10px] leading-none font-bold tabular-nums text-white shadow-[0_0_10px_rgba(224,49,62,0.9)]"
                      >
                        {unreadDmByPeer[p.id] > 99 ? '99+' : unreadDmByPeer[p.id]}
                      </span>
                    )}
                  </button>
                  {isVoting && (
                    <button
                      type="button"
                      onClick={() => {
                        gameAudio.playClick();
                        sendMessage({ type: 'CAST_VOTE', targetId: p.id });
                      }}
                      className={`h-10 whitespace-nowrap px-3.5 text-xs font-bold uppercase ${
                        isVoted
                          ? 'dn-btn-crimson text-white'
                          : 'rounded border border-[#C81E2B]/45 bg-[#190D10] text-[#F4F4F5] hover:bg-[#C81E2B]/30'
                      }`}
                    >
                      {isVoted ? 'Voted' : 'Vote'}
                    </button>
                  )}
                </>
              )}
              </div>
            </div>
          );
        })}
      </section>

      {/* Ryuk Announcements Feed */}
      <section className="space-y-2 border-t border-white/10 pt-4">
        <h3 className="text-xs font-bold tracking-[0.14em] uppercase text-[#E7C988]">
          Ryuk Announcements
        </h3>
        <div className="space-y-2">
          {[...state.announcements].reverse().map((ann) =>
            ann.elimination ? (
              <RyukAnnouncementCard
                key={ann.id}
                announcement={ann}
                voiceState={ryukVoiceState}
                muted={muted}
                onPlayVoice={onPlayRyukVoice}
              />
            ) : (
              <div
                key={ann.id}
                className={`px-3.5 py-2.5 text-xs ${
                  ann.tone === 'crimson'
                    ? 'dn-game-card-kira'
                    : ann.tone === 'forensic'
                      ? 'dn-game-card-l'
                      : ann.tone === 'brass'
                        ? 'dn-game-card-brass'
                        : 'dn-game-card'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-bold text-[#F4F4F5]">{ann.title}</span>
                  <span className="font-mono text-[10px] tabular-nums text-[#9499A6]">
                    R{ann.round}
                  </span>
                </div>
                <p className="mt-1 leading-relaxed text-[#D8DCE5]">{ann.body}</p>
              </div>
            ),
          )}
        </div>
      </section>
    </div>
  );

  // Render Private DM & Public Chat Panel
  const chatPanel = (
    <div className="flex h-full flex-col">
      {/* Segmented Switcher */}
      <div className="grid grid-cols-2 gap-1.5 border-b border-[#C81E2B]/25 bg-black/40 p-2">
        <button
          type="button"
          onClick={() => setChatMode('DM')}
          className={`inline-flex h-10 items-center justify-center gap-1.5 rounded text-xs font-bold tracking-wide uppercase transition-colors ${
            chatMode === 'DM'
              ? 'dn-btn-forensic text-white'
              : unreadDmTotal > 0
                ? 'border border-[#E0313E]/75 bg-[#2A0E13] text-[#FFE0E3] shadow-[0_0_14px_rgba(224,49,62,0.35)]'
                : 'border border-white/10 bg-black/45 text-[#8A909E] hover:text-white'
          }`}
        >
          <span>{!isAlive ? 'All DMs' : 'Private DMs'}</span>
          {isAlive && unreadDmTotal > 0 && (
            <span className="animate-badge-pop inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#E0313E] px-1 font-mono text-[10px] leading-none font-bold tabular-nums text-white shadow-[0_0_8px_rgba(224,49,62,0.85)]">
              {unreadDmTotal > 99 ? '99+' : unreadDmTotal}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setChatMode('PUBLIC')}
          className={`inline-flex h-10 items-center justify-center gap-1.5 rounded text-xs font-bold tracking-wide uppercase transition-colors ${
            chatMode === 'PUBLIC'
              ? 'dn-btn-crimson text-white'
              : unreadPublicCount > 0
                ? 'border border-[#E0313E]/75 bg-[#2A0E13] text-[#FFE0E3] shadow-[0_0_14px_rgba(224,49,62,0.35)]'
                : 'border border-white/10 bg-black/45 text-[#8A909E] hover:text-white'
          }`}
        >
          {isInvestigation && <Lock className="h-3 w-3" />}
          <span>Public Chat</span>
          {unreadPublicCount > 0 && (
            <span className="animate-badge-pop inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#E0313E] px-1 font-mono text-[10px] leading-none font-bold tabular-nums text-white shadow-[0_0_8px_rgba(224,49,62,0.85)]">
              {unreadPublicCount > 99 ? '99+' : unreadPublicCount}
            </span>
          )}
        </button>
      </div>

      {/* Ryuk Elimination Announcement pinned inside Chat page too */}
      {latestElimination && (
        <div className="border-b border-[#C81E2B]/25 bg-black/45 p-2.5">
          <RyukAnnouncementCard
            announcement={latestElimination}
            voiceState={ryukVoiceState}
            muted={muted}
            onPlayVoice={onPlayRyukVoice}
            compact
          />
        </div>
      )}

      {/* DM Peer Selector (hidden in read-only Spectator All DMs view) */}
      {chatMode === 'DM' && isAlive && (
        <div className="flex gap-1.5 overflow-x-auto border-b border-white/10 bg-black/30 px-3 py-2">
          {otherPublicAlivePlayers.map((p) => {
            const count = state.dmThreads[p.id]?.length ?? 0;
            const unread = unreadDmByPeer[p.id] ?? 0;
            const selected = activePeerId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setActivePeerId(p.id)}
                className={`inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded px-3 text-xs font-medium transition-colors ${
                  selected
                    ? 'border border-[#7BA7D7]/70 bg-[#142538] text-white'
                    : unread > 0
                      ? 'border border-[#E0313E]/80 bg-[#2C0E13] text-[#FFE4E6] shadow-[0_0_12px_rgba(224,49,62,0.4)]'
                      : 'border border-white/10 bg-black/55 text-[#9499A6] hover:text-white'
                }`}
              >
                {p.name}
                {unread > 0 ? (
                  <span className="animate-badge-pop ml-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#E0313E] px-1 font-mono text-[10px] leading-none font-bold tabular-nums text-white">
                    {unread > 99 ? '99+' : unread}
                  </span>
                ) : (
                  count > 0 && <span className="ml-1.5 font-mono text-[10px] text-[#F0CF89]">{count}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {chatMode === 'PUBLIC' ? (
          isAlive && isInvestigation ? (
            <div className="dn-game-card mx-auto my-8 max-w-xs p-4 text-center text-xs text-[#9499A6]">
              Public chat is locked during the Investigation Round. It unlocks automatically when Voting begins.
            </div>
          ) : state.publicMessages.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#7F8694]">
              {isAlive
                ? 'Voting Tribunal chat is open. Interrogate your suspects.'
                : 'No public chat messages yet.'}
            </div>
          ) : (
            state.publicMessages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.senderId === state.self.id ? 'items-end' : 'items-start'
                }`}
              >
                <span className="mb-1 text-[10px] font-semibold text-[#9499A6]">
                  {msg.senderName}
                </span>
                <div
                  className={`max-w-[85%] rounded px-3 py-2 text-xs leading-relaxed shadow-md ${
                    msg.senderId === state.self.id
                      ? 'border border-[#E0313E]/45 bg-[#3B1016]/90 text-[#F4F4F5]'
                      : 'border border-white/12 bg-[#14171F]/92 text-[#E4E4E7]'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            ))
          )
        ) : !isAlive ? (
          state.spectatorDmFeed.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#7F8694]">
              Spectating all private messages. No player DMs have been sent yet.
            </div>
          ) : (
            state.spectatorDmFeed.map((msg) => {
              const recipientName = msg.recipientId
                ? playerNameById.get(msg.recipientId) ?? 'Unknown'
                : 'Unknown';
              return (
                <div key={msg.id} className="flex flex-col items-start">
                  <span className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold text-[#F0CF89]">
                    <span>{msg.senderName}</span>
                    <span className="text-[#9499A6]">→</span>
                    <span>{recipientName}</span>
                    <span className="font-mono text-[9px] text-[#7F8694]">R{msg.round}</span>
                  </span>
                  <div className="max-w-[90%] rounded border border-[#C9A25B]/30 bg-[#141318]/92 px-3 py-2 text-xs leading-relaxed text-[#E4E4E7] shadow-md">
                    {msg.text}
                  </div>
                </div>
              );
            })
          )
        ) : activeDmList.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#7F8694]">
            {activePeer
              ? `Encrypted 1-on-1 channel with ${activePeer.name}. Only the two of you can read this.`
              : 'Select a player above to begin a private conversation.'}
          </div>
        ) : (
          activeDmList.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.senderId === state.self.id ? 'items-end' : 'items-start'
              }`}
            >
              <span className="mb-1 text-[10px] font-semibold text-[#9499A6]">
                {msg.senderName}
              </span>
              <div
                className={`max-w-[85%] rounded px-3 py-2 text-xs leading-relaxed shadow-md ${
                  msg.senderId === state.self.id
                    ? 'border border-[#7BA7D7]/45 bg-[#162C44]/92 text-[#F4F4F5]'
                    : 'border border-white/12 bg-[#14171F]/92 text-[#E4E4E7]'
                }`}
              >
                {msg.text}
              </div>
            </div>
          ))
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Chat Composer */}
      <form
        onSubmit={handleSendChat}
        className="flex items-center gap-2 border-t border-[#C81E2B]/25 bg-black/55 p-3"
      >
        <input
          type="text"
          maxLength={400}
          disabled={!isAlive || (chatMode === 'PUBLIC' && isInvestigation)}
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          placeholder={
            !isAlive
              ? 'Spectator mode — read only (cannot message or vote)'
              : chatMode === 'PUBLIC' && isInvestigation
                ? 'Public chat unlocks during Voting'
                : chatMode === 'PUBLIC'
                  ? 'Discuss, hint, or bluff with the Task Force...'
                  : activePeer
                    ? `Hint, bluff, or discuss clues with ${activePeer.name}...`
                    : 'Select a player...'
          }
          className="h-11 flex-1 rounded border border-white/14 bg-black/80 px-3 text-xs text-[#F4F4F5] placeholder-[#646B7A] focus:border-[#E0313E]/60 focus:outline-none disabled:opacity-45"
        />
        <button
          type="submit"
          disabled={!isAlive || (chatMode === 'PUBLIC' && isInvestigation) || (chatMode === 'DM' && !activePeerId)}
          aria-label="Send message"
          className="dn-btn-crimson flex h-11 w-12 shrink-0 items-center justify-center text-white disabled:opacity-35"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#040406] text-[#E4E4E7]">
      {/* Customized Death Note Watermark + Mood-Aware Shinigami Atmospheric Backdrop */}
      <ShinigamiThemeBg mood={phaseMood} />

      {/* Dramatic Phase Ribbon Header */}
      <header
        className={`relative z-10 flex h-14 shrink-0 items-center justify-between gap-2 px-3.5 transition-colors duration-300 ${
          phaseMood === 'night'
            ? 'dn-header-ribbon-night'
            : phaseMood === 'day'
              ? 'dn-header-ribbon-day'
              : 'dn-header-ribbon'
        }`}
      >
        <div onClick={handleHiddenAdminTap} className="min-w-0 cursor-default select-none">
          <div className="flex items-center gap-1.5">
            {phaseMood === 'night' ? (
              <Moon className="h-3 w-3 shrink-0 text-[#FF8C94]" strokeWidth={2} />
            ) : phaseMood === 'resolution' ? (
              <Scale className="h-3 w-3 shrink-0 text-[#F0CF89]" strokeWidth={2} />
            ) : (
              <Sun className="h-3 w-3 shrink-0 text-[#9BC4F0]" strokeWidth={2} />
            )}
            <span
              className={`font-mono text-[10px] font-bold tracking-[0.18em] uppercase ${
                phaseMood === 'night'
                  ? 'text-[#FF9BA3]'
                  : phaseMood === 'day'
                    ? 'text-[#A8CBEF]'
                    : 'text-[#E7C988]'
              }`}
            >
              Round {state.round}
            </span>
          </div>
          <span className="block truncate font-display text-lg leading-tight font-bold tracking-wide text-white">
            {phaseTitle}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {state.phaseEndsAt && (
            <div
              className={`flex h-8 items-center rounded border px-2 font-mono text-xs font-bold tabular-nums transition-colors ${
                countdownVisual.isCritical
                  ? 'animate-urgent-pulse border-[#E0313E] bg-[#450E15] text-[#FFC4C9] shadow-[0_0_16px_rgba(224,49,62,0.5)]'
                  : timerUrgent
                    ? 'border-[#E0313E]/75 bg-[#2E0B10] text-[#FF8C94]'
                    : phaseMood === 'day'
                      ? 'border-[#7BA7D7]/35 bg-[#0A1420]/80 text-[#E6F1FC]'
                      : 'border-white/14 bg-black/65 text-[#F4F4F5]'
              }`}
            >
              {formatClock(phaseRemainingMs)}
            </div>
          )}
          {isHost && (isInvestigation || isVoting || isResolution) && (
            <button
              type="button"
              onClick={() => {
                gameAudio.playClick();
                sendMessage({ type: 'HOST_SKIP_PHASE' });
              }}
              aria-label="Skip to next phase"
              title="Next Phase"
              className="flex h-8 w-8 items-center justify-center rounded border border-[#C9A25B]/45 bg-[#1D160B] text-[#F0CF89] hover:border-[#C9A25B]"
            >
              <FastForward className="h-3.5 w-3.5" />
            </button>
          )}
          {isAlive && (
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
              className={`flex h-8 w-8 items-center justify-center rounded border transition-colors disabled:opacity-50 ${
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
          )}
          <button
            type="button"
            onClick={voiceChat.toggleSpeaker}
            title={voiceChat.speakerEnabled && !muted ? 'Turn speaker off' : 'Turn speaker on'}
            aria-label={voiceChat.speakerEnabled && !muted ? 'Turn speaker off' : 'Turn speaker on'}
            className={`flex h-8 w-8 items-center justify-center rounded border transition-colors ${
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
            className="flex h-8 w-8 items-center justify-center rounded border border-white/12 bg-black/45 text-[#9499A6] hover:text-white"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onLeave}
            aria-label="Leave match"
            className="flex h-8 w-8 items-center justify-center rounded border border-white/12 bg-black/45 text-[#9499A6] hover:border-[#C81E2B]/60 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Hairline Animated Phase Countdown Progress Track */}
        {state.phaseEndsAt && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-white/8"
          >
            <div
              className="h-full origin-left transition-transform duration-200 ease-linear will-change-transform"
              style={{
                transform: `scaleX(${countdownVisual.progress})`,
                background:
                  countdownVisual.isUrgent || phaseMood === 'night'
                    ? 'linear-gradient(90deg, #9E1420, #E0313E, #FF9BA3)'
                    : phaseMood === 'day'
                      ? 'linear-gradient(90deg, #3A6BA1, #7BA7D7, #CBE3FC)'
                      : 'linear-gradient(90deg, #8F6D34, #C9A25B, #F0CF89)',
              }}
            />
          </div>
        )}
      </header>

      {/* Active Spectator Banner (stays visible while dead player watches the match) */}
      {isSpectating && (
        <div className="relative z-10 flex shrink-0 items-center justify-between gap-2 border-b border-[#C9A25B]/40 bg-[linear-gradient(90deg,rgba(42,29,11,0.94)_0%,rgba(22,12,14,0.94)_100%)] px-3.5 py-1.5 text-[11px]">
          <span className="flex items-center gap-1.5 font-semibold text-[#F6DFAC]">
            <Eye className="h-3.5 w-3.5 shrink-0 text-[#E7C988]" />
            Spectating · Read-only (no chat or voting)
          </span>
          <button
            type="button"
            onClick={onLeave}
            className="shrink-0 rounded border border-[#E0313E]/60 bg-[#2A0D12] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FFE4E6] hover:bg-[#C81E2B]/40"
          >
            Leave
          </button>
        </div>
      )}

      {/* Active Tab View */}
      <div className="relative z-10 flex-1 overflow-hidden">
        <div className="h-full overflow-hidden">
          {mobileTab === 'DOSSIER' && dossierPanel}
          {mobileTab === 'PLAYERS' && playersPanel}
          {mobileTab === 'CHAT' && chatPanel}
        </div>

        {/* Final 10-Second Phase Countdown Atmospheric Vignette & Center Stamp */}
        {countdownVisual.showCenterStamp && !isResolution && !transitionCue && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-hidden"
          >
            <div
              className={`absolute inset-0 transition-opacity duration-300 ${
                phaseMood === 'night' || countdownVisual.isCritical
                  ? 'bg-[radial-gradient(circle_at_50%_50%,transparent_44%,rgba(200,30,43,0.28)_100%)]'
                  : 'bg-[radial-gradient(circle_at_50%_50%,transparent_46%,rgba(123,167,215,0.22)_100%)]'
              }`}
            />
            <span
              key={`final-stamp-${state.phase}-${countdownVisual.remainingSec}`}
              className={`animate-final-countdown-stamp font-display text-[132px] leading-none font-bold tabular-nums select-none ${
                countdownVisual.isCritical || phaseMood === 'night'
                  ? 'text-[#FF8C94]'
                  : 'text-[#A8CBEF]'
              }`}
              style={{
                textShadow:
                  countdownVisual.isCritical || phaseMood === 'night'
                    ? '0 0 42px rgba(224,49,62,0.55)'
                    : '0 0 40px rgba(123,167,215,0.45)',
              }}
            >
              {countdownVisual.remainingSec}
            </span>
          </div>
        )}

        {/* Eliminated Player Choice Overlay: Spectate Match or Leave Match */}
        {!isAlive && !isSpectating && (
          <div
            role="status"
            aria-live="assertive"
            className="absolute inset-0 z-40 flex items-center justify-center bg-[#040406]/95 p-5"
          >
            <div
              className={`${
                state.self.deathCause === 'DEATH_NOTE' ? 'dn-notebook-panel' : 'dn-game-card-l'
              } w-full max-w-sm space-y-4 p-6 text-center`}
            >
              <div
                className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 ${
                  state.self.deathCause === 'DEATH_NOTE'
                    ? 'border-[#E0313E]/65 bg-[#C81E2B]/20 text-[#FF7A85] shadow-[0_0_24px_rgba(224,49,62,0.45)]'
                    : 'border-[#7BA7D7]/70 bg-[#142538]/80 text-[#9BC4F0] shadow-[0_0_24px_rgba(123,167,215,0.4)]'
                }`}
              >
                {state.self.deathCause === 'DEATH_NOTE' ? (
                  <AlertTriangle className="h-7 w-7" />
                ) : (
                  <Scale className="h-7 w-7" />
                )}
              </div>
              <h2 className="font-display text-3xl font-bold tracking-wide text-white">
                {state.self.deathCause === 'DEATH_NOTE' ? 'You Have Died' : 'You Have Been Arrested'}
              </h2>
              <p className="text-xs leading-relaxed text-[#E4E4E7]">
                {state.self.deathCause === 'DEATH_NOTE'
                  ? 'Your name was inscribed in the Death Note by Kira.'
                  : state.self.deathCause === 'DIRECT_CHALLENGE'
                    ? 'L placed you under arrest via an Open Challenge.'
                    : 'The Task Force voted to place you under arrest.'}
              </p>
              {state.self.secretlyDead && (
                <p className="text-[11px] text-[#F0CF89]">
                  Your fate remains hidden from all other players until the next Voting Round.
                </p>
              )}
              <p className="border-t border-white/10 pt-3 text-[11px] text-[#9499A6]">
                Stay to spectate other players’ chats (read-only — no messaging or voting), or leave the match.
              </p>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    gameAudio.playClick();
                    setSpectatingMatchId(matchIdKey);
                    setChatMode('DM');
                    setMobileTab('CHAT');
                  }}
                  className="dn-btn-forensic inline-flex h-11 w-full items-center justify-center gap-2 text-xs font-bold tracking-wider uppercase text-white"
                >
                  <Eye className="h-4 w-4" />
                  Spectate Match
                </button>
                <button
                  type="button"
                  onClick={onLeave}
                  className="dn-btn-crimson h-11 w-full text-xs font-bold tracking-wider uppercase text-white"
                >
                  Leave Match
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Beveled Game Bottom Navigation Dock */}
      <nav
        aria-label="Game sections"
        className="relative z-10 grid h-16 shrink-0 grid-cols-3 border-t border-[#C81E2B]/35 bg-[linear-gradient(180deg,rgba(18,12,15,0.98)_0%,rgba(6,6,9,1)_100%)]"
      >
        {(
          [
            { id: 'DOSSIER', label: 'Dossier', Icon: FileText },
            { id: 'PLAYERS', label: isVoting ? 'Vote' : 'Players', Icon: isVoting ? Vote : Users },
            { id: 'CHAT', label: 'Chat', Icon: MessageSquare },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = mobileTab === id;
          const hasUnreadChat = id === 'CHAT' && !active && totalUnreadMessages > 0;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                gameAudio.playClick();
                setMobileTab(id);
              }}
              aria-label={
                hasUnreadChat
                  ? `${label} (${totalUnreadMessages} unread messages)`
                  : label
              }
              className={`relative flex h-full flex-col items-center justify-center gap-1 transition-colors ${
                active
                  ? 'bg-[linear-gradient(180deg,rgba(200,30,43,0.22)_0%,rgba(200,30,43,0.03)_100%)] text-white'
                  : hasUnreadChat
                    ? 'animate-msg-highlight text-[#FFF1F2]'
                    : 'text-[#7F8694] hover:text-[#CBD0DA]'
              }`}
            >
              {active && (
                <span className="absolute inset-x-4 top-0 h-[2px] bg-[#E0313E] shadow-[0_0_10px_rgba(224,49,62,0.95)]" />
              )}
              <span className="relative inline-flex items-center justify-center">
                <Icon
                  className={`h-4 w-4 ${
                    active ? 'text-[#FF8C94]' : hasUnreadChat ? 'text-[#F0CF89]' : ''
                  }`}
                />
                {hasUnreadChat && (
                  <span
                    key={totalUnreadMessages}
                    className="animate-badge-pop absolute -right-3.5 -top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-[#0A0B0F] bg-[#E0313E] px-1 font-mono text-[10px] leading-none font-bold tabular-nums text-white shadow-[0_0_12px_rgba(224,49,62,0.95)]"
                  >
                    {totalUnreadMessages > 99 ? '99+' : totalUnreadMessages}
                  </span>
                )}
              </span>
              <span
                className={`text-[11px] font-bold tracking-wider uppercase ${
                  hasUnreadChat ? 'text-[#FFE4A3]' : ''
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Private Collector Role Card Reveal (Initial Round 1 & On-Demand) */}
      {showRoleCard && state.self.role && isAlive && (
        <RoleRevealOverlay
          roleId={state.self.role}
          isInitialReveal={initialRevealDone !== matchRevealKey}
          onDismiss={() => {
            setInitialRevealDone(matchRevealKey);
            setShowRoleCard(false);
          }}
        />
      )}

      {/* Tap-to-Zoom Character Poster Preview */}
      {zoomRole && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/92 p-5"
          onClick={() => setZoomRole(null)}
        >
          <div
            className="animate-dossier-in w-full max-w-xs space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={getRolePortrait(zoomRole) ?? ''}
              alt={ROLE_DEFINITIONS[zoomRole].displayName}
              referrerPolicy="no-referrer"
              className="aspect-square w-full rounded border-2 border-[#C81E2B]/55 bg-black object-cover object-top shadow-[0_0_40px_rgba(200,30,43,0.3)]"
            />
            <div className="text-center">
              <div className="font-display text-2xl font-bold text-white">
                {ROLE_DEFINITIONS[zoomRole].displayName}
              </div>
              <div className="text-xs text-[#CBD0DA]">
                {ROLE_DEFINITIONS[zoomRole].team === 'KIRA' ? 'Team Kira' : 'Team L'} · {ROLE_DEFINITIONS[zoomRole].shortTitle}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setZoomRole(null)}
              className="dn-btn-crimson h-10 w-full text-xs font-bold uppercase text-white"
            >
              Close
            </button>
          </div>
        </div>
      )}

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
              canUseMic={isAlive}
              peerCount={voiceChat.peerCount}
              onToggleMicJoin={() => void voiceChat.toggleMicJoin()}
              onToggleSpeaker={voiceChat.toggleSpeaker}
              onLeaveVoice={voiceChat.leaveVoice}
            />
          </div>
        </div>
      )}

      {/* Dramatic Cinematic Day <-> Night Phase Transition Curtain */}
      {transitionCue && (
        <PhaseTransitionOverlay cue={transitionCue} onComplete={handleTransitionComplete} />
      )}
    </div>
  );
}
