import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';
import {
  extractRoomCode,
  isAuthorizedConsoleOwner,
  type ClientMessage,
  type MenuDirectMessage,
  type PresencePlayerView,
  type RoomInvitePayload,
  type RoomViewState,
  type RyukAnnouncement,
  type ServerMessage,
} from '../shared/protocol.ts';
import type { MatchOutcomeSummary, PlayerProfileView } from '../shared/profileRank.ts';
import {
  ApiError,
  fetchProfileApi,
  fetchSessionApi,
  joinRoomApi,
  leaveRoomApi,
  reconnectRoomApi,
  sendRoomInviteApi,
  type RoomSessionResponse,
} from './lib/api.ts';
import { gameAudio, type AudioVolumes } from './lib/audio.ts';
import { useDisplayMode } from './lib/displayMode.tsx';
import { applyGraphicsModeToDom, getGraphicsMode, getSkipIntroOnLaunch } from './lib/graphicsPrefs.ts';
import {
  clearRyukVoiceCache,
  playRyukAnnouncementVoice,
  prefetchRyukAnnouncement,
  stopRyukVoice,
  subscribeRyukVoice,
  unlockRyukSpeech,
  type RyukVoiceSnapshot,
} from './lib/ryukVoice.ts';
import { useVoiceChat } from './lib/useVoiceChat.ts';
import { AccountModal } from './components/AccountModal.tsx';
import { MainMenu } from './components/MainMenu.tsx';
import { OwnerAuthModal } from './components/OwnerAuthModal.tsx';
import { ProfileModal } from './components/ProfileModal.tsx';
import { RankMatchResultModal } from './components/RankMatchResultModal.tsx';
import { RyukAnnouncementOverlay } from './components/RyukAnnouncementBanner.tsx';
import { SplashIntro } from './components/SplashIntro.tsx';
import { WhispersModal } from './components/WhispersModal.tsx';

const AdminConsoleModal = lazy(() =>
  import('./components/AdminConsoleModal.tsx').then((m) => ({ default: m.AdminConsoleModal })),
);
const GameOverModal = lazy(() =>
  import('./components/GameOverModal.tsx').then((m) => ({ default: m.GameOverModal })),
);
const GameView = lazy(() =>
  import('./components/GameView.tsx').then((m) => ({ default: m.GameView })),
);
const KiraKillEditOverlay = lazy(() =>
  import('./components/KiraKillEditOverlay.tsx').then((m) => ({ default: m.KiraKillEditOverlay })),
);
const KiraVictoryEditOverlay = lazy(() =>
  import('./components/KiraVictoryEditOverlay.tsx').then((m) => ({ default: m.KiraVictoryEditOverlay })),
);
const LVictoryEditOverlay = lazy(() =>
  import('./components/LVictoryEditOverlay.tsx').then((m) => ({ default: m.LVictoryEditOverlay })),
);
const LobbyView = lazy(() =>
  import('./components/LobbyView.tsx').then((m) => ({ default: m.LobbyView })),
);

function ViewLoadingFallback() {
  return (
    <div
      className="flex h-full w-full items-center justify-center bg-[#060609]"
      aria-busy="true"
      aria-label="Loading view"
    >
      <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#C81E2B]/30 border-t-[#E0313E]" />
    </div>
  );
}

interface ToastNotice {
  id: number;
  tone: 'crimson' | 'forensic' | 'brass' | 'neutral';
  title: string;
  body: string;
  chatTarget?: {
    channel: 'PUBLIC' | 'DM';
    peerId?: string;
  };
}

export interface ActiveChatViewInfo {
  tab: 'DOSSIER' | 'PLAYERS' | 'CHAT';
  mode: 'DM' | 'PUBLIC';
  peerId: string | null;
}

export interface OpenChatRequest {
  seq: number;
  mode: 'DM' | 'PUBLIC';
  peerId?: string;
}

const NAME_STORAGE_KEY = 'kira_inv_player_name';
const ACTIVE_SESSION_KEY = 'kira_inv_active_session';
const LAST_LIVE_KEY = 'kira_inv_last_live';
const BASE_TITLE = 'Death Note — Kira Investigation';

export interface ReconnectTarget {
  roomCode: string;
  roomName: string;
  playerName: string;
}

function readStoredToken(): string | null {
  try {
    const raw = window.localStorage.getItem(ACTIVE_SESSION_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(ACTIVE_SESSION_KEY, token);
    else window.localStorage.removeItem(ACTIVE_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

function readLastLive(): ReconnectTarget | null {
  try {
    const raw = window.localStorage.getItem(LAST_LIVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReconnectTarget>;
    if (typeof parsed.roomCode === 'string' && typeof parsed.playerName === 'string' && parsed.roomCode) {
      return {
        roomCode: parsed.roomCode,
        roomName: typeof parsed.roomName === 'string' ? parsed.roomName : parsed.roomCode,
        playerName: parsed.playerName,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeLastLive(target: ReconnectTarget | null): void {
  try {
    if (target) window.localStorage.setItem(LAST_LIVE_KEY, JSON.stringify(target));
    else window.localStorage.removeItem(LAST_LIVE_KEY);
  } catch {
    // ignore storage errors
  }
}

function readInitialJoinCode(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('join') ?? '';
    return extractRoomCode(raw);
  } catch {
    return '';
  }
}

function readAutoStartFlag(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('autostart') === '1';
  } catch {
    return false;
  }
}

export default function App() {
  const [showSplash, setShowSplash] = useState<boolean>(
    () => !readAutoStartFlag() && !getSkipIntroOnLaunch(),
  );
  useEffect(() => {
    applyGraphicsModeToDom(getGraphicsMode());
  }, []);
  const [isIntroReplay, setIsIntroReplay] = useState(false);
  const [pendingJoinCode, setPendingJoinCode] = useState<string>(() => readInitialJoinCode());
  const [playerName, setPlayerName] = useState<string>(() => {
    try {
      return window.localStorage.getItem(NAME_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [muted, setMuted] = useState(false);
  const [volumes, setVolumes] = useState<AudioVolumes>(() => gameAudio.getVolumes());

  // Session token strictly held in React memory (never persisted in localStorage)
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [roomState, setRoomState] = useState<RoomViewState | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [unreadTitleCount, setUnreadTitleCount] = useState(0);
  const [openChatRequest, setOpenChatRequest] = useState<OpenChatRequest | null>(null);
  const [ryukVoiceState, setRyukVoiceState] = useState<RyukVoiceSnapshot>({
    announcementId: null,
    status: 'idle',
    error: null,
  });
  const [activeRyukOverlay, setActiveRyukOverlay] = useState<RyukAnnouncement | null>(null);
  const [kiraEditMode, setKiraEditMode] = useState<'victim' | 'victory' | null>(null);
  const [kiraVictoryReturning, setKiraVictoryReturning] = useState(false);
  const [showLVictoryEdit, setShowLVictoryEdit] = useState(false);
  const [lVictoryDone, setLVictoryDone] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  // Kept strictly in React memory — stays unlocked until the user completely exits/closes the game
  const [ownerToken, setOwnerToken] = useState<string | null>(null);
  const [ownerAuthOpen, setOwnerAuthOpen] = useState(false);
  const ownerAuthCallbackRef = useRef<((token: string) => void) | null>(null);
  const [onlinePlayers, setOnlinePlayers] = useState<PresencePlayerView[]>([]);
  const [offlinePlayers, setOfflinePlayers] = useState<PresencePlayerView[]>([]);
  const { isEffectiveLandscape, isFullscreen } = useDisplayMode();
  const [profileTargetName, setProfileTargetName] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [selfProfile, setSelfProfile] = useState<PlayerProfileView | null>(null);
  const [pendingRankResult, setPendingRankResult] = useState<MatchOutcomeSummary | null>(null);
  const [incomingInvite, setIncomingInvite] = useState<RoomInvitePayload | null>(null);
  const [joiningInvite, setJoiningInvite] = useState(false);
  const [wsPingMs, setWsPingMs] = useState<number | null>(null);
  const [friendsRefreshTick, setFriendsRefreshTick] = useState(0);
  const [whispersOpen, setWhispersOpen] = useState(false);
  const [whisperPeerName, setWhisperPeerName] = useState<string | null>(null);
  const [dmRefreshTick, setDmRefreshTick] = useState(0);
  const [dmUnreadCount, setDmUnreadCount] = useState(0);
  const whispersOpenRef = useRef(false);
  whispersOpenRef.current = whispersOpen;

  const openWhisperModal = useCallback((peerName?: string | null) => {
    setWhisperPeerName(peerName ?? null);
    setWhispersOpen(true);
  }, []);

  const activeIdentityName = roomState?.self?.name ?? playerName;
  const isOwnerSession = isAuthorizedConsoleOwner(activeIdentityName);

  const handleProfileUpdated = useCallback(
    (updated: PlayerProfileView) => {
      if (updated.name.toLowerCase() === activeIdentityName.trim().toLowerCase()) {
        setSelfProfile(updated);
      }
      setFriendsRefreshTick((t) => t + 1);
    },
    [activeIdentityName],
  );

  // Keep top-left MLBB corner profile badge synced with latest Level / Rank / Avatar
  useEffect(() => {
    const clean = activeIdentityName.trim();
    if (!clean) {
      setSelfProfile(null);
      return;
    }
    let cancelled = false;
    fetchProfileApi(clean, clean)
      .then((p) => {
        if (!cancelled) setSelfProfile(p);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeIdentityName]);

  const requestOwnerAuth = useCallback((onAuthed: (token: string) => void) => {
    if (ownerToken) {
      onAuthed(ownerToken);
      return;
    }
    ownerAuthCallbackRef.current = onAuthed;
    setOwnerAuthOpen(true);
  }, [ownerToken]);

  const handleOwnerAuthSuccess = useCallback((token: string) => {
    setOwnerToken(token);
    setOwnerAuthOpen(false);
    const cb = ownerAuthCallbackRef.current;
    ownerAuthCallbackRef.current = null;
    cb?.(token);
  }, []);

  const handleOwnerAuthCancel = useCallback(() => {
    setOwnerAuthOpen(false);
    ownerAuthCallbackRef.current = null;
  }, []);

  const handleOpenAdmin = useCallback(() => {
    if (!isAuthorizedConsoleOwner(roomState?.self?.name ?? playerName)) return;
    if (!ownerToken) {
      requestOwnerAuth(() => {
        setAdminOpen(true);
      });
      return;
    }
    setAdminOpen(true);
  }, [roomState?.self?.name, playerName, ownerToken, requestOwnerAuth]);

  useEffect(() => {
    if (adminOpen && !isOwnerSession) {
      setAdminOpen(false);
    }
  }, [adminOpen, isOwnerSession]);
  const [reconnectTarget, setReconnectTarget] = useState<ReconnectTarget | null>(() => readLastLive());
  const [resumingSession, setResumingSession] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const wsPingSentAtRef = useRef<number | null>(null);
  const wsPingSamplesRef = useRef<number[]>([]);
  const wsVisibilityCleanupRef = useRef<(() => void) | null>(null);
  const presenceWsRef = useRef<WebSocket | null>(null);
  const presenceReconnectTimerRef = useRef<number | null>(null);
  const presencePingTimerRef = useRef<number | null>(null);
  const presencePingSentAtRef = useRef<number | null>(null);
  const presencePingSamplesRef = useRef<number[]>([]);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const activeTokenRef = useRef<string | null>(null);
  const toastSeqRef = useRef(0);
  const openChatSeqRef = useRef(0);
  const selfIdRef = useRef<string | null>(null);
  const selfNameRef = useRef<string | null>(null);
  const phaseRef = useRef<RoomViewState['phase'] | null>(null);
  const mutedRef = useRef<boolean>(muted);
  const volumesRef = useRef<AudioVolumes>(volumes);
  const voiceHandlersRef = useRef<{
    onSignal: (fromId: string, signal: Extract<ServerMessage, { type: 'VOICE_SIGNAL' }>['signal']) => Promise<void>;
    onPeerLeft: (peerId: string) => void;
    leaveVoice: () => void;
  }>({
    onSignal: async () => {},
    onPeerLeft: () => {},
    leaveVoice: () => {},
  });
  const seenRyukElimIdsRef = useRef<Set<string>>(new Set());
  const shownKiraKillEditIdsRef = useRef<Set<string>>(new Set());
  const pendingKiraKillEditIdRef = useRef<string | null>(null);
  const pendingEditVoiceStartedRef = useRef(false);
  const activeElimVoiceStartedRef = useRef<string | null>(null);
  const kiraVictoryShownMatchRef = useRef<string | null>(null);
  const kiraVictoryDoneMatchRef = useRef<string | null>(null);
  const kiraVictoryToastPendingRef = useRef(false);
  const kiraEditModeRef = useRef<'victim' | 'victory' | null>(null);
  const lVictoryShownMatchRef = useRef<string | null>(null);
  const lVictoryDoneMatchRef = useRef<string | null>(null);
  const lElimVoiceStartedRef = useRef<string | null>(null);
  const matchIdRef = useRef<string | null>(null);
  const gameOverWinnerRef = useRef<'KIRA' | 'L' | null>(null);
  const seededRyukMatchRef = useRef<string | null>(null);
  const activeChatViewRef = useRef<ActiveChatViewInfo>({
    tab: 'DOSSIER',
    mode: 'DM',
    peerId: null,
  });

  selfIdRef.current = roomState?.self.id ?? null;
  selfNameRef.current = roomState?.self.name ?? null;
  phaseRef.current = roomState?.phase ?? null;
  matchIdRef.current = roomState?.matchId ?? null;
  gameOverWinnerRef.current = roomState?.gameOver?.winner ?? null;
  kiraEditModeRef.current = kiraEditMode;
  mutedRef.current = muted;
  volumesRef.current = volumes;

  // Ensure Web Audio, zero-data browser speech, and notifications unlock automatically on first user gesture
  useEffect(() => {
    gameAudio.installUnlockListeners();
    const unlockOnce = () => {
      unlockRyukSpeech();
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        try {
          Notification.requestPermission().catch(() => {});
        } catch {
          // ignore browsers blocking programmatic requests
        }
      }
    };
    window.addEventListener('pointerdown', unlockOnce, { once: true, passive: true });
    window.addEventListener('keydown', unlockOnce, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
  }, []);

  useEffect(() => subscribeRyukVoice(setRyukVoiceState), []);

  // Show live unread count in browser tab title when notifications arrive
  useEffect(() => {
    document.title = unreadTitleCount > 0 ? `(${unreadTitleCount}) Death Note` : BASE_TITLE;
  }, [unreadTitleCount]);

  // Clean ?join=... query parameter from URL bar once captured so refreshes don't keep popping modal
  useEffect(() => {
    if (!pendingJoinCode) return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('join')) {
        url.searchParams.delete('join');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // ignore history errors
    }
  }, [pendingJoinCode]);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (
      tone: ToastNotice['tone'],
      title: string,
      body: string,
      options?: { silent?: boolean; chatTarget?: ToastNotice['chatTarget']; durationMs?: number },
    ) => {
      const id = ++toastSeqRef.current;
      setToasts((prev) => {
        const deduped = prev.filter((t) => !(t.title === title && t.body === body));
        return [...deduped.slice(-3), { id, tone, title, body, chatTarget: options?.chatTarget }];
      });
      if (!options?.silent) {
        gameAudio.playAlert(tone);
      }
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, options?.durationMs ?? 5200);
    },
    [],
  );

  const handleIncomingChatAlert = useCallback(
    (msg: Extract<ServerMessage, { type: 'CHAT_ALERT' }>) => {
      if (selfIdRef.current && msg.senderId === selfIdRef.current) return;

      const phase = phaseRef.current;
      const view = activeChatViewRef.current;
      const isDm = msg.channel === 'DM';
      const viewingThisExactThread =
        phase === 'LOBBY'
          ? !isDm
          : view.tab === 'CHAT' &&
            ((isDm && view.mode === 'DM' && view.peerId === msg.senderId) ||
              (!isDm && view.mode === 'PUBLIC'));

      // Always play notification chime (full loud ping when not looking at that thread,
      // crisp softer ping when already reading that exact thread so incoming msgs are never silent)
      gameAudio.playMessagePing(isDm, viewingThisExactThread);

      // Show prominent tappable notification banner when the player is on another screen/thread
      if (!viewingThisExactThread) {
        const preview = msg.text.length > 90 ? `${msg.text.slice(0, 87)}...` : msg.text;
        pushToast(
          isDm ? 'crimson' : 'brass',
          isDm ? `New DM · ${msg.senderName}` : `Public Chat · ${msg.senderName}`,
          preview,
          {
            silent: true,
            durationMs: 6000,
            chatTarget: isDm
              ? { channel: 'DM', peerId: msg.senderId }
              : { channel: 'PUBLIC' },
          },
        );
      }
    },
    [pushToast],
  );

  const handleOpenChatFromToast = useCallback((toast: ToastNotice) => {
    if (!toast.chatTarget) return;
    dismissToast(toast.id);
    gameAudio.playClick();
    setOpenChatRequest({
      seq: ++openChatSeqRef.current,
      mode: toast.chatTarget.channel,
      peerId: toast.chatTarget.peerId,
    });
  }, [dismissToast]);

  const handleActiveChatViewChange = useCallback((info: ActiveChatViewInfo) => {
    activeChatViewRef.current = info;
  }, []);

  const handleNameChange = useCallback((next: string) => {
    setPlayerName(next);
    try {
      window.localStorage.setItem(NAME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handlePlayRyukVoice = useCallback(
    (announcementId: string, voiceText?: string) => {
      const match = roomState?.announcements.find((a) => a.id === announcementId);
      const text = voiceText ?? match?.elimination?.voiceText;
      void playRyukAnnouncementVoice(announcementId, activeTokenRef.current, false, text, {
        forceImmediate: true,
      });
    },
    [roomState?.announcements],
  );

  const launchKiraVictoryEdit = useCallback((matchId: string) => {
    if (
      kiraVictoryShownMatchRef.current === matchId ||
      kiraVictoryDoneMatchRef.current === matchId
    ) {
      return;
    }
    kiraVictoryShownMatchRef.current = matchId;
    pendingKiraKillEditIdRef.current = null;
    pendingEditVoiceStartedRef.current = false;
    activeElimVoiceStartedRef.current = null;
    setActiveRyukOverlay(null);
    setKiraEditMode('victory');
  }, []);

  const launchLVictoryEdit = useCallback((matchId: string) => {
    if (
      lVictoryShownMatchRef.current === matchId ||
      lVictoryDoneMatchRef.current === matchId
    ) {
      return;
    }
    lVictoryShownMatchRef.current = matchId;
    lElimVoiceStartedRef.current = null;
    stopRyukVoice();
    setActiveRyukOverlay(null);
    setShowLVictoryEdit(true);
  }, []);

  const kiraRevealTimerRef = useRef<number | null>(null);

  const handleKiraEditComplete = useCallback(() => {
    const finishedMode = kiraEditModeRef.current;
    setKiraEditMode(null);
    if (finishedMode === 'victory' && matchIdRef.current) {
      const matchId = matchIdRef.current;
      kiraVictoryDoneMatchRef.current = matchId;
      kiraVictoryToastPendingRef.current = true;
      setKiraVictoryReturning(true);
      // Keep the full Role + Identity Reveal screen visible after the edit before returning to lobby
      if (kiraRevealTimerRef.current !== null) {
        window.clearTimeout(kiraRevealTimerRef.current);
      }
      kiraRevealTimerRef.current = window.setTimeout(() => {
        kiraRevealTimerRef.current = null;
        if (matchIdRef.current === matchId && phaseRef.current === 'GAME_OVER') {
          wsRef.current?.readyState === WebSocket.OPEN &&
            wsRef.current.send(JSON.stringify({ type: 'KIRA_VICTORY_EDIT_DONE', matchId }));
        }
      }, 12000);
    }
  }, []);

  const handleLVictoryEditComplete = useCallback(() => {
    setShowLVictoryEdit(false);
    if (matchIdRef.current) {
      lVictoryDoneMatchRef.current = matchIdRef.current;
    }
    setLVictoryDone(true);
  }, []);

  const launchPendingKiraKillEdit = useCallback(
    (announcementId?: string) => {
      const pendingId = pendingKiraKillEditIdRef.current;
      if (!pendingId) return;
      if (announcementId && pendingId !== announcementId) return;
      if (shownKiraKillEditIdsRef.current.has(pendingId)) {
        pendingKiraKillEditIdRef.current = null;
        pendingEditVoiceStartedRef.current = false;
        return;
      }
      shownKiraKillEditIdsRef.current.add(pendingId);
      pendingKiraKillEditIdRef.current = null;
      pendingEditVoiceStartedRef.current = false;
      setActiveRyukOverlay(null);

      // If this final kill ended the game in Team Kira's favor, play the shared Victory Edit instead
      if (
        phaseRef.current === 'GAME_OVER' &&
        gameOverWinnerRef.current === 'KIRA' &&
        matchIdRef.current
      ) {
        launchKiraVictoryEdit(matchIdRef.current);
        return;
      }
      setKiraEditMode('victim');
    },
    [launchKiraVictoryEdit],
  );

  // Once Ryuk's announcement voice finishes playing for a victim of Kira's Death Note, launch the edit
  useEffect(() => {
    const pendingId = pendingKiraKillEditIdRef.current;
    if (!pendingId) return;
    if (
      ryukVoiceState.announcementId === pendingId &&
      (ryukVoiceState.status === 'loading' || ryukVoiceState.status === 'playing')
    ) {
      pendingEditVoiceStartedRef.current = true;
      return;
    }
    if (
      pendingEditVoiceStartedRef.current &&
      (ryukVoiceState.status === 'idle' ||
        (ryukVoiceState.announcementId !== pendingId && ryukVoiceState.status !== 'loading') ||
        (ryukVoiceState.announcementId === pendingId && ryukVoiceState.status === 'error'))
    ) {
      launchPendingKiraKillEdit(pendingId);
    }
  }, [ryukVoiceState, launchPendingKiraKillEdit]);

  // Orchestrate Team Kira victory flow for EVERY player in the room:
  // Final Elimination Announcement -> Fullscreen Kira Edit -> Server auto-transfers everyone to Lobby
  useEffect(() => {
    if (!roomState) return;

    if (roomState.phase === 'LOBBY') {
      if (kiraVictoryToastPendingRef.current) {
        kiraVictoryToastPendingRef.current = false;
        pushToast('crimson', 'Team Kira Wins', 'All players returned to the room lobby.');
      }
      kiraVictoryShownMatchRef.current = null;
      kiraVictoryDoneMatchRef.current = null;
      if (kiraRevealTimerRef.current !== null) {
        window.clearTimeout(kiraRevealTimerRef.current);
        kiraRevealTimerRef.current = null;
      }
      activeElimVoiceStartedRef.current = null;
      lVictoryShownMatchRef.current = null;
      lVictoryDoneMatchRef.current = null;
      lElimVoiceStartedRef.current = null;
      setKiraVictoryReturning(false);
      setKiraEditMode((prev) => (prev === 'victory' ? null : prev));
      setShowLVictoryEdit(false);
      setLVictoryDone(false);
      return;
    }

    if (roomState.phase !== 'GAME_OVER') {
      return;
    }

    const matchId = roomState.matchId;

    // Team L victory flow: ALWAYS show final arrest announcement & speak it FIRST, then launch Team L Montage
    if (roomState.gameOver?.winner === 'L') {
      if (lVictoryDoneMatchRef.current === matchId) {
        setLVictoryDone(true);
        return;
      }
      if (lVictoryShownMatchRef.current === matchId) {
        return;
      }
      const latestElimAnn = [...roomState.announcements]
        .reverse()
        .find((a) => Boolean(a.elimination));
      if (!activeRyukOverlay && latestElimAnn && lElimVoiceStartedRef.current !== latestElimAnn.id) {
        // Ensure the final arrest decree & voice ALWAYS fire immediately (never skipped!)
        seenRyukElimIdsRef.current.add(latestElimAnn.id);
        lElimVoiceStartedRef.current = latestElimAnn.id;
        setActiveRyukOverlay(latestElimAnn);
        gameAudio.playAlert('forensic');
        void playRyukAnnouncementVoice(
          latestElimAnn.id,
          activeTokenRef.current,
          false,
          latestElimAnn.elimination?.voiceText,
          { forceImmediate: true },
        );
        return;
      }
      if (activeRyukOverlay) {
        if (
          ryukVoiceState.announcementId === activeRyukOverlay.id &&
          (ryukVoiceState.status === 'loading' || ryukVoiceState.status === 'playing')
        ) {
          lElimVoiceStartedRef.current = activeRyukOverlay.id;
          const maxVoiceTimer = window.setTimeout(() => {
            launchLVictoryEdit(matchId);
          }, 18000);
          return () => window.clearTimeout(maxVoiceTimer);
        }
        if (
          lElimVoiceStartedRef.current === activeRyukOverlay.id &&
          (ryukVoiceState.status === 'idle' ||
            (ryukVoiceState.announcementId !== activeRyukOverlay.id &&
              ryukVoiceState.status !== 'loading') ||
            (ryukVoiceState.announcementId === activeRyukOverlay.id &&
              ryukVoiceState.status === 'error'))
        ) {
          const postSpeechTimer = window.setTimeout(() => {
            launchLVictoryEdit(matchId);
          }, 700);
          return () => window.clearTimeout(postSpeechTimer);
        }
        const waitMs = ryukVoiceState.status === 'autoplay_blocked' ? 8500 : 15000;
        const fallbackTimer = window.setTimeout(() => {
          launchLVictoryEdit(matchId);
        }, waitMs);
        return () => window.clearTimeout(fallbackTimer);
      }
      const startTimer = window.setTimeout(() => {
        launchLVictoryEdit(matchId);
      }, 2200);
      return () => window.clearTimeout(startTimer);
    }

    if (roomState.gameOver?.winner !== 'KIRA') {
      return;
    }

    if (kiraVictoryDoneMatchRef.current === matchId) {
      setKiraVictoryReturning(true);
      return;
    }
    if (kiraVictoryShownMatchRef.current === matchId) {
      return;
    }

    const latestKiraElimAnn = [...roomState.announcements]
      .reverse()
      .find((a) => Boolean(a.elimination));
    if (!activeRyukOverlay && latestKiraElimAnn && activeElimVoiceStartedRef.current !== latestKiraElimAnn.id) {
      seenRyukElimIdsRef.current.add(latestKiraElimAnn.id);
      activeElimVoiceStartedRef.current = latestKiraElimAnn.id;
      setActiveRyukOverlay(latestKiraElimAnn);
      gameAudio.playAlert('crimson');
      void playRyukAnnouncementVoice(
        latestKiraElimAnn.id,
        activeTokenRef.current,
        false,
        latestKiraElimAnn.elimination?.voiceText,
        { forceImmediate: true },
      );
      return;
    }

    // If a final elimination announcement overlay is active, wait for Ryuk's voice to finish first
    if (activeRyukOverlay) {
      if (
        ryukVoiceState.announcementId === activeRyukOverlay.id &&
        (ryukVoiceState.status === 'loading' || ryukVoiceState.status === 'playing')
      ) {
        activeElimVoiceStartedRef.current = activeRyukOverlay.id;
        const maxVoiceTimer = window.setTimeout(() => {
          launchKiraVictoryEdit(matchId);
        }, 18000);
        return () => window.clearTimeout(maxVoiceTimer);
      }
      if (
        activeElimVoiceStartedRef.current === activeRyukOverlay.id &&
        (ryukVoiceState.status === 'idle' ||
          (ryukVoiceState.announcementId !== activeRyukOverlay.id &&
            ryukVoiceState.status !== 'loading') ||
          (ryukVoiceState.announcementId === activeRyukOverlay.id &&
            ryukVoiceState.status === 'error'))
      ) {
        const postSpeechTimer = window.setTimeout(() => {
          launchKiraVictoryEdit(matchId);
        }, 700);
        return () => window.clearTimeout(postSpeechTimer);
      }
      const waitMs = ryukVoiceState.status === 'autoplay_blocked' ? 8500 : 15000;
      const fallbackTimer = window.setTimeout(() => {
        launchKiraVictoryEdit(matchId);
      }, waitMs);
      return () => window.clearTimeout(fallbackTimer);
    }

    const startTimer = window.setTimeout(() => {
      launchKiraVictoryEdit(matchId);
    }, 2200);
    return () => window.clearTimeout(startTimer);
  }, [
    roomState,
    activeRyukOverlay,
    ryukVoiceState,
    launchKiraVictoryEdit,
    launchLVictoryEdit,
    pushToast,
  ]);

  const triggerRyukAnnouncement = useCallback((announcement: RyukAnnouncement) => {
    if (!announcement.elimination) return;
    if (seenRyukElimIdsRef.current.has(announcement.id)) return;
    seenRyukElimIdsRef.current.add(announcement.id);

    const elim = announcement.elimination;
    const isArrest = elim.cause !== 'DEATH_NOTE';
    const isMatchEnding =
      phaseRef.current === 'GAME_OVER' ||
      elim.voiceText.toLowerCase().includes('game over') ||
      elim.voiceText.toLowerCase().includes('checkmate');
    const selfId = selfIdRef.current;
    const selfName = selfNameRef.current;
    const isVictim =
      elim.cause === 'DEATH_NOTE' &&
      (elim.victimIds && elim.victimIds.length > 0
        ? Boolean(selfId && elim.victimIds.includes(selfId))
        : Boolean(selfName && elim.victimNames.includes(selfName)));
    if (isVictim && !shownKiraKillEditIdsRef.current.has(announcement.id)) {
      pendingKiraKillEditIdRef.current = announcement.id;
      pendingEditVoiceStartedRef.current = false;
    }

    setActiveRyukOverlay(announcement);
    gameAudio.playAlert(isArrest ? 'forensic' : 'crimson');
    void playRyukAnnouncementVoice(
      announcement.id,
      activeTokenRef.current,
      false,
      announcement.elimination.voiceText,
      isMatchEnding ? { forceImmediate: true } : undefined,
    );
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      gameAudio.setMuted(next);
      if (!next) {
        // Immediate audio feedback confirming sound is active and unlocked
        gameAudio.playMessagePing(false, true);
      }
      return next;
    });
  }, []);

  const handleChangeVolumes = useCallback((partial: Partial<AudioVolumes>) => {
    const updated = gameAudio.setVolumes(partial);
    volumesRef.current = updated;
    setVolumes(updated);
  }, []);

  const disconnectSocket = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (wsVisibilityCleanupRef.current) {
      wsVisibilityCleanupRef.current();
      wsVisibilityCleanupRef.current = null;
    }
    wsPingSentAtRef.current = null;
    wsPingSamplesRef.current = [];
    if (wsRef.current) {
      const sock = wsRef.current;
      wsRef.current = null;
      try {
        sock.close();
      } catch {
        // ignore close errors
      }
    }
  }, []);

  const connectSocket = useCallback(
    (token: string) => {
      disconnectSocket();
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttemptsRef.current = 0;
        if (pingTimerRef.current !== null) {
          window.clearInterval(pingTimerRef.current);
        }
        if (wsVisibilityCleanupRef.current) {
          wsVisibilityCleanupRef.current();
          wsVisibilityCleanupRef.current = null;
        }
        wsPingSentAtRef.current = null;
        wsPingSamplesRef.current = [];
        const sendPing = () => {
          if (wsRef.current === ws && ws.readyState === WebSocket.OPEN) {
            try {
              wsPingSentAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
              ws.send(JSON.stringify({ type: 'PING' }));
            } catch {
              // ignore transient send errors
            }
          }
        };
        sendPing();
        // Heartbeat every 6s while visible keeps worldwide proxy connections warm and tracks responsive RTT
        pingTimerRef.current = window.setInterval(() => {
          if (typeof document === 'undefined' || document.visibilityState === 'visible') {
            sendPing();
          }
        }, 6000);
        const onVisibility = () => {
          if (document.visibilityState === 'visible') {
            sendPing();
          }
        };
        document.addEventListener('visibilitychange', onVisibility);
        wsVisibilityCleanupRef.current = () => {
          document.removeEventListener('visibilitychange', onVisibility);
        };
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as ServerMessage;
          if (msg.type === 'STATE') {
            selfIdRef.current = msg.state.self.id;
            selfNameRef.current = msg.state.self.name;
            phaseRef.current = msg.state.phase;
            matchIdRef.current = msg.state.matchId;
            gameOverWinnerRef.current = msg.state.gameOver?.winner ?? null;
            setClockOffsetMs(msg.state.serverNow - Date.now());
            setRoomState(msg.state);
            const matchKey = msg.state.matchId || msg.state.id;
            if (seededRyukMatchRef.current !== matchKey) {
              seededRyukMatchRef.current = matchKey;
              const elimAnns = msg.state.announcements.filter((a) => a.elimination);
              const freshAnns = elimAnns.filter((a) => msg.state.serverNow - a.timestamp < 8000);
              const staleAnns = elimAnns.filter((a) => msg.state.serverNow - a.timestamp >= 8000);
              seenRyukElimIdsRef.current = new Set(staleAnns.map((a) => a.id));
              setActiveRyukOverlay(null);
              for (const a of elimAnns) {
                prefetchRyukAnnouncement(a.id, activeTokenRef.current);
              }
              const latestFresh = freshAnns[freshAnns.length - 1];
              if (latestFresh) {
                triggerRyukAnnouncement(latestFresh);
              }
            } else {
              for (const a of msg.state.announcements) {
                if (a.elimination) {
                  prefetchRyukAnnouncement(a.id, activeTokenRef.current);
                }
              }
              const latestElim = [...msg.state.announcements]
                .reverse()
                .find((a) => a.elimination && !seenRyukElimIdsRef.current.has(a.id));
              if (latestElim) {
                triggerRyukAnnouncement(latestElim);
              }
            }
          } else if (msg.type === 'RYUK_ANNOUNCEMENT') {
            triggerRyukAnnouncement(msg.announcement);
          } else if (msg.type === 'CHAT_ALERT') {
            handleIncomingChatAlert(msg);
          } else if (msg.type === 'VOICE_SIGNAL') {
            void voiceHandlersRef.current.onSignal(msg.fromId, msg.signal);
          } else if (msg.type === 'VOICE_PEER_LEFT') {
            voiceHandlersRef.current.onPeerLeft(msg.peerId);
          } else if (msg.type === 'PONG') {
            setClockOffsetMs(msg.serverNow - Date.now());
            if (wsPingSentAtRef.current !== null) {
              const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
              const sample = Math.max(1, Math.round(nowPerf - wsPingSentAtRef.current));
              wsPingSentAtRef.current = null;
              const samples = [...wsPingSamplesRef.current.slice(-2), sample];
              wsPingSamplesRef.current = samples;
              const sorted = [...samples].sort((a, b) => a - b);
              const median = sorted[Math.floor(sorted.length / 2)];
              setWsPingMs(median);
            }
          } else if (msg.type === 'TOAST') {
            pushToast(msg.tone, msg.title, msg.body);
          } else if (msg.type === 'ERROR') {
            pushToast('crimson', 'Action Blocked', msg.message);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = (ev) => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (pingTimerRef.current !== null) {
          window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        if (wsVisibilityCleanupRef.current) {
          wsVisibilityCleanupRef.current();
          wsVisibilityCleanupRef.current = null;
        }
        wsPingSentAtRef.current = null;
        wsPingSamplesRef.current = [];
        // If server explicitly rejected session (expired/closed room), stop looping and reset cleanly
        if (ev.code === 4001) {
          if (activeTokenRef.current === token) {
            activeTokenRef.current = null;
            writeStoredToken(null);
            setSessionToken(null);
            setRoomState(null);
            setUnreadTitleCount(0);
            const reason = ev.reason?.trim() || 'Your session expired or the room was closed.';
            pushToast('brass', reason.toLowerCase().includes('removed') ? 'Kicked From Room' : 'Room Closed', reason);
          }
          return;
        }
        // Auto-reconnect with short backoff for transient mobile network blips
        if (activeTokenRef.current === token) {
          const delays = [800, 1500, 3000];
          const attempt = reconnectAttemptsRef.current;
          reconnectAttemptsRef.current = Math.min(attempt + 1, delays.length - 1);
          const delayMs = delays[attempt] ?? 3000;
          reconnectTimerRef.current = window.setTimeout(() => {
            if (activeTokenRef.current === token) {
              connectSocket(token);
            }
          }, delayMs);
        }
      };
    },
    [disconnectSocket, handleIncomingChatAlert, pushToast, triggerRyukAnnouncement],
  );

  // Immediately reconnect when user returns to the tab or network comes back online
  useEffect(() => {
    const ensureConnected = () => {
      const token = activeTokenRef.current;
      if (!token) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        reconnectAttemptsRef.current = 0;
        connectSocket(token);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') ensureConnected();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', ensureConnected);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', ensureConnected);
    };
  }, [connectSocket]);

  useEffect(() => {
    return () => {
      activeTokenRef.current = null;
      disconnectSocket();
    };
  }, [disconnectSocket]);

  // Real-time /ws-presence directory socket for live Online/Offline list & instant room invites
  useEffect(() => {
    let cancelled = false;
    const closePresence = () => {
      if (presenceReconnectTimerRef.current !== null) {
        window.clearTimeout(presenceReconnectTimerRef.current);
        presenceReconnectTimerRef.current = null;
      }
      if (presencePingTimerRef.current !== null) {
        window.clearInterval(presencePingTimerRef.current);
        presencePingTimerRef.current = null;
      }
      presencePingSentAtRef.current = null;
      presencePingSamplesRef.current = [];
      if (presenceWsRef.current) {
        try {
          presenceWsRef.current.close();
        } catch {
          // ignore close errors
        }
        presenceWsRef.current = null;
      }
    };

    const connectPresence = () => {
      if (cancelled) return;
      closePresence();
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams();
      if (activeIdentityName.trim()) params.set('name', activeIdentityName.trim());
      if (ownerToken) params.set('ownerToken', ownerToken);
      const url = `${protocol}//${window.location.host}/ws-presence?${params.toString()}`;
      const ws = new WebSocket(url);
      presenceWsRef.current = ws;

      const sendPresencePing = () => {
        if (presenceWsRef.current === ws && ws.readyState === WebSocket.OPEN && !wsRef.current) {
          try {
            presencePingSentAtRef.current =
              typeof performance !== 'undefined' ? performance.now() : Date.now();
            ws.send(JSON.stringify({ type: 'PING' }));
          } catch {
            // ignore transient send errors
          }
        }
      };

      ws.onopen = () => {
        if (presencePingTimerRef.current !== null) {
          window.clearInterval(presencePingTimerRef.current);
        }
        presencePingSentAtRef.current = null;
        presencePingSamplesRef.current = [];
        sendPresencePing();
        presencePingTimerRef.current = window.setInterval(() => {
          if (typeof document === 'undefined' || document.visibilityState === 'visible') {
            sendPresencePing();
          }
        }, 6000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            online?: PresencePlayerView[];
            offline?: PresencePlayerView[];
            invite?: RoomInvitePayload;
            summary?: MatchOutcomeSummary;
            kind?: string;
            fromName?: string;
            message?: MenuDirectMessage;
          };
          if (msg.type === 'PONG') {
            if (!wsRef.current && presencePingSentAtRef.current !== null) {
              const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
              const sample = Math.max(1, Math.round(nowPerf - presencePingSentAtRef.current));
              presencePingSentAtRef.current = null;
              const samples = [...presencePingSamplesRef.current.slice(-2), sample];
              presencePingSamplesRef.current = samples;
              const sorted = [...samples].sort((a, b) => a - b);
              setWsPingMs(sorted[Math.floor(sorted.length / 2)]);
            }
          } else if (msg.type === 'PRESENCE_LIST') {
            if (Array.isArray(msg.online)) setOnlinePlayers(msg.online);
            if (Array.isArray(msg.offline)) setOfflinePlayers(msg.offline);
          } else if (msg.type === 'FRIEND_UPDATE') {
            setFriendsRefreshTick((t) => t + 1);
            const clean = (selfNameRef.current ?? playerName).trim();
            if (clean) {
              fetchProfileApi(clean, clean)
                .then((p) => setSelfProfile(p))
                .catch(() => {});
            }
          } else if (msg.type === 'MENU_DM' && msg.message) {
            setDmRefreshTick((t) => t + 1);
            const cleanSelf = (selfNameRef.current ?? playerName).trim().toLowerCase();
            if (msg.message.fromName.toLowerCase() !== cleanSelf && !whispersOpenRef.current) {
              gameAudio.playAlert('brass');
              pushToast(
                'brass',
                `Whisper from ${msg.message.fromName}`,
                msg.message.text.length > 90
                  ? `${msg.message.text.slice(0, 90)}…`
                  : msg.message.text,
              );
            }
          } else if (msg.type === 'ROOM_INVITE' && msg.invite) {
            setIncomingInvite(msg.invite);
            gameAudio.playAlert('brass');
          } else if (msg.type === 'RANK_UPDATE' && msg.summary) {
            setPendingRankResult(msg.summary);
            const clean = (selfNameRef.current ?? playerName).trim();
            if (clean) {
              fetchProfileApi(clean, clean)
                .then((p) => setSelfProfile(p))
                .catch(() => {});
            }
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (presenceWsRef.current === ws) presenceWsRef.current = null;
        if (presencePingTimerRef.current !== null) {
          window.clearInterval(presencePingTimerRef.current);
          presencePingTimerRef.current = null;
        }
        presencePingSentAtRef.current = null;
        if (!cancelled) {
          presenceReconnectTimerRef.current = window.setTimeout(connectPresence, 4000);
        }
      };
    };

    connectPresence();
    const onVis = () => {
      if (document.visibilityState === 'visible' && !presenceWsRef.current) {
        connectPresence();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', connectPresence);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', connectPresence);
      closePresence();
    };
  }, [activeIdentityName, ownerToken]);

  const handlePresenceUpdated = useCallback(
    (online: PresencePlayerView[], offline: PresencePlayerView[]) => {
      setOnlinePlayers(online);
      setOfflinePlayers(offline);
    },
    [],
  );

  const handleInviteFromLobby = useCallback(
    async (targetName: string): Promise<boolean> => {
      if (!roomState) return false;
      try {
        const res = await sendRoomInviteApi({
          fromName: roomState.self.name,
          toName: targetName,
          roomCode: roomState.code,
          ownerToken,
        });
        pushToast(
          'forensic',
          'Invite Sent',
          res.deliveredLive
            ? `Live invite sent to ${targetName} for room ${roomState.code}.`
            : `Invite queued for ${targetName} (room ${roomState.code}).`,
        );
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.requiresOwnerAuth) {
          requestOwnerAuth(() => {
            void handleInviteFromLobby(targetName);
          });
          return false;
        }
        pushToast('crimson', 'Invite Failed', err instanceof Error ? err.message : 'Unable to send invite.');
        return false;
      }
    },
    [roomState, ownerToken, pushToast, requestOwnerAuth],
  );

  const sendMessage = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(msg));
  }, []);

  const handleVoiceError = useCallback(
    (message: string) => {
      pushToast('crimson', 'Voice Chat', message);
    },
    [pushToast],
  );

  const voiceChat = useVoiceChat({
    roomState,
    sendMessage,
    muted,
    voiceVolume: volumes.voice,
    onError: handleVoiceError,
  });

  voiceHandlersRef.current = {
    onSignal: voiceChat.handleVoiceSignal,
    onPeerLeft: voiceChat.handleVoicePeerLeft,
    leaveVoice: voiceChat.leaveVoice,
  };

  const handleEnterRoom = useCallback(
    (session: RoomSessionResponse) => {
      activeTokenRef.current = session.token;
      writeStoredToken(session.token);
      const liveMeta: ReconnectTarget = {
        roomCode: session.state.code,
        roomName: session.state.settings.name,
        playerName: session.state.self.name,
      };
      writeLastLive(liveMeta);
      setReconnectTarget(liveMeta);
      seededRyukMatchRef.current = session.state.matchId || session.state.id;
      seenRyukElimIdsRef.current = new Set(
        session.state.announcements.filter((a) => a.elimination).map((a) => a.id),
      );
      shownKiraKillEditIdsRef.current = new Set(
        session.state.announcements.filter((a) => a.elimination).map((a) => a.id),
      );
      pendingKiraKillEditIdRef.current = null;
      pendingEditVoiceStartedRef.current = false;
      activeElimVoiceStartedRef.current = null;
      kiraVictoryShownMatchRef.current = null;
      kiraVictoryDoneMatchRef.current = null;
      kiraVictoryToastPendingRef.current = false;
      lVictoryShownMatchRef.current = null;
      lVictoryDoneMatchRef.current = null;
      lElimVoiceStartedRef.current = null;
      setActiveRyukOverlay(null);
      setKiraEditMode(null);
      setKiraVictoryReturning(false);
      setShowLVictoryEdit(false);
      setLVictoryDone(false);
      setSessionToken(session.token);
      setClockOffsetMs(session.state.serverNow - Date.now());
      setRoomState(session.state);
      setPendingJoinCode('');
      setUnreadTitleCount(0);
      setShowSplash(false);
      connectSocket(session.token);
    },
    [connectSocket],
  );

  // Auto-resume active match/lobby right after a browser refresh or mobile reload (fixes auto-back!)
  useEffect(() => {
    const savedToken = readStoredToken();
    if (!savedToken) return;
    let cancelled = false;
    setResumingSession(true);
    fetchSessionApi(savedToken)
      .then((session) => {
        if (cancelled) return;
        handleEnterRoom(session);
      })
      .catch(() => {
        if (cancelled) return;
        writeStoredToken(null);
      })
      .finally(() => {
        if (!cancelled) setResumingSession(false);
      });
    return () => {
      cancelled = true;
    };
  }, [handleEnterRoom]);

  const handleManualReconnect = useCallback(
    async (target: ReconnectTarget) => {
      const attemptReconnect = async (tok: string | null) => {
        try {
          const session = await reconnectRoomApi({
            code: target.roomCode,
            playerName: target.playerName,
            ownerToken: tok,
          });
          handleEnterRoom(session);
          pushToast('forensic', 'Reconnected', `Back in ${session.state.settings.name}.`);
        } catch (err) {
          if (err instanceof ApiError && err.requiresOwnerAuth) {
            requestOwnerAuth((freshToken) => {
              void attemptReconnect(freshToken);
            });
            return;
          }
          const message = err instanceof Error ? err.message : 'Unable to reconnect.';
          pushToast('crimson', 'Reconnect Failed', message);
          if (message.includes('not found') || message.includes('closed')) {
            writeLastLive(null);
            setReconnectTarget(null);
          }
        }
      };

      if (isAuthorizedConsoleOwner(target.playerName) && !ownerToken) {
        requestOwnerAuth((freshToken) => {
          void attemptReconnect(freshToken);
        });
        return;
      }

      await attemptReconnect(ownerToken);
    },
    [handleEnterRoom, ownerToken, pushToast, requestOwnerAuth],
  );

  const handleDismissReconnect = useCallback(() => {
    writeLastLive(null);
    setReconnectTarget(null);
  }, []);

  const handleLeaveRoom = useCallback(() => {
    const token = activeTokenRef.current ?? sessionToken;
    const isLiveMatch = Boolean(roomState && roomState.phase !== 'LOBBY' && roomState.phase !== 'GAME_OVER');
    if (isLiveMatch && roomState) {
      const liveMeta: ReconnectTarget = {
        roomCode: roomState.code,
        roomName: roomState.settings.name,
        playerName: roomState.self.name,
      };
      writeLastLive(liveMeta);
      setReconnectTarget(liveMeta);
    } else {
      writeLastLive(null);
      setReconnectTarget(null);
    }
    activeTokenRef.current = null;
    writeStoredToken(null);
    seededRyukMatchRef.current = null;
    seenRyukElimIdsRef.current.clear();
    shownKiraKillEditIdsRef.current.clear();
    pendingKiraKillEditIdRef.current = null;
    pendingEditVoiceStartedRef.current = false;
    activeElimVoiceStartedRef.current = null;
    kiraVictoryShownMatchRef.current = null;
    kiraVictoryDoneMatchRef.current = null;
    kiraVictoryToastPendingRef.current = false;
    lVictoryShownMatchRef.current = null;
    lVictoryDoneMatchRef.current = null;
    lElimVoiceStartedRef.current = null;
    setActiveRyukOverlay(null);
    setKiraEditMode(null);
    setKiraVictoryReturning(false);
    setShowLVictoryEdit(false);
    setLVictoryDone(false);
    clearRyukVoiceCache();
    voiceHandlersRef.current.leaveVoice();
    disconnectSocket();
    setSessionToken(null);
    setRoomState(null);
    setUnreadTitleCount(0);
    setToasts([]);
    if (token) {
      leaveRoomApi(token);
    }
  }, [disconnectSocket, roomState, sessionToken]);

  // Play L-Ideology-inspired detective background track after the launch intro until the match actually starts
  const matchStarted = Boolean(roomState && roomState.phase !== 'LOBBY');
  const introActive = showSplash && !resumingSession;
  useEffect(() => {
    if (matchStarted || introActive) {
      gameAudio.stopMenuMusic();
    } else {
      gameAudio.startMenuMusic();
    }
  }, [matchStarted, introActive]);

  useEffect(() => {
    return () => {
      gameAudio.stopMenuMusic();
    };
  }, []);

  const isWideFull = isEffectiveLandscape || isFullscreen;

  return (
    <div className="flex min-h-[100dvh] w-full items-center justify-center bg-[#030305] text-[#E4E4E7] sm:bg-[radial-gradient(ellipse_at_center,rgba(140,16,26,0.28)_0%,#030305_65%)]">
      {/* Proper Fullscreen / Landscape Edge-to-Edge Shell OR Spacious Portrait Frame */}
      <div
        className={`relative overflow-hidden bg-[#060609] shadow-[0_0_95px_rgba(0,0,0,0.95),0_0_45px_rgba(180,24,36,0.16)] ${
          isWideFull
            ? 'h-[100dvh] w-full max-w-none border-0'
            : 'h-[100dvh] w-full sm:h-[min(100dvh,960px)] sm:max-w-[500px] sm:border-x sm:border-[#C81E2B]/25'
        }`}
      >
        {showSplash && !resumingSession ? (
          <SplashIntro
            allowSkip={true}
            onComplete={() => {
              setShowSplash(false);
              setIsIntroReplay(false);
            }}
          />
        ) : !roomState ? (
          <MainMenu
            initialName={playerName}
            initialJoinCode={pendingJoinCode}
            onConsumeJoinCode={() => setPendingJoinCode('')}
            onNameChange={handleNameChange}
            onEnterRoom={handleEnterRoom}
            muted={muted}
            onToggleMute={handleToggleMute}
            volumes={volumes}
            onChangeVolumes={handleChangeVolumes}
            onExitToSplash={() => {
              setIsIntroReplay(true);
              setShowSplash(true);
            }}
            onOpenAdmin={handleOpenAdmin}
            reconnectTarget={reconnectTarget}
            onReconnect={handleManualReconnect}
            onDismissReconnect={handleDismissReconnect}
            ownerToken={ownerToken}
            onRequestOwnerAuth={requestOwnerAuth}
            onlinePlayers={onlinePlayers}
            offlinePlayers={offlinePlayers}
            selfProfile={selfProfile}
            onNotify={pushToast}
            onOpenProfile={(name) => setProfileTargetName(name)}
            onOpenAccount={() => setAccountOpen(true)}
            onPresenceUpdated={handlePresenceUpdated}
            wsPingMs={wsPingMs}
            friendsRefreshTick={friendsRefreshTick}
            dmUnreadCount={dmUnreadCount}
            onOpenWhisper={openWhisperModal}
          />
        ) : roomState.phase === 'LOBBY' ? (
          <Suspense fallback={<ViewLoadingFallback />}>
            <LobbyView
              state={roomState}
              sendMessage={sendMessage}
              onLeave={handleLeaveRoom}
              muted={muted}
              onToggleMute={handleToggleMute}
              volumes={volumes}
              onChangeVolumes={handleChangeVolumes}
              voiceChat={voiceChat}
              onOpenAdmin={handleOpenAdmin}
              wsPingMs={wsPingMs}
              onlinePlayers={onlinePlayers}
              offlinePlayers={offlinePlayers}
              ownerToken={ownerToken}
              onInvitePlayer={handleInviteFromLobby}
              onOpenProfile={(name) => setProfileTargetName(name)}
              onPresenceUpdated={handlePresenceUpdated}
            />
          </Suspense>
        ) : (
          <>
            <Suspense fallback={<ViewLoadingFallback />}>
              <GameView
                state={roomState}
                clockOffsetMs={clockOffsetMs}
                sendMessage={sendMessage}
                onLeave={handleLeaveRoom}
                muted={muted}
                onToggleMute={handleToggleMute}
                volumes={volumes}
                onChangeVolumes={handleChangeVolumes}
                voiceChat={voiceChat}
                openChatRequest={openChatRequest}
                onActiveChatViewChange={handleActiveChatViewChange}
                onTotalUnreadChange={setUnreadTitleCount}
                ryukVoiceState={ryukVoiceState}
                onPlayRyukVoice={handlePlayRyukVoice}
                onOpenAdmin={handleOpenAdmin}
              />
            </Suspense>
            {roomState.phase === 'GAME_OVER' &&
              ((roomState.gameOver?.winner === 'KIRA' && kiraVictoryReturning) ||
                (roomState.gameOver?.winner === 'L' && lVictoryDone)) && (
                <Suspense fallback={null}>
                  <GameOverModal
                    state={roomState}
                    returningToLobby={roomState.gameOver?.winner === 'KIRA' && kiraVictoryReturning}
                    onReturnLobby={() => sendMessage({ type: 'HOST_RETURN_LOBBY' })}
                    onLeave={handleLeaveRoom}
                  />
                </Suspense>
              )}
            {activeRyukOverlay && (
              <RyukAnnouncementOverlay
                announcement={activeRyukOverlay}
                voiceState={ryukVoiceState}
                muted={muted}
                onPlayVoice={handlePlayRyukVoice}
                onDismiss={() => {
                  const closingId = activeRyukOverlay.id;
                  gameAudio.unlock();
                  stopRyukVoice();
                  setActiveRyukOverlay(null);
                  if (
                    roomState.phase === 'GAME_OVER' &&
                    roomState.gameOver?.winner === 'KIRA'
                  ) {
                    launchKiraVictoryEdit(roomState.matchId);
                  } else if (
                    roomState.phase === 'GAME_OVER' &&
                    roomState.gameOver?.winner === 'L'
                  ) {
                    launchLVictoryEdit(roomState.matchId);
                  } else if (pendingKiraKillEditIdRef.current === closingId) {
                    launchPendingKiraKillEdit(closingId);
                  }
                }}
              />
            )}
            {kiraEditMode === 'victim' && (
              <Suspense fallback={null}>
                <KiraKillEditOverlay
                  mode="victim"
                  onComplete={handleKiraEditComplete}
                />
              </Suspense>
            )}
            {kiraEditMode === 'victory' && (
              <Suspense fallback={null}>
                <KiraVictoryEditOverlay onComplete={handleKiraEditComplete} />
              </Suspense>
            )}
            {showLVictoryEdit && (
              <Suspense fallback={null}>
                <LVictoryEditOverlay
                  viaOpenChallenge={Boolean(
                    roomState.gameOver?.reason?.toLowerCase().includes('open challenge'),
                  )}
                  onComplete={handleLVictoryEditComplete}
                />
              </Suspense>
            )}
          </>
        )}

        {/* High-priority Private/Server/Message Notification Banners (always visible above Role Card & modals) */}
        {toasts.length > 0 && (
          <div
            aria-live="assertive"
            className="pointer-events-none absolute inset-x-3 top-3 z-[70] flex flex-col gap-2"
          >
            {toasts.map((t) => {
              const isClickable = Boolean(t.chatTarget);
              return (
                <div
                  key={t.id}
                  className={`animate-dossier-in pointer-events-auto flex items-start gap-2.5 rounded-md border px-3.5 py-2.5 text-xs shadow-[0_14px_38px_rgba(0,0,0,0.88)] backdrop-blur-md ${
                    t.tone === 'crimson'
                      ? 'border-[#E0313E]/85 bg-[linear-gradient(135deg,rgba(56,12,18,0.97)_0%,rgba(20,8,11,0.97)_100%)] text-[#FFE4E6] shadow-[0_0_24px_rgba(224,49,62,0.45)]'
                      : t.tone === 'brass'
                        ? 'border-[#C9A25B]/80 bg-[linear-gradient(135deg,rgba(44,33,13,0.97)_0%,rgba(18,14,9,0.97)_100%)] text-[#F6DFAC] shadow-[0_0_22px_rgba(201,162,91,0.35)]'
                        : t.tone === 'forensic'
                          ? 'border-[#7BA7D7]/65 bg-[linear-gradient(135deg,rgba(14,26,40,0.97)_0%,rgba(10,14,20,0.97)_100%)] text-[#CBE0F7]'
                          : 'border-white/22 bg-[#111318]/97 text-[#E4E4E7]'
                  } ${isClickable ? 'cursor-pointer ring-1 ring-white/15 active:scale-[0.98]' : ''}`}
                  onClick={() => isClickable && handleOpenChatFromToast(t)}
                  role={isClickable ? 'button' : 'status'}
                  tabIndex={isClickable ? 0 : undefined}
                  onKeyDown={(e) => {
                    if (isClickable && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      handleOpenChatFromToast(t);
                    }
                  }}
                >
                  {isClickable && (
                    <span
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
                        t.tone === 'crimson'
                          ? 'border-[#FF8C94]/55 bg-[#E0313E]/30 text-[#FFE4E6]'
                          : 'border-[#F0CF89]/55 bg-[#C9A25B]/25 text-[#F6DFAC]'
                      }`}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-bold tracking-wide text-white">{t.title}</span>
                      {isClickable && (
                        <span className="shrink-0 font-mono text-[9px] font-bold tracking-wider uppercase text-[#F0CF89]">
                          Tap to open
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 line-clamp-2 leading-relaxed">{t.body}</div>
                  </div>
                  <button
                    type="button"
                    aria-label="Dismiss notification"
                    onClick={(e) => {
                      e.stopPropagation();
                      dismissToast(t.id);
                    }}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-white/60 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {incomingInvite && (
          <div className="pointer-events-auto absolute inset-x-3 top-3 z-[75] flex items-center gap-2.5 rounded-lg border border-[#C9A25B]/80 bg-[linear-gradient(135deg,rgba(44,32,12,0.98)_0%,rgba(14,11,9,0.98)_100%)] p-3 text-xs shadow-[0_14px_38px_rgba(0,0,0,0.9),0_0_24px_rgba(201,162,91,0.35)] backdrop-blur-md">
            <div className="min-w-0 flex-1">
              <div className="font-mono text-[9.5px] font-bold uppercase tracking-wider text-[#F0CF89]">
                Room Invite
              </div>
              <div className="mt-0.5 truncate font-semibold text-white">
                {incomingInvite.fromName} invited you to {incomingInvite.roomName}
              </div>
              <div className="font-mono text-[10px] text-[#D8C28E]">
                Code: {incomingInvite.roomCode}
              </div>
            </div>
            <button
              type="button"
              disabled={joiningInvite}
              onClick={async () => {
                const invite = incomingInvite;
                const joinName = activeIdentityName.trim() || playerName.trim();
                if (!joinName) {
                  setPendingJoinCode(invite.roomCode);
                  setIncomingInvite(null);
                  pushToast('brass', 'Enter Name', `Enter your nickname to join room ${invite.roomCode}.`);
                  return;
                }
                const performJoin = async (tok: string | null) => {
                  setJoiningInvite(true);
                  try {
                    const session = await joinRoomApi({
                      code: invite.roomCode,
                      playerName: joinName,
                      ownerToken: tok,
                    });
                    setIncomingInvite(null);
                    handleEnterRoom(session);
                  } catch (err) {
                    if (err instanceof ApiError && err.requiresOwnerAuth) {
                      requestOwnerAuth((nextTok) => {
                        void performJoin(nextTok);
                      });
                      return;
                    }
                    setPendingJoinCode(invite.roomCode);
                    setIncomingInvite(null);
                    pushToast('crimson', 'Join Invite', err instanceof Error ? err.message : 'Unable to join.');
                  } finally {
                    setJoiningInvite(false);
                  }
                };
                void performJoin(ownerToken);
              }}
              className="dn-btn-crimson shrink-0 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-white disabled:opacity-50"
            >
              {joiningInvite ? '...' : 'Join'}
            </button>
            <button
              type="button"
              aria-label="Dismiss invite"
              onClick={() => setIncomingInvite(null)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-white/15 bg-black/50 text-[#9499A6] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {pendingRankResult &&
          (!roomState ||
            (roomState.phase === 'GAME_OVER' &&
              ((roomState.gameOver?.winner === 'KIRA' && kiraVictoryReturning) ||
                (roomState.gameOver?.winner === 'L' && lVictoryDone))) ||
            roomState.phase === 'LOBBY') && (
            <RankMatchResultModal
              summary={pendingRankResult}
              continueLabel={roomState?.phase === 'GAME_OVER' ? 'View Match Summary' : 'Awesome'}
              onContinue={() => setPendingRankResult(null)}
              onBackToMenu={
                roomState
                  ? () => {
                      setPendingRankResult(null);
                      handleLeaveRoom();
                    }
                  : undefined
              }
            />
          )}
        <OwnerAuthModal
          open={ownerAuthOpen}
          onSuccess={handleOwnerAuthSuccess}
          onCancel={handleOwnerAuthCancel}
        />
        <ProfileModal
          targetName={profileTargetName}
          viewerName={activeIdentityName}
          ownerToken={ownerToken}
          onClose={() => setProfileTargetName(null)}
          onOpenAccount={() => setAccountOpen(true)}
          onProfileUpdated={handleProfileUpdated}
          onNotify={pushToast}
        />
        <AccountModal
          open={accountOpen}
          initialName={activeIdentityName}
          ownerToken={ownerToken}
          onAuthenticated={(acc) => {
            handleNameChange(acc.playerName);
            fetchProfileApi(acc.playerName, acc.playerName)
              .then((p) => setSelfProfile(p))
              .catch(() => {});
            pushToast(
              'forensic',
              acc.accountType === 'LOCAL' ? 'Account Ready' : 'Guest Ready',
              `Signed in as ${acc.playerName}.`,
            );
          }}
          onClose={() => setAccountOpen(false)}
        />
        <WhispersModal
          open={whispersOpen}
          selfName={activeIdentityName}
          initialPeerName={whisperPeerName}
          ownerToken={ownerToken}
          onlinePlayers={onlinePlayers}
          offlinePlayers={offlinePlayers}
          refreshTick={dmRefreshTick}
          onClose={() => setWhispersOpen(false)}
          onOpenProfile={(name) => setProfileTargetName(name)}
          onUnreadChange={setDmUnreadCount}
        />
        {adminOpen && isOwnerSession && (
          <Suspense fallback={null}>
            <AdminConsoleModal
              isOpen={adminOpen}
              ownerNickname={activeIdentityName}
              currentRoomCode={roomState?.code ?? null}
              adminToken={ownerToken}
              onAdminTokenChange={setOwnerToken}
              onClose={() => setAdminOpen(false)}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
