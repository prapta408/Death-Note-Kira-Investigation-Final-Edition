import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Brain,
  ChevronRight,
  ShieldAlert,
  Sparkles,
  Star,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import type { MatchOutcomeSummary } from '../../shared/profileRank.ts';
import { gameAudio } from '../lib/audio.ts';
import { AvatarFrame } from './AvatarFrame.tsx';

interface RankMatchResultModalProps {
  summary: MatchOutcomeSummary;
  onContinue: () => void;
  onBackToMenu?: () => void;
  continueLabel?: string;
}

/**
 * Mobile-Legends-inspired post-match Rank Star animation modal.
 * Shows animated star fill/drain, Rank Tier-Up burst, Chess-style IQ + Level XP bar,
 * match details (role, survival), and newly unlocked character avatar reward.
 */
export function RankMatchResultModal({
  summary,
  onContinue,
  onBackToMenu,
  continueLabel = 'View Match Summary',
}: RankMatchResultModalProps) {
  // Stage 0: initial state -> Stage 1: star update -> Stage 2: tier-up / XP bar fill -> Stage 3: full details
  const [stage, setStage] = useState(0);

  useEffect(() => {
    setStage(0);
    const t1 = window.setTimeout(() => {
      setStage(1);
      if (summary.won) {
        gameAudio.playAlert('forensic');
      } else {
        gameAudio.playAlert('crimson');
      }
    }, 350);
    const t2 = window.setTimeout(() => {
      setStage(2);
      if (summary.tieredUp || summary.leveledUp || summary.unlockedAvatar) {
        gameAudio.playAlert('brass');
      }
    }, 1050);
    const t3 = window.setTimeout(() => setStage(3), 1650);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [summary]);

  const showAfter = stage >= 1;
  const activeRank = summary.tieredUp && stage >= 2 ? summary.rankAfter : showAfter && !summary.tieredUp ? summary.rankAfter : summary.rankBefore;
  const activeLevel = stage >= 2 ? summary.levelAfter : summary.levelBefore;
  const won = summary.won;

  return (
    <div
      className="absolute inset-0 z-[82] flex items-center justify-center overflow-y-auto bg-[#040407]/95 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Rank Match Result"
    >
      <div
        className={`animate-dossier-in relative flex w-full max-w-md flex-col items-center overflow-hidden rounded-2xl border p-6 text-center shadow-[0_24px_70px_rgba(0,0,0,0.95)] ${
          won
            ? 'border-[#C9A25B]/75 bg-[radial-gradient(ellipse_at_top,rgba(201,162,91,0.22)_0%,rgba(14,18,28,0.98)_48%,rgba(6,7,11,0.99)_100%)]'
            : 'border-[#E0313E]/60 bg-[radial-gradient(ellipse_at_top,rgba(200,30,43,0.22)_0%,rgba(16,10,14,0.98)_48%,rgba(6,6,9,0.99)_100%)]'
        }`}
      >
        {/* Radial burst ring on Rank Up */}
        {summary.tieredUp && stage >= 2 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-16 left-1/2 h-56 w-56 -translate-x-1/2 animate-ping rounded-full bg-[#F5C542]/18"
            style={{ animationDuration: '2.2s' }}
          />
        )}

        {/* Outcome Header */}
        <div
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 font-mono text-[10px] font-bold tracking-[0.2em] uppercase ${
            won
              ? 'border-[#F0CF89]/60 bg-[#2C220D]/80 text-[#F6DFAC]'
              : 'border-[#E0313E]/55 bg-[#2A0B10]/80 text-[#FF9EA6]'
          }`}
        >
          {won ? <Trophy className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
          {won ? 'VICTORY · RANKED' : 'DEFEAT · RANKED'}
        </div>

        <h2
          className={`mt-2.5 font-display text-4xl font-bold tracking-wide drop-shadow-[0_4px_20px_rgba(0,0,0,0.9)] ${
            won ? 'text-[#F6DFAC]' : 'text-[#FFC4C9]'
          }`}
        >
          {summary.tieredUp && stage >= 2 ? 'RANK UP!' : won ? 'Star Earned!' : 'Rank Updated'}
        </h2>

        {/* Rank Emblem & Animated 5-Star Row */}
        <div
          className={`mt-4 w-full rounded-xl border bg-black/55 p-4 transition-all duration-500 ${
            summary.tieredUp && stage >= 2 ? 'scale-[1.03] shadow-[0_0_32px_rgba(245,197,66,0.35)]' : ''
          }`}
          style={{ borderColor: `${activeRank.accentHex}77` }}
        >
          <div className="flex items-center justify-center gap-2">
            <Trophy
              className={`h-6 w-6 transition-transform duration-500 ${
                summary.tieredUp && stage >= 2 ? 'scale-125' : ''
              }`}
              style={{ color: activeRank.accentHex }}
            />
            <span
              className="font-display text-2xl font-bold tracking-wide"
              style={{ color: activeRank.accentHex }}
            >
              {activeRank.name}
            </span>
          </div>

          {/* Tier Transition Tag */}
          {summary.tieredUp && stage >= 2 && (
            <div className="mt-1 flex items-center justify-center gap-1.5 font-mono text-[10px] font-bold uppercase text-[#F5C542]">
              <span className="text-[#9499A6] line-through">{summary.rankBefore.name}</span>
              <ArrowRight className="h-3 w-3" />
              <span>{summary.rankAfter.name}</span>
            </div>
          )}
          {summary.tieredDown && stage >= 1 && (
            <div className="mt-1 flex items-center justify-center gap-1.5 font-mono text-[10px] font-bold uppercase text-[#FF8C94]">
              <span>{summary.rankBefore.name}</span>
              <ArrowRight className="h-3 w-3" />
              <span>{summary.rankAfter.name}</span>
            </div>
          )}

          {/* 5-Star MLBB Animated Slot Row */}
          <div className="mt-4 flex items-center justify-center gap-2.5">
            {Array.from({ length: activeRank.starsPerTier }).map((_, idx) => {
              const filled = activeRank.isTopTier ? true : idx < activeRank.stars;
              const isNewStar =
                won &&
                stage >= 1 &&
                (activeRank.isTopTier
                  ? false
                  : !summary.tieredUp && idx === summary.rankAfter.stars - 1) ||
                (won && summary.tieredUp && stage >= 2 && idx === 0);
              return (
                <div
                  key={idx}
                  className={`flex h-10 w-10 items-center justify-center rounded-full border transition-all duration-500 ${
                    filled
                      ? 'border-[#F5C542]/80 bg-[#F5C542]/18 shadow-[0_0_18px_rgba(245,197,66,0.55)]'
                      : 'border-white/15 bg-black/50'
                  } ${isNewStar ? 'scale-125' : ''}`}
                >
                  <Star
                    className={`h-5 w-5 transition-all duration-500 ${
                      filled ? 'fill-[#F5C542] text-[#F5C542]' : 'text-white/20'
                    }`}
                  />
                </div>
              );
            })}
          </div>

          <div className="mt-3 font-mono text-xs font-bold tracking-wider uppercase">
            {won ? (
              <span className="text-[#F5C542]">
                +1 Star ·{' '}
                {summary.rankAfter.isTopTier
                  ? `★ ${summary.rankAfter.stars}`
                  : `${summary.rankAfter.stars}/${summary.rankAfter.starsPerTier} Stars`}
              </span>
            ) : (
              <span className="text-[#FF8C94]">
                {summary.starsBefore > summary.starsAfter ? '-1 Star' : '0 Stars (Protected)'} ·{' '}
                {summary.rankAfter.stars}/{summary.rankAfter.starsPerTier} Stars
              </span>
            )}
          </div>
        </div>

        {/* Match Details: Role, Chess-style IQ, Level/XP Bar */}
        <div className="mt-3.5 grid w-full grid-cols-2 gap-2.5 text-left font-mono">
          <div className="rounded-lg border border-white/12 bg-black/50 p-3">
            <div className="text-[9.5px] uppercase text-[#8A909E]">Role Played</div>
            <div className="mt-0.5 truncate text-xs font-bold text-white">{summary.rolePlayed}</div>
            <div className={`mt-0.5 text-[10px] ${summary.survived ? 'text-emerald-300' : 'text-[#FF8C94]'}`}>
              {summary.survived ? 'Survived' : 'Eliminated'}
            </div>
          </div>

          <div className="rounded-lg border border-white/12 bg-black/50 p-3">
            <div className="flex items-center gap-1 text-[9.5px] uppercase text-[#8A909E]">
              <Brain className="h-3 w-3 text-[#E0313E]" />
              Detective IQ
            </div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-base font-bold tabular-nums text-[#F0CF89]">{summary.iqAfter}</span>
              <span
                className={`text-[10.5px] font-bold ${
                  summary.iqDelta >= 0 ? 'text-emerald-300' : 'text-[#FF8C94]'
                }`}
              >
                {summary.iqDelta >= 0 ? `+${summary.iqDelta}` : summary.iqDelta}
              </span>
            </div>
            <div className="mt-0.5 text-[9.5px] text-[#7D8394]">
              {summary.levelBefore.level <= 10 ? 'Fast early growth' : 'Mastery pacing'}
            </div>
          </div>
        </div>

        {/* Level + XP Progress Bar */}
        <div className="mt-2.5 w-full rounded-lg border border-white/12 bg-black/50 p-3 text-left font-mono">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="flex items-center gap-1.5 font-bold text-white">
              <TrendingUp className="h-3.5 w-3.5 text-[#7BA7D7]" />
              Lv. {activeLevel.level}
              {summary.leveledUp && stage >= 2 && (
                <span className="rounded bg-[#F5C542]/20 px-1.5 py-0.5 text-[9px] font-bold text-[#F5C542]">
                  LEVEL UP!
                </span>
              )}
            </span>
            <span className="text-[#9BC4F0]">+{summary.xpGained} XP</span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-[linear-gradient(90deg,#7BA7D7_0%,#F0CF89_100%)] transition-all duration-700 ease-out"
              style={{ width: `${activeLevel.progressPct}%` }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between text-[9.5px] text-[#8A909E]">
            <span>
              {activeLevel.xpIntoLevel} / {activeLevel.xpForNextLevel} XP
            </span>
            <span>
              {summary.winsTotal} Wins · {summary.gamesPlayed} Matches
            </span>
          </div>
        </div>

        {/* Newly Unlocked Avatar Celebration */}
        {summary.unlockedAvatar && stage >= 2 && (
          <div className="animate-dossier-in mt-3 flex w-full items-center gap-3 rounded-xl border border-[#F0CF89]/65 bg-[#2A200B]/85 p-3 text-left">
            <AvatarFrame
              avatarId={summary.unlockedAvatar.id}
              alt={summary.unlockedAvatar.characterName}
              sizeClass="h-12 w-12"
              borderColor="#F5C542"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 font-mono text-[9.5px] font-bold uppercase text-[#F5C542]">
                <Sparkles className="h-3 w-3" />
                Avatar Unlocked ({summary.unlockedAvatar.winsRequired} Wins)
              </div>
              <div className="truncate font-display text-lg font-bold text-white">
                {summary.unlockedAvatar.characterName}
              </div>
            </div>
          </div>
        )}

        {/* Action Buttons */}
        <div
          className={`mt-5 flex w-full flex-col gap-2 transition-opacity duration-500 ${
            stage >= 1 ? 'opacity-100' : 'opacity-65'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              gameAudio.playClick();
              onContinue();
            }}
            className={`${won ? 'dn-btn-forensic' : 'dn-btn-crimson'} inline-flex h-12 w-full items-center justify-center gap-1.5 text-xs font-bold uppercase tracking-wider text-white`}
          >
            {continueLabel}
            <ChevronRight className="h-4 w-4" />
          </button>
          {onBackToMenu && (
            <button
              type="button"
              onClick={() => {
                gameAudio.playClick();
                onBackToMenu();
              }}
              className="h-10 w-full rounded-lg border border-white/15 bg-black/50 text-xs font-semibold uppercase tracking-wider text-[#D4D7DF] hover:text-white"
            >
              Back to Menu
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
