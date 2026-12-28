import { useCallback, useEffect, useState } from 'react';
import menuBackdropImg from '../assets/images/menu_noir_backdrop_1798226005906.jpg';
import {
  BadgeCheck,
  BookOpen,
  Check,
  ChevronsRight,
  Copy,
  Heart,
  Info,
  Lock,
  LogOut,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Star,
  Trophy,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  extractRoomCode,
  isAuthorizedConsoleOwner,
  type PresencePlayerView,
  type RoomSummary,
} from '../../shared/protocol.ts';
import type { PlayerProfileView } from '../../shared/profileRank.ts';
import {
  ApiError,
  createRoomApi,
  fetchRooms,
  joinRoomApi,
  quickMatchApi,
  reconnectRoomApi,
  sendRoomInviteApi,
  type RoomSessionResponse,
} from '../lib/api.ts';
import type { ReconnectTarget } from '../App.tsx';
import { gameAudio, type AudioVolumes } from '../lib/audio.ts';
import { useDisplayMode } from '../lib/displayMode.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { useHiddenTapTrigger } from '../lib/useHiddenTapTrigger.ts';
import { AboutGameView } from './AboutGameView.tsx';
import { AudioSettingsPanel } from './AudioSettingsPanel.tsx';
import { AvatarFrame } from './AvatarFrame.tsx';
import { CreditBroadcastRibbon } from './CreditBroadcastRibbon.tsx';
import { DeathNoteLogo } from './DeathNoteLogo.tsx';
import { NetworkPingBadge } from './NetworkPingBadge.tsx';
import { PlayersDrawer } from './PlayersDrawer.tsx';
import { RolesDrawer } from './RolesDrawer.tsx';

interface MainMenuProps {
  initialName: string;
  initialJoinCode?: string;
  onConsumeJoinCode?: () => void;
  onNameChange: (name: string) => void;
  onEnterRoom: (session: RoomSessionResponse) => void;
  muted: boolean;
  onToggleMute: () => void;
  volumes: AudioVolumes;
  onChangeVolumes: (partial: Partial<AudioVolumes>) => void;
  onExitToSplash: () => void;
  onOpenAdmin?: () => void;
  reconnectTarget?: ReconnectTarget | null;
  onReconnect?: (target: ReconnectTarget) => Promise<void> | void;
  onDismissReconnect?: () => void;
  ownerToken: string | null;
  onRequestOwnerAuth: (onAuthed: (token: string) => void) => void;
  onlinePlayers: PresencePlayerView[];
  offlinePlayers: PresencePlayerView[];
  selfProfile?: PlayerProfileView | null;
  onNotify?: (tone: 'crimson' | 'forensic' | 'brass' | 'neutral', title: string, body: string) => void;
  onOpenProfile?: (targetName: string) => void;
  onOpenAccount?: () => void;
  onPresenceUpdated?: (online: PresencePlayerView[], offline: PresencePlayerView[]) => void;
  wsPingMs?: number | null;
  friendsRefreshTick?: number;
  dmUnreadCount?: number;
  onOpenWhisper?: (peerName?: string | null) => void;
}

type ModalMode =
  | null
  | 'NAME_FOR_QUICK'
  | 'CREATE'
  | 'SEARCH'
  | 'SETTINGS'
  | 'ABOUT';

const MENU_BACKDROP_SRC = menuBackdropImg;

function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function MainMenu({
  initialName,
  initialJoinCode = '',
  onConsumeJoinCode,
  onNameChange,
  onEnterRoom,
  muted,
  onToggleMute,
  volumes,
  onChangeVolumes,
  onExitToSplash,
  onOpenAdmin,
  reconnectTarget,
  onReconnect,
  onDismissReconnect,
  ownerToken,
  onRequestOwnerAuth,
  onlinePlayers,
  offlinePlayers,
  selfProfile = null,
  onNotify,
  onOpenProfile,
  onOpenAccount,
  onPresenceUpdated,
  wsPingMs = null,
  friendsRefreshTick = 0,
  dmUnreadCount = 0,
  onOpenWhisper,
}: MainMenuProps) {
  const { lang, setLang, t } = useI18n();
  const { orientation, isEffectiveLandscape, setOrientation, isFullscreen, toggleFullscreen } = useDisplayMode();
  const isLandscape = isEffectiveLandscape;
  const handleHiddenAdminTap = useHiddenTapTrigger(onOpenAdmin, 5, 3000);
  const [modal, setModal] = useState<ModalMode>(() => (initialJoinCode ? 'SEARCH' : null));
  const [playerName, setPlayerName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rolesOpen, setRolesOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [bgFailed, setBgFailed] = useState(false);
  const [contactModal, setContactModal] = useState<null | 'GMAIL' | 'INSTA'>(null);
  const [copiedKey, setCopiedKey] = useState<null | 'gmail' | 'insta'>(null);

  const handleCopyContact = useCallback((key: 'gmail' | 'insta', value: string) => {
    const done = () => {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(value).then(done).catch(() => {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
        } catch {
          // ignore
        }
        document.body.removeChild(ta);
        done();
      });
    } else {
      done();
    }
  }, []);

  // Create Room state
  const [roomName, setRoomName] = useState('');
  const [maxPlayers, setMaxPlayers] = useState(10);
  const [invMin, setInvMin] = useState(2);
  const [invSec, setInvSec] = useState(0);
  const [voteMin, setVoteMin] = useState(1);
  const [voteSec, setVoteSec] = useState(30);
  const [roomPassword, setRoomPassword] = useState('');

  // Search / Join state
  const [searchQuery, setSearchQuery] = useState('');
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [joinCode, setJoinCode] = useState(() => extractRoomCode(initialJoinCode));
  const [joinPassword, setJoinPassword] = useState('');
  const [passwordTarget, setPasswordTarget] = useState<RoomSummary | null>(null);

  // Auto-open Search Room when arriving via ?join=CODE invite link
  useEffect(() => {
    if (!initialJoinCode) return;
    setJoinCode(extractRoomCode(initialJoinCode));
    setError(null);
    setJoinPassword('');
    setPasswordTarget(null);
    setModal('SEARCH');
    onConsumeJoinCode?.();
  }, [initialJoinCode, onConsumeJoinCode]);

  const closeModal = useCallback(() => {
    setModal(null);
    setError(null);
    setJoinPassword('');
    setPasswordTarget(null);
  }, []);

  const runWithOwnerCheck = useCallback(
    async (
      name: string,
      action: (token: string | null) => Promise<void>,
    ): Promise<void> => {
      const needsOwner = isAuthorizedConsoleOwner(name);
      if (needsOwner && !ownerToken) {
        onRequestOwnerAuth((freshToken) => {
          void action(freshToken);
        });
        return;
      }
      try {
        await action(ownerToken);
      } catch (err) {
        if (err instanceof ApiError && err.requiresOwnerAuth) {
          onRequestOwnerAuth((freshToken) => {
            void action(freshToken);
          });
          return;
        }
        throw err;
      }
    },
    [ownerToken, onRequestOwnerAuth],
  );

  const commitName = (val: string) => {
    setPlayerName(val);
    onNameChange(val);
  };

  const loadRooms = useCallback(
    async (query = searchQuery) => {
      setLoadingRooms(true);
      try {
        const list = await fetchRooms(query);
        setRooms(list);
      } catch {
        // keep current list quietly
      } finally {
        setLoadingRooms(false);
      }
    },
    [searchQuery],
  );

  useEffect(() => {
    if (modal !== 'SEARCH') return;
    loadRooms(searchQuery);
    const id = window.setInterval(() => loadRooms(searchQuery), 5000);
    return () => window.clearInterval(id);
  }, [modal, searchQuery, loadRooms]);

  const executeQuickMatch = async (nameToUse: string) => {
    const trimmed = nameToUse.trim();
    if (trimmed.length < 2) {
      setError('Enter a player name (at least 2 characters).');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await runWithOwnerCheck(trimmed, async (tok) => {
        const session = await quickMatchApi(trimmed, tok);
        onEnterRoom(session);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to enter quick match.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickMatchClick = () => {
    gameAudio.playClick();
    setError(null);
    if (playerName.trim().length < 2) {
      setModal('NAME_FOR_QUICK');
      return;
    }
    executeQuickMatch(playerName);
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = playerName.trim();
    if (name.length < 2) {
      setError('Enter a player name (at least 2 characters).');
      return;
    }
    gameAudio.playClick();
    setError(null);
    const investigationSeconds = Math.max(45, invMin * 60 + invSec);
    const votingSeconds = Math.max(30, voteMin * 60 + voteSec);
    setBusy(true);
    try {
      await runWithOwnerCheck(name, async (tok) => {
        const session = await createRoomApi({
          playerName: name,
          roomName: roomName.trim() || `${name}'s Task Force`,
          maxPlayers,
          investigationSeconds,
          votingSeconds,
          password: roomPassword.trim() || undefined,
          ownerToken: tok,
        });
        onEnterRoom(session);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create room.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinByCode = async (
    e?: React.FormEvent,
    explicitCode?: string,
    explicitPass?: string,
  ) => {
    if (e) e.preventDefault();
    const name = playerName.trim();
    if (name.length < 2) {
      setError('Enter your player name (at least 2 characters) first.');
      return;
    }
    const code = extractRoomCode(explicitCode ?? joinCode);
    if (code.length < 4) {
      setError('Enter a valid 6-character room code or paste the invite link.');
      return;
    }
    setJoinCode(code);
    gameAudio.playClick();
    setError(null);
    setBusy(true);
    try {
      await runWithOwnerCheck(name, async (tok) => {
        const session = await joinRoomApi({
          code,
          playerName: name,
          password: (explicitPass !== undefined ? explicitPass : joinPassword).trim() || undefined,
          ownerToken: tok,
        });
        setPasswordTarget(null);
        setJoinPassword('');
        onEnterRoom(session);
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to join room.';
      // If match is already in progress, seamlessly try reconnecting to the player's offline seat
      if (message.toLowerCase().includes('already in progress')) {
        try {
          await runWithOwnerCheck(name, async (tok) => {
            const reconnected = await reconnectRoomApi({
              code,
              playerName: name,
              password: (explicitPass !== undefined ? explicitPass : joinPassword).trim() || undefined,
              ownerToken: tok,
            });
            setPasswordTarget(null);
            setJoinPassword('');
            onEnterRoom(reconnected);
          });
          return;
        } catch (recErr) {
          setError(recErr instanceof Error ? recErr.message : message);
          return;
        }
      }
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  const handleReconnectLiveRoom = async (room: RoomSummary, explicitPass?: string) => {
    const name = playerName.trim();
    if (name.length < 2) {
      setError('Enter the exact player name you joined with first.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await runWithOwnerCheck(name, async (tok) => {
        const session = await reconnectRoomApi({
          code: room.code,
          playerName: name,
          password: (explicitPass !== undefined ? explicitPass : joinPassword).trim() || undefined,
          ownerToken: tok,
        });
        setPasswordTarget(null);
        setJoinPassword('');
        onEnterRoom(session);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reconnect to this match.');
    } finally {
      setBusy(false);
    }
  };

  const handleInviteFromMenu = useCallback(
    async (targetName: string): Promise<boolean> => {
      const name = playerName.trim();
      if (name.length < 2) {
        setDrawerOpen(false);
        setError(t.enterNameToInvite);
        setModal('NAME_FOR_QUICK');
        return false;
      }
      try {
        let invited = false;
        await runWithOwnerCheck(name, async (tok) => {
          const session = await createRoomApi({
            playerName: name,
            roomName: `${name}'s Task Force`,
            maxPlayers: 10,
            investigationSeconds: 120,
            votingSeconds: 90,
            ownerToken: tok,
          });
          await sendRoomInviteApi({
            fromName: name,
            toName: targetName,
            roomCode: session.roomCode,
            ownerToken: tok,
          }).catch(() => {});
          invited = true;
          setDrawerOpen(false);
          onNotify?.('forensic', t.roomInviteTitle, `${t.inviteSentTo} ${targetName} (${session.roomCode})`);
          onEnterRoom(session);
        });
        return invited;
      } catch (err) {
        onNotify?.('crimson', t.roomInviteTitle, err instanceof Error ? err.message : 'Unable to create invite room.');
        return false;
      }
    },
    [playerName, runWithOwnerCheck, onEnterRoom, onNotify, t],
  );

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#050507] text-[#F4F4F5] select-none">
      {/* Full-frame Portrait Noir Artwork (brighter, crisp & fully visible uncropped!) */}
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-start overflow-hidden bg-[#040406]">
        {!bgFailed ? (
          <img
            src={MENU_BACKDROP_SRC}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            onError={() => setBgFailed(true)}
            className="h-full w-full object-cover object-top brightness-110 contrast-110 saturate-115"
          />
        ) : (
          <div className="h-full w-full bg-[radial-gradient(circle_at_50%_42%,rgba(200,30,43,0.45),transparent_52%),#050507]" />
        )}
        {/* Lighter cinematic vignette so Ryuk, Light, Misa, L, moon & apple stay vivid */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(4,4,6,0.48)_0%,rgba(4,4,6,0.02)_22%,rgba(4,4,6,0.06)_52%,rgba(4,4,6,0.62)_84%,rgba(4,4,6,0.92)_100%)]"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_30%,rgba(200,30,43,0.14)_0%,transparent_58%,rgba(4,4,6,0.48)_100%)]"
        />
        {/* Live drifting crimson embers for living thriller atmosphere */}
        {[
          { left: '12%', bottom: '8%', size: 3, dur: '8s', delay: '0s', drift: '14px' },
          { left: '28%', bottom: '18%', size: 2, dur: '9.5s', delay: '1.6s', drift: '-12px' },
          { left: '54%', bottom: '6%', size: 3, dur: '8.8s', delay: '2.8s', drift: '16px' },
          { left: '76%', bottom: '14%', size: 2, dur: '10.4s', delay: '0.9s', drift: '-15px' },
          { left: '88%', bottom: '22%', size: 3, dur: '9.2s', delay: '3.6s', drift: '-10px' },
        ].map((e, i) => (
          <span
            key={i}
            className="animate-ember-float absolute rounded-full bg-[#E0313E] shadow-[0_0_8px_rgba(224,49,62,0.9)]"
            style={
              {
                left: e.left,
                bottom: e.bottom,
                width: `${e.size}px`,
                height: `${e.size}px`,
                '--ember-dur': e.dur,
                '--ember-delay': e.delay,
                '--ember-drift': e.drift,
              } as React.CSSProperties
            }
          />
        ))}
      </div>

      {/* Signature Engraved Creator Broadcast Ribbon — Very Top of Menu */}
      <div className="relative z-20 shrink-0">
        <CreditBroadcastRibbon />
      </div>

      {/* Clean Spacious MLBB-Style Top Bar: Corner Profile Card + Live Ping/Region */}
      <header className="relative z-20 flex items-center justify-between gap-3 px-4 pt-2.5">
        {/* Top-left MLBB-Style Profile Corner Button */}
        <button
          type="button"
          onClick={() => {
            gameAudio.playClick();
            const target = playerName.trim() || initialName.trim();
            if (!target) {
              setModal('NAME_FOR_QUICK');
              return;
            }
            onOpenProfile?.(target);
          }}
          aria-label="Open player profile"
          className="group flex min-w-0 max-w-[66%] items-center gap-2.5 rounded-xl border border-[#C9A25B]/45 bg-[linear-gradient(135deg,rgba(22,16,12,0.96)_0%,rgba(8,9,13,0.96)_100%)] p-1.5 pr-3.5 shadow-[0_6px_18px_rgba(0,0,0,0.72)] transition hover:border-[#F0CF89]/75 active:scale-[0.98]"
        >
          <div className="relative shrink-0">
            <AvatarFrame
              avatarId={selfProfile?.avatarId ?? 'UNKNOWN'}
              customAvatarUrl={selfProfile?.customAvatarUrl}
              alt={selfProfile?.avatar?.characterName ?? 'Unknown Avatar'}
              sizeClass="h-11 w-11"
              borderColor={selfProfile?.rank?.accentHex ?? 'rgba(201,162,91,0.55)'}
            />
            <span className="absolute -bottom-1 -right-1 rounded-full border border-[#C9A25B]/70 bg-[#090A0E] px-1.5 py-px font-mono text-[8.5px] font-bold leading-none text-[#F0CF89]">
              Lv.{selfProfile?.level?.level ?? 1}
            </span>
          </div>
          <div className="min-w-0 text-left">
            <div className="flex items-center gap-1 text-[13px] font-bold leading-tight text-white group-hover:text-[#F6DFAC]">
              <span className="truncate">{playerName.trim() || initialName.trim() || 'Tap to Sign In'}</span>
              {selfProfile?.isVerified && (
                <BadgeCheck
                  aria-label="Verified"
                  className="h-3.5 w-3.5 shrink-0 fill-[#38BDF8]/20 text-[#38BDF8]"
                />
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[9.5px] font-semibold leading-none text-[#F0CF89]">
              <Trophy className="h-2.5 w-2.5 shrink-0" style={{ color: selfProfile?.rank?.accentHex ?? '#94A3B8' }} />
              <span className="truncate" style={{ color: selfProfile?.rank?.accentHex ?? '#CBD0DA' }}>
                {selfProfile?.rank?.name ?? 'Rookie Scribe'}
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[#F5C542]">
                <Star className="h-2.5 w-2.5 fill-[#F5C542]" />
                {selfProfile?.rank?.stars ?? 0}
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[#F472B6]" title="Profile Likes">
                <Heart className="h-2.5 w-2.5 fill-[#F472B6]/40 text-[#F472B6]" />
                {selfProfile?.likesCount ?? 0}
              </span>
            </div>
          </div>
        </button>

        {/* Top-right Live Ping & Server Region */}
        <div className="flex shrink-0 items-center gap-2">
          <NetworkPingBadge wsPingMs={wsPingMs} />
        </div>
      </header>

      {/* Main Menu Content: Spacious 1-Col Portrait OR Wide Open 2-Col Landscape */}
      <div
        className={
          isLandscape
            ? 'relative z-10 flex flex-1 flex-row items-center justify-between gap-8 px-8 pb-5 pt-3'
            : 'relative z-10 flex flex-1 flex-col justify-between px-6 pb-6 pt-6'
        }
      >
        {!isLandscape && <div className="flex-1" />}

        {/* Left Column in Landscape / Center Stack in Portrait: Logo & Tagline */}
        <div
          onClick={handleHiddenAdminTap}
          className={`animate-dossier-in flex cursor-default select-none flex-col items-center text-center ${
            isLandscape ? 'w-[44%] justify-center' : 'mb-7'
          }`}
        >
          <DeathNoteLogo variant="hero" className={isLandscape ? 'w-[min(96%,380px)]' : 'w-[min(94%,400px)]'} />
          <div
            aria-hidden="true"
            className="mx-auto mt-1.5 h-px w-[56%] bg-gradient-to-r from-transparent via-[#C9A25B]/60 to-transparent"
          />
          <p
            className={`mt-2 font-display italic font-semibold tracking-wider text-[#F2EEE6] drop-shadow-[0_2px_12px_rgba(0,0,0,1)] ${
              isLandscape ? 'text-[17px]' : 'text-[19px]'
            }`}
          >
            {t.taglineStart}{' '}
            <span className="font-bold text-[#FF4757] drop-shadow-[0_0_10px_rgba(224,49,62,0.75)]">
              {t.taglineFate}
            </span>
            .
          </p>
        </div>

        {/* Right Column in Landscape / Bottom Stack in Portrait: Reconnect + Buttons + Utility Dock */}
        <div className={isLandscape ? 'flex w-[52%] max-w-[440px] flex-col justify-center gap-3' : 'w-full'}>
          {/* Live Match Reconnect Card */}
          {reconnectTarget && onReconnect && (
            <div className="mb-3 flex items-center justify-between gap-2 rounded-md border border-[#C9A25B]/75 bg-[linear-gradient(135deg,rgba(44,33,13,0.95)_0%,rgba(16,12,8,0.96)_100%)] px-3 py-2.5 shadow-[0_0_22px_rgba(201,162,91,0.28)]">
              <div className="min-w-0">
                <div className="font-mono text-[9px] font-bold tracking-[0.14em] uppercase text-[#F0CF89]">
                  Match in Progress · {reconnectTarget.roomCode}
                </div>
                <div className="truncate text-xs font-semibold text-white">
                  {reconnectTarget.roomName} ({reconnectTarget.playerName})
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    gameAudio.playClick();
                    void onReconnect(reconnectTarget);
                  }}
                  className="dn-btn-crimson h-8 whitespace-nowrap px-3 text-[10px] font-bold tracking-wider uppercase text-white"
                >
                  Reconnect
                </button>
                {onDismissReconnect && (
                  <button
                    type="button"
                    aria-label="Dismiss reconnect"
                    onClick={() => {
                      gameAudio.playClick();
                      onDismissReconnect();
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded border border-white/15 bg-black/50 text-[#9499A6] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Three Iconic Spacious Obsidian-Lacquer Menu Plates */}
          <nav aria-label="Main Menu" className={isLandscape ? 'flex flex-col gap-2.5' : 'mb-6 flex flex-col gap-3.5'}>
          {/* 1. Rank Mode (Primary Crimson & Brass Edge) */}
          <button
            type="button"
            disabled={busy}
            data-start="true"
            onClick={handleQuickMatchClick}
            className="menu-plate-outer group relative h-[70px] w-full bg-[linear-gradient(90deg,#C9A25B_0%,#E0313E_38%,#A91520_68%,#C9A25B_100%)] p-[1.5px] shadow-[0_12px_32px_rgba(0,0,0,0.8),0_0_26px_rgba(200,30,43,0.38)] transition-transform duration-150 active:scale-[0.985] disabled:opacity-60"
          >
            <span className="menu-plate-inner flex h-full w-full items-center justify-between bg-[linear-gradient(90deg,#1F0A0D_0%,#11080B_52%,#0B080A_100%)] px-6 transition-colors group-hover:bg-[linear-gradient(90deg,#2C0D12_0%,#16090D_52%,#0F090C_100%)]">
              <span className="flex items-center gap-4">
                <Trophy className="h-6 w-6 shrink-0 text-[#F5C542]" strokeWidth={1.8} />
                <span className="h-8 w-px bg-[#C9A25B]/35" aria-hidden="true" />
                <span className="flex flex-col items-start text-left">
                  <span className="font-display text-[23px] leading-tight font-semibold tracking-wide text-white">
                    {busy ? t.matching : t.multiplayer}
                  </span>
                  <span className="flex items-center gap-1.5 font-mono text-[10px] tracking-[0.14em] uppercase text-[#D8B978]">
                    <span>{t.quickMatch}</span>
                    {selfProfile && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-black/50 px-1.5 py-0.5 text-[9px] text-[#F5C542]">
                        <Star className="h-2.5 w-2.5 fill-[#F5C542]" />
                        {selfProfile.rank.stars}
                      </span>
                    )}
                  </span>
                </span>
              </span>
              <ChevronsRight className="h-5 w-5 shrink-0 text-[#E0313E] transition-transform duration-150 group-hover:translate-x-1" />
            </span>
          </button>

          {/* 2. Create Room */}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              gameAudio.playClick();
              setError(null);
              setModal('CREATE');
            }}
            className="menu-plate-outer group relative h-[58px] w-full bg-[linear-gradient(90deg,rgba(201,162,91,0.5)_0%,rgba(255,255,255,0.22)_50%,rgba(201,162,91,0.5)_100%)] p-[1px] transition-transform duration-150 active:scale-[0.985] disabled:opacity-60"
          >
            <span className="menu-plate-inner flex h-full w-full items-center justify-between bg-[linear-gradient(90deg,#111218_0%,#0A0B0F_50%,#111218_100%)] px-6 transition-colors group-hover:from-[#191B24]">
              <span className="flex items-center gap-4">
                <UserPlus className="h-5 w-5 shrink-0 text-[#E7DFD2]" strokeWidth={1.7} />
                <span className="h-6 w-px bg-white/18" aria-hidden="true" />
                <span className="font-display text-[21px] leading-none font-semibold tracking-wide text-[#F4F4F5]">
                  {t.createRoom}
                </span>
              </span>
              <ChevronsRight className="h-5 w-5 shrink-0 text-[#C9A25B] transition-transform duration-150 group-hover:translate-x-1" />
            </span>
          </button>

          {/* 3. Search Room */}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              gameAudio.playClick();
              setError(null);
              setModal('SEARCH');
            }}
            className="menu-plate-outer group relative h-[54px] w-full bg-[linear-gradient(90deg,rgba(201,162,91,0.5)_0%,rgba(255,255,255,0.22)_50%,rgba(201,162,91,0.5)_100%)] p-[1px] transition-transform duration-150 active:scale-[0.985] disabled:opacity-60"
          >
            <span className="menu-plate-inner flex h-full w-full items-center justify-between bg-[linear-gradient(90deg,#111218_0%,#0A0B0F_50%,#111218_100%)] px-6 transition-colors group-hover:from-[#191B24]">
              <span className="flex items-center gap-4">
                <Search className="h-5 w-5 shrink-0 text-[#E7DFD2]" strokeWidth={1.7} />
                <span className="h-6 w-px bg-white/18" aria-hidden="true" />
                <span className="font-display text-[21px] leading-none font-semibold tracking-wide text-[#F4F4F5]">
                  {t.searchRoom}
                </span>
              </span>
              <ChevronsRight className="h-5 w-5 shrink-0 text-[#C9A25B] transition-transform duration-150 group-hover:translate-x-1" />
            </span>
          </button>
        </nav>

        {/* Bottom Chamfered Obsidian Utility Dock: Whispers · Settings · About · Exit */}
        <div className={`menu-dock-outer mx-auto bg-[linear-gradient(90deg,rgba(201,162,91,0.32)_0%,rgba(255,255,255,0.34)_50%,rgba(201,162,91,0.32)_100%)] p-[1px] ${isLandscape ? 'w-full' : 'w-[min(94%,368px)]'}`}>
          <div className="menu-dock-inner grid grid-cols-4 divide-x divide-white/14 bg-[#07080B]/92 py-2">
            <button
              type="button"
              onClick={() => {
                gameAudio.playClick();
                onOpenWhisper?.(null);
              }}
              className="relative flex min-h-[44px] flex-col items-center justify-center gap-1 text-[#C8CCD6] transition-colors hover:text-[#F6DFAC]"
            >
              <div className="relative">
                <MessageSquare className="h-4.5 w-4.5" />
                {dmUnreadCount > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E0313E] px-1 font-mono text-[9px] font-bold leading-none text-white shadow-[0_0_8px_rgba(224,49,62,0.85)]">
                    {dmUnreadCount > 9 ? '9+' : dmUnreadCount}
                  </span>
                )}
              </div>
              <span className="text-[11px] font-medium">Whispers</span>
            </button>
            <button
              type="button"
              onClick={() => {
                gameAudio.playClick();
                setError(null);
                setModal('SETTINGS');
              }}
              className="flex min-h-[44px] flex-col items-center justify-center gap-1 text-[#C8CCD6] transition-colors hover:text-[#F6DFAC]"
            >
              <Settings className="h-4.5 w-4.5" />
              <span className="text-[11px] font-medium">{t.settings}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                gameAudio.playClick();
                setError(null);
                setModal('ABOUT');
              }}
              className="flex min-h-[44px] flex-col items-center justify-center gap-1 text-[#C8CCD6] transition-colors hover:text-[#F6DFAC]"
            >
              <Info className="h-4.5 w-4.5" />
              <span className="text-[11px] font-medium">{t.about}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                gameAudio.playClick();
                onExitToSplash();
              }}
              className="flex min-h-[44px] flex-col items-center justify-center gap-1 text-[#C8CCD6] transition-colors hover:text-[#E0313E]"
            >
              <LogOut className="h-4.5 w-4.5" />
              <span className="text-[11px] font-medium">{t.exit}</span>
            </button>
          </div>
        </div>
        </div>
      </div>

      {/* Inline Portrait Modal Panels (Quick Match Name / Create / Search / Settings / About) */}
      {modal && (
        <div
          className="absolute inset-0 z-40 flex items-end justify-center bg-black/78 p-3 sm:items-center"
          onClick={closeModal}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-dossier-in flex max-h-[92%] w-full flex-col overflow-hidden rounded-lg border border-[#C81E2B]/35 bg-[#0A0B0F] shadow-[0_0_40px_rgba(0,0,0,0.92)]"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
              <h2 className="font-display text-2xl font-semibold text-[#F4F4F5]">
                {modal === 'NAME_FOR_QUICK'
                  ? 'Enter Player Name'
                  : modal === 'CREATE'
                    ? 'Create Room'
                    : modal === 'SEARCH'
                      ? 'Search Room'
                      : modal === 'SETTINGS'
                        ? 'Settings'
                        : 'About'}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close modal"
                className="flex h-10 w-10 items-center justify-center rounded-md text-[#9499A6] hover:bg-white/5 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              {error && (
                <p
                  role="alert"
                  className="mb-4 rounded-md border border-[#C81E2B]/45 bg-[#C81E2B]/14 px-3 py-2 text-xs text-[#F5B7BC]"
                >
                  {error}
                </p>
              )}

              {/* Quick Match Player Name Prompt */}
              {modal === 'NAME_FOR_QUICK' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    executeQuickMatch(playerName);
                  }}
                  className="space-y-4"
                >
                  <p className="text-xs leading-relaxed text-[#9499A6]">
                    Enter your name before joining a 10-player room. Your role stays strictly secret until the game starts.
                  </p>
                  <input
                    type="text"
                    autoFocus
                    maxLength={22}
                    value={playerName}
                    onChange={(e) => commitName(e.target.value)}
                    placeholder="Your player name"
                    className="h-12 w-full rounded-md border border-white/15 bg-[#08090B] px-3.5 text-sm text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-12 w-full rounded-md bg-[#C81E2B] text-sm font-semibold text-white hover:bg-[#B01925] disabled:opacity-50"
                  >
                    {busy ? 'Joining...' : 'Join Quick Match'}
                  </button>
                </form>
              )}

              {/* Create Room Modal */}
              {modal === 'CREATE' && (
                <form onSubmit={handleCreateRoom} className="space-y-3.5">
                  <div>
                    <label className="mb-1 block text-xs text-[#9499A6]">Your Player Name</label>
                    <input
                      type="text"
                      maxLength={22}
                      value={playerName}
                      onChange={(e) => commitName(e.target.value)}
                      placeholder="Enter your name"
                      className="h-11 w-full rounded-md border border-white/14 bg-[#08090B] px-3 text-sm text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-[#9499A6]">Room Name</label>
                    <input
                      type="text"
                      maxLength={36}
                      value={roomName}
                      onChange={(e) => setRoomName(e.target.value)}
                      placeholder="Task Force HQ"
                      className="h-11 w-full rounded-md border border-white/14 bg-[#08090B] px-3 text-sm text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs text-[#9499A6]">Players (6–10)</label>
                      <select
                        value={maxPlayers}
                        onChange={(e) => setMaxPlayers(Number(e.target.value))}
                        className="h-11 w-full rounded-md border border-white/14 bg-[#08090B] px-3 text-sm tabular-nums text-white focus:outline-none"
                      >
                        {[6, 7, 8, 9, 10].map((n) => (
                          <option key={n} value={n}>
                            {n} Players
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-[#9499A6]">Password (Optional)</label>
                      <input
                        type="password"
                        maxLength={64}
                        value={roomPassword}
                        onChange={(e) => setRoomPassword(e.target.value)}
                        placeholder="Open"
                        className="h-11 w-full rounded-md border border-white/14 bg-[#08090B] px-3 text-sm text-white placeholder-[#646B7A] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <span className="mb-1 block text-xs text-[#9499A6]">Investigation</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={10}
                          value={invMin}
                          onChange={(e) => setInvMin(Math.max(0, Math.min(10, Number(e.target.value))))}
                          className="h-10 w-full rounded-md border border-white/14 bg-[#08090B] px-2 text-center text-sm tabular-nums text-white focus:outline-none"
                        />
                        <span className="text-[11px] text-[#6F7584]">m</span>
                        <input
                          type="number"
                          min={0}
                          max={59}
                          value={invSec}
                          onChange={(e) => setInvSec(Math.max(0, Math.min(59, Number(e.target.value))))}
                          className="h-10 w-full rounded-md border border-white/14 bg-[#08090B] px-2 text-center text-sm tabular-nums text-white focus:outline-none"
                        />
                        <span className="text-[11px] text-[#6F7584]">s</span>
                      </div>
                    </div>
                    <div>
                      <span className="mb-1 block text-xs text-[#9499A6]">Voting</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={5}
                          value={voteMin}
                          onChange={(e) => setVoteMin(Math.max(0, Math.min(5, Number(e.target.value))))}
                          className="h-10 w-full rounded-md border border-white/14 bg-[#08090B] px-2 text-center text-sm tabular-nums text-white focus:outline-none"
                        />
                        <span className="text-[11px] text-[#6F7584]">m</span>
                        <input
                          type="number"
                          min={0}
                          max={59}
                          value={voteSec}
                          onChange={(e) => setVoteSec(Math.max(0, Math.min(59, Number(e.target.value))))}
                          className="h-10 w-full rounded-md border border-white/14 bg-[#08090B] px-2 text-center text-sm tabular-nums text-white focus:outline-none"
                        />
                        <span className="text-[11px] text-[#6F7584]">s</span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="mt-2 h-12 w-full rounded-md bg-[#C81E2B] text-sm font-semibold text-white hover:bg-[#B01925] disabled:opacity-50"
                  >
                    {busy ? 'Creating...' : 'Create & Enter Lobby'}
                  </button>
                </form>
              )}

              {/* Search Room & Join Code Modal */}
              {modal === 'SEARCH' && (
                <div className="space-y-4">
                  <div>
                    <label className="mb-1 block text-xs text-[#9499A6]">Your Player Name</label>
                    <input
                      type="text"
                      maxLength={22}
                      value={playerName}
                      onChange={(e) => commitName(e.target.value)}
                      placeholder="Enter your name"
                      className="h-11 w-full rounded-md border border-white/14 bg-[#08090B] px-3 text-sm text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
                    />
                  </div>

                  <form onSubmit={(e) => handleJoinByCode(e)} className="space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={joinCode}
                        onChange={(e) => {
                          setError(null);
                          setJoinCode(e.target.value);
                        }}
                        onPaste={(e) => {
                          const pasted = e.clipboardData.getData('text');
                          const extracted = extractRoomCode(pasted);
                          if (extracted) {
                            e.preventDefault();
                            setError(null);
                            setJoinCode(extracted);
                          }
                        }}
                        placeholder="Room code or invite link"
                        className="h-11 flex-1 rounded-md border border-white/14 bg-[#08090B] px-3 font-mono text-sm uppercase tracking-wider text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="h-11 whitespace-nowrap rounded-md bg-[#C81E2B] px-4 text-xs font-semibold text-white hover:bg-[#B01925] disabled:opacity-50"
                      >
                        Join
                      </button>
                    </div>
                    <input
                      type="password"
                      maxLength={64}
                      value={joinPassword}
                      onChange={(e) => setJoinPassword(e.target.value)}
                      placeholder="Password (if protected)"
                      className="h-10 w-full rounded-md border border-white/10 bg-[#08090B] px-3 text-xs text-white placeholder-[#646B7A] focus:outline-none"
                    />
                  </form>

                  <div className="border-t border-white/10 pt-3">
                    <div className="mb-2 flex items-center gap-2">
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Filter rooms..."
                        className="h-9 flex-1 rounded-md border border-white/12 bg-[#08090B] px-3 text-xs text-white placeholder-[#646B7A] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => loadRooms(searchQuery)}
                        aria-label="Refresh rooms"
                        className="flex h-9 w-9 items-center justify-center rounded-md border border-white/12 text-[#9499A6] hover:text-white"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${loadingRooms ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                    <div className="max-h-48 divide-y divide-white/8 overflow-y-auto">
                      {rooms.length === 0 ? (
                        <p className="py-5 text-center text-xs text-[#6F7584]">
                          No open rooms yet. Create one or tap Quick Match.
                        </p>
                      ) : (
                        rooms.map((room) => {
                          const isLobbyOpen = room.phase === 'LOBBY' && room.playerCount < room.maxPlayers;
                          const isLive = room.phase !== 'LOBBY' && room.phase !== 'GAME_OVER';
                          return (
                            <div
                              key={room.id}
                              className="flex items-center justify-between gap-2 py-2.5"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-xs font-semibold text-[#F4F4F5]">
                                    {room.name}
                                  </span>
                                  {room.hasPassword && <Lock className="h-3 w-3 shrink-0 text-[#C9A25B]" />}
                                </div>
                                <div className="mt-0.5 text-[11px] tabular-nums text-[#8A909E]">
                                  <span className="font-mono text-[#CBD0DA]">{room.code}</span> · {room.playerCount}/{room.maxPlayers} · {formatDuration(room.investigationSeconds)}/{formatDuration(room.votingSeconds)}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={(!isLobbyOpen && !isLive) || busy}
                                onClick={() => {
                                  setError(null);
                                  if (room.hasPassword) {
                                    setJoinPassword('');
                                    setPasswordTarget(room);
                                  } else if (isLive) {
                                    void handleReconnectLiveRoom(room);
                                  } else {
                                    void handleJoinByCode(undefined, room.code);
                                  }
                                }}
                                className={`h-9 shrink-0 rounded-md border px-3 text-xs font-medium disabled:opacity-40 ${
                                  isLive
                                    ? 'border-[#C9A25B]/65 bg-[#2A1E0A] text-[#F6DFAC] hover:border-[#F0CF89]'
                                    : 'border-white/14 text-white hover:border-[#E0313E]'
                                }`}
                              >
                                {isLobbyOpen ? 'Join' : isLive ? 'Reconnect' : 'Full'}
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Settings Modal */}
              {modal === 'SETTINGS' && (
                <div className="space-y-4">
                  {/* Language Selector (English Default / Bangla) */}
                  <div>
                    <label className="mb-1.5 block text-xs text-[#9499A6]">{t.language}</label>
                    <div className="grid grid-cols-2 gap-1.5 rounded-md border border-white/14 bg-[#08090B] p-1">
                      <button
                        type="button"
                        onClick={() => {
                          gameAudio.playClick();
                          setLang('en');
                        }}
                        className={`h-9 rounded text-xs font-bold transition ${
                          lang === 'en'
                            ? 'dn-btn-crimson text-white'
                            : 'text-[#9499A6] hover:text-white'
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
                        className={`h-9 rounded text-xs font-bold transition ${
                          lang === 'bn'
                            ? 'dn-btn-crimson text-white'
                            : 'text-[#9499A6] hover:text-white'
                        }`}
                      >
                        {t.bangla}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs text-[#9499A6]">{t.defaultPlayerName}</label>
                    <input
                      type="text"
                      maxLength={22}
                      value={playerName}
                      onChange={(e) => commitName(e.target.value)}
                      placeholder="Enter your name"
                      className="h-11 w-full rounded-md border border-white/14 bg-[#08090B] px-3 text-sm text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
                    />
                  </div>
                  {/* Display & Orientation Mode */}
                  <div className="space-y-2 rounded-lg border border-white/12 bg-black/45 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#F0CF89]">
                        Display &amp; Orientation
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          gameAudio.playClick();
                          void toggleFullscreen();
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded border border-[#C9A25B]/50 bg-[#241B0B] px-2 font-mono text-[10px] font-bold text-[#F6DFAC] hover:border-[#F0CF89]"
                      >
                        {isFullscreen ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
                        {isFullscreen ? 'Exit Full' : 'Fullscreen'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 rounded-md border border-white/12 bg-[#08090B] p-1">
                      <button
                        type="button"
                        onClick={() => {
                          gameAudio.playClick();
                          setOrientation('portrait');
                        }}
                        className={`inline-flex h-9 items-center justify-center gap-1.5 rounded text-xs font-bold transition ${
                          orientation === 'portrait'
                            ? 'dn-btn-crimson text-white'
                            : 'text-[#9499A6] hover:text-white'
                        }`}
                      >
                        <Smartphone className="h-3.5 w-3.5" />
                        Portrait
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          gameAudio.playClick();
                          setOrientation('landscape');
                        }}
                        className={`inline-flex h-9 items-center justify-center gap-1.5 rounded text-xs font-bold transition ${
                          orientation === 'landscape'
                            ? 'dn-btn-crimson text-white'
                            : 'text-[#9499A6] hover:text-white'
                        }`}
                      >
                        <Monitor className="h-3.5 w-3.5" />
                        Landscape
                      </button>
                    </div>
                    {orientation === 'landscape' && !isEffectiveLandscape && (
                      <p className="font-mono text-[9.5px] leading-snug text-[#C9A25B]">
                        Rotate your phone sideways (or open Fullscreen) to activate wide Landscape view.
                      </p>
                    )}
                  </div>

                  {onOpenAccount && (
                    <button
                      type="button"
                      onClick={() => {
                        gameAudio.playClick();
                        setModal(null);
                        onOpenAccount();
                      }}
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md border border-[#C9A25B]/55 bg-[#241B0B] text-xs font-bold uppercase tracking-wider text-[#F6DFAC] hover:border-[#F0CF89]"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      Account (Nickname / Password)
                    </button>
                  )}

                  <AudioSettingsPanel
                    muted={muted}
                    onToggleMute={onToggleMute}
                    volumes={volumes}
                    onChangeVolumes={onChangeVolumes}
                    onTestSound={() => gameAudio.playMessagePing(true, false)}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setModal(null);
                      setRolesOpen(true);
                    }}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md border border-white/14 text-xs font-medium text-[#F4F4F5] hover:border-white/30"
                  >
                    <BookOpen className="h-4 w-4" />
                    {t.viewRoleDossier}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setModal(null);
                      onExitToSplash();
                    }}
                    className="h-11 w-full rounded-md border border-white/10 text-xs text-[#9499A6] hover:text-white"
                  >
                    {t.replayIntro}
                  </button>
                </div>
              )}

              {/* About Modal: Goal of the Game + Ryuk's 14 Main Duties */}
              {modal === 'ABOUT' && (
                <AboutGameView
                  onOpenRoles={() => {
                    setModal(null);
                    setRolesOpen(true);
                  }}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Password Prompt Modal inside Search */}
      {passwordTarget && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/82 p-4"
          onClick={() => {
            setPasswordTarget(null);
            setJoinPassword('');
            setError(null);
          }}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (passwordTarget.phase !== 'LOBBY' && passwordTarget.phase !== 'GAME_OVER') {
                void handleReconnectLiveRoom(passwordTarget, joinPassword);
              } else {
                void handleJoinByCode(undefined, passwordTarget.code, joinPassword);
              }
            }}
            className="animate-dossier-in w-full max-w-xs space-y-3 rounded-lg border border-white/14 bg-[#101216] p-5"
          >
            <h3 className="font-display text-xl font-semibold text-white">Room Password</h3>
            <p className="text-xs text-[#9499A6]">{passwordTarget.name} · {passwordTarget.code}</p>
            {error && (
              <p
                role="alert"
                className="rounded-md border border-[#C81E2B]/45 bg-[#C81E2B]/14 px-3 py-2 text-xs text-[#F5B7BC]"
              >
                {error}
              </p>
            )}
            <input
              type="password"
              autoFocus
              value={joinPassword}
              onChange={(e) => setJoinPassword(e.target.value)}
              placeholder="Enter password"
              className="h-11 w-full rounded-md border border-white/14 bg-[#08090B] px-3 text-sm text-white focus:border-[#E0313E] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPasswordTarget(null);
                  setJoinPassword('');
                  setError(null);
                }}
                className="h-10 rounded-md px-3 text-xs text-[#9499A6]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 rounded-md bg-[#C81E2B] px-4 text-xs font-semibold text-white"
              >
                Join
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Owner Details & Contact Modal (Gmail / Instagram) */}
      {contactModal && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/82 p-4"
          onClick={() => setContactModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Owner contact details"
            onClick={(e) => e.stopPropagation()}
            className="animate-dossier-in w-full max-w-xs space-y-3.5 rounded-xl border border-[#C9A25B]/55 bg-[linear-gradient(160deg,rgba(24,14,18,0.98)_0%,rgba(9,10,14,0.99)_100%)] p-5 shadow-[0_0_32px_rgba(200,30,43,0.28),0_18px_40px_rgba(0,0,0,0.8)]"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-mono text-[9.5px] font-bold tracking-[0.18em] uppercase text-[#E7C988]">
                  Creator &amp; Owner
                </div>
                <h3 className="mt-0.5 font-display text-2xl font-bold tracking-wide text-white">
                  PRAPTA CHAKMA
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close contact dialog"
                onClick={() => setContactModal(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/60 text-[#A1A6B3] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              {/* Gmail Contact Row */}
              <div
                className={`rounded-lg border p-3 transition ${
                  contactModal === 'GMAIL'
                    ? 'border-[#EA4335]/80 bg-[#EA4335]/14 shadow-[0_0_16px_rgba(234,67,53,0.2)]'
                    : 'border-white/12 bg-black/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
                      <path fill="#4285F4" d="M2.5 6.8v10.7c0 .8.6 1.5 1.5 1.5h2.2v-7.8l-3.7-2.8V6.8z" />
                      <path fill="#34A853" d="M17.8 19H20c.8 0 1.5-.7 1.5-1.5V6.8l-3.7 2.8V19z" />
                      <path fill="#FBBC05" d="M17.8 6.8v4.4L21.5 8.4V6.8c0-1.4-1.6-2.2-2.7-1.3l-1 .8z" />
                      <path fill="#EA4335" d="M6.2 11.2V6.8l5.8 4.4 5.8-4.4v4.4L12 15.6l-5.8-4.4z" />
                      <path fill="#C5221F" d="M2.5 6.8v1.6l3.7 2.8V6.8l-1-.8C4.1 5.1 2.5 5.9 2.5 6.8z" />
                    </svg>
                    <div className="min-w-0">
                      <div className="font-mono text-[9px] uppercase tracking-wider text-[#9499A6]">
                        Gmail
                      </div>
                      <div className="truncate font-mono text-xs font-semibold text-white">
                        prapta777@gmail.com
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyContact('gmail', 'prapta777@gmail.com')}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-white/15 bg-black/70 px-2.5 text-[10px] font-bold uppercase tracking-wider text-white hover:border-[#EA4335]/70"
                  >
                    {copiedKey === 'gmail' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Instagram Contact Row */}
              <div
                className={`rounded-lg border p-3 transition ${
                  contactModal === 'INSTA'
                    ? 'border-[#E1306C]/80 bg-[#E1306C]/14 shadow-[0_0_16px_rgba(225,48,108,0.2)]'
                    : 'border-white/12 bg-black/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
                      <defs>
                        <linearGradient id="dn-insta-grad-modal" x1="0%" y1="100%" x2="100%" y2="0%">
                          <stop offset="0%" stopColor="#F58529" />
                          <stop offset="35%" stopColor="#DD2A7B" />
                          <stop offset="70%" stopColor="#8134AF" />
                          <stop offset="100%" stopColor="#515BD4" />
                        </linearGradient>
                      </defs>
                      <rect
                        x="2.5"
                        y="2.5"
                        width="19"
                        height="19"
                        rx="5.2"
                        fill="none"
                        stroke="url(#dn-insta-grad-modal)"
                        strokeWidth="2.1"
                      />
                      <circle
                        cx="12"
                        cy="12"
                        r="4.2"
                        fill="none"
                        stroke="url(#dn-insta-grad-modal)"
                        strokeWidth="2"
                      />
                      <circle cx="17.3" cy="6.7" r="1.25" fill="#F58529" />
                    </svg>
                    <div className="min-w-0">
                      <div className="font-mono text-[9px] uppercase tracking-wider text-[#9499A6]">
                        Instagram
                      </div>
                      <div className="truncate font-mono text-xs font-semibold text-white">
                        prapt.a4
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyContact('insta', 'prapt.a4')}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-white/15 bg-black/70 px-2.5 text-[10px] font-bold uppercase tracking-wider text-white hover:border-[#E1306C]/70"
                  >
                    {copiedKey === 'insta' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setContactModal(null)}
              className="dn-btn-crimson h-10 w-full text-xs font-bold uppercase tracking-wider text-white"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Edge Arrow Handle & Slide-out Online/Offline Players Drawer */}
      <PlayersDrawer
        open={drawerOpen}
        onOpen={() => setDrawerOpen(true)}
        onClose={() => setDrawerOpen(false)}
        online={onlinePlayers}
        offline={offlinePlayers}
        selfName={playerName}
        currentRoomCode={null}
        ownerToken={ownerToken}
        onInvitePlayer={handleInviteFromMenu}
        onOpenProfile={onOpenProfile}
        onOpenWhisper={onOpenWhisper ? (name) => onOpenWhisper(name) : undefined}
        onPresenceUpdated={onPresenceUpdated}
        friendsRefreshTick={friendsRefreshTick}
      />

      <RolesDrawer open={rolesOpen} onClose={() => setRolesOpen(false)} />
    </div>
  );
}
