import { useState } from 'react';
import { Lock, X } from 'lucide-react';
import { ownerLoginApi } from '../lib/api.ts';
import { gameAudio } from '../lib/audio.ts';
import { useI18n } from '../lib/i18n.tsx';

interface OwnerAuthModalProps {
  open: boolean;
  onSuccess: (token: string) => void;
  onCancel: () => void;
}

export function OwnerAuthModal({ open, onSuccess, onCancel }: OwnerAuthModalProps) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = password.trim();
    if (!trimmed) {
      setError(t.ownerPasswordPlaceholder);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = await ownerLoginApi(trimmed);
      gameAudio.playClick();
      setPassword('');
      onSuccess(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Access denied.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="absolute inset-0 z-[95] flex items-center justify-center bg-black/86 p-4 backdrop-blur-sm"
      onClick={onCancel}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t.ownerLoginTitle}
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="animate-dossier-in w-full max-w-xs space-y-4 rounded-xl border border-[#E0313E]/55 bg-[linear-gradient(160deg,rgba(28,10,14,0.98)_0%,rgba(8,9,13,0.99)_100%)] p-5 shadow-[0_0_45px_rgba(200,30,43,0.28)]"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#E0313E]/55 bg-[#2A0B10] text-[#FF8C94]">
              <Lock className="h-4.5 w-4.5" />
            </span>
            <div>
              <h2 className="font-display text-xl font-bold text-white">{t.ownerLoginTitle}</h2>
              <span className="font-mono text-[9.5px] font-bold uppercase tracking-wider text-[#F0CF89]">
                Protected ID
              </span>
            </div>
          </div>
          <button
            type="button"
            aria-label={t.cancel}
            onClick={onCancel}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/14 bg-black/50 text-[#9499A6] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-[#B6BAC6]">{t.ownerLoginDesc}</p>

        {error && (
          <p
            role="alert"
            className="rounded border border-[#E0313E]/55 bg-[#2E0E13] px-3 py-2 text-xs text-[#FFC4C9]"
          >
            {error}
          </p>
        )}

        <input
          type="password"
          autoFocus
          autoComplete="off"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (error) setError(null);
          }}
          placeholder={t.ownerPasswordPlaceholder}
          className="h-11 w-full rounded-md border border-white/15 bg-black/80 px-3 font-mono text-sm tracking-widest text-white placeholder-[#646B7A] focus:border-[#E0313E] focus:outline-none"
        />

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-11 flex-1 rounded-md border border-white/14 bg-black/50 text-xs font-semibold text-[#C8CCD6] hover:text-white"
          >
            {t.cancel}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="dn-btn-crimson h-11 flex-[1.5] text-xs font-bold uppercase tracking-wider text-white disabled:opacity-50"
          >
            {busy ? t.verifying : t.verifyAndContinue}
          </button>
        </div>
      </form>
    </div>
  );
}
