import { useEffect, useRef, useState } from 'react';
import { Moon, Scale, Sun } from 'lucide-react';
import { gameAudio } from '../lib/audio.ts';
import type { PhaseTransitionCue } from '../lib/phaseTransition.ts';

interface PhaseTransitionOverlayProps {
  cue: PhaseTransitionCue;
  onComplete: () => void;
}

/**
 * Full-screen cinematic curtain played when switching between:
 * - Day Discussion (Investigation — forensic steel moonlight + dawn arc)
 * - Night Kira Judgment (Voting Tribunal — crimson blood moon + obsidian eclipse)
 * - Verdict Sealed (Resolution — antique brass eclipse)
 *
 * Uses compositor-only GPU animations (transform & opacity) so transitions stay silky smooth.
 */
export function PhaseTransitionOverlay({ cue, onComplete }: PhaseTransitionOverlayProps) {
  const stepMs = Math.max(580, Math.floor((cue.durationMs - 520) / cue.countdownSteps.length));
  const [stepIndex, setStepIndex] = useState(0);
  const [exiting, setExiting] = useState(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const isNight = cue.mood === 'night';
  const isResolution = cue.mood === 'resolution';
  const activeNumber = cue.countdownSteps[stepIndex] ?? null;

  useEffect(() => {
    setStepIndex(0);
    setExiting(false);
    gameAudio.playPhaseTransition(cue.mood);
    if (cue.countdownSteps[0] !== undefined) {
      gameAudio.playCountdownSlam(cue.countdownSteps[0], cue.mood);
    }

    const timers: number[] = [];

    cue.countdownSteps.forEach((stepNum, idx) => {
      if (idx === 0) return;
      timers.push(
        window.setTimeout(() => {
          setStepIndex(idx);
          gameAudio.playCountdownSlam(stepNum, cue.mood);
        }, idx * stepMs),
      );
    });

    // Clear number briefly and begin smooth exit fade
    timers.push(
      window.setTimeout(() => {
        setExiting(true);
      }, cue.durationMs - 480),
    );

    timers.push(
      window.setTimeout(() => {
        onCompleteRef.current();
      }, cue.durationMs),
    );

    return () => {
      for (const id of timers) window.clearTimeout(id);
    };
  }, [cue, stepMs]);

  const accentColor = isNight ? '#E0313E' : isResolution ? '#C9A25B' : '#7BA7D7';
  const secondaryText = isNight
    ? 'text-[#FF9BA3]'
    : isResolution
      ? 'text-[#F0CF89]'
      : 'text-[#A8CBEF]';

  return (
    <div
      role="status"
      aria-live="assertive"
      aria-label={`${cue.title} transition`}
      className={`pointer-events-none absolute inset-0 z-[55] flex flex-col items-center justify-center overflow-hidden transition-opacity duration-[480ms] ease-out will-change-opacity ${
        exiting ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* Dramatic Eclipse Backdrop Curtain */}
      <div
        className={`animate-phase-curtain absolute inset-0 ${
          isNight
            ? 'bg-[radial-gradient(circle_at_50%_40%,rgba(148,16,28,0.62)_0%,rgba(22,6,10,0.92)_46%,#030204_100%)]'
            : isResolution
              ? 'bg-[radial-gradient(circle_at_50%_40%,rgba(155,118,46,0.48)_0%,rgba(20,14,8,0.92)_48%,#040406_100%)]'
              : 'bg-[radial-gradient(circle_at_50%_38%,rgba(88,136,194,0.52)_0%,rgba(12,20,32,0.92)_48%,#04060A_100%)]'
        }`}
      />

      {/* Sweeping Diagonal Ink / Moonlight Slash */}
      <div
        aria-hidden="true"
        className={`animate-phase-slash pointer-events-none absolute inset-y-0 left-0 w-44 ${
          isNight
            ? 'bg-[linear-gradient(90deg,transparent,rgba(224,49,62,0.42),transparent)]'
            : isResolution
              ? 'bg-[linear-gradient(90deg,transparent,rgba(201,162,91,0.34),transparent)]'
              : 'bg-[linear-gradient(90deg,transparent,rgba(155,196,240,0.36),transparent)]'
        }`}
      />

      {/* Architectural Horizontal Hairlines */}
      <div
        aria-hidden="true"
        className="animate-phase-band-top pointer-events-none absolute inset-x-0 top-14 h-px bg-gradient-to-r from-transparent via-white/35 to-transparent"
      />
      <div
        aria-hidden="true"
        className="animate-phase-band-bottom pointer-events-none absolute inset-x-0 bottom-14 h-px bg-gradient-to-r from-transparent via-white/35 to-transparent"
      />

      {/* Center Rotating Sigil & 3-2-1 Countdown Ring */}
      <div className="relative z-10 flex flex-col items-center px-6 text-center">
        <div className="relative mb-6 flex h-36 w-36 items-center justify-center">
          {/* Outer Rotating Gothic Dashed Ring */}
          <svg
            viewBox="0 0 160 160"
            className="animate-phase-ring-spin absolute inset-0 h-full w-full"
            aria-hidden="true"
          >
            <circle
              cx="80"
              cy="80"
              r="72"
              fill="none"
              stroke={accentColor}
              strokeOpacity="0.45"
              strokeWidth="1.2"
              strokeDasharray="6 10"
            />
            <circle
              cx="80"
              cy="80"
              r="60"
              fill="none"
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1"
            />
            <path d="M80 4 L83 12 L80 16 L77 12 Z" fill={accentColor} />
            <path d="M80 156 L83 148 L80 144 L77 148 Z" fill={accentColor} />
          </svg>

          {/* Expanding Shockwave Pulse per Countdown Beat */}
          <div
            key={`wave-${cue.id}-${stepIndex}`}
            aria-hidden="true"
            className="animate-phase-countdown-wave absolute inset-2 rounded-full border"
            style={{ borderColor: accentColor }}
          />

          {/* Core Emblem Disc */}
          <div
            className="relative flex h-24 w-24 items-center justify-center rounded-full border bg-[#060609]/92 shadow-[0_0_40px_rgba(0,0,0,0.9)]"
            style={{ borderColor: `${accentColor}99` }}
          >
            {activeNumber !== null ? (
              <span
                key={`num-${cue.id}-${activeNumber}`}
                className="animate-phase-number-slam font-display text-6xl leading-none font-bold tabular-nums text-white"
                style={{
                  textShadow: `0 0 28px ${accentColor}`,
                }}
              >
                {activeNumber}
              </span>
            ) : isNight ? (
              <Moon className="h-9 w-9 text-[#FF8C94]" strokeWidth={1.6} />
            ) : isResolution ? (
              <Scale className="h-9 w-9 text-[#F0CF89]" strokeWidth={1.6} />
            ) : (
              <Sun className="h-9 w-9 text-[#9BC4F0]" strokeWidth={1.6} />
            )}
          </div>
        </div>

        {/* Phase Kicker & Title */}
        <div
          className={`flex items-center gap-2 font-mono text-[10.5px] font-semibold tracking-[0.26em] uppercase ${secondaryText}`}
        >
          {isNight ? (
            <Moon className="h-3.5 w-3.5" />
          ) : isResolution ? (
            <Scale className="h-3.5 w-3.5" />
          ) : (
            <Sun className="h-3.5 w-3.5" />
          )}
          <span>{cue.kicker}</span>
        </div>

        <h2 className="animate-phase-title-in mt-2 font-display text-[40px] leading-[1.02] font-bold tracking-[0.06em] text-white drop-shadow-[0_6px_28px_rgba(0,0,0,0.95)]">
          {cue.title}
        </h2>

        <div
          aria-hidden="true"
          className="my-3 h-px w-32"
          style={{
            background: `linear-gradient(90deg, transparent, ${accentColor}, transparent)`,
          }}
        />

        <p className="animate-phase-title-in max-w-[290px] text-xs leading-relaxed text-[#E4E4E7]/90">
          {cue.subtitle}
        </p>

        {/* Bottom Countdown Progress Bar */}
        <div className="mt-6 h-[2px] w-44 overflow-hidden bg-white/15">
          <div
            className="h-full origin-left will-change-transform"
            style={{
              background: `linear-gradient(90deg, transparent, ${accentColor}, #FFFFFF)`,
              animation: `splash-progress ${cue.durationMs}ms linear forwards`,
            }}
          />
        </div>
      </div>
    </div>
  );
}
