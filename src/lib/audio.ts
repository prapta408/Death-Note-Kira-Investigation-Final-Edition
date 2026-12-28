// Procedural Web Audio API synthesizer for Kira Investigation.
// Unlocks cleanly on first user gesture (e.g. "Tap To Begin").

export interface AudioVolumes {
  sfx: number;
  ryuk: number;
  voice: number;
}

const VOLUME_STORAGE_KEY = 'kira_inv_audio_volumes';

function clampVolume(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

function readStoredVolumes(): AudioVolumes {
  try {
    const raw = window.localStorage.getItem(VOLUME_STORAGE_KEY);
    if (!raw) return { sfx: 0.9, ryuk: 1.0, voice: 1.0 };
    const parsed = JSON.parse(raw) as Partial<AudioVolumes>;
    return {
      sfx: clampVolume(parsed.sfx, 0.9),
      ryuk: clampVolume(parsed.ryuk, 1.0),
      voice: clampVolume(parsed.voice, 1.0),
    };
  } catch {
    return { sfx: 0.9, ryuk: 1.0, voice: 1.0 };
  }
}

class GameAudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private volumes: AudioVolumes =
    typeof window !== 'undefined' ? readStoredVolumes() : { sfx: 0.9, ryuk: 1.0, voice: 1.0 };
  private bgmPlaying = false;
  private bgmWanted = false;
  private bgmDucked = false;
  private bgmTimer: number | null = null;
  private bgmStep = 0;
  private bgmMaster: GainNode | null = null;
  private unlockInstalled = false;
  private lastMsgPingAt = 0;
  private lastClickAt = 0;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private getActiveContext(): AudioContext | null {
    if (this.muted) return null;
    return this.ensureContext();
  }

  /**
   * Ensures AudioContext is resumed before scheduling WebSocket-driven alerts
   * so sounds never fail silently on mobile browsers or after switching tabs.
   */
  private runWithAudio(fn: (ctx: AudioContext) => void): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'running') {
      fn(ctx);
      return;
    }
    ctx
      .resume()
      .then(() => {
        if (!this.muted && ctx.state === 'running') {
          fn(ctx);
        }
      })
      .catch(() => {
        // Browser blocked playback before any user gesture
      });
  }

  public installUnlockListeners(): void {
    if (typeof window === 'undefined' || this.unlockInstalled) return;
    this.unlockInstalled = true;
    const unlockAndTap = (ev: Event) => {
      const ctx = this.ensureContext();
      if (ctx) {
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        // Play a silent 1-sample buffer to fully unlock iOS Safari audio output
        try {
          const buf = ctx.createBuffer(1, 1, 22050);
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(ctx.destination);
          src.start(0);
        } catch {
          // ignore unlock errors
        }
        if (this.bgmWanted && !this.bgmPlaying && !this.muted && ctx.state === 'running') {
          this.beginBgmLoop(ctx);
        }
      }

      // Crisp UI touch feedback whenever player taps any enabled interactive control
      if (ev.type === 'pointerdown' && !this.muted) {
        const target = ev.target as HTMLElement | null;
        const interactive = target?.closest?.(
          'button, a, select, summary, [role="button"], [role="tab"], input[type="checkbox"], input[type="radio"]',
        ) as (HTMLElement & { disabled?: boolean }) | null;
        if (interactive && !interactive.disabled && interactive.getAttribute('aria-disabled') !== 'true') {
          this.playClick();
        }
      }
    };
    window.addEventListener('pointerdown', unlockAndTap, { passive: true, capture: true });
    window.addEventListener('touchstart', unlockAndTap, { passive: true, capture: true });
    window.addEventListener('keydown', unlockAndTap, { passive: true, capture: true });
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.stopBgmScheduler();
      if (this.bgmMaster && this.ctx) {
        this.bgmMaster.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.08);
      }
    } else if (this.bgmWanted) {
      this.startMenuMusic();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolumes(): AudioVolumes {
    return { ...this.volumes };
  }

  public setVolumes(partial: Partial<AudioVolumes>): AudioVolumes {
    this.volumes = {
      sfx: partial.sfx !== undefined ? clampVolume(partial.sfx, this.volumes.sfx) : this.volumes.sfx,
      ryuk: partial.ryuk !== undefined ? clampVolume(partial.ryuk, this.volumes.ryuk) : this.volumes.ryuk,
      voice: partial.voice !== undefined ? clampVolume(partial.voice, this.volumes.voice) : this.volumes.voice,
    };
    try {
      window.localStorage.setItem(VOLUME_STORAGE_KEY, JSON.stringify(this.volumes));
    } catch {
      // ignore storage errors
    }
    this.updateBgmGain();
    return { ...this.volumes };
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && this.bgmWanted && !this.bgmPlaying && !this.muted) {
      this.beginBgmLoop(ctx);
    }
  }

  private getTargetBgmGain(): number {
    if (this.muted) return 0.0001;
    const base = 0.34 * Math.max(0.15, this.volumes.sfx);
    return this.bgmDucked ? base * 0.24 : base;
  }

  private updateBgmGain(): void {
    if (!this.bgmMaster || !this.ctx || !this.bgmWanted) return;
    this.bgmMaster.gain.setTargetAtTime(this.getTargetBgmGain(), this.ctx.currentTime, 0.14);
  }

  /** Smoothly lowers pre-game detective BGM while Ryuk speaks so his voice stays front-and-center. */
  public duckMenuMusic(ducked: boolean): void {
    this.bgmDucked = ducked;
    this.updateBgmGain();
  }

  /**
   * Starts the brooding minimalist detective ostinato inspired by L's Theme / Ideology
   * across Splash, Main Menu, and Lobby until the match actually begins.
   */
  public startMenuMusic(): void {
    this.bgmWanted = true;
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'running') {
      this.beginBgmLoop(ctx);
      return;
    }
    ctx
      .resume()
      .then(() => {
        if (this.bgmWanted && !this.muted && ctx.state === 'running') {
          this.beginBgmLoop(ctx);
        }
      })
      .catch(() => {
        // Will start automatically on the user's first tap/click via unlock listener
      });
  }

  private beginBgmLoop(ctx: AudioContext): void {
    if (this.bgmPlaying) {
      this.updateBgmGain();
      return;
    }
    if (!this.bgmMaster) {
      this.bgmMaster = ctx.createGain();
      this.bgmMaster.gain.setValueAtTime(0.0001, ctx.currentTime);
      this.bgmMaster.connect(ctx.destination);
    }
    this.bgmMaster.gain.cancelScheduledValues(ctx.currentTime);
    this.bgmMaster.gain.setTargetAtTime(this.getTargetBgmGain(), ctx.currentTime, 0.35);

    this.bgmPlaying = true;
    this.bgmStep = 0;

    // Iconic detective minimalist main ostinato in E minor (staccato piano + brooding bass + tick)
    const melodyHz: Array<number | null> = [
      329.63, 493.88, 392.0, 440.0, 329.63, 493.88, 369.99, 329.63, // E4 B4 G4 A4 E4 B4 F#4 E4
      329.63, 523.25, 493.88, 440.0, 392.0, 369.99, 392.0, 440.0, // E4 C5 B4 A4 G4 F#4 G4 A4
      293.66, 440.0, 349.23, 392.0, 293.66, 440.0, 329.63, 293.66, // D4 A4 F4 G4 D4 A4 E4 D4
      293.66, 493.88, 440.0, 392.0, 369.99, 329.63, 293.66, 246.94, // D4 B4 A4 G4 F#4 E4 D4 B3
    ];
    const bassHz: Array<number | null> = [
      82.41, null, null, null, 82.41, null, 98.0, null,
      82.41, null, null, null, 110.0, null, 98.0, null,
      73.42, null, null, null, 73.42, null, 87.31, null,
      73.42, null, 98.0, null, 61.74, null, 73.42, null,
    ];
    const upperAccentHz: Array<number | null> = [
      659.25, null, null, null, null, null, 587.33, null,
      null, 783.99, null, null, 659.25, null, null, null,
      587.33, null, null, null, null, null, 523.25, null,
      null, 739.99, null, null, 659.25, null, 493.88, null,
    ];

    const stepMs = 195; // crisp driving ~154 BPM eighth-note detective pulse
    const playStep = () => {
      if (!this.bgmPlaying || !this.bgmWanted || !this.bgmMaster || this.muted) return;
      const now = ctx.currentTime;
      const idx = this.bgmStep % melodyHz.length;
      this.bgmStep += 1;

      const master = this.bgmMaster;

      // Crisp staccato detective electric piano lead
      const leadFreq = melodyHz[idx];
      if (leadFreq) {
        const osc = ctx.createOscillator();
        const over = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(leadFreq, now);
        over.type = 'square';
        over.frequency.setValueAtTime(leadFreq * 2, now);
        const overG = ctx.createGain();
        overG.gain.setValueAtTime(0.11, now);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(2400, now);
        filter.frequency.exponentialRampToValueAtTime(680, now + 0.16);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(idx % 4 === 0 ? 0.24 : 0.16, now + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.175);
        osc.connect(filter);
        over.connect(overG);
        overG.connect(filter);
        filter.connect(g);
        g.connect(master);
        osc.start(now);
        over.start(now);
        osc.stop(now + 0.19);
        over.stop(now + 0.19);
      }

      // Tension high chime accent
      const accent = upperAccentHz[idx];
      if (accent) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(accent, now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.09, now + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
        osc.connect(g);
        g.connect(master);
        osc.start(now);
        osc.stop(now + 0.45);
      }

      // Brooding pulsing detective bass guitar line
      const bassFreq = bassHz[idx];
      if (bassFreq) {
        const bass = ctx.createOscillator();
        const bFilter = ctx.createBiquadFilter();
        const bg = ctx.createGain();
        bass.type = 'sawtooth';
        bass.frequency.setValueAtTime(bassFreq, now);
        bFilter.type = 'lowpass';
        bFilter.frequency.setValueAtTime(420, now);
        bFilter.frequency.exponentialRampToValueAtTime(140, now + 0.34);
        bg.gain.setValueAtTime(0.0001, now);
        bg.gain.linearRampToValueAtTime(0.32, now + 0.012);
        bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
        bass.connect(bFilter);
        bFilter.connect(bg);
        bg.connect(master);
        bass.start(now);
        bass.stop(now + 0.4);
      }

      // Subtle atmospheric dark string pad chord on each 8-step bar
      if (idx % 16 === 0) {
        const root = idx === 0 ? 164.81 : 146.83; // E3 / D3
        [root, root * 1.1892, root * 1.4983].forEach((f) => {
          const pad = ctx.createOscillator();
          const pf = ctx.createBiquadFilter();
          const pg = ctx.createGain();
          pad.type = 'sawtooth';
          pad.frequency.setValueAtTime(f, now);
          pf.type = 'lowpass';
          pf.frequency.setValueAtTime(520, now);
          pg.gain.setValueAtTime(0.0001, now);
          pg.gain.linearRampToValueAtTime(0.042, now + 0.45);
          pg.gain.exponentialRampToValueAtTime(0.0001, now + 3.0);
          pad.connect(pf);
          pf.connect(pg);
          pg.connect(master);
          pad.start(now);
          pad.stop(now + 3.1);
        });
      }

      // Crisp quiet clockwork pulse tick every beat
      if (idx % 2 === 0) {
        const tick = ctx.createOscillator();
        const tg = ctx.createGain();
        tick.type = 'triangle';
        tick.frequency.setValueAtTime(idx % 4 === 0 ? 1900 : 1400, now);
        tg.gain.setValueAtTime(0.024, now);
        tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);
        tick.connect(tg);
        tg.connect(master);
        tick.start(now);
        tick.stop(now + 0.026);
      }
    };

    playStep();
    this.bgmTimer = window.setInterval(playStep, stepMs);
  }

  private stopBgmScheduler(): void {
    this.bgmPlaying = false;
    if (this.bgmTimer !== null) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  public stopMenuMusic(): void {
    this.bgmWanted = false;
    this.bgmDucked = false;
    this.stopBgmScheduler();
    if (this.bgmMaster && this.ctx) {
      this.bgmMaster.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.25);
    }
  }

  /** Dramatic low cinematic impact when entering the game menu from the splash intro */
  public playIntroImpact(): void {
    const ctx = this.getActiveContext();
    if (!ctx) return;
    const vol = this.volumes.sfx;
    if (vol <= 0.001) return;
    const now = ctx.currentTime;

    // Deep sub-bass drop
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(115, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.65);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(380, now);
    filter.frequency.exponentialRampToValueAtTime(90, now + 0.65);

    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.24 * vol, now + 0.03);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);

    sub.connect(filter);
    filter.connect(subGain);
    subGain.connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.75);

    // Metallic blade chime overtone
    const chime = ctx.createOscillator();
    const chimeGain = ctx.createGain();
    chime.type = 'triangle';
    chime.frequency.setValueAtTime(523.25, now);
    chime.frequency.exponentialRampToValueAtTime(493.88, now + 0.55);
    chimeGain.gain.setValueAtTime(0.0001, now);
    chimeGain.gain.linearRampToValueAtTime(0.06 * vol, now + 0.02);
    chimeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);
    chime.connect(chimeGain);
    chimeGain.connect(ctx.destination);
    chime.start(now);
    chime.stop(now + 0.6);
  }

  /** Crisp tactile UI touch pop/click sound (debounced so rapid global + handler calls play once) */
  public playClick(): void {
    const nowMs = Date.now();
    if (nowMs - this.lastClickAt < 45) return;
    this.lastClickAt = nowMs;

    const ctx = this.getActiveContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const vol = this.volumes.sfx;
    if (vol <= 0.001) return;

    // Bright glass tap body
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.048);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16 * vol, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.058);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.064);

    // Subtle crisp high-end click transient
    const snap = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snap.type = 'sine';
    snap.frequency.setValueAtTime(2400, now);
    snap.frequency.exponentialRampToValueAtTime(1100, now + 0.02);
    snapGain.gain.setValueAtTime(0.09 * vol, now);
    snapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.024);
    snap.connect(snapGain);
    snapGain.connect(ctx.destination);
    snap.start(now);
    snap.stop(now + 0.028);
  }

  /** Heavy ink-scratch + heartbeat pulse when Death Note name is locked */
  public playDeathNoteLock(): void {
    const ctx = this.getActiveContext();
    if (!ctx) return;
    const vol = this.volumes.sfx;
    if (vol <= 0.001) return;
    const now = ctx.currentTime;

    [0, 0.22].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(i === 0 ? 78 : 66, now + offset);
      osc.frequency.exponentialRampToValueAtTime(34, now + offset + 0.2);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime((i === 0 ? 0.28 : 0.2) * vol, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.26);
    });
  }

  /** Eerie brass/bell sting for Ryuk announcements and secret trap alerts */
  public playAlert(tone: 'crimson' | 'forensic' | 'brass' | 'neutral'): void {
    const vol = this.volumes.sfx;
    if (vol <= 0.001) return;
    this.runWithAudio((ctx) => {
      const now = ctx.currentTime;
      const freqs =
        tone === 'crimson'
          ? [196, 185]
          : tone === 'brass'
            ? [330, 440]
            : tone === 'forensic'
              ? [440, 587.33]
              : [392];

      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = tone === 'crimson' ? 'sawtooth' : 'triangle';
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(tone === 'crimson' ? 780 : 2100, now);
        osc.frequency.setValueAtTime(freq, now + idx * 0.09);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.09);
        gain.gain.linearRampToValueAtTime(0.11 * vol, now + idx * 0.09 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.45);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.48);
      });
    });
  }

  /** Subtle tick for final seconds of countdown */
  public playTick(): void {
    const ctx = this.getActiveContext();
    if (!ctx) return;
    const vol = this.volumes.sfx;
    if (vol <= 0.001) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(920, now);
    gain.gain.setValueAtTime(0.022 * vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  /** Dramatic cinematic sweep + gong/bell when switching between Day Discussion and Night Kira Judgment */
  public playPhaseTransition(mood: 'day' | 'night' | 'resolution'): void {
    const vol = this.volumes.sfx;
    if (vol <= 0.001) return;
    this.runWithAudio((ctx) => {
      const now = ctx.currentTime;

      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      sub.type = mood === 'night' ? 'sawtooth' : 'triangle';
      sub.frequency.setValueAtTime(mood === 'night' ? 98 : mood === 'resolution' ? 110 : 146.83, now);
      sub.frequency.exponentialRampToValueAtTime(
        mood === 'night' ? 38 : mood === 'resolution' ? 52 : 73.42,
        now + 1.05,
      );
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(mood === 'night' ? 540 : 880, now);
      filter.frequency.exponentialRampToValueAtTime(110, now + 1.1);
      subGain.gain.setValueAtTime(0.0001, now);
      subGain.gain.linearRampToValueAtTime(0.2 * vol, now + 0.05);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.18);
      sub.connect(filter);
      filter.connect(subGain);
      subGain.connect(ctx.destination);
      sub.start(now);
      sub.stop(now + 1.24);

      const chord =
        mood === 'night'
          ? [146.83, 207.65, 293.66] // ominous D tritone eclipse
          : mood === 'resolution'
            ? [220.0, 261.63, 329.63] // antique brass minor verdict
            : [293.66, 440.0, 587.33]; // crisp forensic dawn fifth

      chord.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = mood === 'night' ? 'triangle' : 'sine';
        const offset = idx * 0.055;
        osc.frequency.setValueAtTime(freq, now + offset);
        g.gain.setValueAtTime(0.0001, now + offset);
        g.gain.linearRampToValueAtTime((0.08 - idx * 0.015) * vol, now + offset + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.95);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 1.0);
      });
    });
  }

  /** Tight heartbeat/clockwork beat for the dramatic 3-2-1 phase transition countdown */
  public playCountdownSlam(step: number, mood: 'day' | 'night' | 'resolution'): void {
    const vol = this.volumes.sfx;
    if (vol <= 0.001) return;
    this.runWithAudio((ctx) => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = step === 1 ? 'triangle' : 'sine';
      const base = mood === 'night' ? (step === 1 ? 196 : 110) : step === 1 ? 587.33 : 392;
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(base * (step === 1 ? 0.55 : 0.72), now + 0.22);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime((step === 1 ? 0.16 : 0.11) * vol, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.29);
    });
  }

  /**
   * High-volume, crystal-clear message notification sound + strong phone vibration.
   * Uses a DynamicsCompressor limiter so chimes cut cleanly through phone speakers
   * without clipping or distorting.
   */
  public playMessagePing(isDm = false, subtle = false): void {
    const nowMs = Date.now();
    if (nowMs - this.lastMsgPingAt < 100) return;
    this.lastMsgPingAt = nowMs;

    if (!this.muted && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(isDm ? [120, 45, 120] : subtle ? [40] : [85, 35, 60]);
      } catch {
        // ignore vibration unsupported errors
      }
    }

    const vol = this.volumes.sfx;
    if (vol <= 0.001) return;

    this.runWithAudio((ctx) => {
      const now = ctx.currentTime;
      const scale = (subtle ? 0.65 : 1) * vol;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.setValueAtTime(-6, now);
      limiter.knee.setValueAtTime(8, now);
      limiter.ratio.setValueAtTime(8, now);
      limiter.attack.setValueAtTime(0.002, now);
      limiter.release.setValueAtTime(0.08, now);
      limiter.connect(ctx.destination);

      // High, bright triple-note chime for Private DMs; loud crisp double-bell for Public/Lobby chat
      const notes = isDm
        ? [
            { freq: 1046.5, offset: 0, dur: 0.18, peak: 0.62 * scale },      // C6
            { freq: 1318.51, offset: 0.085, dur: 0.2, peak: 0.68 * scale },  // E6
            { freq: 1760.0, offset: 0.175, dur: 0.36, peak: 0.74 * scale },  // A6
          ]
        : [
            { freq: 1174.66, offset: 0, dur: 0.19, peak: 0.58 * scale },     // D6
            { freq: 1567.98, offset: 0.095, dur: 0.32, peak: 0.66 * scale }, // G6
          ];

      notes.forEach(({ freq, offset, dur, peak }) => {
        const osc = ctx.createOscillator();
        const harmonic = ctx.createOscillator();
        const shimmer = ctx.createOscillator();
        const masterGain = ctx.createGain();
        const harmonicGain = ctx.createGain();
        const shimmerGain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + offset);

        harmonic.type = 'triangle';
        harmonic.frequency.setValueAtTime(freq * 2, now + offset);
        harmonicGain.gain.setValueAtTime(0.32, now + offset);

        shimmer.type = 'sine';
        shimmer.frequency.setValueAtTime(freq * 3, now + offset);
        shimmerGain.gain.setValueAtTime(0.14, now + offset);

        masterGain.gain.setValueAtTime(0.0001, now + offset);
        masterGain.gain.linearRampToValueAtTime(peak, now + offset + 0.006);
        masterGain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);

        osc.connect(masterGain);
        harmonic.connect(harmonicGain);
        harmonicGain.connect(masterGain);
        shimmer.connect(shimmerGain);
        shimmerGain.connect(masterGain);
        masterGain.connect(limiter);

        osc.start(now + offset);
        harmonic.start(now + offset);
        shimmer.start(now + offset);
        osc.stop(now + offset + dur + 0.03);
        harmonic.stop(now + offset + dur + 0.03);
        shimmer.stop(now + offset + dur + 0.03);
      });
    });
  }

  /**
   * Executes mandatory Ryuk audio cues bypassing mute and SFX slider so Ryuk is ALWAYS heard.
   */
  private runMandatoryAudio(fn: (ctx: AudioContext) => void): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'running') {
      fn(ctx);
      return;
    }
    ctx
      .resume()
      .then(() => {
        if (ctx.state === 'running') fn(ctx);
      })
      .catch(() => {
        // Autoplay blocked until first user gesture
      });
  }

  /**
   * Dangerous, ominous Shinigami entrance sting played when the game launches (before Tap To Begin).
   * Always plays at full power regardless of mute settings.
   */
  public playRyukWelcomeSting(): void {
    this.runMandatoryAudio((ctx) => {
      const now = ctx.currentTime;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.setValueAtTime(-5, now);
      limiter.ratio.setValueAtTime(6, now);
      limiter.connect(ctx.destination);

      // Deep menacing sub-bass swell
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      const subFilter = ctx.createBiquadFilter();
      sub.type = 'sawtooth';
      sub.frequency.setValueAtTime(73.42, now); // D2
      sub.frequency.exponentialRampToValueAtTime(36.71, now + 2.4); // D1
      subFilter.type = 'lowpass';
      subFilter.frequency.setValueAtTime(280, now);
      subFilter.frequency.exponentialRampToValueAtTime(95, now + 2.4);
      subGain.gain.setValueAtTime(0.0001, now);
      subGain.gain.linearRampToValueAtTime(0.32, now + 0.25);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.7);
      sub.connect(subFilter);
      subFilter.connect(subGain);
      subGain.connect(limiter);
      sub.start(now);
      sub.stop(now + 2.8);

      // Eerie gothic tritone bell chime (D - Ab)
      [
        { freq: 146.83, start: 0.05, dur: 2.2, peak: 0.2 },
        { freq: 207.65, start: 0.12, dur: 2.1, peak: 0.16 },
        { freq: 440.0, start: 0.35, dur: 1.5, peak: 0.08 },
      ].forEach(({ freq, start, dur, peak }) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + start);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.96, now + start + dur);
        g.gain.setValueAtTime(0.0001, now + start);
        g.gain.linearRampToValueAtTime(peak, now + start + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
        osc.connect(g);
        g.connect(limiter);
        osc.start(now + start);
        osc.stop(now + start + dur + 0.05);
      });
    });
  }

  /**
   * Unmutable ominous Shinigami chime whenever Ryuk delivers an elimination decree.
   * Uses the exact same dark D2->D1 sub-bass swell and gothic tritone bell chime as Tap To Begin.
   */
  public playRyukPresenceSting(): void {
    this.playRyukWelcomeSting();
  }

  /**
   * 10-second L Lawliet "Montagem" / Phonk montage soundtrack for Team L Victory Edit.
   * Layered distorted 808 sub-kicks, TR-808 metallic cowbell riff, claps, 16th-note hat rolls,
   * detective piano stabs, and sub riser — 100% Web Audio API with zero network downloads.
   */
  public startLVictoryEditScore(initialMuted = false): {
    stop: () => void;
    setMuted: (muted: boolean) => void;
    isRunning: () => boolean;
  } {
    let stopped = false;
    let localMuted = initialMuted;
    const timers: number[] = [];
    const nodes: Array<{ stop?: (t?: number) => void; disconnect?: () => void }> = [];

    const ctx = this.ensureContext();
    if (!ctx) {
      return { stop: () => {}, setMuted: () => {}, isRunning: () => false };
    }

    const master = ctx.createGain();
    const vol = Math.max(0.45, Math.min(1, this.volumes.ryuk || 1));
    master.gain.setValueAtTime(localMuted ? 0.0001 : vol * 0.94, ctx.currentTime);
    master.connect(ctx.destination);

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.setValueAtTime(-5, ctx.currentTime);
    limiter.knee.setValueAtTime(6, ctx.currentTime);
    limiter.ratio.setValueAtTime(10, ctx.currentTime);
    limiter.attack.setValueAtTime(0.003, ctx.currentTime);
    limiter.release.setValueAtTime(0.11, ctx.currentTime);
    limiter.connect(master);

    // Pre-build a soft-clipping distortion curve for authentic phonk 808 crunch
    const makeDistCurve = (amount: number) => {
      const n = 256;
      const curve = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
      }
      return curve;
    };
    const bassClipCurve = makeDistCurve(26);

    // Reusable noise buffer for hats/claps/risers
    const noiseLen = Math.max(1024, Math.floor(ctx.sampleRate * 0.5));
    const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) nd[i] = Math.random() * 2 - 1;

    const schedulePianoNote = (freq: number, t: number, dur: number, peak = 0.24) => {
      const osc = ctx.createOscillator();
      const harm = ctx.createOscillator();
      const g = ctx.createGain();
      const f = ctx.createBiquadFilter();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      harm.type = 'sawtooth';
      harm.frequency.setValueAtTime(freq * 2, t);
      f.type = 'lowpass';
      f.frequency.setValueAtTime(2600, t);
      f.frequency.exponentialRampToValueAtTime(620, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(f);
      harm.connect(f);
      f.connect(g);
      g.connect(limiter);
      osc.start(t);
      harm.start(t);
      osc.stop(t + dur + 0.04);
      harm.stop(t + dur + 0.04);
      nodes.push(osc, harm);
    };

    // Classic Memphis / Drift Phonk metallic TR-808 Cowbell (dual detuned square waves)
    const scheduleCowbell = (freq: number, t: number, dur = 0.19, peak = 0.32) => {
      const o1 = ctx.createOscillator();
      const o2 = ctx.createOscillator();
      o1.type = 'square';
      o2.type = 'square';
      o1.frequency.setValueAtTime(freq, t);
      o2.frequency.setValueAtTime(freq * 1.498, t); // metallic 5th-ish ratio
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq * 1.35, t);
      bp.Q.setValueAtTime(2.6, t);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(420, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.004);
      g.gain.exponentialRampToValueAtTime(peak * 0.42, t + 0.045);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o1.connect(bp);
      o2.connect(bp);
      bp.connect(hp);
      hp.connect(g);
      g.connect(limiter);
      o1.start(t);
      o2.start(t);
      o1.stop(t + dur + 0.03);
      o2.stop(t + dur + 0.03);
      nodes.push(o1, o2);
    };

    // Distorted punchy Phonk 808 kick + sub glide
    const schedule808Kick = (freq: number, t: number, dur: number, peak = 0.85, slideTo?: number) => {
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(Math.max(155, freq * 3.1), t);
      sub.frequency.exponentialRampToValueAtTime(freq, t + 0.042);
      if (slideTo) {
        sub.frequency.exponentialRampToValueAtTime(slideTo, t + Math.min(dur, 0.28));
      } else {
        sub.frequency.exponentialRampToValueAtTime(Math.max(36, freq * 0.68), t + Math.min(0.36, dur));
      }

      const body = ctx.createOscillator();
      body.type = 'triangle';
      body.frequency.setValueAtTime(freq * 1.5, t);
      body.frequency.exponentialRampToValueAtTime(freq, t + 0.06);

      const shaper = ctx.createWaveShaper();
      shaper.curve = bassClipCurve;
      shaper.oversample = '2x';

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(520, t);
      lp.frequency.exponentialRampToValueAtTime(145, t + dur);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.006);
      g.gain.exponentialRampToValueAtTime(peak * 0.55, t + Math.min(0.11, dur * 0.4));
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      sub.connect(shaper);
      body.connect(shaper);
      shaper.connect(lp);
      lp.connect(g);
      g.connect(limiter);

      sub.start(t);
      body.start(t);
      sub.stop(t + dur + 0.05);
      body.stop(t + dur + 0.05);
      nodes.push(sub, body);
    };

    // Tight layered Montagem Clap / Snare
    const scheduleClap = (t: number, peak = 0.34) => {
      const hits = [0, 0.011, 0.022];
      hits.forEach((off, idx) => {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(idx === 2 ? 1800 : 1250, t + off);
        bp.Q.setValueAtTime(1.1, t + off);
        const g = ctx.createGain();
        const dur = idx === 2 ? 0.14 : 0.032;
        g.gain.setValueAtTime(peak * (idx === 2 ? 0.95 : 0.65), t + off);
        g.gain.exponentialRampToValueAtTime(0.0001, t + off + dur);
        src.connect(bp);
        bp.connect(g);
        g.connect(limiter);
        src.start(t + off);
        src.stop(t + off + dur + 0.02);
        nodes.push(src);
      });
    };

    const scheduleHat = (t: number, dur = 0.04, peak = 0.14) => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(7600, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(hp);
      hp.connect(g);
      g.connect(limiter);
      src.start(t);
      src.stop(t + dur + 0.02);
      nodes.push(src);
    };

    const schedule = () => {
      if (stopped) return;
      const t0 = ctx.currentTime + 0.03;

      // 136 BPM Montagem groove (1 beat = 0.441s, 1/8 = 0.2205s, 1/16 = 0.1103s)
      const step = 0.2205;

      // 0.0s -> 1.8s: Iconic E-minor detective piano hook + subtle cowbell tease + snare build
      const introNotes = [
        329.63, 493.88, 392.0, 440.0, 329.63, 523.25, 493.88, 369.99,
        329.63, 493.88, 659.25,
      ];
      introNotes.forEach((hz, i) => {
        schedulePianoNote(hz, t0 + i * 0.155, 0.26, 0.18 + i * 0.01);
      });
      // Rising snare/hat roll build (1.0s -> 1.78s)
      [1.05, 1.27, 1.43, 1.54, 1.63, 1.7, 1.75].forEach((off, i) => {
        scheduleClap(t0 + off, 0.1 + i * 0.03);
      });
      // Dramatic phonk siren riser (0.75s -> 1.8s)
      const riser = ctx.createOscillator();
      const rg = ctx.createGain();
      const rf = ctx.createBiquadFilter();
      riser.type = 'sawtooth';
      riser.frequency.setValueAtTime(110, t0 + 0.75);
      riser.frequency.exponentialRampToValueAtTime(680, t0 + 1.78);
      rf.type = 'bandpass';
      rf.frequency.setValueAtTime(800, t0 + 0.75);
      rf.frequency.exponentialRampToValueAtTime(2800, t0 + 1.78);
      rg.gain.setValueAtTime(0.0001, t0 + 0.75);
      rg.gain.linearRampToValueAtTime(0.18, t0 + 1.74);
      rg.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.81);
      riser.connect(rf);
      rf.connect(rg);
      rg.connect(limiter);
      riser.start(t0 + 0.75);
      riser.stop(t0 + 1.84);
      nodes.push(riser);

      // 1.80s -> 7.92s: Full Phonk / Montagem Drop!
      // E-minor hypnotic cowbell riff (frequencies in Hz)
      const riff1 = [
        659.25, 0, 659.25, 783.99, 739.99, 0, 659.25, 587.33,
        659.25, 0, 493.88, 523.25, 659.25, 0, 587.33, 493.88,
      ];
      // Intensified Drop 2 cowbell hook (5.6s -> 7.9s)
      const riff2 = [
        987.77, 880.0, 783.99, 0, 659.25, 783.99, 987.77, 0,
        880.0, 739.99, 659.25, 0, 587.33, 659.25,
      ];

      // 808 Bass pattern (syncopated Brazilian funk / phonk bounce)
      const bassDrops: Array<[number, number, number, number?]> = [
        // Drop 1 (1.8s -> 3.6s)
        [1.8, 55.0, 0.42],
        [2.46, 55.0, 0.34, 65.41],
        [2.9, 65.41, 0.36],
        [3.34, 49.0, 0.28],
        // Rapid cut montage switch (3.6s -> 5.6s)
        [3.6, 55.0, 0.32],
        [3.93, 55.0, 0.22],
        [4.15, 73.42, 0.34, 65.41],
        [4.59, 61.74, 0.36],
        [5.03, 55.0, 0.26],
        [5.28, 49.0, 0.28],
        // Drop 2 Aura Hold (5.6s -> 7.9s)
        [5.6, 55.0, 0.48, 41.2],
        [6.26, 65.41, 0.38],
        [6.7, 73.42, 0.4, 65.41],
        [7.14, 55.0, 0.38],
        [7.58, 49.0, 0.32],
      ];
      bassDrops.forEach(([off, hz, dur, slide], idx) => {
        schedule808Kick(hz, t0 + off, dur, idx === 0 || idx === 10 ? 0.92 : 0.78, slide);
      });

      // Play Drop 1 & Rapid Cut cowbell riff (1.8s -> 5.5s)
      riff1.forEach((hz, i) => {
        if (hz <= 0) return;
        const bt = t0 + 1.8 + i * step;
        if (bt > t0 + 5.52) return;
        scheduleCowbell(hz, bt, i >= 8 ? 0.16 : 0.2, i >= 8 ? 0.36 : 0.31);
        // Double-octave grit on accent hits
        if (i === 0 || i === 3 || i === 8 || i === 12) {
          schedulePianoNote(hz * 0.5, bt, 0.26, 0.18);
        }
      });

      // Play Drop 2 Aura cowbell riff (5.6s -> 7.88s)
      riff2.forEach((hz, i) => {
        if (hz <= 0) return;
        const bt = t0 + 5.6 + i * (step * 0.78);
        if (bt > t0 + 7.88) return;
        scheduleCowbell(hz, bt, 0.18, 0.35);
      });

      // Backbeat claps on 2 & 4 throughout the drop
      for (let off = 2.24; off < 7.85; off += 0.882) {
        scheduleClap(t0 + off, off >= 5.6 ? 0.38 : 0.32);
      }
      // Extra Montagem syncopated clap fills during rapid cut
      [3.82, 4.48, 5.15, 5.37, 5.48].forEach((off) => scheduleClap(t0 + off, 0.24));

      // Tight hi-hat pulse + 16th-note trap rolls
      for (let off = 1.8; off < 7.85; off += 0.2205) {
        const isRapid = off >= 3.55 && off <= 5.55;
        scheduleHat(t0 + off, isRapid ? 0.03 : 0.04, isRapid ? 0.15 : 0.12);
        if (isRapid || off >= 6.45) {
          scheduleHat(t0 + off + 0.11, 0.028, 0.09);
        }
      }

      // Dramatic L-theme minor chord stabs on key frame hits
      const chordHits: Array<[number, number[]]> = [
        [1.8, [329.63, 493.88, 659.25]],
        [3.6, [293.66, 440.0, 587.33]],
        [5.6, [329.63, 392.0, 493.88, 659.25]],
      ];
      chordHits.forEach(([off, freqs]) => {
        freqs.forEach((hz) => schedulePianoNote(hz, t0 + off, 0.52, 0.14));
      });

      // 7.9s: Final monumental 808 + gothic E-minor outro ring fading cleanly to 10.0s
      schedule808Kick(41.2, t0 + 7.9, 1.9, 0.84);
      schedulePianoNote(329.63, t0 + 7.9, 1.95, 0.22);
      schedulePianoNote(493.88, t0 + 7.94, 1.9, 0.18);
      schedulePianoNote(659.25, t0 + 7.98, 1.85, 0.16);
      scheduleCowbell(659.25, t0 + 7.9, 0.55, 0.26);
    };

    if (ctx.state === 'running') {
      schedule();
    } else {
      ctx
        .resume()
        .then(() => {
          if (!stopped && ctx.state === 'running') schedule();
        })
        .catch(() => {});
    }

    const autoStop = window.setTimeout(() => {
      stop();
    }, 10_400);
    timers.push(autoStop);

    const stop = () => {
      if (stopped) return;
      stopped = true;
      for (const id of timers) window.clearTimeout(id);
      try {
        master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
      } catch {
        // ignore
      }
      window.setTimeout(() => {
        for (const n of nodes) {
          try {
            n.stop?.();
          } catch {
            // ignore already stopped
          }
        }
        try {
          master.disconnect();
          limiter.disconnect();
        } catch {
          // ignore
        }
      }, 140);
    };

    const setMuted = (muted: boolean) => {
      localMuted = muted;
      if (stopped) return;
      try {
        master.gain.setTargetAtTime(muted ? 0.0001 : vol * 0.78, ctx.currentTime, 0.04);
        if (!muted && ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
      } catch {
        // ignore
      }
    };

    return {
      stop,
      setMuted,
      isRunning: () => !stopped && ctx.state === 'running',
    };
  }
}

export const gameAudio = new GameAudioEngine();
