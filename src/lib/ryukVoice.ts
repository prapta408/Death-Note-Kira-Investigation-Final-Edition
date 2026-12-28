import { gameAudio } from './audio.ts';
import { getInMemoryMediaUrl, resolveCachedMedia, warmMediaCache } from './mediaCache.ts';

export type RyukVoiceStatus = 'idle' | 'loading' | 'playing' | 'autoplay_blocked' | 'error';

export interface RyukVoiceSnapshot {
  announcementId: string | null;
  status: RyukVoiceStatus;
  error: string | null;
}

type Listener = (snapshot: RyukVoiceSnapshot) => void;

const REAL_RYUK_VOICE_URL = '/assets/audio/ryuk_welcome.wav';
const LAUGH_AUDIO_URL = '/assets/audio/ryuk_laugh.wav';
const WELCOME_FALLBACK_TEXT = 'Welcome... to Death Note.';
// Tiny valid 1-sample silent PCM WAV used solely to unlock HTMLAudioElement on first user gesture
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let currentSnapshot: RyukVoiceSnapshot = {
  announcementId: null,
  status: 'idle',
  error: null,
};
let activeAudio: HTMLAudioElement | null = null;
let reusableAudio: HTMLAudioElement | null = null;
let audioUnlocked = false;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let activePlayId = 0;
let cachedVoice: SpeechSynthesisVoice | null = null;
let voicesListenerInstalled = false;
let speakDelayTimer: number | null = null;
let speechWatchdogTimer: number | null = null;
let gestureRetryInstalled = false;
let pendingBlockedAction: (() => void) | null = null;
let preloadedWelcomeAudio: HTMLAudioElement | null = null;

interface QueuedAnnouncement {
  announcementId: string;
  sessionToken: string | null;
  fallbackText?: string;
}
const pendingAnnouncementQueue: QueuedAnnouncement[] = [];
const clipUrlCache = new Map<string, string>();
const inFlightClipFetches = new Map<string, Promise<string | null>>();
const listeners = new Set<Listener>();

function emit(next: RyukVoiceSnapshot): void {
  currentSnapshot = next;
  for (const listener of listeners) {
    listener(next);
  }
}

export function subscribeRyukVoice(listener: Listener): () => void {
  listeners.add(listener);
  listener(currentSnapshot);
  return () => {
    listeners.delete(listener);
  };
}

function getSpeechSynthesisSafe(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    return null;
  }
  return window.speechSynthesis;
}

export function hasRyukSpeechSupport(): boolean {
  return getSpeechSynthesisSafe() !== null;
}

function pickDeepEnglishVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | null {
  const voices = synth.getVoices();
  if (!voices || voices.length === 0) return null;

  const englishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  const pool = englishVoices.length > 0 ? englishVoices : voices;
  // Prioritize deep, calm male English voices closest to Real Ryuk Voice (ryuk_welcome.wav)
  const preferredKeywords = [
    'google uk english male',
    'microsoft george',
    'microsoft christopher',
    'microsoft guy',
    'microsoft ryan',
    'microsoft david',
    'daniel',
    'arthur',
    'oliver',
    'brian',
    'george',
    'david',
    'mark',
    'alex',
    'fred',
    'male',
    'en-gb',
    'en-us',
  ];
  for (const kw of preferredKeywords) {
    const match = pool.find(
      (v) => v.name.toLowerCase().includes(kw) || v.lang.toLowerCase().includes(kw),
    );
    if (match) return match;
  }
  return pool[0] ?? null;
}

function ensureVoicesLoaded(synth: SpeechSynthesis): void {
  if (voicesListenerInstalled) return;
  voicesListenerInstalled = true;
  const refresh = () => {
    cachedVoice = pickDeepEnglishVoice(synth);
  };
  refresh();
  try {
    synth.addEventListener('voiceschanged', refresh);
  } catch {
    synth.onvoiceschanged = refresh;
  }
}

function getOrCreateReusableAudio(): HTMLAudioElement {
  if (!reusableAudio) {
    reusableAudio = new Audio();
    reusableAudio.preload = 'auto';
  }
  reusableAudio.volume = 1.0;
  reusableAudio.muted = false;
  return reusableAudio;
}

function unlockHtmlAudioOnce(): void {
  if (typeof window === 'undefined' || typeof Audio === 'undefined' || audioUnlocked) return;
  try {
    const el = getOrCreateReusableAudio();
    if (!el.src) {
      el.src = SILENT_WAV_DATA_URI;
    }
    const p = el.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        audioUnlocked = true;
        try {
          el.pause();
          el.currentTime = 0;
        } catch {
          // ignore
        }
      }).catch(() => {
        // Will retry on next user gesture
      });
    }
  } catch {
    // ignore
  }
}

function installGestureRetry(): void {
  if (typeof window === 'undefined' || gestureRetryInstalled) return;
  gestureRetryInstalled = true;
  const onGesture = () => {
    unlockHtmlAudioOnce();
    const synth = getSpeechSynthesisSafe();
    if (synth) {
      ensureVoicesLoaded(synth);
      try {
        if (synth.paused) synth.resume();
      } catch {
        // ignore
      }
    }
    const action = pendingBlockedAction;
    if (!action) return;
    pendingBlockedAction = null;
    action();
  };
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onGesture, { capture: true, passive: true });
}

export function unlockRyukSpeech(): void {
  installGestureRetry();
  unlockHtmlAudioOnce();
  const synth = getSpeechSynthesisSafe();
  if (synth) {
    ensureVoicesLoaded(synth);
    try {
      if (synth.paused) synth.resume();
    } catch {
      // ignore
    }
  }
}

function clearTimers(): void {
  if (speakDelayTimer !== null) {
    window.clearTimeout(speakDelayTimer);
    speakDelayTimer = null;
  }
  if (speechWatchdogTimer !== null) {
    window.clearTimeout(speechWatchdogTimer);
    speechWatchdogTimer = null;
  }
}

function stopCurrentPlaybackOnly(): void {
  clearTimers();
  activeUtterance = null;
  if (activeAudio) {
    try {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  const synth = getSpeechSynthesisSafe();
  if (synth && (synth.speaking || synth.pending)) {
    try {
      synth.cancel();
    } catch {
      // ignore
    }
  }
  gameAudio.duckMenuMusic(false);
}

function finishAndDrainQueue(runId: number): void {
  if (activePlayId !== runId) return;
  clearTimers();
  activeAudio = null;
  activeUtterance = null;
  gameAudio.duckMenuMusic(false);

  const next = pendingAnnouncementQueue.shift();
  if (next) {
    void playRyukAnnouncementVoice(next.announcementId, next.sessionToken, false, next.fallbackText, {
      forceImmediate: true,
    });
    return;
  }
  emit({ announcementId: null, status: 'idle', error: null });
}

export function stopRyukVoice(): void {
  activePlayId += 1;
  pendingBlockedAction = null;
  pendingAnnouncementQueue.length = 0;
  stopCurrentPlaybackOnly();
  if (currentSnapshot.status !== 'idle' || currentSnapshot.announcementId !== null) {
    emit({ announcementId: null, status: 'idle', error: null });
  }
}

function fallbackSpeechSynthesis(
  announcementId: string,
  text: string,
  runId: number,
  isWelcome: boolean,
  afterSpeech?: () => void,
): void {
  const cleaned = text.replace(/<[^>]+>/g, '').trim();
  if (!cleaned) {
    if (afterSpeech) {
      afterSpeech();
    } else {
      finishAndDrainQueue(runId);
    }
    return;
  }
  const synth = getSpeechSynthesisSafe();
  if (!synth) {
    // In-app mobile WebViews omit Web Speech API; play trailing Real Ryuk laugh cleanly without an error
    if (afterSpeech) {
      afterSpeech();
    } else {
      finishAndDrainQueue(runId);
    }
    return;
  }
  ensureVoicesLoaded(synth);
  let needsDelay = false;
  try {
    if (synth.speaking || synth.pending) {
      synth.cancel();
      needsDelay = true;
    }
    if (synth.paused) synth.resume();
  } catch {
    // ignore
  }

  const runAfter = () => {
    if (activePlayId !== runId) return;
    if (afterSpeech) {
      afterSpeech();
    } else {
      finishAndDrainQueue(runId);
    }
  };

  const run = () => {
    if (activePlayId !== runId) return;
    const utterance = new SpeechSynthesisUtterance(cleaned);
    activeUtterance = utterance; // Prevent Chromium GC killing utterance mid-speech
    const chosen = cachedVoice ?? pickDeepEnglishVoice(synth);
    if (chosen) {
      utterance.voice = chosen;
      utterance.lang = chosen.lang || 'en-GB';
    } else {
      utterance.lang = 'en-GB';
    }
    // Tuned deep, calm, non-robotic delivery closer to Real Ryuk Voice (ryuk_welcome.wav)
    utterance.rate = isWelcome ? 0.8 : 0.85;
    utterance.pitch = isWelcome ? 0.55 : 0.6;
    utterance.volume = 1.0;

    gameAudio.duckMenuMusic(true);
    emit({ announcementId, status: 'playing', error: null });

    let started = false;
    let settled = false;

    utterance.onstart = () => {
      started = true;
      if (speechWatchdogTimer !== null) {
        window.clearTimeout(speechWatchdogTimer);
        speechWatchdogTimer = null;
      }
      if (activePlayId === runId) {
        emit({ announcementId, status: 'playing', error: null });
      }
    };
    utterance.onend = () => {
      if (settled) return;
      settled = true;
      clearTimers();
      activeUtterance = null;
      runAfter();
    };
    utterance.onerror = () => {
      if (settled) return;
      settled = true;
      if (activePlayId !== runId) return;
      clearTimers();
      activeUtterance = null;
      if (!started) {
        if (afterSpeech) {
          // If speech is blocked/unavailable on device, still play trailing Real Ryuk laugh
          afterSpeech();
          return;
        }
        gameAudio.duckMenuMusic(false);
        pendingBlockedAction = () => {
          const retryRunId = ++activePlayId;
          fallbackSpeechSynthesis(announcementId, text, retryRunId, isWelcome, afterSpeech);
        };
        emit({ announcementId, status: 'autoplay_blocked', error: null });
      } else {
        runAfter();
      }
    };

    try {
      synth.speak(utterance);
      if (synth.paused) synth.resume();
      // Watchdog: Android/Chrome occasionally swallows utterance silently if paused or stalled
      speechWatchdogTimer = window.setTimeout(() => {
        speechWatchdogTimer = null;
        if (activePlayId !== runId || settled) return;
        if (!started && !synth.speaking) {
          try {
            if (synth.paused) synth.resume();
            synth.cancel();
            synth.speak(utterance);
          } catch {
            // ignore
          }
          // If still not speaking shortly after retry, play trailing laugh or surface Tap to Hear
          speechWatchdogTimer = window.setTimeout(() => {
            speechWatchdogTimer = null;
            if (activePlayId !== runId || settled || started || synth.speaking) return;
            if (afterSpeech) {
              settled = true;
              activeUtterance = null;
              afterSpeech();
              return;
            }
            pendingBlockedAction = () => {
              const retryRunId = ++activePlayId;
              fallbackSpeechSynthesis(announcementId, text, retryRunId, isWelcome, afterSpeech);
            };
            gameAudio.duckMenuMusic(false);
            emit({ announcementId, status: 'autoplay_blocked', error: null });
          }, 500);
        }
      }, 600);
    } catch {
      if (afterSpeech) {
        afterSpeech();
        return;
      }
      gameAudio.duckMenuMusic(false);
      pendingBlockedAction = () => {
        const retryRunId = ++activePlayId;
        fallbackSpeechSynthesis(announcementId, text, retryRunId, isWelcome, afterSpeech);
      };
      emit({ announcementId, status: 'autoplay_blocked', error: null });
    }
  };

  if (needsDelay) {
    speakDelayTimer = window.setTimeout(run, 40);
  } else {
    run();
  }
}

async function playAudioUrlMandatory(
  announcementId: string,
  audioUrl: string,
  runId: number,
  allowRetryOnBlock: boolean,
  fallbackText?: string,
  isWelcome = false,
  afterEndedText?: string,
): Promise<void> {
  if (activePlayId !== runId) return;

  let audio: HTMLAudioElement;
  if (isWelcome && preloadedWelcomeAudio && preloadedWelcomeAudio.error === null) {
    audio = preloadedWelcomeAudio;
    preloadedWelcomeAudio = null;
    try {
      audio.currentTime = 0;
    } catch {
      // ignore if metadata not yet seekable
    }
  } else if (audioUnlocked) {
    // Reuse the unlocked element so mobile Safari/Chrome allow async post-fetch playback
    audio = getOrCreateReusableAudio();
    audio.src = audioUrl;
    audio.load();
  } else {
    audio = new Audio(audioUrl);
    audio.preload = 'auto';
  }
  audio.volume = 1.0;
  audio.muted = false;
  activeAudio = audio;

  audio.onended = () => {
    if (activePlayId !== runId) return;
    if (afterEndedText && afterEndedText.trim()) {
      activeAudio = null;
      fallbackSpeechSynthesis(announcementId, afterEndedText, runId, false);
      return;
    }
    finishAndDrainQueue(runId);
  };

  audio.onerror = () => {
    if (activePlayId !== runId) return;
    activeAudio = null;
    gameAudio.duckMenuMusic(false);
    const speakText = fallbackText || afterEndedText;
    if (speakText && speakText.trim()) {
      fallbackSpeechSynthesis(announcementId, speakText, runId, isWelcome);
    } else {
      finishAndDrainQueue(runId);
    }
  };

  try {
    ensureEerieRyukMastering(audio);
    gameAudio.duckMenuMusic(true);
    await audio.play();
    audioUnlocked = true;
    if (activePlayId === runId) {
      pendingBlockedAction = null;
      emit({ announcementId, status: 'playing', error: null });
    }
  } catch (err) {
    if (activePlayId !== runId) return;
    gameAudio.duckMenuMusic(false);
    activeAudio = null;

    // If audio decoding failed (not autoplay block), immediately fall back to speechSynthesis
    const errName = err instanceof Error ? err.name : '';
    if (errName && errName !== 'NotAllowedError' && fallbackText) {
      fallbackSpeechSynthesis(announcementId, fallbackText, runId, isWelcome);
      return;
    }

    if (allowRetryOnBlock) {
      pendingBlockedAction = () => {
        if (isWelcome) {
          gameAudio.playRyukWelcomeSting();
        } else {
          gameAudio.playRyukPresenceSting();
        }
        const retryRunId = ++activePlayId;
        void playAudioUrlMandatory(
          announcementId,
          audioUrl,
          retryRunId,
          false,
          fallbackText,
          isWelcome,
          afterEndedText,
        );
      };
    }
    emit({ announcementId, status: 'autoplay_blocked', error: null });
  }
}

/**
 * Silently loads /assets/audio/ryuk_welcome.wav from local Cache Storage (or downloads once
 * on the very first visit) so Ryuk's welcome voice fires smoothly with zero repeat data usage.
 */
export function preloadRyukWelcome(): void {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
  void warmMediaCache(LAUGH_AUDIO_URL);
  if (preloadedWelcomeAudio && preloadedWelcomeAudio.error === null) return;
  void resolveCachedMedia(REAL_RYUK_VOICE_URL).then(({ src, fromCache }) => {
    if (!fromCache) {
      void warmMediaCache(REAL_RYUK_VOICE_URL);
    }
    if (preloadedWelcomeAudio && preloadedWelcomeAudio.error === null) return;
    try {
      const audio = new Audio(src);
      audio.preload = 'auto';
      audio.load();
      preloadedWelcomeAudio = audio;
    } catch {
      // ignore preload errors
    }
  });
}

/**
 * Plays the Real Ryuk Voice reference clip ("<breath> Welcome... to Death Note. <laugh>")
 * right after the launch intro finishes, entering Tap To Begin. Always full volume and unmutable.
 */
export function speakRyukWelcome(): void {
  installGestureRetry();
  stopCurrentPlaybackOnly();
  const runId = ++activePlayId;
  gameAudio.playRyukWelcomeSting();
  const localSrc = getInMemoryMediaUrl(REAL_RYUK_VOICE_URL) ?? REAL_RYUK_VOICE_URL;
  void playAudioUrlMandatory(
    '__ryuk_welcome__',
    localSrc,
    runId,
    true,
    WELCOME_FALLBACK_TEXT,
    true,
  );
}

function fetchRyukAnnouncementUrl(
  announcementId: string,
  sessionToken: string | null,
): Promise<string | null> {
  const cached = clipUrlCache.get(announcementId);
  if (cached) return Promise.resolve(cached);
  if (!sessionToken || typeof fetch !== 'function') return Promise.resolve(null);

  const existing = inFlightClipFetches.get(announcementId);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    try {
      const res = await fetch('/api/ryuk-voice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ announcementId }),
      });
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob || blob.size < 64) return null;
      const objUrl = URL.createObjectURL(blob);
      clipUrlCache.set(announcementId, objUrl);
      return objUrl;
    } catch {
      return null;
    } finally {
      inFlightClipFetches.delete(announcementId);
    }
  })();

  inFlightClipFetches.set(announcementId, task);
  return task;
}

/**
 * Plays the original creepy deep Shinigami Ryuk voice synthesized on the server via
 * POST /api/ryuk-voice (works on every device including mobile in-app WebViews).
 * Smoothly falls back to browser speech synthesis / audio sting if unavailable.
 */
export async function playRyukAnnouncementVoice(
  announcementId: string,
  sessionToken: string | null,
  _mutedIgnored?: boolean,
  fallbackText?: string,
  options?: { forceImmediate?: boolean },
): Promise<void> {
  installGestureRetry();

  const forceImmediate = options?.forceImmediate ?? false;
  if (
    !forceImmediate &&
    currentSnapshot.status === 'playing' &&
    currentSnapshot.announcementId &&
    currentSnapshot.announcementId !== '__ryuk_welcome__' &&
    currentSnapshot.announcementId !== announcementId
  ) {
    if (!pendingAnnouncementQueue.some((item) => item.announcementId === announcementId)) {
      pendingAnnouncementQueue.push({ announcementId, sessionToken, fallbackText });
    }
    return;
  }

  if (forceImmediate) {
    pendingAnnouncementQueue.length = 0;
  }

  stopCurrentPlaybackOnly();
  const runId = ++activePlayId;
  gameAudio.playRyukPresenceSting();

  const cachedUrl = clipUrlCache.get(announcementId);
  if (cachedUrl) {
    void playAudioUrlMandatory(announcementId, cachedUrl, runId, true, fallbackText, false);
    return;
  }

  if (sessionToken) {
    emit({ announcementId, status: 'loading', error: null });
    const fetchedUrl = await fetchRyukAnnouncementUrl(announcementId, sessionToken);
    if (activePlayId !== runId) return;
    if (fetchedUrl) {
      void playAudioUrlMandatory(announcementId, fetchedUrl, runId, true, fallbackText, false);
      return;
    }
  }

  // When server-side Gemini TTS (GEMINI_API_KEY) is not available, speak the announcement FIRST
  // and play the exact Real Ryuk laugh clip (extracted from ryuk_welcome.wav) AT THE END.
  const laughSrc = getInMemoryMediaUrl(LAUGH_AUDIO_URL) ?? LAUGH_AUDIO_URL;
  const playTrailingLaugh = () => {
    if (activePlayId !== runId) return;
    void playAudioUrlMandatory(announcementId, laughSrc, runId, true, undefined, false);
  };
  if (fallbackText && fallbackText.trim()) {
    fallbackSpeechSynthesis(announcementId, fallbackText, runId, false, playTrailingLaugh);
    return;
  }
  playTrailingLaugh();
}

/** Backwards-compatible wrapper used across the app. */
export function speakRyukInstant(
  announcementId: string,
  voiceText: string,
  _mutedIgnored?: boolean,
  _volumeIgnored?: number,
  sessionToken?: string | null,
): void {
  void playRyukAnnouncementVoice(announcementId, sessionToken ?? null, false, voiceText);
}

/** Silently pre-synthesizes and caches Ryuk's creepy announcement WAV so playback is instant. */
export function prefetchRyukAnnouncement(
  announcementId: string,
  sessionToken: string | null,
): void {
  if (!announcementId || !sessionToken) return;
  void fetchRyukAnnouncementUrl(announcementId, sessionToken);
}

let ryukAudioCtx: AudioContext | null = null;
let ryukMasterConnected = new WeakSet<HTMLAudioElement>();

function ensureEerieRyukMastering(audio: HTMLAudioElement): void {
  if (typeof window === 'undefined') return;
  if (ryukMasterConnected.has(audio)) return;
  // Avoid tainting cross-origin audio; all Ryuk assets are same-origin or blob URLs.
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!ryukAudioCtx) {
      ryukAudioCtx = new AudioCtx();
    }
    if (ryukAudioCtx.state === 'suspended') {
      void ryukAudioCtx.resume().catch(() => {});
    }
    const source = ryukAudioCtx.createMediaElementSource(audio);
    const lowShelf = ryukAudioCtx.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.value = 155;
    lowShelf.gain.value = 4.2;

    const presenceCut = ryukAudioCtx.createBiquadFilter();
    presenceCut.type = 'peaking';
    presenceCut.frequency.value = 2600;
    presenceCut.Q.value = 1.4;
    presenceCut.gain.value = -2.2;

    const dryGain = ryukAudioCtx.createGain();
    dryGain.gain.value = 0.96;

    const delay = ryukAudioCtx.createDelay(0.4);
    delay.delayTime.value = 0.14;
    const echoFilter = ryukAudioCtx.createBiquadFilter();
    echoFilter.type = 'lowpass';
    echoFilter.frequency.value = 1650;
    const feedback = ryukAudioCtx.createGain();
    feedback.gain.value = 0.2;
    const wetGain = ryukAudioCtx.createGain();
    wetGain.gain.value = 0.24;

    source.connect(lowShelf);
    lowShelf.connect(presenceCut);
    presenceCut.connect(dryGain);
    dryGain.connect(ryukAudioCtx.destination);

    presenceCut.connect(delay);
    delay.connect(echoFilter);
    echoFilter.connect(feedback);
    feedback.connect(delay);
    echoFilter.connect(wetGain);
    wetGain.connect(ryukAudioCtx.destination);

    ryukMasterConnected.add(audio);
  } catch {
    // Gracefully stay on dry native HTMLAudioElement playback
  }
}

/**
 * Plays a creepy mastered preview of Ryuk's real voice from the Settings panel.
 */
export function playRyukVoiceTest(): void {
  installGestureRetry();
  stopCurrentPlaybackOnly();
  const runId = ++activePlayId;
  gameAudio.playRyukPresenceSting();
  const localSrc = getInMemoryMediaUrl(REAL_RYUK_VOICE_URL) ?? REAL_RYUK_VOICE_URL;
  const el = getOrCreateReusableAudio();
  el.src = localSrc;
  el.playbackRate = 0.96;
  el.load();
  ensureEerieRyukMastering(el);
  activeAudio = el;
  el.onended = () => {
    if (activePlayId !== runId) return;
    finishAndDrainQueue(runId);
  };
  el.onerror = () => {
    if (activePlayId !== runId) return;
    fallbackSpeechSynthesis('__ryuk_test__', 'Another name enters the Death Note... Heh.', runId, false);
  };
  gameAudio.duckMenuMusic(true);
  emit({ announcementId: '__ryuk_test__', status: 'playing', error: null });
  void el.play().catch(() => {
    if (activePlayId !== runId) return;
    fallbackSpeechSynthesis('__ryuk_test__', 'Another name enters the Death Note... Heh.', runId, false);
  });
}

export function clearRyukVoiceCache(): void {
  stopRyukVoice();
  inFlightClipFetches.clear();
  for (const url of clipUrlCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  clipUrlCache.clear();
}
