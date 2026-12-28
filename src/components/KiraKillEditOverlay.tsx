import { useCallback, useEffect, useRef, useState } from 'react';
import { Crown, FastForward, Skull, Volume2, VolumeX } from 'lucide-react';
import { gameAudio } from '../lib/audio.ts';
import { stopRyukVoice } from '../lib/ryukVoice.ts';

export type KiraEditFinishReason = 'ended' | 'error' | 'skip';

interface KiraKillEditOverlayProps {
  mode?: 'victim' | 'victory';
  onComplete: (meta?: { reason: KiraEditFinishReason }) => void;
}

const KIRA_KILL_EDIT_SRC = '/assets/aistudio/lv_0_20261226170108_2b9ec972.mp4';
const STALL_FALLBACK_MS = 19_000;

/**
 * Full-screen portrait Kira edit played:
 * - In 'victim' mode: strictly on the eliminated victim's screen after a mid-game Death Note kill.
 * - In 'victory' mode: on EVERY player's screen after the final elimination message when Team Kira wins.
 */
export function KiraKillEditOverlay({ mode = 'victim', onComplete }: KiraKillEditOverlayProps) {
  const [videoMuted, setVideoMuted] = useState(false);
  const [needsSoundTap, setNeedsSoundTap] = useState(false);
  const [videoLoading, setVideoLoading] = useState(true);
  const [progress, setProgress] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const finishedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const isVictory = mode === 'victory';

  const finish = useCallback((reason: KiraEditFinishReason = 'ended') => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const v = videoRef.current;
    if (v) {
      try {
        v.pause();
      } catch {
        // ignore pause errors
      }
    }
    onCompleteRef.current({ reason });
  }, []);

  useEffect(() => {
    stopRyukVoice();
    const v = videoRef.current;
    if (!v) return;
    let cancelled = false;
    const volumes = gameAudio.getVolumes();
    const targetVol = Math.max(0.35, Math.min(1, volumes.ryuk || 1));

    const stallTimer = window.setTimeout(() => {
      if (!cancelled) finish('error');
    }, STALL_FALLBACK_MS);

    const playEdit = async () => {
      try {
        v.currentTime = 0;
        v.muted = false;
        v.volume = targetVol;
        await v.play();
        if (!cancelled) {
          setVideoMuted(false);
          setNeedsSoundTap(false);
        }
      } catch {
        if (cancelled) return;
        try {
          v.muted = true;
          setVideoMuted(true);
          setNeedsSoundTap(true);
          await v.play();
        } catch {
          if (!cancelled) finish('error');
        }
      }
    };

    void playEdit();
    return () => {
      cancelled = true;
      window.clearTimeout(stallTimer);
    };
  }, [finish]);

  const handleToggleSound = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    gameAudio.unlock();
    const volumes = gameAudio.getVolumes();
    const targetVol = Math.max(0.35, Math.min(1, volumes.ryuk || 1));
    const nextMuted = !v.muted;
    v.muted = nextMuted;
    if (!nextMuted) {
      v.volume = targetVol;
      void v.play().catch(() => {});
    }
    setVideoMuted(nextMuted);
    setNeedsSoundTap(false);
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isVictory ? 'Team Kira Victory Edit' : 'Eliminated by Kira'}
      onClick={() => {
        if (needsSoundTap || videoMuted) handleToggleSound();
      }}
      className="absolute inset-0 z-[65] flex flex-col overflow-hidden bg-black select-none touch-manipulation"
    >
      <video
        ref={videoRef}
        src={KIRA_KILL_EDIT_SRC}
        playsInline
        preload="auto"
        disablePictureInPicture
        controlsList="nodownload noplaybackrate noremoteplayback"
        onLoadedData={() => setVideoLoading(false)}
        onCanPlay={() => setVideoLoading(false)}
        onWaiting={() => setVideoLoading(true)}
        onPlaying={() => setVideoLoading(false)}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          if (el.duration > 0) {
            setProgress(Math.min(1, el.currentTime / el.duration));
          }
        }}
        onEnded={() => finish('ended')}
        onError={() => finish('error')}
        className="absolute inset-0 h-full w-full bg-black object-cover"
      />

      {/* Subtle top/bottom vignette for readable controls */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/80 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/85 to-transparent"
      />

      {videoLoading && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-[#E0313E]/30 border-t-[#E0313E]" />
        </div>
      )}

      {/* Top badge + Skip */}
      <div className="relative z-10 flex items-center justify-between gap-2 px-4 pt-5">
        <div
          className={`flex items-center gap-1.5 rounded-full border bg-black/65 px-3 py-1.5 font-mono text-[10px] font-bold tracking-[0.16em] uppercase backdrop-blur-sm ${
            isVictory
              ? 'border-[#C9A25B]/75 text-[#F6DFAC] shadow-[0_0_20px_rgba(201,162,91,0.3)]'
              : 'border-[#E0313E]/55 text-[#FF9EA6]'
          }`}
        >
          {isVictory ? (
            <Crown className="h-3.5 w-3.5 text-[#F0CF89]" />
          ) : (
            <Skull className="h-3.5 w-3.5 text-[#E0313E]" />
          )}
          <span>{isVictory ? 'Team Kira Wins' : 'Eliminated by Kira'}</span>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            finish('skip');
          }}
          className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/25 bg-black/70 px-3.5 text-[11px] font-semibold tracking-[0.15em] uppercase text-[#F4F4F5] backdrop-blur-sm transition-colors hover:border-[#E0313E]/70 hover:bg-[#C81E2B]/30 touch-manipulation"
        >
          <span>{isVictory ? 'Skip' : 'Skip'}</span>
          <FastForward className="h-3.5 w-3.5 text-[#FF8C94]" />
        </button>
      </div>

      {/* Bottom sound button & crimson progress bar */}
      <div className="relative z-10 mt-auto flex flex-col gap-3 px-4 pb-6">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleToggleSound}
            aria-label={videoMuted ? 'Unmute edit audio' : 'Mute edit audio'}
            className={`flex min-h-[40px] items-center gap-2 rounded-full border px-3.5 text-[11px] font-semibold tracking-[0.14em] uppercase backdrop-blur-sm transition-colors touch-manipulation ${
              needsSoundTap
                ? 'animate-pulse border-[#E0313E]/85 bg-[#C81E2B]/35 text-white shadow-[0_0_20px_rgba(224,49,62,0.45)]'
                : 'border-white/20 bg-black/65 text-[#E4E4E7] hover:border-white/40 hover:text-white'
            }`}
          >
            {videoMuted ? (
              <VolumeX className="h-4 w-4 text-[#FF8C94]" />
            ) : (
              <Volume2 className="h-4 w-4 text-[#FF8C94]" />
            )}
            <span>{needsSoundTap ? 'Tap for Sound' : videoMuted ? 'Muted' : 'Sound On'}</span>
          </button>

          {isVictory && (
            <span className="font-mono text-[10px] tracking-[0.14em] uppercase text-white/75 drop-shadow">
              Lobby after clip
            </span>
          )}
        </div>

        <div className="h-[2px] w-full overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full origin-left bg-gradient-to-r from-[#7F1D1D] via-[#E0313E] to-[#F4F4F5] transition-[transform] duration-150 ease-linear"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
      </div>
    </div>
  );
}
