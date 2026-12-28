import { useState } from 'react';
import {
  Bell,
  FastForward,
  Headphones,
  Mic,
  MicOff,
  PhoneOff,
  Skull,
  Sparkles,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type { AudioVolumes } from '../lib/audio.ts';
import {
  getGraphicsMode,
  getSkipIntroOnLaunch,
  setGraphicsMode,
  setSkipIntroOnLaunch,
  type GraphicsQualityMode,
} from '../lib/graphicsPrefs.ts';
import { playRyukVoiceTest } from '../lib/ryukVoice.ts';

interface AudioSettingsPanelProps {
  muted: boolean;
  onToggleMute: () => void;
  volumes: AudioVolumes;
  onChangeVolumes: (partial: Partial<AudioVolumes>) => void;
  onTestSound?: () => void;
  micJoined?: boolean;
  micMuted?: boolean;
  speakerEnabled?: boolean;
  connecting?: boolean;
  canUseMic?: boolean;
  peerCount?: number;
  onToggleMicJoin?: () => void;
  onToggleSpeaker?: () => void;
  onLeaveVoice?: () => void;
}

function pct(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

export function AudioSettingsPanel({
  muted,
  onToggleMute,
  volumes,
  onChangeVolumes,
  onTestSound,
  micJoined,
  micMuted,
  speakerEnabled,
  connecting,
  canUseMic = true,
  peerCount = 0,
  onToggleMicJoin,
  onToggleSpeaker,
  onLeaveVoice,
}: AudioSettingsPanelProps) {
  const showVoiceControls = Boolean(onToggleMicJoin && onToggleSpeaker);
  const [graphicsMode, setLocalGraphicsMode] = useState<GraphicsQualityMode>(() => getGraphicsMode());
  const [skipIntro, setLocalSkipIntro] = useState<boolean>(() => getSkipIntroOnLaunch());

  const handleGraphicsChange = (mode: GraphicsQualityMode) => {
    setLocalGraphicsMode(mode);
    setGraphicsMode(mode);
  };

  const handleToggleSkipIntro = () => {
    const next = !skipIntro;
    setLocalSkipIntro(next);
    setSkipIntroOnLaunch(next);
  };

  return (
    <div className="space-y-4">
      {/* Master Mute Toggle */}
      <div className="flex items-center justify-between border-b border-white/10 pb-3">
        <div>
          <div className="text-sm font-medium text-[#F4F4F5]">Master Audio</div>
          <div className="text-xs text-[#8A909E]">
            Controls SFX chimes, Ryuk voice, and speaker output
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleMute}
          className="inline-flex h-10 items-center gap-2 rounded-md border border-white/14 bg-black/50 px-3.5 text-xs font-medium text-white hover:border-white/30"
        >
          {muted ? (
            <VolumeX className="h-4 w-4 text-[#E0313E]" />
          ) : (
            <Volume2 className="h-4 w-4 text-[#7BA7D7]" />
          )}
          {muted ? 'Muted' : 'On'}
        </button>
      </div>

      {/* Live Voice Chat Controls (shown in Lobby & In-Game) */}
      {showVoiceControls && (
        <div className="space-y-2.5 rounded-md border border-white/10 bg-black/35 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold tracking-[0.12em] uppercase text-[#CBD0DA]">
              Voice Chat
            </span>
            <span className="font-mono text-[10px] text-[#9499A6]">
              {peerCount > 0 ? `${peerCount} live` : 'No one connected'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!canUseMic || connecting}
              onClick={onToggleMicJoin}
              className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-md border px-3 text-xs font-semibold transition-colors disabled:opacity-40 ${
                micJoined && !micMuted
                  ? 'border-emerald-400/70 bg-emerald-950/60 text-emerald-200'
                  : micJoined && micMuted
                    ? 'border-[#E0313E]/65 bg-[#2A0D12] text-[#FFB3B9]'
                    : 'border-white/14 bg-black/55 text-[#E4E4E7] hover:border-white/30'
              }`}
            >
              {micJoined && !micMuted ? (
                <Mic className="h-4 w-4" />
              ) : (
                <MicOff className="h-4 w-4" />
              )}
              {connecting
                ? 'Joining...'
                : !micJoined
                  ? 'Join Mic'
                  : micMuted
                    ? 'Mic Muted'
                    : 'Mic Live'}
            </button>
            <button
              type="button"
              onClick={onToggleSpeaker}
              className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-md border px-3 text-xs font-semibold transition-colors ${
                speakerEnabled && !muted
                  ? 'border-[#7BA7D7]/70 bg-[#102033] text-[#CBE0F7]'
                  : 'border-[#E0313E]/55 bg-[#250C10] text-[#FFB3B9]'
              }`}
            >
              {speakerEnabled && !muted ? (
                <Headphones className="h-4 w-4" />
              ) : (
                <VolumeX className="h-4 w-4" />
              )}
              {speakerEnabled && !muted ? 'Speaker On' : 'Speaker Off'}
            </button>
          </div>
          {micJoined && onLeaveVoice && (
            <button
              type="button"
              onClick={onLeaveVoice}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-white/12 bg-black/50 text-xs text-[#9499A6] hover:border-[#E0313E]/55 hover:text-[#FFB3B9]"
            >
              <PhoneOff className="h-3.5 w-3.5" />
              Disconnect Microphone
            </button>
          )}
        </div>
      )}

      {/* Volume Adjustment Sliders */}
      <div className="space-y-3.5">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#E4E4E7]">
              <Bell className="h-3.5 w-3.5 text-[#C9A25B]" />
              SFX &amp; Message Chimes
            </span>
            <span className="font-mono tabular-nums text-[#CBD0DA]">{pct(volumes.sfx)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            aria-label="SFX and message notification volume"
            value={Math.round(volumes.sfx * 100)}
            onChange={(e) => onChangeVolumes({ sfx: Number(e.target.value) / 100 })}
            className="h-2 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-[#E0313E]"
          />
        </div>

        <div className="flex items-center justify-between rounded-md border border-[#E0313E]/35 bg-[#20090D]/70 px-3 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#FFE4E6]">
            <Skull className="h-3.5 w-3.5 text-[#E0313E]" />
            Ryuk Announcer Voice
          </span>
          <span className="font-mono text-[10px] font-bold tracking-wider uppercase text-[#FF8C94]">
            Always On
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#E4E4E7]">
              <Headphones className="h-3.5 w-3.5 text-[#7BA7D7]" />
              Voice Chat Speaker
            </span>
            <span className="font-mono tabular-nums text-[#CBD0DA]">{pct(volumes.voice)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            aria-label="Voice chat speaker volume"
            value={Math.round(volumes.voice * 100)}
            onChange={(e) => onChangeVolumes({ voice: Number(e.target.value) / 100 })}
            className="h-2 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-[#7BA7D7]"
          />
        </div>
      </div>

      {/* Graphics Quality & Intro Preferences */}
      <div className="space-y-2.5 rounded-md border border-white/10 bg-black/35 p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold tracking-[0.12em] uppercase text-[#CBD0DA]">
            Visuals &amp; Launch
          </span>
          <span className="font-mono text-[10px] text-[#F0CF89]">
            {graphicsMode === 'ultra' ? '120Hz+ VFX' : 'Battery Safe'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5 rounded border border-white/12 bg-black/50 p-1">
          <button
            type="button"
            onClick={() => handleGraphicsChange('ultra')}
            className={`inline-flex h-9 items-center justify-center gap-1.5 rounded text-xs font-bold transition ${
              graphicsMode === 'ultra'
                ? 'dn-btn-crimson text-white'
                : 'text-[#9499A6] hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ultra VFX
          </button>
          <button
            type="button"
            onClick={() => handleGraphicsChange('smooth')}
            className={`inline-flex h-9 items-center justify-center gap-1.5 rounded text-xs font-bold transition ${
              graphicsMode === 'smooth'
                ? 'dn-btn-forensic text-white'
                : 'text-[#9499A6] hover:text-white'
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            Smooth 60
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E4E4E7]">
              <FastForward className="h-3.5 w-3.5 text-[#C9A25B]" />
              Skip Intro on Launch
            </div>
            <div className="text-[10.5px] text-[#8A909E]">
              Jump straight to the menu (Replay remains available)
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleSkipIntro}
            aria-pressed={skipIntro}
            className={`h-8 shrink-0 rounded border px-3 text-[10px] font-bold uppercase tracking-wider transition ${
              skipIntro
                ? 'border-[#C9A25B]/75 bg-[#2A1F0C] text-[#F6DFAC]'
                : 'border-white/14 bg-black/55 text-[#9499A6] hover:text-white'
            }`}
          >
            {skipIntro ? 'On' : 'Off'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => playRyukVoiceTest()}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-[#E0313E]/55 bg-[linear-gradient(90deg,#25080D,#160609)] text-xs font-semibold text-[#FFD2D6] transition hover:border-[#E0313E] hover:text-white"
        >
          <Skull className="h-3.5 w-3.5 text-[#E0313E]" />
          Test Ryuk Voice
        </button>

        {onTestSound && (
          <button
            type="button"
            disabled={muted || volumes.sfx <= 0.01}
            onClick={onTestSound}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-white/15 bg-black/50 text-xs font-semibold text-[#E4E4E7] transition hover:border-[#7BA7D7]/60 hover:text-white disabled:opacity-40"
          >
            <Volume2 className="h-3.5 w-3.5 text-[#7BA7D7]" />
            Test Chime SFX
          </button>
        )}
      </div>
    </div>
  );
}
