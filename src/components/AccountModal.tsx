import { useState } from 'react';
import { Lock, UserRound, X } from 'lucide-react';
import {
  guestAccountApi,
  loginLocalAccountApi,
  registerLocalAccountApi,
  type ClientAccountInfo,
} from '../lib/api.ts';
import { gameAudio } from '../lib/audio.ts';

interface AccountModalProps {
  open: boolean;
  initialName: string;
  ownerToken: string | null;
  onAuthenticated: (account: ClientAccountInfo) => void;
  onClose: () => void;
}

export function AccountModal({
  open,
  initialName,
  onAuthenticated,
  onClose,
}: AccountModalProps) {
  const [mode, setMode] = useState<'LOCAL' | 'GUEST'>('LOCAL');
  const [authTab, setAuthTab] = useState<'REGISTER' | 'LOGIN'>('REGISTER');
  const [playerName, setPlayerName] = useState(initialName);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      let acc: ClientAccountInfo;
      if (mode === 'GUEST') {
        acc = await guestAccountApi(playerName.trim());
      } else if (authTab === 'REGISTER') {
        acc = await registerLocalAccountApi({
          playerName: playerName.trim(),
          password,
        });
      } else {
        acc = await loginLocalAccountApi({
          playerName: playerName.trim(),
          password,
        });
      }
      gameAudio.playClick();
      setPassword('');
      onAuthenticated(acc);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to continue.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="absolute inset-0 z-[92] flex items-center justify-center overflow-y-auto bg-black/88 p-4"
      onClick={onClose}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Game Account"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="animate-dossier-in w-full max-w-md space-y-4 rounded-2xl border border-[#C9A25B]/55 bg-[linear-gradient(165deg,rgba(24,14,18,0.99)_0%,rgba(8,9,14,1)_100%)] p-5 shadow-[0_24px_60px_rgba(0,0,0,0.92)]"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-2xl font-bold text-white">Game Account</h2>
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#C9A25B]">
              Offline Account · Saved in Ryuk Panel
            </p>
          </div>
          <button
            type="button"
            aria-label="Close account modal"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/14 bg-black/50 text-[#9499A6] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Account Mode Switch */}
        <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-white/12 bg-black/55 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('LOCAL');
              setError(null);
            }}
            className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition ${
              mode === 'LOCAL' ? 'bg-[#C81E2B] text-white' : 'text-[#9499A6] hover:text-white'
            }`}
          >
            <Lock className="h-3.5 w-3.5" />
            Account
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('GUEST');
              setError(null);
            }}
            className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition ${
              mode === 'GUEST' ? 'bg-[#C9A25B] text-[#090A0E]' : 'text-[#9499A6] hover:text-white'
            }`}
          >
            <UserRound className="h-3.5 w-3.5" />
            Guest
          </button>
        </div>

        {mode === 'LOCAL' && (
          <div className="flex gap-4 border-b border-white/10 pb-2 font-mono text-[10.5px] font-bold uppercase">
            <button
              type="button"
              onClick={() => {
                setAuthTab('REGISTER');
                setError(null);
              }}
              className={authTab === 'REGISTER' ? 'text-[#F0CF89]' : 'text-[#8A909E] hover:text-white'}
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('LOGIN');
                setError(null);
              }}
              className={authTab === 'LOGIN' ? 'text-[#F0CF89]' : 'text-[#8A909E] hover:text-white'}
            >
              Sign In
            </button>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-lg border border-[#E0313E]/55 bg-[#2E0E13] px-3 py-2 text-xs text-[#FFC4C9]">
            {error}
          </p>
        )}

        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block font-mono text-[10px] font-bold uppercase tracking-wider text-[#9499A6]">
              Nickname
            </span>
            <input
              type="text"
              maxLength={24}
              required
              autoComplete="username"
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="e.g. Ryuzaki"
              className="h-11 w-full rounded-lg border border-white/15 bg-black/75 px-3 text-sm text-white placeholder-[#5B6170] focus:border-[#C9A25B] focus:outline-none"
            />
          </label>

          {mode === 'LOCAL' && (
            <label className="block">
              <span className="mb-1 block font-mono text-[10px] font-bold uppercase tracking-wider text-[#9499A6]">
                Password
              </span>
              <input
                type="password"
                required
                minLength={4}
                autoComplete={authTab === 'REGISTER' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 4 characters"
                className="h-11 w-full rounded-lg border border-white/15 bg-black/75 px-3 text-sm text-white placeholder-[#5B6170] focus:border-[#C9A25B] focus:outline-none"
              />
            </label>
          )}
        </div>

        <button
          type="submit"
          disabled={busy}
          className="dn-btn-crimson h-11 w-full rounded-lg text-xs font-bold uppercase tracking-wider text-white disabled:opacity-50"
        >
          {busy
            ? 'Please wait...'
            : mode === 'GUEST'
              ? 'Continue as Guest'
              : authTab === 'REGISTER'
                ? 'Create Account'
                : 'Sign In'}
        </button>
      </form>
    </div>
  );
}
