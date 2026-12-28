import { useCallback, useEffect, useRef, useState } from 'react';
import { Crown, FastForward, Volume2, VolumeX } from 'lucide-react';
import { gameAudio } from '../lib/audio.ts';
import { ROLE_PORTRAITS, RYUK_REFEREE_ART } from '../lib/roleArt.ts';
import { stopRyukVoice } from '../lib/ryukVoice.ts';

export type KiraVictoryFinishReason = 'ended' | 'skip';

interface KiraVictoryEditOverlayProps {
  onComplete: (meta?: { reason: KiraVictoryFinishReason }) => void;
}

const TEAM_KIRA_AUDIO_SRC = '/assets/audio/team_kira_montage.wav';
const TOTAL_DURATION_MS = 12_000;

interface KiraMemberSlide {
  name: string;
  role: string;
  tag: string;
  src: string;
  pos: string;
}

const TEAM_KIRA_SQUAD: KiraMemberSlide[] = [
  { name: 'Light Yagami', role: 'Kira Leader', tag: 'God of New World', src: ROLE_PORTRAITS.LIGHT_YAGAMI, pos: '50% 18%' },
  { name: 'Misa Amane', role: 'Second Kira', tag: 'Shinigami Eyes', src: ROLE_PORTRAITS.MISA_AMANE, pos: '50% 18%' },
  { name: 'Fake Kira', role: 'Kira Informant', tag: 'Deception', src: ROLE_PORTRAITS.FAKE_KIRA, pos: '50% 18%' },
  { name: 'Ryuk', role: 'Shinigami', tag: 'Death Note', src: RYUK_REFEREE_ART, pos: '50% 16%' },
];

type SceneId = 'intro' | 'squad' | 'group' | 'outro';

function getScene(elapsedMs: number): { scene: SceneId; idx: number } {
  if (elapsedMs < 1800) return { scene: 'intro', idx: 0 };
  if (elapsedMs < 8000) {
    // 4 Team Kira members across 6.2s (1550ms dramatic beat-synced cut each)
    const idx = Math.min(TEAM_KIRA_SQUAD.length - 1, Math.floor((elapsedMs - 1800) / 1550));
    return { scene: 'squad', idx };
  }
  if (elapsedMs < 10000) return { scene: 'group', idx: 0 };
  return { scene: 'outro', idx: 0 };
}

/**
 * Full-screen 12-second Team Kira Montage Edit matching Team L's edit in quality & energy.
 * Showcases Light Yagami, Misa Amane, Fake Kira, and Ryuk with real normalized WAV soundtrack.
 */
export function KiraVictoryEditOverlay({ onComplete }: KiraVictoryEditOverlayProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [muted, setMuted] = useState(false);
  const [needsSoundTap, setNeedsSoundTap] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const finishedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const stopAllAudio = useCallback(() => {
    const el = audioRef.current;
    if (el) {
      try {
        el.pause();
        el.currentTime = 0;
      } catch {
        // ignore
      }
    }
  }, []);

  const finish = useCallback(
    (reason: KiraVictoryFinishReason = 'ended') => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      stopAllAudio();
      onCompleteRef.current({ reason });
    },
    [stopAllAudio],
  );

  // Run strictly ONCE on mount so parent re-renders NEVER restart the edit or glitch audio
  useEffect(() => {
    stopRyukVoice();
    gameAudio.unlock();

    const startWav = async () => {
      const el = audioRef.current;
      if (!el) return;
      el.volume = 1.0;
      el.muted = false;
      el.currentTime = 0;
      try {
        await el.play();
        if (!finishedRef.current) setNeedsSoundTap(false);
      } catch {
        if (!finishedRef.current) setNeedsSoundTap(true);
      }
    };
    void startWav();

    const startAt = performance.now();
    let rafId = 0;
    const tick = (now: number) => {
      const next = Math.min(TOTAL_DURATION_MS, now - startAt);
      setElapsedMs(next);
      if (next >= TOTAL_DURATION_MS) {
        finish('ended');
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      stopAllAudio();
    };
  }, [finish, stopAllAudio]);

  // Rising crimson embers & dark ash canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const embers = Array.from({ length: 42 }, () => ({
      x: Math.random() * 440,
      y: Math.random() * 920,
      r: 1.2 + Math.random() * 2.6,
      vy: 1.6 + Math.random() * 3.8,
      vx: -0.9 + Math.random() * 1.8,
      alpha: 0.25 + Math.random() * 0.6,
    }));

    let rafId = 0;
    const draw = () => {
      const cw = canvas.clientWidth || 390;
      const ch = canvas.clientHeight || 844;
      ctx.clearRect(0, 0, cw, ch);
      for (const e of embers) {
        ctx.fillStyle = `rgba(224, 49, 62, ${e.alpha})`;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
        ctx.fill();
        e.x += e.vx;
        e.y -= e.vy;
        if (e.y < -20) {
          e.y = ch + 20;
          e.x = Math.random() * cw;
        }
        if (e.x < -10) e.x = cw + 10;
        if (e.x > cw + 10) e.x = -10;
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);

    window.addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  const handleToggleSound = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      gameAudio.unlock();
      const el = audioRef.current;
      if (!el) return;
      if (needsSoundTap) {
        el.muted = false;
        el.volume = 1.0;
        el.currentTime = Math.min(TOTAL_DURATION_MS / 1000 - 0.5, elapsedMs / 1000);
        void el
          .play()
          .then(() => {
            setNeedsSoundTap(false);
            setMuted(false);
          })
          .catch(() => {});
        return;
      }
      setMuted((prev) => {
        const next = !prev;
        el.muted = next;
        setNeedsSoundTap(false);
        return next;
      });
    },
    [elapsedMs, needsSoundTap],
  );

  const progress = Math.min(1, elapsedMs / TOTAL_DURATION_MS);
  const { scene, idx } = getScene(elapsedMs);
  const activeMember = TEAM_KIRA_SQUAD[idx];

  const inSquadFlash =
    scene === 'squad' && (elapsedMs - 1800) % 1550 < 120;
  const nearBeatFlash =
    inSquadFlash ||
    (elapsedMs >= 1800 && elapsedMs < 1940) ||
    (elapsedMs >= 8000 && elapsedMs < 8150) ||
    (elapsedMs >= 10000 && elapsedMs < 10160);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Team Kira Victory Montage Edit"
      onClick={() => {
        if (needsSoundTap) handleToggleSound();
      }}
      className="absolute inset-0 z-[65] flex flex-col overflow-hidden bg-[#060203] select-none touch-manipulation"
    >
      <audio ref={audioRef} src={TEAM_KIRA_AUDIO_SRC} preload="auto" playsInline />

      {TEAM_KIRA_SQUAD.map((m) => (
        <img key={m.name} src={m.src} alt="" aria-hidden="true" className="hidden" />
      ))}

      <div className="pointer-events-none absolute inset-0 overflow-hidden bg-[#080203]">
        {scene === 'intro' && (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[radial-gradient(circle_at_50%_46%,rgba(224,49,62,0.3)_0%,rgba(24,5,8,0.9)_52%,#050102_86%)] px-6 text-center">
            <div
              className="font-display text-[112px] leading-none font-black tracking-[0.06em] uppercase text-white will-change-transform"
              style={{
                textShadow: '0 0 42px rgba(224,49,62,0.95), 0 0 100px rgba(185,28,28,0.7)',
                transform: `scale(${0.92 + Math.min(0.18, elapsedMs / 7500)})`,
              }}
            >
              Kira
            </div>
            <div className="mt-4 font-mono text-[11px] font-bold tracking-[0.28em] uppercase text-[#FF9EA6]">
              I Am Justice
            </div>
            <div className="mt-1 font-mono text-xl font-bold tracking-[0.2em] text-[#F6DFAC]">
              New World
            </div>
          </div>
        )}

        {scene === 'squad' && (
          <div key={idx} className="animate-splash-shake relative h-full w-full">
            <img
              src={activeMember.src}
              alt={activeMember.name}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover will-change-transform contrast-125"
              style={{
                objectPosition: activeMember.pos,
                transform: `scale(${1.06 + (((elapsedMs - 1800) % 1550) / 1550) * 0.1})`,
              }}
            />
            <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(8,2,3,0.42)_0%,rgba(50,8,12,0.16)_45%,rgba(8,2,3,0.9)_100%)]" />
            <div className="absolute inset-x-0 bottom-[21%] flex flex-col items-center px-5 text-center">
              <span className="border border-[#E0313E]/80 bg-[#2A080C]/90 px-3 py-1 font-mono text-[10px] font-bold tracking-[0.24em] uppercase text-[#FFE4E6]">
                {activeMember.tag} · {idx + 1}/4
              </span>
              <div
                className="mt-2.5 font-display text-4xl font-black tracking-[0.06em] uppercase text-white"
                style={{
                  textShadow:
                    '-3px 0 0 rgba(224,49,62,0.9), 3px 0 0 rgba(201,162,91,0.55), 0 8px 28px rgba(0,0,0,0.95)',
                }}
              >
                {activeMember.name}
              </div>
              <div className="mt-1 font-mono text-[11px] font-semibold tracking-[0.24em] uppercase text-[#F6DFAC]">
                {activeMember.role}
              </div>
            </div>
          </div>
        )}

        {scene === 'group' && (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[radial-gradient(circle_at_50%_40%,rgba(224,49,62,0.24)_0%,#0C0305_72%)] px-4 text-center">
            <div className="grid w-full max-w-[340px] grid-cols-2 gap-2.5">
              {TEAM_KIRA_SQUAD.map((m) => (
                <div
                  key={m.name}
                  className="overflow-hidden rounded border border-[#E0313E]/75 bg-black shadow-[0_0_22px_rgba(224,49,62,0.38)]"
                >
                  <img
                    src={m.src}
                    alt={m.name}
                    referrerPolicy="no-referrer"
                    className="h-36 w-full object-cover object-top"
                  />
                  <div className="bg-[#1B0609]/95 px-2 py-1 font-mono text-[9px] font-bold tracking-[0.16em] uppercase text-[#FFE4E6]">
                    {m.name}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-5 border-2 border-[#C9A25B]/80 bg-[#1F070A]/90 px-5 py-2 shadow-[0_0_32px_rgba(224,49,62,0.5)]">
              <div className="font-mono text-[11px] font-bold tracking-[0.24em] uppercase text-[#F6DFAC]">
                Death Note Reigns · L Eliminated
              </div>
            </div>
            <div
              className="mt-3 font-display text-3xl font-black tracking-[0.1em] uppercase text-white"
              style={{ textShadow: '0 0 26px rgba(224,49,62,0.9)' }}
            >
              Team Kira Wins
            </div>
          </div>
        )}

        {scene === 'outro' && (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[radial-gradient(circle_at_50%_46%,rgba(224,49,62,0.34)_0%,#120305_60%,#050102_100%)] px-6 text-center">
            <div
              className="font-display text-[112px] leading-none font-black uppercase text-white will-change-transform"
              style={{
                textShadow: '0 0 44px rgba(224,49,62,0.95), 0 0 110px rgba(201,162,91,0.45)',
                transform: `scale(${0.95 + Math.min(0.1, (elapsedMs - 10000) / 14000)})`,
              }}
            >
              Kira
            </div>
            <div className="mt-3 h-px w-44 bg-gradient-to-r from-transparent via-[#E0313E] to-transparent" />
            <div className="mt-4 font-display text-3xl font-bold tracking-[0.14em] uppercase text-white">
              Team Kira Wins
            </div>
            <div className="mt-1.5 font-mono text-[11px] font-semibold tracking-[0.24em] uppercase text-[#F6DFAC]">
              God of the New World
            </div>
          </div>
        )}
      </div>

      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-80"
      />

      {nearBeatFlash && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(255,228,230,0.58)_0%,rgba(224,49,62,0.34)_48%,transparent_82%)]"
        />
      )}

      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/80 to-transparent" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/85 to-transparent" />

      <div className="relative z-10 flex items-center justify-between gap-2 px-4 pt-5">
        <div className="flex items-center gap-1.5 rounded-full border border-[#C9A25B]/75 bg-[#1B0609]/80 px-3 py-1.5 font-mono text-[10px] font-bold tracking-[0.16em] uppercase text-[#F6DFAC] shadow-[0_0_20px_rgba(224,49,62,0.4)] backdrop-blur-sm">
          <Crown className="h-3.5 w-3.5 text-[#F0CF89]" />
          <span>Team Kira Montage</span>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            finish('skip');
          }}
          className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/25 bg-black/70 px-3.5 text-[11px] font-semibold tracking-[0.15em] uppercase text-[#F4F4F5] backdrop-blur-sm transition-colors hover:border-[#E0313E]/80 hover:bg-[#7F1D1D]/45 touch-manipulation"
        >
          <span>Skip</span>
          <FastForward className="h-3.5 w-3.5 text-[#FF8C94]" />
        </button>
      </div>

      <div className="relative z-10 mt-auto flex flex-col gap-3 px-4 pb-6">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleToggleSound}
            aria-label={muted ? 'Unmute montage audio' : 'Mute montage audio'}
            className={`flex min-h-[40px] items-center gap-2 rounded-full border px-3.5 text-[11px] font-semibold tracking-[0.14em] uppercase backdrop-blur-sm transition-colors touch-manipulation ${
              needsSoundTap
                ? 'animate-pulse border-[#E0313E] bg-[#991B1B]/70 text-white shadow-[0_0_20px_rgba(224,49,62,0.65)]'
                : 'border-white/20 bg-black/65 text-[#E4E4E7] hover:border-[#E0313E]/70 hover:text-white'
            }`}
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-[#FF8C94]" />
            ) : (
              <Volume2 className="h-4 w-4 text-[#FF8C94]" />
            )}
            <span>{needsSoundTap ? 'Tap for Sound' : muted ? 'Muted' : 'Sound On'}</span>
          </button>

          <span className="font-mono text-[10px] tracking-[0.14em] uppercase text-white/75 drop-shadow">
            Lobby after clip
          </span>
        </div>

        <div className="h-[2px] w-full overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full w-full origin-left bg-gradient-to-r from-[#7F1D1D] via-[#E0313E] to-[#F6DFAC] will-change-transform"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
      </div>
    </div>
  );
}
