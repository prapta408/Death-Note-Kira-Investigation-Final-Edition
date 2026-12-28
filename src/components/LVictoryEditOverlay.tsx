import { useCallback, useEffect, useRef, useState } from 'react';
import { FastForward, Scale, Volume2, VolumeX } from 'lucide-react';
import { gameAudio } from '../lib/audio.ts';
import { ROLE_PORTRAITS } from '../lib/roleArt.ts';
import { stopRyukVoice } from '../lib/ryukVoice.ts';

export type LVictoryFinishReason = 'ended' | 'skip';

interface LVictoryEditOverlayProps {
  /** Whether Kira fell specifically via L's Open Challenge for extra hype copy */
  viaOpenChallenge?: boolean;
  onComplete: (meta?: { reason: LVictoryFinishReason }) => void;
}

const TEAM_L_AUDIO_SRC = '/assets/audio/team_l_montage.wav';
const TOTAL_DURATION_MS = 12_000;

interface SquadSlide {
  name: string;
  role: string;
  tag: string;
  src: string;
  pos: string;
}

const TEAM_L_SQUAD: SquadSlide[] = [
  { name: 'L Lawliet', role: 'Lead Detective', tag: 'Checkmate', src: ROLE_PORTRAITS.L, pos: '50% 18%' },
  { name: 'Watari', role: 'Handler', tag: 'Intel Link', src: ROLE_PORTRAITS.WATARI, pos: '50% 18%' },
  { name: 'Soichiro Yagami', role: 'Task Force Chief', tag: 'Law & Duty', src: ROLE_PORTRAITS.SOICHIRO_YAGAMI, pos: '50% 18%' },
  { name: 'Touta Matsuda', role: 'Detective', tag: 'Frontline', src: ROLE_PORTRAITS.TOUTA_MATSUDA, pos: '50% 18%' },
  { name: 'Raye Penber', role: 'FBI Agent', tag: 'Field Agent', src: ROLE_PORTRAITS.RAYE_PENBER, pos: '50% 18%' },
  { name: 'Naomi Misora', role: 'Former FBI', tag: 'Witness', src: ROLE_PORTRAITS.NAOMI_MISORA, pos: '50% 18%' },
  { name: 'Lind L. Tailor', role: 'Decoy L', tag: 'The Trap', src: ROLE_PORTRAITS.LIND_L_TAILOR, pos: '50% 18%' },
];

type SceneId = 'intro' | 'squad' | 'group' | 'outro';

function getScene(elapsedMs: number): { scene: SceneId; idx: number } {
  if (elapsedMs < 1800) return { scene: 'intro', idx: 0 };
  if (elapsedMs < 8100) {
    // 7 Team L members across 6.3s (900ms sharp beat-synced cut each)
    const idx = Math.min(TEAM_L_SQUAD.length - 1, Math.floor((elapsedMs - 1800) / 900));
    return { scene: 'squad', idx };
  }
  if (elapsedMs < 10000) return { scene: 'group', idx: 0 };
  return { scene: 'outro', idx: 0 };
}

/**
 * Full-screen 12-second Team L Montage Edit played for everyone in the room
 * immediately AFTER Ryuk finishes announcing the arrest.
 * Plays real normalized WAV soundtrack (/assets/audio/team_l_montage.wav) via HTML5 <audio>
 * with Web Audio fallback so sound is loud and reliable across mobile browsers.
 */
export function LVictoryEditOverlay({
  viaOpenChallenge = false,
  onComplete,
}: LVictoryEditOverlayProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [muted, setMuted] = useState(false);
  const [needsSoundTap, setNeedsSoundTap] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const finishedRef = useRef(false);
  const fallbackScoreRef = useRef<ReturnType<typeof gameAudio.startLVictoryEditScore> | null>(null);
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
    fallbackScoreRef.current?.stop();
    fallbackScoreRef.current = null;
  }, []);

  const finish = useCallback(
    (reason: LVictoryFinishReason = 'ended') => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      stopAllAudio();
      onCompleteRef.current({ reason });
    },
    [stopAllAudio],
  );

  // Strictly run ONCE on mount so parent re-renders NEVER restart the edit or glitch the audio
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
        if (finishedRef.current) return;
        setNeedsSoundTap(true);
        // Try Web Audio fallback if unlocked
        const score = gameAudio.startLVictoryEditScore(false);
        fallbackScoreRef.current = score;
        if (score.isRunning()) {
          setNeedsSoundTap(false);
        }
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

  // Crisp forensic-blue diagonal rain canvas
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

    const drops = Array.from({ length: 48 }, () => ({
      x: Math.random() * 480,
      y: Math.random() * 960,
      len: 14 + Math.random() * 26,
      speed: 9 + Math.random() * 14,
      alpha: 0.14 + Math.random() * 0.34,
    }));

    let rafId = 0;
    const draw = () => {
      const cw = canvas.clientWidth || 390;
      const ch = canvas.clientHeight || 844;
      ctx.clearRect(0, 0, cw, ch);
      ctx.lineWidth = 1;
      for (const d of drops) {
        ctx.strokeStyle = `rgba(142, 192, 245, ${d.alpha})`;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - d.len * 0.18, d.y + d.len);
        ctx.stroke();
        d.x -= d.speed * 0.18;
        d.y += d.speed;
        if (d.y > ch + 20) {
          d.y = -30 - Math.random() * 60;
          d.x = Math.random() * (cw + 80);
        }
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
      if (needsSoundTap && el) {
        el.muted = false;
        el.volume = 1.0;
        el.currentTime = Math.min(TOTAL_DURATION_MS / 1000 - 0.5, elapsedMs / 1000);
        void el
          .play()
          .then(() => {
            setNeedsSoundTap(false);
            setMuted(false);
            fallbackScoreRef.current?.stop();
            fallbackScoreRef.current = null;
          })
          .catch(() => {
            fallbackScoreRef.current?.setMuted(false);
          });
        return;
      }
      setMuted((prev) => {
        const next = !prev;
        if (el) el.muted = next;
        fallbackScoreRef.current?.setMuted(next);
        setNeedsSoundTap(false);
        return next;
      });
    },
    [elapsedMs, needsSoundTap],
  );

  const progress = Math.min(1, elapsedMs / TOTAL_DURATION_MS);
  const { scene, idx } = getScene(elapsedMs);
  const activeMember = TEAM_L_SQUAD[idx];
  const probability = elapsedMs < 900 ? '99.9%' : '100%';

  // Sharp flash on intro drop + every character cut + group reveal + outro slam
  const inSquadFlash =
    scene === 'squad' && (elapsedMs - 1800) % 900 < 110;
  const nearBeatFlash =
    inSquadFlash ||
    (elapsedMs >= 1800 && elapsedMs < 1930) ||
    (elapsedMs >= 8100 && elapsedMs < 8240) ||
    (elapsedMs >= 10000 && elapsedMs < 10150);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Team L Victory Montage Edit"
      onClick={() => {
        if (needsSoundTap) handleToggleSound();
      }}
      className="absolute inset-0 z-[65] flex flex-col overflow-hidden bg-[#020408] select-none touch-manipulation"
    >
      <audio
        ref={audioRef}
        src={TEAM_L_AUDIO_SRC}
        preload="auto"
        playsInline
        onError={() => {
          if (!fallbackScoreRef.current && !finishedRef.current) {
            fallbackScoreRef.current = gameAudio.startLVictoryEditScore(muted);
          }
        }}
      />

      {/* Preload all 7 Team L portraits so every cut snaps instantaneously */}
      {TEAM_L_SQUAD.map((m) => (
        <img key={m.name} src={m.src} alt="" aria-hidden="true" className="hidden" />
      ))}

      <div className="pointer-events-none absolute inset-0 overflow-hidden bg-[#02050A]">
        {scene === 'intro' && (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[radial-gradient(circle_at_50%_46%,rgba(59,130,246,0.26)_0%,rgba(5,12,24,0.88)_52%,#020408_86%)] px-6 text-center">
            <div
              className="font-display text-[128px] leading-none font-black text-white will-change-transform"
              style={{
                textShadow: '0 0 38px rgba(96,165,250,0.9), 0 0 90px rgba(37,99,235,0.6)',
                transform: `scale(${0.92 + Math.min(0.18, elapsedMs / 7500)})`,
              }}
            >
              L
            </div>
            <div className="mt-4 font-mono text-[11px] font-bold tracking-[0.26em] uppercase text-[#8EC0F5]">
              Probability of Kira Arrested
            </div>
            <div className="mt-1 font-mono text-2xl font-bold tracking-[0.18em] text-white">
              {probability}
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
                transform: `scale(${1.08 + (((elapsedMs - 1800) % 900) / 900) * 0.08})`,
              }}
            />
            <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(2,5,10,0.45)_0%,rgba(10,30,60,0.14)_45%,rgba(2,5,10,0.88)_100%)]" />
            <div className="absolute inset-x-0 bottom-[21%] flex flex-col items-center px-5 text-center">
              <span className="border border-[#60A5FA]/70 bg-[#051022]/85 px-3 py-1 font-mono text-[10px] font-bold tracking-[0.24em] uppercase text-[#BFDBFE]">
                {activeMember.tag} · {idx + 1}/7
              </span>
              <div
                className="mt-2.5 font-display text-4xl font-black tracking-[0.06em] uppercase text-white"
                style={{
                  textShadow:
                    '-3px 0 0 rgba(56,189,248,0.85), 3px 0 0 rgba(224,49,62,0.45), 0 8px 28px rgba(0,0,0,0.95)',
                }}
              >
                {activeMember.name}
              </div>
              <div className="mt-1 font-mono text-[11px] font-semibold tracking-[0.24em] uppercase text-[#93C5FD]">
                {activeMember.role}
              </div>
            </div>
          </div>
        )}

        {scene === 'group' && (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[radial-gradient(circle_at_50%_40%,rgba(59,130,246,0.22)_0%,#030712_72%)] px-4 text-center">
            <div className="grid w-full max-w-[360px] grid-cols-4 gap-2">
              {TEAM_L_SQUAD.slice(0, 4).map((m) => (
                <div
                  key={m.name}
                  className="overflow-hidden rounded border border-[#60A5FA]/65 bg-black shadow-[0_0_18px_rgba(59,130,246,0.35)]"
                >
                  <img
                    src={m.src}
                    alt={m.name}
                    referrerPolicy="no-referrer"
                    className="h-24 w-full object-cover object-top"
                  />
                </div>
              ))}
            </div>
            <div className="mt-2 grid w-full max-w-[270px] grid-cols-3 gap-2">
              {TEAM_L_SQUAD.slice(4).map((m) => (
                <div
                  key={m.name}
                  className="overflow-hidden rounded border border-[#60A5FA]/65 bg-black shadow-[0_0_18px_rgba(59,130,246,0.35)]"
                >
                  <img
                    src={m.src}
                    alt={m.name}
                    referrerPolicy="no-referrer"
                    className="h-24 w-full object-cover object-top"
                  />
                </div>
              ))}
            </div>
            <div className="mt-5 border-2 border-[#60A5FA]/80 bg-[#051022]/90 px-5 py-2 shadow-[0_0_32px_rgba(59,130,246,0.5)]">
              <div className="font-mono text-[11px] font-bold tracking-[0.24em] uppercase text-[#BFDBFE]">
                {viaOpenChallenge ? 'Case Closed · Open Challenge Arrest' : 'Case Closed · Kira Arrested'}
              </div>
            </div>
            <div
              className="mt-3 font-display text-3xl font-black tracking-[0.1em] uppercase text-white"
              style={{ textShadow: '0 0 26px rgba(96,165,250,0.85)' }}
            >
              Team L Task Force
            </div>
          </div>
        )}

        {scene === 'outro' && (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[radial-gradient(circle_at_50%_46%,rgba(59,130,246,0.3)_0%,#03060D_62%,#020408_100%)] px-6 text-center">
            <div
              className="font-display text-[138px] leading-none font-black text-white will-change-transform"
              style={{
                textShadow: '0 0 42px rgba(96,165,250,0.95), 0 0 110px rgba(37,99,235,0.65)',
                transform: `scale(${0.95 + Math.min(0.1, (elapsedMs - 10000) / 14000)})`,
              }}
            >
              L
            </div>
            <div className="mt-3 h-px w-44 bg-gradient-to-r from-transparent via-[#60A5FA] to-transparent" />
            <div className="mt-4 font-display text-3xl font-bold tracking-[0.14em] uppercase text-white">
              Team L Wins
            </div>
            <div className="mt-1.5 font-mono text-[11px] font-semibold tracking-[0.24em] uppercase text-[#93C5FD]">
              Justice Prevails
            </div>
          </div>
        )}
      </div>

      {/* Forensic rain overlay */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-75"
      />

      {/* Beat flash */}
      {nearBeatFlash && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(219,234,254,0.62)_0%,rgba(59,130,246,0.3)_48%,transparent_82%)]"
        />
      )}

      {/* Subtle vignette */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/80 to-transparent" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/85 to-transparent" />

      {/* Top controls */}
      <div className="relative z-10 flex items-center justify-between gap-2 px-4 pt-5">
        <div className="flex items-center gap-1.5 rounded-full border border-[#60A5FA]/70 bg-[#051022]/80 px-3 py-1.5 font-mono text-[10px] font-bold tracking-[0.16em] uppercase text-[#DBEAFE] shadow-[0_0_20px_rgba(59,130,246,0.35)] backdrop-blur-sm">
          <Scale className="h-3.5 w-3.5 text-[#93C5FD]" />
          <span>Team L Montage</span>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            finish('skip');
          }}
          className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/25 bg-black/70 px-3.5 text-[11px] font-semibold tracking-[0.15em] uppercase text-[#F4F4F5] backdrop-blur-sm transition-colors hover:border-[#60A5FA]/80 hover:bg-[#1E3A8A]/35 touch-manipulation"
        >
          <span>Skip</span>
          <FastForward className="h-3.5 w-3.5 text-[#93C5FD]" />
        </button>
      </div>

      {/* Bottom controls */}
      <div className="relative z-10 mt-auto flex flex-col gap-3 px-4 pb-6">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleToggleSound}
            aria-label={muted ? 'Unmute montage audio' : 'Mute montage audio'}
            className={`flex min-h-[40px] items-center gap-2 rounded-full border px-3.5 text-[11px] font-semibold tracking-[0.14em] uppercase backdrop-blur-sm transition-colors touch-manipulation ${
              needsSoundTap
                ? 'animate-pulse border-[#60A5FA] bg-[#1E3A8A]/65 text-white shadow-[0_0_20px_rgba(96,165,250,0.6)]'
                : 'border-white/20 bg-black/65 text-[#E4E4E7] hover:border-[#60A5FA]/65 hover:text-white'
            }`}
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-[#93C5FD]" />
            ) : (
              <Volume2 className="h-4 w-4 text-[#93C5FD]" />
            )}
            <span>{needsSoundTap ? 'Tap for Sound' : muted ? 'Muted' : 'Sound On'}</span>
          </button>

          <span className="font-mono text-[10px] tracking-[0.14em] uppercase text-white/75 drop-shadow">
            Results after clip
          </span>
        </div>

        <div className="h-[2px] w-full overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full w-full origin-left bg-gradient-to-r from-[#1D4ED8] via-[#60A5FA] to-[#F4F4F5] will-change-transform"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
      </div>
    </div>
  );
}
