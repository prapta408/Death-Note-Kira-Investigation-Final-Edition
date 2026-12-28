import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Download,
  FastForward,
  Globe,
  HeartPulse,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPin,
  Megaphone,
  Play,
  RefreshCw,
  Save,
  Search,
  Send,
  Shield,
  Skull,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  Trophy,
  UserMinus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type { GamePhase, RoleId, Team } from '../../shared/protocol.ts';
import { gameAudio } from '../lib/audio.ts';

type AdminLogLevel = 'INFO' | 'WARN' | 'SUCCESS' | 'ERROR' | 'RYUK' | 'CMD';

interface AdminLogEntry {
  id: number;
  level: AdminLogLevel;
  text: string;
}

interface AdminPlayerSnapshot {
  id: string;
  name: string;
  isHost: boolean;
  isBot: boolean;
  connected: boolean;
  alive: boolean;
  role: RoleId | null;
  roleLabel: string;
  team: Team | null;
}

interface AdminRoomSnapshot {
  id: string;
  code: string;
  name: string;
  phase: GamePhase;
  round: number;
  playerCount: number;
  maxPlayers: number;
  investigationSeconds: number;
  votingSeconds: number;
  phaseEndsAt: number | null;
  players: AdminPlayerSnapshot[];
}

interface AdminStatusResponse {
  configured: boolean;
  needsSetup: boolean;
  locked?: boolean;
  ownerOnly?: boolean;
}

interface RegisteredPlayerView {
  id: string;
  name: string;
  ip: string;
  device: string;
  location: string;
  firstSeenAt: number;
  lastSeenAt: number;
  lastRoomCode: string | null;
  lastAction: string;
  sessionsCount: number;
  online: boolean;
}

interface PlayerRegistrySnapshot {
  summary: {
    totalRegistered: number;
    onlineNow: number;
    uniqueIps: number;
    uniqueDevices: number;
  };
  players: RegisteredPlayerView[];
}

interface AdminConsoleModalProps {
  isOpen: boolean;
  ownerNickname: string;
  currentRoomCode: string | null;
  adminToken: string | null;
  onAdminTokenChange: (token: string | null) => void;
  onClose: () => void;
}

interface AdminAccountEntry {
  id: string;
  playerName: string;
  accountType: 'LOCAL' | 'GUEST';
  role: 'OWNER' | 'ADMIN' | 'PLAYER';
  permissions: { mic: string; notifications: string };
  ip: string;
  device: string;
  createdAt: number;
  lastLoginAt: number;
}

interface AdminProfileEntry {
  name: string;
  profileId: string;
  isVerified?: boolean;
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
  avatarId?: string;
}

interface AdminAccountsData {
  summary: { total: number; local: number; guest: number; admins: number; micAllowed: number; notifAllowed: number };
  accounts: AdminAccountEntry[];
  profilesSummary: { totalProfiles: number; totalMatchesRecorded: number; totalLikes: number };
  profiles: AdminProfileEntry[];
}

type AdminTab = 'DASHBOARD' | 'ACCOUNTS' | 'CONSOLE' | 'ROOMS' | 'BROADCAST';

interface SlashCommandSuggestion {
  cmd: string;
  hint: string;
}

const SLASH_SUGGESTIONS: SlashCommandSuggestion[] = [
  { cmd: '/help', hint: 'List all commands' },
  { cmd: '/list', hint: 'Show active rooms' },
  { cmd: '/use ', hint: 'Target a room code' },
  { cmd: '/who', hint: 'Inspect players & secret roles' },
  { cmd: '/start', hint: 'Fill bots & start match' },
  { cmd: '/phase next', hint: 'Advance phase now' },
  { cmd: '/phase investigation', hint: 'Jump to Investigation' },
  { cmd: '/phase voting', hint: 'Jump to Voting' },
  { cmd: '/phase resolution', hint: 'Jump to Resolution' },
  { cmd: '/phase lobby', hint: 'Return room to Lobby' },
  { cmd: '/timer ', hint: 'Set timer seconds (1..900)' },
  { cmd: '/settings inv ', hint: 'Set investigation seconds' },
  { cmd: '/settings vote ', hint: 'Set voting seconds' },
  { cmd: '/settings max ', hint: 'Set max players (6..10)' },
  { cmd: '/broadcast ', hint: 'Send Ryuk banner notice' },
  { cmd: '/broadcast all ', hint: 'Banner notice to all rooms' },
  { cmd: '/speak ', hint: 'Ryuk speaks English line' },
  { cmd: '/kill ', hint: 'Eliminate player [note|vote|challenge]' },
  { cmd: '/revive ', hint: 'Restore eliminated player' },
  { cmd: '/role ', hint: 'Reassign secret role' },
  { cmd: '/give ', hint: 'Grant ability charges' },
  { cmd: '/bots fill', hint: 'Fill lobby with bots' },
  { cmd: '/bots clear', hint: 'Remove bots from lobby' },
  { cmd: '/kick ', hint: 'Kick player from room' },
  { cmd: '/win kira', hint: 'Declare Team Kira victory' },
  { cmd: '/win l', hint: 'Declare Team L victory' },
  { cmd: '/endmatch', hint: 'End active match to lobby' },
  { cmd: '/disband', hint: 'Disband room & disconnect all' },
  { cmd: '/registered', hint: 'List registered players, IP & device' },
  { cmd: '/save', hint: 'Persist live rooms to disk' },
  { cmd: '/clear', hint: 'Clear terminal history' },
];

const QUICK_CHIPS = ['/help', '/registered', '/list', '/who', '/phase next', '/save', '/clear'];

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function getLogStyle(level: AdminLogLevel): string {
  switch (level) {
    case 'CMD':
      return 'text-[#7BA7D7] font-semibold';
    case 'SUCCESS':
      return 'text-[#6EE7B7]';
    case 'WARN':
      return 'text-[#FCD34D]';
    case 'ERROR':
      return 'text-[#FCA5A5]';
    case 'RYUK':
      return 'text-[#F9A8D4] font-semibold';
    default:
      return 'text-[#D4D4D8]';
  }
}

export function AdminConsoleModal({
  isOpen,
  ownerNickname,
  currentRoomCode,
  adminToken,
  onAdminTokenChange,
  onClose,
}: AdminConsoleModalProps) {
  // Strictly kept in React memory inside App.tsx — persists while app is open, clears on full exit/reload
  const setAdminToken = onAdminTokenChange;
  const [, setAuthStatus] = useState<AdminStatusResponse | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);

  // Auth form state (locked owner password only — zero setup or reset options)
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Console & Dashboard state
  const [tab, setTab] = useState<AdminTab>('DASHBOARD');
  const [rooms, setRooms] = useState<AdminRoomSnapshot[]>([]);
  const [selectedRoomCode, setSelectedRoomCode] = useState<string | null>(currentRoomCode);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [registry, setRegistry] = useState<PlayerRegistrySnapshot>({
    summary: { totalRegistered: 0, onlineNow: 0, uniqueIps: 0, uniqueDevices: 0 },
    players: [],
  });
  const [loadingRegistry, setLoadingRegistry] = useState(false);
  const [playerQuery, setPlayerQuery] = useState('');
  const [accountsData, setAccountsData] = useState<AdminAccountsData>({
    summary: { total: 0, local: 0, guest: 0, admins: 0, micAllowed: 0, notifAllowed: 0 },
    accounts: [],
    profilesSummary: { totalProfiles: 0, totalMatchesRecorded: 0, totalLikes: 0 },
    profiles: [],
  });
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [accountQuery, setAccountQuery] = useState('');
  const [editingPlayer, setEditingPlayer] = useState<string | null>(null);
  const [editIq, setEditIq] = useState('85');
  const [editStars, setEditStars] = useState('0');
  const [editWins, setEditWins] = useState('0');

  const logSeqRef = useRef(1);
  const [logs, setLogs] = useState<AdminLogEntry[]>([
    { id: 1, level: 'INFO', text: 'EssentialsX Death Note Console ready. Type /help for commands.' },
  ]);
  const [commandInput, setCommandInput] = useState('');
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [cmdBusy, setCmdBusy] = useState(false);

  // Broadcast & rules tab state
  const [broadcastText, setBroadcastText] = useState('');
  const [broadcastAll, setBroadcastAll] = useState(false);
  const [invSecondsInput, setInvSecondsInput] = useState('120');
  const [voteSecondsInput, setVoteSecondsInput] = useState('90');
  const [maxPlayersInput, setMaxPlayersInput] = useState('10');

  const logEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const appendLogs = useCallback((entries: Array<{ level: AdminLogLevel; text: string }>) => {
    setLogs((prev) => {
      const next = [
        ...prev,
        ...entries.map((e) => ({
          id: ++logSeqRef.current,
          level: e.level,
          text: e.text,
        })),
      ];
      return next.length > 180 ? next.slice(-180) : next;
    });
  }, []);

  // Auto-target active room when opened from inside a match
  useEffect(() => {
    if (isOpen && currentRoomCode) {
      setSelectedRoomCode((prev) => prev ?? currentRoomCode);
    }
  }, [isOpen, currentRoomCode]);

  // Auto-scroll console output
  useEffect(() => {
    if (isOpen && tab === 'CONSOLE' && adminToken) {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, isOpen, tab, adminToken]);

  const fetchAuthStatus = useCallback(async () => {
    setCheckingStatus(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/admin/status', { cache: 'no-store' });
      const data = (await res.json()) as AdminStatusResponse;
      setAuthStatus(data);
    } catch {
      setAuthError('Unable to reach server.');
    } finally {
      setCheckingStatus(false);
    }
  }, []);

  const fetchRoomsSnapshot = useCallback(
    async (tokenOverride?: string | null) => {
      const tok = tokenOverride ?? adminToken;
      if (!tok) return;
      setLoadingRooms(true);
      try {
        const res = await fetch('/api/admin/rooms', {
          headers: { Authorization: `Bearer ${tok}` },
          cache: 'no-store',
        });
        if (res.status === 401) {
          setAdminToken(null);
          setAuthError('Session expired. Please sign in again.');
          return;
        }
        const data = (await res.json()) as { rooms?: AdminRoomSnapshot[] };
        const list = Array.isArray(data.rooms) ? data.rooms : [];
        setRooms(list);
        setSelectedRoomCode((prev) => {
          if (prev && list.some((r) => r.code === prev)) return prev;
          if (currentRoomCode && list.some((r) => r.code === currentRoomCode)) return currentRoomCode;
          return list[0]?.code ?? null;
        });
      } catch {
        appendLogs([{ level: 'ERROR', text: 'Failed to refresh rooms.' }]);
      } finally {
        setLoadingRooms(false);
      }
    },
    [adminToken, currentRoomCode, appendLogs],
  );

  const fetchPlayersRegistry = useCallback(
    async (tokenOverride?: string | null) => {
      const tok = tokenOverride ?? adminToken;
      if (!tok) return;
      setLoadingRegistry(true);
      try {
        const res = await fetch('/api/admin/players', {
          headers: { Authorization: `Bearer ${tok}` },
          cache: 'no-store',
        });
        if (res.status === 401) {
          setAdminToken(null);
          setAuthError('Session expired. Please sign in again.');
          return;
        }
        const data = (await res.json()) as Partial<PlayerRegistrySnapshot>;
        setRegistry({
          summary: {
            totalRegistered: data.summary?.totalRegistered ?? 0,
            onlineNow: data.summary?.onlineNow ?? 0,
            uniqueIps: data.summary?.uniqueIps ?? 0,
            uniqueDevices: data.summary?.uniqueDevices ?? 0,
          },
          players: Array.isArray(data.players) ? data.players : [],
        });
      } catch {
        appendLogs([{ level: 'ERROR', text: 'Failed to refresh registered players.' }]);
      } finally {
        setLoadingRegistry(false);
      }
    },
    [adminToken, appendLogs],
  );

  const fetchAccountsSnapshot = useCallback(
    async (tokenOverride?: string | null) => {
      const tok = tokenOverride ?? adminToken;
      if (!tok) return;
      setLoadingAccounts(true);
      try {
        const res = await fetch('/api/admin/accounts', {
          headers: { Authorization: `Bearer ${tok}` },
          cache: 'no-store',
        });
        if (res.status === 401) {
          setAdminToken(null);
          return;
        }
        const data = (await res.json()) as {
          accounts?: {
            summary?: AdminAccountsData['summary'];
            accounts?: AdminAccountEntry[];
          };
          profiles?: {
            totalProfiles?: number;
            totalMatchesRecorded?: number;
            totalLikes?: number;
            profiles?: AdminProfileEntry[];
          };
        };
        setAccountsData({
          summary: data.accounts?.summary ?? {
            total: 0,
            local: 0,
            guest: 0,
            admins: 0,
            micAllowed: 0,
            notifAllowed: 0,
          },
          accounts: Array.isArray(data.accounts?.accounts) ? data.accounts.accounts : [],
          profilesSummary: {
            totalProfiles: data.profiles?.totalProfiles ?? 0,
            totalMatchesRecorded: data.profiles?.totalMatchesRecorded ?? 0,
            totalLikes: data.profiles?.totalLikes ?? 0,
          },
          profiles: Array.isArray(data.profiles?.profiles) ? data.profiles.profiles : [],
        });
      } catch {
        appendLogs([{ level: 'ERROR', text: 'Failed to load accounts snapshot.' }]);
      } finally {
        setLoadingAccounts(false);
      }
    },
    [adminToken, appendLogs],
  );

  const handleToggleAccountRole = async (playerName: string, currentRole: 'OWNER' | 'ADMIN' | 'PLAYER') => {
    if (!adminToken || currentRole === 'OWNER') return;
    const nextRole = currentRole === 'ADMIN' ? 'PLAYER' : 'ADMIN';
    try {
      await fetch('/api/admin/account/role', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ playerName, role: nextRole }),
      });
      gameAudio.playClick();
      appendLogs([{ level: 'SUCCESS', text: `Updated ${playerName} role → ${nextRole}.` }]);
      void fetchAccountsSnapshot();
    } catch {
      appendLogs([{ level: 'ERROR', text: 'Failed to update account role.' }]);
    }
  };

  const handleSavePlayerEdit = async (playerName: string, resetAvatar = false) => {
    if (!adminToken) return;
    try {
      await fetch('/api/admin/player/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          playerName,
          iq: Number(editIq),
          stars: Number(editStars),
          wins: Number(editWins),
          resetAvatar,
        }),
      });
      gameAudio.playClick();
      setEditingPlayer(null);
      appendLogs([{ level: 'SUCCESS', text: `Saved stats for ${playerName}.` }]);
      void fetchAccountsSnapshot();
    } catch {
      appendLogs([{ level: 'ERROR', text: 'Failed to edit player.' }]);
    }
  };

  const handleExportFullData = async () => {
    if (!adminToken) return;
    try {
      const res = await fetch('/api/admin/export', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (!res.ok) return;
      const json = await res.json();
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `death-note-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      gameAudio.playClick();
      appendLogs([{ level: 'SUCCESS', text: 'Full game data exported as JSON.' }]);
    } catch {
      appendLogs([{ level: 'ERROR', text: 'Export failed.' }]);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    if (!adminToken) {
      void fetchAuthStatus();
    } else {
      void fetchRoomsSnapshot(adminToken);
      void fetchPlayersRegistry(adminToken);
      void fetchAccountsSnapshot(adminToken);
    }
  }, [isOpen, adminToken, fetchAuthStatus, fetchRoomsSnapshot, fetchPlayersRegistry, fetchAccountsSnapshot]);

  // Keep rules inputs synced with currently selected room
  const activeRoom = useMemo(
    () => rooms.find((r) => r.code === selectedRoomCode) ?? rooms[0] ?? null,
    [rooms, selectedRoomCode],
  );

  useEffect(() => {
    if (!activeRoom) return;
    setInvSecondsInput(String(activeRoom.investigationSeconds));
    setVoteSecondsInput(String(activeRoom.votingSeconds));
    setMaxPlayersInput(String(activeRoom.maxPlayers));
  }, [activeRoom?.code, activeRoom?.investigationSeconds, activeRoom?.votingSeconds, activeRoom?.maxPlayers]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const trimmed = passwordInput.trim();
    if (!trimmed) {
      setAuthError('Enter the owner password.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: ownerNickname, password: trimmed }),
      });
      const data = (await res.json()) as { ok?: boolean; token?: string; error?: string };
      if (!res.ok || !data.token) {
        setAuthError(data.error ?? 'Access denied.');
        return;
      }
      gameAudio.playClick();
      setAdminToken(data.token);
      setPasswordInput('');
      setTab('DASHBOARD');
      setAuthStatus({ configured: true, needsSetup: false, locked: true, ownerOnly: true });
      appendLogs([
        {
          level: 'SUCCESS',
          text: 'Owner verified. Connected to live Ryuk Console & player registry.',
        },
      ]);
      void fetchRoomsSnapshot(data.token);
      void fetchPlayersRegistry(data.token);
      void fetchAccountsSnapshot(data.token);
    } catch {
      setAuthError('Network error. Try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    const tok = adminToken;
    setAdminToken(null);
    setRooms([]);
    setRegistry({
      summary: { totalRegistered: 0, onlineNow: 0, uniqueIps: 0, uniqueDevices: 0 },
      players: [],
    });
    setPasswordInput('');
    if (tok) {
      try {
        await fetch('/api/admin/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${tok}` },
        });
      } catch {
        // ignore network error on logout
      }
    }
    void fetchAuthStatus();
  };

  const runCommand = useCallback(
    async (rawCmd: string, roomCodeOverride?: string | null) => {
      if (!adminToken) return;
      const trimmed = rawCmd.trim();
      if (!trimmed) return;
      setCmdBusy(true);
      try {
        const res = await fetch('/api/admin/command', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            command: trimmed,
            selectedRoomCode: roomCodeOverride ?? selectedRoomCode ?? activeRoom?.code ?? null,
          }),
        });
        if (res.status === 401) {
          setAdminToken(null);
          setAuthError('Session expired. Please sign in again.');
          return;
        }
        const data = (await res.json()) as {
          ok?: boolean;
          clear?: boolean;
          selectedRoomCode?: string | null;
          logs?: Array<{ level: AdminLogLevel; text: string }>;
          rooms?: AdminRoomSnapshot[];
          error?: string;
        };
        if (data.clear) {
          setLogs([{ id: ++logSeqRef.current, level: 'INFO', text: 'Console cleared.' }]);
        } else if (Array.isArray(data.logs) && data.logs.length > 0) {
          appendLogs(data.logs);
        } else if (data.error) {
          appendLogs([{ level: 'ERROR', text: data.error }]);
        }
        if ('selectedRoomCode' in data) {
          setSelectedRoomCode(data.selectedRoomCode ?? null);
        }
        if (Array.isArray(data.rooms)) {
          setRooms(data.rooms);
        }
      } catch {
        appendLogs([{ level: 'ERROR', text: 'Command request failed.' }]);
      } finally {
        setCmdBusy(false);
      }
    },
    [adminToken, selectedRoomCode, activeRoom?.code, appendLogs],
  );

  const handleSubmitCommand = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commandInput.trim();
    if (!trimmed) return;
    gameAudio.playClick();
    setCommandHistory((prev) => [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 40));
    setHistoryIndex(-1);
    setCommandInput('');
    void runCommand(trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      if (commandHistory.length === 0) return;
      e.preventDefault();
      const next = Math.min(commandHistory.length - 1, historyIndex + 1);
      setHistoryIndex(next);
      setCommandInput(commandHistory[next]);
    } else if (e.key === 'ArrowDown') {
      if (commandHistory.length === 0) return;
      e.preventDefault();
      const next = historyIndex - 1;
      setHistoryIndex(next);
      setCommandInput(next < 0 ? '' : commandHistory[next]);
    }
  };

  const matchingSuggestions = useMemo(() => {
    const q = commandInput.trim().toLowerCase();
    if (!q.startsWith('/')) return [];
    return SLASH_SUGGESTIONS.filter(
      (s) => s.cmd.toLowerCase().startsWith(q) && s.cmd.trim().toLowerCase() !== q,
    ).slice(0, 5);
  }, [commandInput]);

  const filteredPlayers = useMemo(() => {
    const q = playerQuery.trim().toLowerCase();
    if (!q) return registry.players;
    return registry.players.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.ip.toLowerCase().includes(q) ||
        p.device.toLowerCase().includes(q) ||
        p.location.toLowerCase().includes(q) ||
        (p.lastRoomCode ?? '').toLowerCase().includes(q),
    );
  }, [registry.players, playerQuery]);

  if (!isOpen) return null;

  return (
    <div
      className="absolute inset-0 z-[90] flex flex-col bg-[#050508] text-[#E4E4E7]"
      role="dialog"
      aria-modal="true"
      aria-label="Admin Console"
    >
      {/* Header */}
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-[#E0313E]/40 bg-[linear-gradient(90deg,rgba(46,10,15,0.95)_0%,rgba(10,11,16,0.98)_100%)] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#E0313E]/60 bg-[#2A0B10] text-[#FF8C94]">
            <Terminal className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <div className="truncate font-mono text-xs font-bold tracking-wider uppercase text-white">
              Ryuk Console
            </div>
            <div className="truncate font-mono text-[9px] tracking-wider uppercase text-[#C9A25B]">
              {adminToken
                ? activeRoom
                  ? `Target: ${activeRoom.code} · ${activeRoom.phase} R${activeRoom.round}`
                  : `${rooms.length} room(s) live`
                : 'Restricted Access'}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {adminToken && (
            <>
              <button
                type="button"
                onClick={() => {
                  gameAudio.playClick();
                  void fetchRoomsSnapshot();
                  void fetchPlayersRegistry();
                }}
                aria-label="Refresh console data"
                className="flex h-8 w-8 items-center justify-center rounded border border-white/14 bg-black/50 text-[#9499A6] hover:text-white"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingRooms || loadingRegistry ? 'animate-spin' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Lock console"
                title="Lock console"
                className="flex h-8 w-8 items-center justify-center rounded border border-white/14 bg-black/50 text-[#9499A6] hover:border-[#C9A25B]/60 hover:text-[#F0CF89]"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              gameAudio.playClick();
              onClose();
            }}
            aria-label="Close console"
            className="flex h-8 w-8 items-center justify-center rounded border border-white/14 bg-black/50 text-[#9499A6] hover:border-[#E0313E]/60 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Authentication Gate (Strictly locked — no setup, no reset option) */}
      {!adminToken ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6">
          <form
            onSubmit={handleAuthSubmit}
            className="w-full max-w-xs space-y-4 rounded-lg border border-[#E0313E]/40 bg-[#0B0C11] p-5 shadow-[0_0_45px_rgba(200,30,43,0.2)]"
          >
            <div className="flex flex-col items-center text-center">
              <div className="mb-2.5 flex h-12 w-12 items-center justify-center rounded-full border border-[#E0313E]/55 bg-[#260B0F] text-[#FF8C94]">
                <Lock className="h-5 w-5" />
              </div>
              <h2 className="font-display text-2xl font-bold text-white">Ryuk Console</h2>
              <p className="mt-1 text-xs leading-relaxed text-[#9499A6]">
                {checkingStatus
                  ? 'Checking owner access...'
                  : 'Locked owner console. Enter your password to continue.'}
              </p>
              <div className="mt-2 rounded-full border border-[#C9A25B]/45 bg-[#241B0B] px-3 py-0.5 font-mono text-[10px] font-bold tracking-wider uppercase text-[#F0CF89]">
                ID: {ownerNickname}
              </div>
            </div>

            {authError && (
              <div
                role="alert"
                className="rounded border border-[#E0313E]/55 bg-[#2E0E13] px-3 py-2 text-xs text-[#FFC4C9]"
              >
                {authError}
              </div>
            )}

            <input
              type="password"
              autoFocus
              autoComplete="off"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Owner password"
              className="h-11 w-full rounded border border-white/15 bg-black/80 px-3 font-mono text-sm tracking-widest text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
            />

            <button
              type="submit"
              disabled={authBusy || checkingStatus}
              className="dn-btn-crimson h-11 w-full text-xs font-bold tracking-wider uppercase text-white disabled:opacity-50"
            >
              {authBusy ? 'Verifying...' : 'Unlock Console'}
            </button>
          </form>
        </div>
      ) : (
        <>
          {/* Mode Tabs (All-Rounder Owner/Admin Console) */}
          <div className="grid shrink-0 grid-cols-5 border-b border-white/10 bg-[#08090D]">
            {(
              [
                { id: 'DASHBOARD', label: 'Board', Icon: LayoutDashboard },
                { id: 'ACCOUNTS', label: 'Accts', Icon: Shield },
                { id: 'CONSOLE', label: 'Term', Icon: Terminal },
                { id: 'ROOMS', label: `Rooms(${rooms.length})`, Icon: Users },
                { id: 'BROADCAST', label: 'Cast', Icon: Megaphone },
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
                    if (id === 'DASHBOARD') void fetchPlayersRegistry();
                    if (id === 'ACCOUNTS') void fetchAccountsSnapshot();
                    if (id !== 'CONSOLE') void fetchRoomsSnapshot();
                  }}
                  className={`flex h-10 items-center justify-center gap-1 border-b-2 px-1 text-[9.5px] font-bold tracking-wider uppercase transition-colors ${
                    active
                      ? 'border-[#E0313E] bg-[#1E0A0E] text-white'
                      : 'border-transparent text-[#8A909E] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 0: Registered Players Dashboard */}
          {tab === 'DASHBOARD' && (
            <div className="flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto p-3.5">
              {/* 2x2 Summary Metrics */}
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-md border border-[#E0313E]/45 bg-[linear-gradient(145deg,rgba(44,12,18,0.85)_0%,rgba(12,12,16,0.95)_100%)] p-3">
                  <div className="font-mono text-[9px] font-bold tracking-wider uppercase text-[#FF9EA6]">
                    Total Registered
                  </div>
                  <div className="mt-1 font-display text-2xl font-bold tabular-nums text-white">
                    {registry.summary.totalRegistered}
                  </div>
                </div>
                <div className="rounded-md border border-[#34D399]/40 bg-[linear-gradient(145deg,rgba(10,36,28,0.8)_0%,rgba(10,12,15,0.95)_100%)] p-3">
                  <div className="font-mono text-[9px] font-bold tracking-wider uppercase text-[#6EE7B7]">
                    Online Now
                  </div>
                  <div className="mt-1 font-display text-2xl font-bold tabular-nums text-white">
                    {registry.summary.onlineNow}
                  </div>
                </div>
                <div className="rounded-md border border-[#7BA7D7]/40 bg-[linear-gradient(145deg,rgba(14,26,42,0.85)_0%,rgba(10,12,16,0.95)_100%)] p-3">
                  <div className="font-mono text-[9px] font-bold tracking-wider uppercase text-[#9BC4F0]">
                    Unique IPs
                  </div>
                  <div className="mt-1 font-display text-2xl font-bold tabular-nums text-white">
                    {registry.summary.uniqueIps}
                  </div>
                </div>
                <div className="rounded-md border border-[#C9A25B]/45 bg-[linear-gradient(145deg,rgba(36,27,11,0.85)_0%,rgba(12,12,16,0.95)_100%)] p-3">
                  <div className="font-mono text-[9px] font-bold tracking-wider uppercase text-[#F0CF89]">
                    Active Rooms
                  </div>
                  <div className="mt-1 font-display text-2xl font-bold tabular-nums text-white">
                    {rooms.length}
                  </div>
                </div>
              </div>

              {/* Search Filter */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6F7584]" />
                <input
                  type="text"
                  value={playerQuery}
                  onChange={(e) => setPlayerQuery(e.target.value)}
                  placeholder="Search name, IP, device, location..."
                  className="h-9 w-full rounded border border-white/14 bg-black/75 pl-8.5 pr-3 text-xs text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
                />
              </div>

              {/* Registered Players List */}
              {filteredPlayers.length === 0 ? (
                <div className="rounded border border-white/10 bg-[#0A0B0F] p-6 text-center text-xs text-[#8A909E]">
                  {registry.players.length === 0
                    ? 'No registered players recorded yet. Players appear automatically when they create or join a room.'
                    : 'No players match that search.'}
                </div>
              ) : (
                <div className="space-y-2 pb-2">
                  {filteredPlayers.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-md border border-white/12 bg-[#0A0B10] p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              p.online ? 'bg-[#34D399] shadow-[0_0_6px_rgba(52,211,153,0.9)]' : 'bg-[#6B7280]'
                            }`}
                          />
                          <span className="truncate text-sm font-bold text-white">{p.name}</span>
                          {p.lastRoomCode && (
                            <span className="shrink-0 rounded border border-white/12 bg-black/70 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#C9A25B]">
                              {p.lastRoomCode}
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 font-mono text-[9.5px] text-[#8A909E]">
                          {formatRelativeTime(p.lastSeenAt)} · x{p.sessionsCount}
                        </span>
                      </div>

                      <div className="mt-2 grid grid-cols-1 gap-1 border-t border-white/8 pt-2 font-mono text-[10px] text-[#D4D7DF]">
                        <div className="flex items-center gap-1.5">
                          <Globe className="h-3 w-3 shrink-0 text-[#7BA7D7]" />
                          <span className="text-[#8A909E]">IP:</span>
                          <span className="truncate font-semibold tabular-nums text-white">{p.ip}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Smartphone className="h-3 w-3 shrink-0 text-[#C9A25B]" />
                          <span className="text-[#8A909E]">Device:</span>
                          <span className="truncate text-[#E4E4E7]">{p.device}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <MapPin className="h-3 w-3 shrink-0 text-[#FF8C94]" />
                          <span className="text-[#8A909E]">Location:</span>
                          <span className="truncate text-[#E4E4E7]">{p.location}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB: All-Rounder Local Accounts & Player Editor (Zero Cloud / Stored Locally) */}
          {tab === 'ACCOUNTS' && (
            <div className="flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto p-3.5">
              {/* Summary Metrics */}
              <div className="grid grid-cols-3 gap-2 font-mono">
                <div className="rounded-md border border-[#C9A25B]/45 bg-[#1B140A]/80 p-2.5">
                  <div className="text-[8.5px] uppercase text-[#F0CF89]">Accounts</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-white">
                    {accountsData.summary.total}
                  </div>
                  <div className="text-[8.5px] text-[#9499A6]">
                    {accountsData.summary.local} Pass · {accountsData.summary.guest} Guest
                  </div>
                </div>
                <div className="rounded-md border border-[#38BDF8]/40 bg-[#0A2030]/80 p-2.5">
                  <div className="text-[8.5px] uppercase text-[#7DD3FC]">Storage</div>
                  <div className="mt-0.5 text-sm font-bold leading-7 text-white">
                    Local
                  </div>
                  <div className="text-[8.5px] text-[#9499A6]">Free / No Cloud</div>
                </div>
                <div className="rounded-md border border-[#7BA7D7]/40 bg-[#0D1A2B]/80 p-2.5">
                  <div className="text-[8.5px] uppercase text-[#9BC4F0]">Matches</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-white">
                    {accountsData.profilesSummary.totalMatchesRecorded}
                  </div>
                  <div className="text-[8.5px] text-[#9499A6]">
                    {accountsData.profilesSummary.totalProfiles} Profiles
                  </div>
                </div>
              </div>

              {/* Search + Export Row */}
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6F7584]" />
                  <input
                    type="text"
                    value={accountQuery}
                    onChange={(e) => setAccountQuery(e.target.value)}
                    placeholder="Filter nickname or role..."
                    className="h-9 w-full rounded border border-white/14 bg-black/75 pl-8 pr-2.5 text-xs text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleExportFullData()}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded border border-[#C9A25B]/55 bg-[#241B0B] px-2.5 font-mono text-[10px] font-bold uppercase text-[#F6DFAC] hover:border-[#F0CF89]"
                >
                  <Download className="h-3.5 w-3.5" />
                  JSON
                </button>
              </div>

              {loadingAccounts ? (
                <div className="py-8 text-center text-xs text-[#9499A6]">Loading accounts...</div>
              ) : (
                <div className="space-y-2 pb-2">
                  {accountsData.accounts
                    .filter((a) => {
                      const q = accountQuery.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        a.playerName.toLowerCase().includes(q) ||
                        a.accountType.toLowerCase().includes(q) ||
                        a.role.toLowerCase().includes(q)
                      );
                    })
                    .map((acc) => {
                      const prof = accountsData.profiles.find(
                        (p) => p.name.toLowerCase() === acc.playerName.toLowerCase(),
                      );
                      const isEditing = editingPlayer === acc.playerName;
                      return (
                        <div
                          key={acc.id}
                          className="rounded-md border border-white/12 bg-[#0A0B10] p-2.5 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-xs font-bold text-white">{acc.playerName}</span>
                              {prof?.isVerified && (
                                <BadgeCheck className="h-3.5 w-3.5 shrink-0 fill-[#38BDF8]/25 text-[#38BDF8]" />
                              )}
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[8.5px] font-bold uppercase ${
                                  acc.role === 'OWNER'
                                    ? 'bg-[#C9A25B]/25 text-[#F6DFAC]'
                                    : acc.role === 'ADMIN'
                                      ? 'bg-[#E0313E]/25 text-[#FF9EA6]'
                                      : 'bg-white/10 text-[#CBD0DA]'
                                }`}
                              >
                                {acc.role}
                              </span>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[9px] text-[#9499A6]">
                              {acc.accountType === 'LOCAL' ? 'PASS' : 'GUEST'}
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[9.5px] text-[#CBD0DA]">
                            {prof ? (
                              <>
                                <span className="text-[#F0CF89]">
                                  IQ {prof.iq} · {prof.rankName} · {prof.wins}W · Lv.{prof.level}
                                </span>
                                {prof.avatarId && (
                                  <span className="text-[#9BC4F0]">· {prof.avatarId}</span>
                                )}
                              </>
                            ) : (
                              <span className="text-[#8A909E]">IQ 85 (Default)</span>
                            )}
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5 border-t border-white/8 pt-2">
                            {acc.role !== 'OWNER' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleAccountRole(acc.playerName, acc.role)}
                                  className="rounded border border-[#E0313E]/45 bg-[#2A0D12] px-2 py-1 font-mono text-[9.5px] font-bold uppercase text-[#FF9EA6] hover:bg-[#C81E2B]/35"
                                >
                                  {acc.role === 'ADMIN' ? 'Set Player' : 'Make Admin'}
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (!adminToken) return;
                                    await fetch('/api/admin/player/edit', {
                                      method: 'POST',
                                      headers: {
                                        'Content-Type': 'application/json',
                                        Authorization: `Bearer ${adminToken}`,
                                      },
                                      body: JSON.stringify({
                                        playerName: acc.playerName,
                                        verified: !prof?.isVerified,
                                      }),
                                    });
                                    gameAudio.playClick();
                                    void fetchAccountsSnapshot();
                                  }}
                                  className="rounded border border-[#38BDF8]/45 bg-[#0C2536] px-2 py-1 font-mono text-[9.5px] font-bold uppercase text-[#7DD3FC]"
                                >
                                  {prof?.isVerified ? 'Unverify' : 'Verify'}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                if (isEditing) {
                                  setEditingPlayer(null);
                                } else {
                                  setEditingPlayer(acc.playerName);
                                  setEditIq(String(prof?.iq ?? 85));
                                  setEditStars(String(prof?.stars ?? 0));
                                  setEditWins(String(prof?.wins ?? 0));
                                }
                              }}
                              className="rounded border border-[#C9A25B]/45 bg-[#241B0B] px-2 py-1 font-mono text-[9.5px] font-bold uppercase text-[#F6DFAC]"
                            >
                              {isEditing ? 'Close Edit' : 'Edit Stats'}
                            </button>
                          </div>
                          {isEditing && (
                            <div className="mt-2 space-y-2 rounded border border-white/10 bg-black/60 p-2 font-mono text-[10px]">
                              <div className="grid grid-cols-3 gap-1.5">
                                <label>
                                  <span className="text-[#8A909E]">IQ</span>
                                  <input
                                    type="number"
                                    value={editIq}
                                    onChange={(e) => setEditIq(e.target.value)}
                                    className="mt-0.5 h-7 w-full rounded border border-white/15 bg-black px-1.5 text-white"
                                  />
                                </label>
                                <label>
                                  <span className="text-[#8A909E]">Stars</span>
                                  <input
                                    type="number"
                                    value={editStars}
                                    onChange={(e) => setEditStars(e.target.value)}
                                    className="mt-0.5 h-7 w-full rounded border border-white/15 bg-black px-1.5 text-white"
                                  />
                                </label>
                                <label>
                                  <span className="text-[#8A909E]">Wins</span>
                                  <input
                                    type="number"
                                    value={editWins}
                                    onChange={(e) => setEditWins(e.target.value)}
                                    className="mt-0.5 h-7 w-full rounded border border-white/15 bg-black px-1.5 text-white"
                                  />
                                </label>
                              </div>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleSavePlayerEdit(acc.playerName, false)}
                                  className="dn-btn-forensic flex-1 rounded py-1 text-[9.5px] font-bold uppercase text-white"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSavePlayerEdit(acc.playerName, true)}
                                  className="rounded border border-white/15 bg-black px-2 py-1 text-[9.5px] font-bold uppercase text-[#CBD0DA]"
                                >
                                  Reset Avatar
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  {accountsData.accounts.length === 0 && (
                    <div className="rounded border border-white/10 bg-[#0A0B0F] p-6 text-center text-xs text-[#8A909E]">
                      No local or guest accounts saved yet.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 1: EssentialsX-Style Terminal Console */}
          {tab === 'CONSOLE' && (
            <div className="flex min-h-0 flex-1 flex-col bg-[#040406]">
              {/* Quick command chips */}
              <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-white/10 bg-[#090A0F] px-2.5 py-2">
                {QUICK_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={cmdBusy}
                    onClick={() => {
                      gameAudio.playClick();
                      void runCommand(chip);
                    }}
                    className="shrink-0 whitespace-nowrap rounded border border-white/14 bg-black/70 px-2.5 py-1 font-mono text-[10px] font-semibold text-[#CBD0DA] hover:border-[#E0313E]/60 hover:text-white disabled:opacity-40"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              {/* Scrollable Terminal Feed */}
              <div className="flex-1 overflow-y-auto px-3 py-2.5 font-mono text-[11px] leading-relaxed">
                {logs.map((entry) => (
                  <div
                    key={entry.id}
                    className={`whitespace-pre-wrap break-words py-0.5 ${getLogStyle(entry.level)}`}
                  >
                    {entry.text}
                  </div>
                ))}
                <div ref={logEndRef} />
              </div>

              {/* Slash autocomplete dropdown */}
              {matchingSuggestions.length > 0 && (
                <div className="shrink-0 divide-y divide-white/8 border-t border-[#7BA7D7]/30 bg-[#0A0F16]">
                  {matchingSuggestions.map((s) => (
                    <button
                      key={s.cmd}
                      type="button"
                      onClick={() => {
                        setCommandInput(s.cmd);
                        inputRef.current?.focus();
                      }}
                      className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left font-mono text-[11px] hover:bg-white/5"
                    >
                      <span className="font-semibold text-[#9BC4F0]">{s.cmd}</span>
                      <span className="truncate text-[10px] text-[#8A909E]">{s.hint}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Command Input Bar */}
              <form
                onSubmit={handleSubmitCommand}
                className="flex shrink-0 items-center gap-2 border-t border-[#E0313E]/35 bg-[#090A0F] p-2.5"
              >
                <span className="font-mono text-sm font-bold text-[#E0313E]">&gt;</span>
                <input
                  ref={inputRef}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="/help, /who, /kill <name>, /speak <msg>..."
                  className="h-10 flex-1 rounded border border-white/15 bg-black/85 px-2.5 font-mono text-xs text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={cmdBusy || !commandInput.trim()}
                  aria-label="Run command"
                  className="dn-btn-crimson flex h-10 w-11 shrink-0 items-center justify-center text-white disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          )}

          {/* TAB 2: Live Rooms & Secret Role Controls */}
          {tab === 'ROOMS' && (
            <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
              {rooms.length === 0 ? (
                <div className="rounded border border-white/10 bg-[#0A0B0F] p-6 text-center text-xs text-[#8A909E]">
                  No active rooms yet. Create or join a room to control it live here.
                </div>
              ) : (
                <>
                  {/* Room Selector Pills */}
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {rooms.map((r) => {
                      const active = activeRoom?.code === r.code;
                      return (
                        <button
                          key={r.code}
                          type="button"
                          onClick={() => {
                            gameAudio.playClick();
                            setSelectedRoomCode(r.code);
                          }}
                          className={`shrink-0 rounded border px-3 py-1.5 font-mono text-[11px] font-bold transition-colors ${
                            active
                              ? 'border-[#E0313E] bg-[#2D0D12] text-white'
                              : 'border-white/12 bg-black/60 text-[#9499A6] hover:text-white'
                          }`}
                        >
                          {r.code} · {r.playerCount}/{r.maxPlayers}
                        </button>
                      );
                    })}
                  </div>

                  {activeRoom && (
                    <div className="space-y-3">
                      {/* Room Quick Controls */}
                      <div className="rounded-md border border-white/12 bg-[#0A0B10] p-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <h3 className="truncate font-display text-lg font-bold text-white">
                            {activeRoom.name}
                          </h3>
                          <span className="shrink-0 font-mono text-[10px] font-bold uppercase text-[#C9A25B]">
                            {activeRoom.phase} · R{activeRoom.round}
                          </span>
                        </div>
                        <div className="mt-2.5 grid grid-cols-2 gap-2">
                          {activeRoom.phase === 'LOBBY' ? (
                            <>
                              <button
                                type="button"
                                disabled={cmdBusy}
                                onClick={() => void runCommand(`/start ${activeRoom.code}`, activeRoom.code)}
                                className="dn-btn-crimson inline-flex h-9 items-center justify-center gap-1.5 text-[11px] font-bold uppercase text-white disabled:opacity-40"
                              >
                                <Play className="h-3 w-3" /> Start Match
                              </button>
                              <button
                                type="button"
                                disabled={cmdBusy}
                                onClick={() => void runCommand('/bots fill', activeRoom.code)}
                                className="inline-flex h-9 items-center justify-center gap-1.5 rounded border border-white/15 bg-black/60 text-[11px] font-semibold uppercase text-[#E4E4E7] hover:border-[#7BA7D7]/60 disabled:opacity-40"
                              >
                                <Users className="h-3 w-3" /> Fill Bots
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={cmdBusy}
                                onClick={() => void runCommand('/phase next', activeRoom.code)}
                                className="dn-btn-forensic inline-flex h-9 items-center justify-center gap-1.5 text-[11px] font-bold uppercase text-white disabled:opacity-40"
                              >
                                <FastForward className="h-3 w-3" /> Next Phase
                              </button>
                              <button
                                type="button"
                                disabled={cmdBusy}
                                onClick={() => void runCommand('/phase lobby', activeRoom.code)}
                                className="inline-flex h-9 items-center justify-center gap-1.5 rounded border border-white/15 bg-black/60 text-[11px] font-semibold uppercase text-[#E4E4E7] hover:border-white/35 disabled:opacity-40"
                              >
                                To Lobby
                              </button>
                              <button
                                type="button"
                                disabled={cmdBusy}
                                onClick={() => void runCommand('/win kira', activeRoom.code)}
                                className="inline-flex h-9 items-center justify-center gap-1.5 rounded border border-[#E0313E]/55 bg-[#2A0D12] text-[10px] font-bold uppercase text-[#FFB3B9] hover:bg-[#C81E2B]/40 disabled:opacity-40"
                              >
                                <Trophy className="h-3 w-3" /> Kira Wins
                              </button>
                              <button
                                type="button"
                                disabled={cmdBusy}
                                onClick={() => void runCommand('/win l', activeRoom.code)}
                                className="inline-flex h-9 items-center justify-center gap-1.5 rounded border border-[#7BA7D7]/55 bg-[#102033] text-[10px] font-bold uppercase text-[#B8D4F2] hover:bg-[#7BA7D7]/25 disabled:opacity-40"
                              >
                                <Trophy className="h-3 w-3" /> L Wins
                              </button>
                              <button
                                type="button"
                                disabled={cmdBusy}
                                onClick={() => void runCommand(`/endmatch ${activeRoom.code}`, activeRoom.code)}
                                className="col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded border border-[#C9A25B]/60 bg-[#241B0B] text-[11px] font-bold uppercase text-[#F6DFAC] hover:bg-[#C9A25B]/25 disabled:opacity-40"
                              >
                                <Square className="h-3 w-3 fill-current" /> End Match (1-Click)
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={cmdBusy}
                            onClick={() => void runCommand(`/disband ${activeRoom.code}`, activeRoom.code)}
                            className="col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded border border-[#E0313E]/70 bg-[#2A090F] text-[11px] font-bold uppercase text-[#FFB3B9] hover:bg-[#C81E2B] hover:text-white disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Disband Room (1-Click)
                          </button>
                        </div>
                      </div>

                      {/* Players List (shows secret roles to authenticated admin) */}
                      <div className="space-y-1.5">
                        {activeRoom.players.map((p) => (
                          <div
                            key={p.id}
                            className={`flex items-center justify-between gap-2 rounded border px-2.5 py-2 ${
                              p.alive
                                ? 'border-white/12 bg-[#0A0B10]'
                                : 'border-white/6 bg-[#070709] opacity-65'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                    p.connected || p.isBot ? 'bg-[#34D399]' : 'bg-[#6B7280]'
                                  }`}
                                />
                                <span
                                  className={`truncate text-xs font-semibold ${
                                    p.alive ? 'text-white' : 'text-[#8A909E] line-through'
                                  }`}
                                >
                                  {p.name}
                                </span>
                                {p.isHost && (
                                  <span className="font-mono text-[9px] font-bold text-[#F0CF89]">H</span>
                                )}
                                {p.isBot && (
                                  <span className="font-mono text-[9px] text-[#7BA7D7]">BOT</span>
                                )}
                              </div>
                              <div
                                className={`mt-0.5 truncate font-mono text-[10px] ${
                                  p.team === 'KIRA'
                                    ? 'text-[#FF8C94]'
                                    : p.team === 'L'
                                      ? 'text-[#9BC4F0]'
                                      : 'text-[#8A909E]'
                                }`}
                              >
                                {p.roleLabel} · {p.alive ? 'ALIVE' : 'DEAD'}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              {p.alive ? (
                                <button
                                  type="button"
                                  disabled={cmdBusy}
                                  title={`Kill ${p.name}`}
                                  aria-label={`Kill ${p.name}`}
                                  onClick={() => void runCommand(`/kill ${p.name}`, activeRoom.code)}
                                  className="flex h-8 w-8 items-center justify-center rounded border border-[#E0313E]/45 bg-[#2A0D12] text-[#FF8C94] hover:bg-[#C81E2B]/40 disabled:opacity-40"
                                >
                                  <Skull className="h-3.5 w-3.5" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={cmdBusy}
                                  title={`Revive ${p.name}`}
                                  aria-label={`Revive ${p.name}`}
                                  onClick={() => void runCommand(`/revive ${p.name}`, activeRoom.code)}
                                  className="flex h-8 w-8 items-center justify-center rounded border border-[#34D399]/45 bg-[#0C261D] text-[#6EE7B7] hover:bg-[#10B981]/30 disabled:opacity-40"
                                >
                                  <HeartPulse className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={cmdBusy}
                                title={`Kick ${p.name}`}
                                aria-label={`Kick ${p.name}`}
                                onClick={() => void runCommand(`/kick ${p.name}`, activeRoom.code)}
                                className="flex h-8 w-8 items-center justify-center rounded border border-white/12 bg-black/55 text-[#9499A6] hover:border-[#F59E0B]/60 hover:text-[#FCD34D] disabled:opacity-40"
                              >
                                <UserMinus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 3: Ryuk Broadcast, Voice & Live Rules */}
          {tab === 'BROADCAST' && (
            <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
              {/* Broadcast / Ryuk Speech Card */}
              <section className="space-y-2.5 rounded-md border border-[#E0313E]/35 bg-[#0A0B10] p-3.5">
                <h3 className="flex items-center gap-1.5 font-mono text-[11px] font-bold tracking-wider uppercase text-[#FF8C94]">
                  <Megaphone className="h-3.5 w-3.5" />
                  Ryuk Notice &amp; Voice
                </h3>
                <textarea
                  rows={3}
                  maxLength={260}
                  value={broadcastText}
                  onChange={(e) => setBroadcastText(e.target.value)}
                  placeholder="Write an announcement for players..."
                  className="w-full resize-none rounded border border-white/15 bg-black/80 p-2.5 text-xs text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
                />
                <label className="flex items-center gap-2 text-[11px] text-[#CBD0DA]">
                  <input
                    type="checkbox"
                    checked={broadcastAll}
                    onChange={(e) => setBroadcastAll(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#E0313E]"
                  />
                  Send banner to all active rooms
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={cmdBusy || !broadcastText.trim()}
                    onClick={() => {
                      const prefix = broadcastAll ? '/broadcast all ' : '/broadcast ';
                      void runCommand(prefix + broadcastText.trim()).then(() => setBroadcastText(''));
                    }}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded border border-[#C9A25B]/60 bg-[#241B0B] text-[11px] font-bold uppercase text-[#F6DFAC] hover:bg-[#3A2B11] disabled:opacity-40"
                  >
                    <Megaphone className="h-3.5 w-3.5" /> Send Banner
                  </button>
                  <button
                    type="button"
                    disabled={cmdBusy || !broadcastText.trim() || !activeRoom}
                    onClick={() => {
                      void runCommand(`/speak ${broadcastText.trim()}`, activeRoom?.code).then(() =>
                        setBroadcastText(''),
                      );
                    }}
                    className="dn-btn-crimson inline-flex h-10 items-center justify-center gap-1.5 text-[11px] font-bold uppercase text-white disabled:opacity-40"
                  >
                    <Volume2 className="h-3.5 w-3.5" /> Ryuk Speak
                  </button>
                </div>
              </section>

              {/* Live Room Rules Card */}
              <section className="space-y-3 rounded-md border border-white/12 bg-[#0A0B10] p-3.5">
                <h3 className="font-mono text-[11px] font-bold tracking-wider uppercase text-[#9BC4F0]">
                  Live Match Rules {activeRoom ? `(${activeRoom.code})` : ''}
                </h3>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[10px] text-[#8A909E]">Invest. (s)</label>
                    <input
                      type="number"
                      min={30}
                      max={600}
                      value={invSecondsInput}
                      onChange={(e) => setInvSecondsInput(e.target.value)}
                      className="h-9 w-full rounded border border-white/14 bg-black/80 px-2 font-mono text-xs tabular-nums text-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-[#8A909E]">Vote (s)</label>
                    <input
                      type="number"
                      min={20}
                      max={300}
                      value={voteSecondsInput}
                      onChange={(e) => setVoteSecondsInput(e.target.value)}
                      className="h-9 w-full rounded border border-white/14 bg-black/80 px-2 font-mono text-xs tabular-nums text-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-[#8A909E]">Max Seats</label>
                    <input
                      type="number"
                      min={6}
                      max={10}
                      value={maxPlayersInput}
                      onChange={(e) => setMaxPlayersInput(e.target.value)}
                      className="h-9 w-full rounded border border-white/14 bg-black/80 px-2 font-mono text-xs tabular-nums text-white focus:outline-none"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={cmdBusy || !activeRoom}
                  onClick={async () => {
                    if (!activeRoom) return;
                    await runCommand(`/settings inv ${invSecondsInput}`, activeRoom.code);
                    await runCommand(`/settings vote ${voteSecondsInput}`, activeRoom.code);
                    await runCommand(`/settings max ${maxPlayersInput}`, activeRoom.code);
                  }}
                  className="dn-btn-forensic h-10 w-full text-[11px] font-bold uppercase text-white disabled:opacity-40"
                >
                  Apply Live Rules
                </button>
              </section>

              {/* Persist Snapshot Action */}
              <section className="space-y-2 rounded-md border border-white/12 bg-[#0A0B10] p-3.5">
                <button
                  type="button"
                  disabled={cmdBusy}
                  onClick={() => void runCommand('/save')}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded border border-[#34D399]/50 bg-[#0B241B] text-[11px] font-bold uppercase text-[#6EE7B7] hover:bg-[#10B981]/25 disabled:opacity-40"
                >
                  <Save className="h-3.5 w-3.5" /> Save Snapshot Now
                </button>
                <p className="text-[11px] leading-relaxed text-[#8A909E]">
                  Live rules, timers, roles, and broadcasts apply instantly to active matches. To deploy code changes to the shared link, use the Publish button.
                </p>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
