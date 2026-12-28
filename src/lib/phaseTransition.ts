import type { GamePhase } from '../../shared/protocol.ts';

export type PhaseMood = 'day' | 'night' | 'resolution' | 'lobby';

export interface PhaseTransitionCue {
  id: string;
  mood: Exclude<PhaseMood, 'lobby'>;
  kicker: string;
  title: string;
  subtitle: string;
  phaseBadge: string;
  round: number;
  durationMs: number;
  countdownSteps: number[];
}

export interface PhaseCountdownVisual {
  remainingSec: number;
  progress: number;
  isUrgent: boolean;
  isCritical: boolean;
  showCenterStamp: boolean;
}

/**
 * Maps an active room phase to its atmospheric lighting mood.
 * - INVESTIGATION = Day Discussion (cool forensic steel & moonlight)
 * - VOTING        = Night Kira Judgment / Tribunal (blood-moon crimson & obsidian)
 * - RESOLUTION    = Verdict Eclipse (antique brass & deep shadow)
 */
export function getPhaseMood(phase: GamePhase): PhaseMood {
  if (phase === 'INVESTIGATION') return 'day';
  if (phase === 'VOTING') return 'night';
  if (phase === 'RESOLUTION') return 'resolution';
  return 'lobby';
}

export function getPhaseDisplayLabel(phase: GamePhase): string {
  switch (phase) {
    case 'INVESTIGATION':
      return 'Day Discussion';
    case 'VOTING':
      return 'Night · Kira Judgment';
    case 'RESOLUTION':
      return 'Verdict Sealed';
    case 'GAME_OVER':
      return 'Case Closed';
    default:
      return 'Briefing Room';
  }
}

export function getPhaseShortLabel(phase: GamePhase): string {
  switch (phase) {
    case 'INVESTIGATION':
      return 'Day · Investigation';
    case 'VOTING':
      return 'Night · Judgment';
    case 'RESOLUTION':
      return 'Verdict';
    case 'GAME_OVER':
      return 'Closed';
    default:
      return 'Lobby';
  }
}

/**
 * Produces the dramatic cinematic transition descriptor when entering a new game phase or round.
 * Returns null if no transition should play (e.g., Lobby, Game Over, or unchanged phase+round).
 */
export function createPhaseTransitionCue(
  prevPhase: GamePhase | null,
  prevRound: number | null,
  nextPhase: GamePhase,
  nextRound: number,
  matchKey: string,
): PhaseTransitionCue | null {
  if (nextPhase !== 'INVESTIGATION' && nextPhase !== 'VOTING' && nextPhase !== 'RESOLUTION') {
    return null;
  }
  if (prevPhase === nextPhase && prevRound === nextRound) {
    return null;
  }

  const id = `${matchKey}:${nextPhase}:${nextRound}`;

  if (nextPhase === 'VOTING') {
    return {
      id,
      mood: 'night',
      kicker: `Round ${nextRound} · Dusk Falls`,
      title: 'Night Judgment',
      subtitle: 'Kira moves in the dark. Public chat opens — cast your blind vote.',
      phaseBadge: 'Night · Kira Judgment',
      round: nextRound,
      durationMs: 3000,
      countdownSteps: [3, 2, 1],
    };
  }

  if (nextPhase === 'RESOLUTION') {
    return {
      id,
      mood: 'resolution',
      kicker: `Round ${nextRound} · Tribunal Closed`,
      title: 'Judgment Sealed',
      subtitle: 'Ryuk counts every ballot in silence. The verdict emerges.',
      phaseBadge: 'Verdict',
      round: nextRound,
      durationMs: 2400,
      countdownSteps: [2, 1],
    };
  }

  return {
    id,
    mood: 'day',
    kicker: `Round ${nextRound} · Dawn Breaks`,
    title: nextRound === 1 ? 'Investigation Begins' : 'Day Discussion',
    subtitle:
      nextRound === 1
        ? 'Your role is sealed. Private DMs open — trust no one blindly.'
        : 'The sun rises over Tokyo. Investigate leads and guard your name.',
    phaseBadge: 'Day · Investigation',
    round: nextRound,
    durationMs: 3000,
    countdownSteps: [3, 2, 1],
  };
}

/**
 * Computes pure countdown progress & urgency flags for the phase timer visual effects.
 */
export function computePhaseCountdownVisual(
  remainingMs: number,
  totalSeconds: number,
): PhaseCountdownVisual {
  const safeTotalMs = Math.max(1000, totalSeconds * 1000);
  const clampedMs = Math.max(0, remainingMs);
  const remainingSec = Math.ceil(clampedMs / 1000);
  const progress = Math.max(0, Math.min(1, clampedMs / safeTotalMs));
  const isUrgent = remainingSec > 0 && remainingSec <= 15;
  const isCritical = remainingSec > 0 && remainingSec <= 5;
  const showCenterStamp = remainingSec > 0 && remainingSec <= 10;

  return {
    remainingSec,
    progress,
    isUrgent,
    isCritical,
    showCenterStamp,
  };
}
