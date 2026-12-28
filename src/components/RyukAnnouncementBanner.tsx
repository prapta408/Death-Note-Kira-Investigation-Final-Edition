import { Loader2, Scale, Skull, Volume2, X } from 'lucide-react';
import type { RyukAnnouncement } from '../../shared/protocol.ts';
import { RYUK_REFEREE_ART } from '../lib/roleArt.ts';
import type { RyukVoiceSnapshot } from '../lib/ryukVoice.ts';

interface RyukAnnouncementCardProps {
  announcement: RyukAnnouncement;
  voiceState: RyukVoiceSnapshot;
  muted: boolean;
  onPlayVoice: (announcementId: string, voiceText?: string) => void;
  compact?: boolean;
}

function getCauseLabel(cause: NonNullable<RyukAnnouncement['elimination']>['cause']): string {
  if (cause === 'DEATH_NOTE') return 'Death Note';
  if (cause === 'DIRECT_CHALLENGE') return 'Open Challenge';
  return 'Task Force Vote';
}

/**
 * Displayed inside all 3 game pages (Dossier, Players/Vote, Chat) so every player
 * always sees the eliminated person's real name (never their role) and the killer's role
 * (never their real name), with one-tap Ryuk English voice replay.
 */
export function RyukAnnouncementCard({
  announcement,
  voiceState,
  muted,
  onPlayVoice,
  compact = false,
}: RyukAnnouncementCardProps) {
  const elim = announcement.elimination;
  if (!elim) return null;

  const isThis = voiceState.announcementId === announcement.id;
  const isLoading = isThis && voiceState.status === 'loading';
  const isPlaying = isThis && voiceState.status === 'playing';
  const isBlocked = isThis && voiceState.status === 'autoplay_blocked';
  const hasError = isThis && voiceState.status === 'error';

  const victimsLabel = elim.victimNames.join(', ');
  const isDeathNote = elim.cause === 'DEATH_NOTE';
  const isArrest = !isDeathNote;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`${isArrest ? 'dn-game-card-l' : 'dn-game-card-kira'} relative overflow-hidden ${
        compact ? 'px-3 py-2.5' : 'p-3.5'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <img
          src={RYUK_REFEREE_ART}
          alt="Ryuk"
          referrerPolicy="no-referrer"
          className={`shrink-0 rounded border bg-black object-cover object-top shadow-md ${
            isArrest ? 'border-[#7BA7D7]/70' : 'border-[#E0313E]/65'
          } ${
            compact ? 'h-10 w-10' : 'h-12 w-12'
          } ${isPlaying ? (isArrest ? 'ring-2 ring-[#7BA7D7] shadow-[0_0_16px_rgba(123,167,215,0.65)]' : 'ring-2 ring-[#E0313E] shadow-[0_0_16px_rgba(224,49,62,0.7)]') : ''}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`flex items-center gap-1 font-mono text-[10px] font-bold tracking-[0.14em] uppercase ${
                isArrest ? 'text-[#8EC0F5]' : 'text-[#FF8C94]'
              }`}
            >
              {isArrest ? (
                <Scale className="h-3 w-3 shrink-0" />
              ) : (
                <Skull className="h-3 w-3 shrink-0" />
              )}
              Ryuk · {getCauseLabel(elim.cause)}
            </span>
            <span className="shrink-0 font-mono text-[10px] text-[#9499A6]">
              R{announcement.round}
            </span>
          </div>

          <div className="mt-1 grid grid-cols-2 gap-2 text-[11px]">
            <div className="min-w-0 rounded border border-white/10 bg-black/55 px-2 py-1">
              <div className="font-mono text-[9px] uppercase tracking-wider text-[#9499A6]">
                {isArrest ? 'Arrested' : 'Eliminated'}
              </div>
              <div className="truncate font-bold text-white">{victimsLabel}</div>
            </div>
            <div
              className={`min-w-0 rounded border px-2 py-1 ${
                isArrest
                  ? 'border-[#7BA7D7]/40 bg-[#0E1B2B]/85'
                  : 'border-[#E0313E]/35 bg-[#2A0D12]/80'
              }`}
            >
              <div
                className={`font-mono text-[9px] uppercase tracking-wider ${
                  isArrest ? 'text-[#A6CBF4]' : 'text-[#FF9EA6]'
                }`}
              >
                {isArrest ? 'Arrested By' : 'Killer Role'}
              </div>
              <div
                className={`truncate font-bold ${
                  isArrest ? 'text-[#EAF3FF]' : 'text-[#FFE4E6]'
                }`}
              >
                {elim.killerRole}
              </div>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={isLoading}
              onClick={() => onPlayVoice(announcement.id, elim.voiceText)}
              className={`inline-flex h-8 items-center gap-1.5 rounded border px-2.5 text-[10px] font-bold tracking-wider uppercase transition-colors disabled:opacity-45 ${
                isBlocked
                  ? 'animate-pulse border-[#E0313E] bg-[#C81E2B]/40 text-white shadow-[0_0_12px_rgba(224,49,62,0.6)]'
                  : isPlaying
                    ? 'border-[#F0CF89] bg-[#2D220E] text-[#F6DFAC]'
                    : 'border-white/20 bg-black/65 text-[#F4F4F5] hover:border-[#E0313E]/70'
              }`}
            >
              {isLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
              {isPlaying
                ? 'Ryuk Speaking'
                : isBlocked
                  ? 'Tap to Hear'
                  : 'Replay'}
            </button>
            {hasError && voiceState.error && (
              <span className="truncate text-[10px] text-[#FFB3B9]">{voiceState.error}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface RyukAnnouncementOverlayProps {
  announcement: RyukAnnouncement;
  voiceState: RyukVoiceSnapshot;
  muted: boolean;
  onPlayVoice: (announcementId: string, voiceText?: string) => void;
  onDismiss: () => void;
}

/**
 * Dramatic full-screen cut-in shown above Dossier, Players/Vote, Chat, and even the
 * dead screen the instant Ryuk announces an elimination in English.
 */
export function RyukAnnouncementOverlay({
  announcement,
  voiceState,
  muted,
  onPlayVoice,
  onDismiss,
}: RyukAnnouncementOverlayProps) {
  const elim = announcement.elimination;
  if (!elim) return null;

  const isThis = voiceState.announcementId === announcement.id;
  const isLoading = isThis && voiceState.status === 'loading';
  const isPlaying = isThis && voiceState.status === 'playing';
  const isBlocked = isThis && voiceState.status === 'autoplay_blocked';
  const hasError = isThis && voiceState.status === 'error';

  const victimsLabel = elim.victimNames.join(', ');
  const isArrest = elim.cause !== 'DEATH_NOTE';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isArrest ? 'Ryuk Arrest Announcement' : 'Ryuk Elimination Announcement'}
      className="absolute inset-0 z-[60] flex items-center justify-center bg-[#040406]/94 p-5"
      onClick={onDismiss}
    >
      <div
        className={`${isArrest ? 'dn-game-card-l' : 'dn-notebook-panel'} animate-dossier-in relative w-full max-w-sm space-y-4 p-5 text-center`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close announcement"
          className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded border border-white/15 bg-black/60 text-[#CBD0DA] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div
          className={`mx-auto relative h-24 w-24 overflow-hidden rounded-full border-2 bg-black ${
            isArrest
              ? 'border-[#7BA7D7]/90 shadow-[0_0_32px_rgba(123,167,215,0.5)]'
              : 'border-[#E0313E]/85 shadow-[0_0_32px_rgba(224,49,62,0.5)]'
          }`}
        >
          <img
            src={RYUK_REFEREE_ART}
            alt="Ryuk"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover object-top"
          />
        </div>

        <div>
          <div
            className={`font-mono text-[10px] font-bold tracking-[0.2em] uppercase ${
              isArrest ? 'text-[#8EC0F5]' : 'text-[#FF8C94]'
            }`}
          >
            Ryuk Announces · {getCauseLabel(elim.cause)}
          </div>
          <h2 className="mt-1 font-display text-3xl leading-none font-bold tracking-wide text-white">
            {isArrest ? 'Arrest Decree' : 'Elimination Decree'}
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-2.5 text-left">
          <div className="rounded border border-white/15 bg-black/70 px-3.5 py-2.5">
            <div className="font-mono text-[10px] tracking-[0.14em] uppercase text-[#9499A6]">
              {isArrest ? 'Arrested Suspect (Real Name)' : 'Eliminated Player (Real Name)'}
            </div>
            <div className="mt-0.5 font-display text-2xl font-bold text-white">
              {victimsLabel}
            </div>
          </div>

          <div
            className={`rounded border px-3.5 py-2.5 ${
              isArrest
                ? 'border-[#7BA7D7]/55 bg-[#0E1B2B]/90'
                : 'border-[#E0313E]/55 bg-[#2A0D12]/85'
            }`}
          >
            <div
              className={`font-mono text-[10px] tracking-[0.14em] uppercase ${
                isArrest ? 'text-[#A6CBF4]' : 'text-[#FF9EA6]'
              }`}
            >
              {isArrest
                ? elim.cause === 'DIRECT_CHALLENGE'
                  ? 'Arrested By'
                  : 'Detained By'
                : 'Killer Role (Identity Hidden)'}
            </div>
            <div
              className={`mt-0.5 font-display text-2xl font-bold ${
                isArrest ? 'text-[#EAF3FF]' : 'text-[#FFE4E6]'
              }`}
            >
              {elim.killerRole}
            </div>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[#D8DCE5]">
          {announcement.body}
        </p>

        {hasError && voiceState.error && (
          <p className="rounded border border-[#E0313E]/40 bg-[#2A0D12]/60 px-3 py-1.5 text-[11px] text-[#FFB3B9]">
            {voiceState.error}
          </p>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => onPlayVoice(announcement.id, elim.voiceText)}
            className={`inline-flex h-11 flex-1 items-center justify-center gap-2 rounded border text-xs font-bold tracking-wider uppercase transition-colors disabled:opacity-45 ${
              isBlocked
                ? 'animate-pulse border-[#E0313E] bg-[#C81E2B]/45 text-white'
                : isPlaying
                  ? 'border-[#F0CF89] bg-[#2D220E] text-[#F6DFAC]'
                  : 'border-white/20 bg-black/70 text-[#F4F4F5] hover:border-[#E0313E]/70'
            }`}
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
            {isPlaying
              ? 'Ryuk Speaking...'
              : isBlocked
                ? 'Tap to Hear'
                : 'Replay Voice'}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="dn-btn-crimson h-11 px-5 text-xs font-bold tracking-wider uppercase text-white"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
