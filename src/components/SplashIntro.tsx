import { useCallback, useEffect, useRef, useState } from 'react';
import { FastForward, Play, Volume2, VolumeX } from 'lucide-react';
import { gameAudio } from '../lib/audio.ts';
import {
  preloadRyukWelcome,
  speakRyukWelcome,
  subscribeRyukVoice,
  unlockRyukSpeech,
  type RyukVoiceSnapshot,
} from '../lib/ryukVoice.ts';
import { DeathNoteLogo } from './DeathNoteLogo.tsx';
import introNotebookImg from '../assets/images/intro_notebook_vfx_1798432864174.jpg';
import introEyesImg from '../assets/images/intro_shinigami_eyes_1798432863263.jpg';
import introTokyoImg from '../assets/images/intro_tokyo_clash_1798432897469.jpg';
import splashBackdropImg from '../assets/images/death_note_full_cast_bg_1798349713595.jpg';
import ryukSealImg from '../assets/images/ryuk_seal_emblem_1798225712785.jpg';

interface SplashIntroProps {
  onComplete: () => void;
  /** Skip Intro is enabled by default so users can always bypass the intro. */
  allowSkip?: boolean;
}

type IntroStage = 'vfx' | 'crossfading' | 'finale';

const INTRO_DURATION_MS = 8400;
const ACT_TWO_MS = 2700;
const ACT_THREE_MS = 5400;
const CROSSFADE_DURATION_MS = 780;
const FINALE_READY_DELAY_MS = 520;

interface RainDrop {
  x: number;
  y: number;
  len: number;
  speed: number;
  alpha: number;
  depth: number;
}

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
}

interface Shockwave {
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
  lineWidth: number;
}

const ACTS = [
  {
    id: 0,
    src: introNotebookImg,
    kicker: 'CASE PROTOCOL // 01',
    headline: 'One Name. One Heartbeat.',
    accent: '#E0313E',
    pos: 'center center',
  },
  {
    id: 1,
    src: introEyesImg,
    kicker: 'SHINIGAMI OPTICS // 02',
    headline: 'Every Truth Leaves a Shadow.',
    accent: '#7BA7D7',
    pos: 'center 28%',
  },
  {
    id: 2,
    src: introTokyoImg,
    kicker: 'KIRA INVESTIGATION // 03',
    headline: 'Trust No One. Expose Everything.',
    accent: '#F0CF89',
    pos: 'center center',
  },
] as const;

function playProceduralCue(
  ctx: AudioContext,
  master: GainNode,
  kind: 'boot' | 'act2' | 'act3' | 'impact',
) {
  const t = ctx.currentTime;

  if (kind === 'boot') {
    // Deep cinematic sub-bass riser
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(42, t);
    osc.frequency.exponentialRampToValueAtTime(64, t + 2.4);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(90, t);
    filter.frequency.exponentialRampToValueAtTime(420, t + 2.2);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.16, t + 0.6);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 2.65);

    osc.connect(filter).connect(gain).connect(master);
    osc.start(t);
    osc.stop(t + 2.7);
  } else if (kind === 'act2' || kind === 'act3') {
    // High-tech metallic blade sweep + heartbeat thump
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(kind === 'act2' ? 115 : 138, t);
    sub.frequency.exponentialRampToValueAtTime(34, t + 0.45);
    subGain.gain.setValueAtTime(0.32, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
    sub.connect(subGain).connect(master);
    sub.start(t);
    sub.stop(t + 0.6);

    const chime = ctx.createOscillator();
    const chimeGain = ctx.createGain();
    chime.type = 'triangle';
    chime.frequency.setValueAtTime(kind === 'act2' ? 880 : 1174.66, t);
    chime.frequency.exponentialRampToValueAtTime(kind === 'act2' ? 440 : 587.33, t + 0.7);
    chimeGain.gain.setValueAtTime(0.06, t);
    chimeGain.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
    chime.connect(chimeGain).connect(master);
    chime.start(t);
    chime.stop(t + 0.85);
  } else if (kind === 'impact') {
    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(160, t);
    boom.frequency.exponentialRampToValueAtTime(28, t + 1.1);
    boomGain.gain.setValueAtTime(0.42, t);
    boomGain.gain.exponentialRampToValueAtTime(0.001, t + 1.25);
    boom.connect(boomGain).connect(master);
    boom.start(t);
    boom.stop(t + 1.3);
  }
}

export function SplashIntro({ onComplete, allowSkip = true }: SplashIntroProps) {
  const [stage, setStage] = useState<IntroStage>('vfx');
  const [vfxMounted, setVfxMounted] = useState(true);
  const [activeAct, setActiveAct] = useState<number>(0);
  const [progress, setProgress] = useState(0);
  const [soundMuted, setSoundMuted] = useState(false);
  const [flashAlpha, setFlashAlpha] = useState(0);
  const [ready, setReady] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [bgFailed, setBgFailed] = useState(false);
  const [voiceSnap, setVoiceSnap] = useState<RyukVoiceSnapshot>({
    announcementId: null,
    status: 'idle',
    error: null,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const startMsRef = useRef<number>(0);
  const actRef = useRef<number>(0);
  const shockwavesRef = useRef<Shockwave[]>([]);
  const completedRef = useRef(false);
  const transitionStartedRef = useRef(false);
  const welcomeFiredRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioMasterRef = useRef<GainNode | null>(null);
  const soundMutedRef = useRef(false);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  }, []);

  const ensureAudio = useCallback(() => {
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioCtxRef.current) {
        const ctx = new AudioCtx();
        const master = ctx.createGain();
        const vol = gameAudio.getVolumes().sfx ?? 0.9;
        master.gain.value = soundMutedRef.current ? 0 : Math.max(0.15, Math.min(0.65, vol * 0.55));
        master.connect(ctx.destination);
        audioCtxRef.current = ctx;
        audioMasterRef.current = master;
      }
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
      return { ctx: audioCtxRef.current, master: audioMasterRef.current! };
    } catch {
      return null;
    }
  }, []);

  const triggerCue = useCallback(
    (kind: 'boot' | 'act2' | 'act3' | 'impact') => {
      if (soundMutedRef.current) return;
      const a = ensureAudio();
      if (!a || a.ctx.state !== 'running') return;
      playProceduralCue(a.ctx, a.master, kind);
    },
    [ensureAudio],
  );

  const startSmoothTransitionToFinale = useCallback(
    (isSkipOrReplay = false) => {
      if (transitionStartedRef.current) return;
      transitionStartedRef.current = true;
      setStage('crossfading');
      setReady(false);
      triggerCue('impact');

      if (!welcomeFiredRef.current) {
        welcomeFiredRef.current = true;
        const vt = window.setTimeout(() => {
          speakRyukWelcome();
        }, isSkipOrReplay ? 100 : 240);
        timersRef.current.push(vt);
      }

      const unmountTimer = window.setTimeout(() => {
        setStage('finale');
        setVfxMounted(false);
      }, CROSSFADE_DURATION_MS + 40);
      timersRef.current.push(unmountTimer);

      const readyTimer = window.setTimeout(() => {
        setReady(true);
      }, CROSSFADE_DURATION_MS + FINALE_READY_DELAY_MS);
      timersRef.current.push(readyTimer);
    },
    [triggerCue],
  );

  // Preload all 3 high-resolution images + Ryuk welcome voice immediately on mount
  useEffect(() => {
    preloadRyukWelcome();
    for (const act of ACTS) {
      const img = new Image();
      img.decoding = 'async';
      img.src = act.src;
    }
    const unsub = subscribeRyukVoice(setVoiceSnap);
    return () => {
      unsub();
      clearTimers();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [clearTimers]);

  // Dedicated 120fps+ GPU-friendly Canvas VFX Pipeline
  useEffect(() => {
    if (!vfxMounted) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      // Cap DPR at 2 for blazing 120fps+ rendering on retina/high-refresh phones
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    // Pre-allocate particle pools (zero GC pauses at 120Hz+)
    const rainCount = 88;
    const rain: RainDrop[] = Array.from({ length: rainCount }, () => {
      const depth = 0.4 + Math.random() * 0.9;
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        len: 14 + depth * 28,
        speed: 480 + depth * 720,
        alpha: 0.08 + depth * 0.22,
        depth,
      };
    });

    const emberCount = 52;
    const colors = ['#E0313E', '#FF6B74', '#F0CF89', '#7BA7D7'];
    const makeEmber = (randomY = false): Ember => ({
      x: Math.random() * width,
      y: randomY ? Math.random() * height : height + Math.random() * 40,
      vx: (Math.random() - 0.5) * 42,
      vy: -(55 + Math.random() * 140),
      size: 1.2 + Math.random() * 2.8,
      life: randomY ? Math.random() * 3 : 0,
      maxLife: 2.2 + Math.random() * 2.8,
      color: colors[Math.floor(Math.random() * colors.length)],
    });
    const embers: Ember[] = Array.from({ length: emberCount }, () => makeEmber(true));

    shockwavesRef.current = [
      { radius: 18, maxRadius: Math.max(width, height) * 0.95, alpha: 0.85, color: '#E0313E', lineWidth: 2.2 },
    ];
    actRef.current = 0;
    startMsRef.current = performance.now();
    let prevMs = startMsRef.current;
    let lastProgressUi = 0;
    let scanY = 0;

    triggerCue('boot');

    const loop = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - prevMs) / 1000));
      prevMs = nowMs;
      const elapsed = nowMs - startMsRef.current;

      // Update act transitions synced cleanly to timeline
      if (!transitionStartedRef.current) {
        if (elapsed >= ACT_THREE_MS && actRef.current < 2) {
          actRef.current = 2;
          setActiveAct(2);
          setFlashAlpha(0.55);
          window.setTimeout(() => setFlashAlpha(0), 160);
          shockwavesRef.current.push(
            { radius: 24, maxRadius: Math.max(width, height) * 1.1, alpha: 0.95, color: '#F0CF89', lineWidth: 2.8 },
            { radius: 10, maxRadius: Math.max(width, height) * 0.8, alpha: 0.8, color: '#E0313E', lineWidth: 1.6 },
          );
          triggerCue('act3');
        } else if (elapsed >= ACT_TWO_MS && actRef.current < 1) {
          actRef.current = 1;
          setActiveAct(1);
          setFlashAlpha(0.42);
          window.setTimeout(() => setFlashAlpha(0), 140);
          shockwavesRef.current.push({
            radius: 20,
            maxRadius: Math.max(width, height) * 1.0,
            alpha: 0.9,
            color: '#7BA7D7',
            lineWidth: 2.4,
          });
          triggerCue('act2');
        }

        if (nowMs - lastProgressUi > 32) {
          lastProgressUi = nowMs;
          setProgress(Math.min(1, elapsed / INTRO_DURATION_MS));
        }

        if (elapsed >= INTRO_DURATION_MS) {
          setProgress(1);
          startSmoothTransitionToFinale(false);
        }
      }

      // Clear frame
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.46;
      const baseR = Math.min(width, height) * (actRef.current === 1 ? 0.3 : 0.36);

      // 1) High-tech orbital HUD rings (additive glow)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(cx, cy);

      const rotA = elapsed * 0.00055;
      const rotB = -elapsed * 0.0009;
      const ringColor =
        actRef.current === 1
          ? 'rgba(123, 167, 215, 0.32)'
          : actRef.current === 2
            ? 'rgba(240, 207, 137, 0.34)'
            : 'rgba(224, 49, 62, 0.34)';

      // Outer dashed telemetry ring
      ctx.rotate(rotA);
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([12, 10, 3, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 1.08, 0, Math.PI * 2);
      ctx.stroke();

      // Inner precision calibration arcs
      ctx.rotate(rotB - rotA);
      ctx.setLineDash([]);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = actRef.current === 2 ? 'rgba(224, 49, 62, 0.45)' : 'rgba(255, 255, 255, 0.22)';
      for (let i = 0; i < 4; i++) {
        const a0 = i * (Math.PI / 2) + 0.16;
        ctx.beginPath();
        ctx.arc(0, 0, baseR * 0.86, a0, a0 + 0.42);
        ctx.stroke();
      }
      ctx.restore();

      // 2) Vertical forensic scanner sweep
      scanY = (scanY + height * 0.34 * dt) % (height + 120);
      const scanGrad = ctx.createLinearGradient(0, scanY - 70, 0, scanY);
      scanGrad.addColorStop(0, 'rgba(224, 49, 62, 0)');
      scanGrad.addColorStop(
        1,
        actRef.current === 1 ? 'rgba(123, 167, 215, 0.16)' : 'rgba(224, 49, 62, 0.16)',
      );
      ctx.fillStyle = scanGrad;
      ctx.fillRect(0, scanY - 70, width, 70);

      // 3) Diagonal parallax rain streaks
      ctx.lineCap = 'round';
      for (let i = 0; i < rainCount; i++) {
        const d = rain[i];
        d.y += d.speed * dt;
        d.x -= d.speed * 0.12 * dt;
        if (d.y - d.len > height || d.x < -30) {
          d.y = -20 - Math.random() * 80;
          d.x = Math.random() * (width + 120);
        }
        ctx.strokeStyle = `rgba(210, 224, 244, ${d.alpha})`;
        ctx.lineWidth = d.depth * 1.1;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x + d.len * 0.12, d.y - d.len);
        ctx.stroke();
      }

      // 4) Molten crimson/gold/forensic rising embers
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < emberCount; i++) {
        const e = embers[i];
        e.life += dt;
        e.x += (e.vx + Math.sin(e.life * 3.1 + i) * 20) * dt;
        e.y += e.vy * dt;
        if (e.life >= e.maxLife || e.y < -20) {
          embers[i] = makeEmber(false);
          continue;
        }
        const ratio = 1 - e.life / e.maxLife;
        const alpha = Math.sin(Math.min(1, ratio) * Math.PI) * 0.92;
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.fillStyle = e.color;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.size * (0.6 + ratio * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 5) Expanding shockwave rings
      for (let i = shockwavesRef.current.length - 1; i >= 0; i--) {
        const sw = shockwavesRef.current[i];
        sw.radius += (sw.maxRadius - sw.radius) * Math.min(1, dt * 4.4) + 120 * dt;
        sw.alpha -= dt * 1.35;
        if (sw.alpha <= 0.01) {
          shockwavesRef.current.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = sw.alpha;
        ctx.strokeStyle = sw.color;
        ctx.lineWidth = sw.lineWidth;
        ctx.beginPath();
        ctx.arc(cx, cy, sw.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      rafRef.current = requestAnimationFrame(loop);
    };

    rafRef.current = requestAnimationFrame(loop);
    return () => {
      window.removeEventListener('resize', resize);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [vfxMounted, startSmoothTransitionToFinale, triggerCue]);

  const handleToggleSound = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      gameAudio.unlock();
      unlockRyukSpeech();
      const nextMuted = !soundMutedRef.current;
      soundMutedRef.current = nextMuted;
      setSoundMuted(nextMuted);
      if (!nextMuted) {
        const a = ensureAudio();
        if (a) {
          a.master.gain.value = 0.45;
          playProceduralCue(a.ctx, a.master, 'act2');
        }
      } else if (audioMasterRef.current) {
        audioMasterRef.current.gain.value = 0;
      }
    },
    [ensureAudio],
  );

  const handleSkipIntro = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (!allowSkip) return;
      gameAudio.unlock();
      unlockRyukSpeech();
      startSmoothTransitionToFinale(true);
    },
    [allowSkip, startSmoothTransitionToFinale],
  );

  const handleReplayIntro = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      clearTimers();
      transitionStartedRef.current = false;
      welcomeFiredRef.current = false;
      setReady(false);
      setProgress(0);
      setActiveAct(0);
      setVfxMounted(true);
      setStage('vfx');
      gameAudio.unlock();
      unlockRyukSpeech();
    },
    [clearTimers],
  );

  const handleBegin = useCallback(() => {
    if (stage !== 'finale' || !ready || completedRef.current) return;
    completedRef.current = true;
    gameAudio.unlock();
    unlockRyukSpeech();
    gameAudio.playIntroImpact();
    setExiting(true);
    window.setTimeout(() => {
      onComplete();
    }, 340);
  }, [stage, ready, onComplete]);

  // Keyboard support: Skip Intro anytime with Escape / Enter / Space during VFX; Begin on Finale
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Escape') return;
      if (stage === 'finale' && ready && e.key !== 'Escape') {
        e.preventDefault();
        handleBegin();
      } else if (stage === 'vfx' && allowSkip) {
        e.preventDefault();
        handleSkipIntro();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, ready, allowSkip, handleBegin, handleSkipIntro]);

  const showFinaleVisual = stage === 'crossfading' || stage === 'finale';
  const currentAct = ACTS[activeAct] ?? ACTS[0];
  const welcomeBlocked =
    voiceSnap.announcementId === '__ryuk_welcome__' && voiceSnap.status === 'autoplay_blocked';
  const welcomeSpeaking =
    voiceSnap.announcementId === '__ryuk_welcome__' && voiceSnap.status === 'playing';

  return (
    <div
      role="region"
      aria-label="Death Note Intro"
      className={`absolute inset-0 z-50 overflow-hidden bg-[#020203] select-none touch-manipulation ${
        exiting ? 'animate-splash-exit' : ''
      }`}
    >
      {/* LAYER 1: Tap To Begin Finale (pre-mounted underneath for zero-glitch transition) */}
      <div
        onClick={stage === 'finale' && ready ? handleBegin : undefined}
        className={`absolute inset-0 flex flex-col items-center justify-center overflow-hidden bg-[#030305] transition-[opacity,transform] duration-[780ms] ease-[cubic-bezier(0.16,1,0.3,1)] will-change-[opacity,transform] ${
          showFinaleVisual
            ? 'pointer-events-auto scale-100 opacity-100'
            : 'pointer-events-none scale-[1.045] opacity-0'
        } ${stage === 'finale' && ready ? 'cursor-pointer' : 'cursor-default'}`}
        aria-hidden={!showFinaleVisual}
      >
        <div className="absolute inset-0 overflow-hidden bg-[#020203]">
          {!bgFailed ? (
            <img
              src={splashBackdropImg}
              alt=""
              aria-hidden="true"
              decoding="sync"
              fetchPriority="high"
              referrerPolicy="no-referrer"
              onError={() => setBgFailed(true)}
              className={`h-full w-full object-cover object-top transition-transform duration-[1600ms] ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform ${
                showFinaleVisual ? 'scale-100 opacity-92' : 'scale-105 opacity-70'
              }`}
            />
          ) : (
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_24%_40%,rgba(123,167,215,0.28),transparent_36%),radial-gradient(circle_at_76%_40%,rgba(200,30,43,0.34),transparent_38%),#040406]" />
          )}

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,rgba(2,2,3,0.34)_0%,rgba(2,2,3,0.12)_22%,rgba(2,2,3,0.46)_48%,rgba(2,2,3,0.28)_72%,rgba(2,2,3,0.78)_100%)]"
          />
          <div
            aria-hidden="true"
            className="animate-splash-eyes-pulse pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_46%,rgba(3,3,6,0.52)_0%,transparent_48%)]"
          />
        </div>

        {/* Fine antique-brass corner hairlines */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-4 border border-white/[0.06]" />
        <div aria-hidden="true" className="pointer-events-none absolute left-4 top-4 h-5 w-5 border-l border-t border-[#C9A25B]/55" />
        <div aria-hidden="true" className="pointer-events-none absolute right-4 top-4 h-5 w-5 border-r border-t border-[#C9A25B]/55" />
        <div aria-hidden="true" className="pointer-events-none absolute bottom-4 left-4 h-5 w-5 border-b border-l border-[#C9A25B]/55" />
        <div aria-hidden="true" className="pointer-events-none absolute bottom-4 right-4 h-5 w-5 border-b border-r border-[#C9A25B]/55" />

        {stage === 'finale' && (
          <button
            type="button"
            onClick={handleReplayIntro}
            aria-label="Replay intro animation"
            className="absolute right-5 top-5 z-40 flex min-h-[38px] items-center gap-1.5 border border-white/15 bg-black/70 px-3 text-[10px] font-medium tracking-[0.16em] uppercase text-[#CBD0DA] transition-colors hover:border-[#C9A25B]/60 hover:text-white touch-manipulation"
          >
            <Play className="h-3 w-3 text-[#E0313E]" />
            <span>Replay</span>
          </button>
        )}

        <div
          className={`relative z-30 flex w-full flex-col items-center px-6 text-center transition-[opacity,transform] duration-[850ms] delay-[140ms] ease-[cubic-bezier(0.16,1,0.3,1)] will-change-[opacity,transform] ${
            showFinaleVisual ? 'translate-y-0 opacity-100' : 'translate-y-5 opacity-0'
          }`}
        >
          {showFinaleVisual && (
            <div
              aria-hidden="true"
              className="animate-splash-shockwave pointer-events-none absolute top-1/2 left-1/2 h-44 w-44 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#E0313E]/60"
            />
          )}

          <div className="relative mb-5 flex items-center justify-center">
            <div className="relative h-20 w-20 overflow-hidden rounded-full border border-[#C9A25B]/55 bg-black/80 shadow-[0_0_32px_rgba(200,30,43,0.35)]">
              <img
                src={ryukSealImg}
                alt=""
                aria-hidden="true"
                decoding="sync"
                fetchPriority="high"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </div>
          </div>

          <div className="relative w-full overflow-hidden py-1">
            <div className="mx-auto w-[min(92%,356px)]">
              <DeathNoteLogo variant="splash" />
            </div>
            <div
              className="mx-auto mt-2 h-px w-[58%] bg-gradient-to-r from-transparent via-[#C9A25B]/65 to-transparent"
              aria-hidden="true"
            />
            <div className="mt-2.5 font-sans text-[11px] font-medium tracking-[0.34em] uppercase text-[#E4E4E7]">
              Kira Investigation
            </div>
            <p
              className={`mt-4 font-display text-lg italic tracking-wide transition-colors duration-500 ${
                welcomeSpeaking
                  ? 'text-[#FFE4E6] drop-shadow-[0_0_20px_rgba(224,49,62,0.95)]'
                  : 'text-[#F09EA4] drop-shadow-[0_2px_14px_rgba(0,0,0,0.9)]'
              }`}
            >
              &ldquo;Welcome... to Death Note.&rdquo;
            </p>
            {welcomeBlocked && stage === 'finale' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  unlockRyukSpeech();
                  speakRyukWelcome();
                }}
                className="mt-2.5 inline-flex min-h-[34px] items-center gap-1.5 border border-[#E0313E]/60 bg-[#2A0B10]/85 px-3 text-[10px] font-semibold tracking-[0.14em] uppercase text-[#FFE4E6] transition-colors hover:bg-[#3A1016]"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>Tap to Hear Ryuk</span>
              </button>
            )}
          </div>
        </div>

        <div className="absolute inset-x-0 bottom-14 z-30 flex flex-col items-center justify-center px-6">
          {!ready ? (
            <div className="flex w-48 flex-col items-center gap-2.5">
              <div className="h-[1.5px] w-full overflow-hidden bg-white/12">
                <div className="animate-splash-progress h-full w-full bg-gradient-to-r from-[#C9A25B]/50 via-[#E0313E] to-[#F4F4F5]" />
              </div>
              <span className="font-mono text-[10px] tracking-[0.22em] text-[#9499A6]">
                6–10 Player Deduction
              </span>
            </div>
          ) : (
            <button
              type="button"
              data-start="true"
              onClick={(e) => {
                e.stopPropagation();
                handleBegin();
              }}
              className="animate-splash-tap group relative min-h-[52px] min-w-[232px] overflow-hidden border border-[#C9A25B]/55 bg-[linear-gradient(180deg,rgba(24,12,15,0.92)_0%,rgba(8,8,11,0.96)_100%)] px-9 py-3 text-xs font-semibold tracking-[0.28em] text-[#F4F4F5] shadow-[0_10px_30px_rgba(0,0,0,0.85),0_0_24px_rgba(200,30,43,0.22)] transition-all duration-200 hover:border-[#E0313E]/85 hover:text-white active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E0313E] touch-manipulation"
            >
              <span className="relative z-10 whitespace-nowrap uppercase">Tap To Begin</span>
              <span
                aria-hidden="true"
                className="absolute inset-x-6 bottom-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#E0313E] to-transparent opacity-80 transition-opacity group-hover:opacity-100"
              />
            </button>
          )}
        </div>
      </div>

      {/* LAYER 2: Original High-Tech Ultra-Realistic 120fps+ VFX Title Sequence */}
      {vfxMounted && (
        <div
          aria-label="Death Note Ultra VFX Opening"
          onClick={() => {
            gameAudio.unlock();
            unlockRyukSpeech();
            if (!soundMutedRef.current) {
              ensureAudio();
            }
          }}
          className={`absolute inset-0 z-40 flex flex-col justify-between overflow-hidden bg-[#020204] transition-[opacity,transform] duration-[780ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[opacity,transform] ${
            stage === 'crossfading'
              ? 'pointer-events-none scale-[1.04] opacity-0'
              : 'pointer-events-auto scale-100 opacity-100'
          }`}
        >
          {/* Three layered 8K photorealistic acts with GPU-only Ken Burns parallax zoom */}
          {ACTS.map((act) => {
            const isActive = activeAct === act.id;
            return (
              <div
                key={act.id}
                aria-hidden="true"
                className={`absolute inset-0 overflow-hidden transition-opacity duration-[900ms] ease-out will-change-[opacity] ${
                  isActive ? 'opacity-100' : 'opacity-0'
                }`}
              >
                <img
                  src={act.src}
                  alt=""
                  decoding="sync"
                  fetchPriority="high"
                  referrerPolicy="no-referrer"
                  style={{ objectPosition: act.pos }}
                  className={`h-full w-full object-cover transition-transform duration-[3400ms] ease-out will-change-transform ${
                    isActive ? 'scale-[1.1]' : 'scale-100'
                  }`}
                />
              </div>
            );
          })}

          {/* Deep cinematic noir vignette */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_90%_75%_at_50%_46%,transparent_28%,rgba(2,2,4,0.86)_100%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[44%] bg-gradient-to-t from-[#020204] via-[#020204]/70 to-transparent"
          />

          {/* 120fps+ GPU Canvas VFX Layer (rain, embers, holographic rings, scanner, shockwaves) */}
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          />

          {/* Impact optical flash on act cuts */}
          <div
            aria-hidden="true"
            style={{ opacity: flashAlpha }}
            className="pointer-events-none absolute inset-0 bg-white transition-opacity duration-150 will-change-[opacity]"
          />

          {/* Corner HUD brackets (high-tech cinematic framing) */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-4 border border-white/[0.08]" />
          <div aria-hidden="true" className="pointer-events-none absolute left-4 top-4 h-6 w-6 border-l-2 border-t-2 border-[#E0313E]/75" />
          <div aria-hidden="true" className="pointer-events-none absolute right-4 top-4 h-6 w-6 border-r-2 border-t-2 border-[#7BA7D7]/75" />

          {/* Top Bar */}
          <div className="relative z-20 flex items-center justify-between px-6 pt-7">
            <span className="font-mono text-[10px] tracking-[0.26em] uppercase text-white/65">
              {currentAct.kicker}
            </span>
            {allowSkip && (
              <button
                type="button"
                onClick={handleSkipIntro}
                className="flex min-h-[36px] items-center gap-1.5 border border-white/25 bg-black/65 px-3.5 text-[10px] font-semibold tracking-[0.18em] uppercase text-[#F4F4F5] backdrop-blur-sm transition-colors hover:border-[#E0313E] hover:bg-[#C81E2B]/35 touch-manipulation"
              >
                <span>Skip Intro</span>
                <FastForward className="h-3.5 w-3.5 text-[#FF8C94]" />
              </button>
            )}
          </div>

          {/* Center-bottom Kinetic Title Lockup synced per act */}
          <div className="relative z-20 flex flex-col items-center px-6 pb-8 text-center">
            <div
              key={activeAct}
              className="animate-dossier-in mb-5 flex flex-col items-center gap-2"
            >
              <div
                className="h-[2px] w-16 transition-colors duration-500"
                style={{ backgroundColor: currentAct.accent }}
              />
              <p className="font-display text-2xl font-semibold tracking-wide text-white drop-shadow-[0_4px_20px_rgba(0,0,0,0.95)] sm:text-3xl">
                {currentAct.headline}
              </p>
            </div>

            {activeAct === 2 && (
              <div className="animate-dossier-in mb-5 w-[min(86%,280px)] drop-shadow-[0_0_28px_rgba(224,49,62,0.55)]">
                <DeathNoteLogo variant="splash" />
              </div>
            )}

            {/* Controls bar */}
            <div className="flex w-full items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleToggleSound}
                aria-label={soundMuted ? 'Unmute intro sound' : 'Mute intro sound'}
                className="flex min-h-[40px] items-center gap-2 border border-white/20 bg-black/70 px-3.5 text-[10px] font-semibold tracking-[0.15em] uppercase text-[#E4E4E7] transition-colors hover:border-[#C9A25B]/65 hover:text-white touch-manipulation"
              >
                {soundMuted ? (
                  <VolumeX className="h-3.5 w-3.5 text-[#FF8C94]" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-[#FF8C94]" />
                )}
                <span>{soundMuted ? 'Muted' : 'Audio FX'}</span>
              </button>

              <div className="flex items-center gap-1.5">
                {ACTS.map((act) => (
                  <span
                    key={act.id}
                    className={`h-1 rounded-full transition-all duration-300 ${
                      activeAct === act.id ? 'w-6 bg-[#E0313E]' : 'w-2 bg-white/25'
                    }`}
                  />
                ))}
              </div>
            </div>

            {/* Razor progress bar */}
            <div className="mt-3 h-[2px] w-full overflow-hidden bg-white/14">
              <div
                className="h-full origin-left bg-gradient-to-r from-[#7BA7D7] via-[#E0313E] to-[#F0CF89] transition-[transform] duration-75 ease-linear will-change-transform"
                style={{ transform: `scaleX(${progress})` }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
