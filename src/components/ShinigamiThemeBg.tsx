import { memo } from 'react';
import type { PhaseMood } from '../lib/phaseTransition.ts';
import slateBgImg from '../assets/images/taskforce_table_bg_1798225713728.jpg';

interface ShinigamiThemeBgProps {
  mood?: PhaseMood;
}

const SLATE_BG_SRC = slateBgImg;

/**
 * Lightweight, GPU-friendly Shinigami Noir atmospheric canvas rendered behind Lobby and Game views.
 * Memoized and paint-contained so scrolling chat and rapid timer ticks never trigger background repaints.
 */
export const ShinigamiThemeBg = memo(function ShinigamiThemeBg({ mood = 'lobby' }: ShinigamiThemeBgProps) {
  const isDay = mood === 'day';
  const isNight = mood === 'night';
  const isResolution = mood === 'resolution';

  const washClass = isDay
    ? 'bg-[radial-gradient(ellipse_at_50%_6%,rgba(123,167,215,0.28)_0%,rgba(14,24,38,0.62)_38%,rgba(5,7,11,0.92)_76%,#040508_100%)]'
    : isNight
      ? 'bg-[radial-gradient(ellipse_at_50%_10%,rgba(200,30,43,0.4)_0%,rgba(34,8,14,0.68)_40%,rgba(5,4,7,0.94)_76%,#030204_100%)]'
      : isResolution
        ? 'bg-[radial-gradient(ellipse_at_50%_10%,rgba(201,162,91,0.3)_0%,rgba(28,20,10,0.64)_40%,rgba(6,5,7,0.94)_76%,#040406_100%)]'
        : 'bg-[radial-gradient(ellipse_at_50%_10%,rgba(190,26,38,0.22)_0%,rgba(16,12,18,0.64)_40%,rgba(5,5,8,0.92)_76%,#040406_100%)]';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 overflow-hidden bg-[#040406]"
      style={{ contain: 'strict' }}
    >
      {/* Brushed obsidian desk surface */}
      <img
        src={SLATE_BG_SRC}
        alt=""
        decoding="async"
        referrerPolicy="no-referrer"
        className="h-full w-full object-cover opacity-24"
      />

      {/* Single composited atmospheric wash */}
      <div className={`absolute inset-0 transition-colors duration-500 ${washClass}`} />

      {/* Minimal Architectural Shinigami Eclipse & Crest Watermark */}
      <svg
        viewBox="0 0 420 680"
        className={`dn-bg-eclipse-spin absolute inset-0 h-full w-full ${isDay ? 'opacity-[0.12]' : 'opacity-[0.16]'}`}
        preserveAspectRatio="xMidYMid meet"
      >
        <circle
          cx="210"
          cy="215"
          r="102"
          fill="none"
          stroke={isDay ? 'rgba(155,196,240,0.42)' : isResolution ? 'rgba(201,162,91,0.42)' : 'rgba(224,49,62,0.44)'}
          strokeWidth="1"
          strokeDasharray="4 7"
        />
        <circle
          cx="210"
          cy="215"
          r="128"
          fill="none"
          stroke={isDay ? 'rgba(155,196,240,0.18)' : isResolution ? 'rgba(201,162,91,0.2)' : 'rgba(224,49,62,0.22)'}
          strokeWidth="0.7"
          strokeDasharray="12 18"
        />
        <line
          x1="210"
          y1="92"
          x2="210"
          y2="338"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth="0.9"
        />
        <line
          x1="88"
          y1="215"
          x2="332"
          y2="215"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth="0.9"
        />
        <path
          d="M210 175 L250 215 L210 255 L170 215 Z"
          fill="none"
          stroke={isDay ? 'rgba(155,196,240,0.48)' : isResolution ? 'rgba(201,162,91,0.52)' : 'rgba(224,49,62,0.52)'}
          strokeWidth="1.2"
        />
      </svg>

      {/* Ultra-light GPU-composited drifting embers (auto-paused in Smooth 60 mode) */}
      <div className="dn-bg-embers pointer-events-none absolute inset-0 overflow-hidden">
        {[
          { left: '14%', dur: '11s', delay: '0s', size: 2.5 },
          { left: '29%', dur: '14s', delay: '-3s', size: 2 },
          { left: '47%', dur: '12.5s', delay: '-6s', size: 3 },
          { left: '63%', dur: '15s', delay: '-2s', size: 2 },
          { left: '78%', dur: '13s', delay: '-8s', size: 2.5 },
          { left: '89%', dur: '16s', delay: '-5s', size: 2 },
        ].map((e, i) => (
          <span
            key={i}
            className="dn-ember-mote absolute bottom-0 rounded-full"
            style={{
              left: e.left,
              width: e.size,
              height: e.size,
              animationDuration: e.dur,
              animationDelay: e.delay,
              backgroundColor: isDay
                ? 'rgba(155,196,240,0.72)'
                : isResolution
                  ? 'rgba(240,207,137,0.78)'
                  : 'rgba(224,49,62,0.8)',
              boxShadow: isDay
                ? '0 0 8px rgba(123,167,215,0.65)'
                : isResolution
                  ? '0 0 8px rgba(201,162,91,0.65)'
                  : '0 0 8px rgba(224,49,62,0.7)',
            }}
          />
        ))}
      </div>

      {/* Refined antique-brass hairline corner ticks */}
      <div className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 border-l border-t border-[#C9A25B]/45" />
      <div className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 border-r border-t border-[#C9A25B]/45" />
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 h-4 w-4 border-b border-l border-[#C9A25B]/45" />
      <div className="pointer-events-none absolute bottom-2.5 right-2.5 h-4 w-4 border-b border-r border-[#C9A25B]/45" />

      {/* Grounded bottom shadow fade */}
      <div
        className={`absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t ${
          isDay ? 'from-[#08121E]/55' : isNight ? 'from-[#2A060B]/60' : 'from-[#160B0E]/50'
        } via-transparent to-transparent`}
      />
    </div>
  );
});
