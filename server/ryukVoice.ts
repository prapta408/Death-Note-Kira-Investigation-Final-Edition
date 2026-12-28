import { GoogleGenAI } from '@google/genai';

const RYUK_TTS_MODEL = 'gemini-3.8-flash-tts';
// Canonical "Real Ryuk Voice" matching public/assets/audio/ryuk_welcome.wav ("Welcome to Death Note... haha").
const RYUK_VOICE_NAME = 'Charon';
const RYUK_STYLE_DIRECTION =
  'Ultra-creepy Real Ryuk Voice matching ryuk_welcome.wav: deep rumbling baritone Shinigami god of death chest voice, gravelly hollow breath, slow eerie unhurried pacing with ominous chilling pauses between sentences, cold amused menace, and a wicked dry sinister chuckle ONLY at the very end; never bright, cheerful, rushed, shouting, or robotic';
const MAX_CACHED_CLIPS = 48;

let cachedAudioAi: GoogleGenAI | null = null;
let cachedApiKey = '';

const audioCache = new Map<string, Buffer>();
const inFlightRequests = new Map<string, Promise<Buffer | null>>();

function getAudioClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (!apiKey) return null;
  if (!cachedAudioAi || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    // TTS requires v1beta (@google/genai >= 3.0 defaults to v1).
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAudioAi;
}

function formatCreepyScript(rawText: string): string {
  const cleaned = rawText
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\.\s+/g, '... <breath> ')
    .trim()
    .slice(0, 420);
  if (!cleaned) return '';
  return `<breath> ${cleaned} ... <laugh>`;
}

function rememberClip(announcementId: string, wavBuffer: Buffer): void {
  if (audioCache.has(announcementId)) {
    audioCache.delete(announcementId);
  }
  audioCache.set(announcementId, wavBuffer);
  if (audioCache.size > MAX_CACHED_CLIPS) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey) {
      audioCache.delete(oldestKey);
    }
  }
}

export function hasRyukTtsConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

/**
 * Synthesizes (or returns cached) deep, creepy Shinigami Ryuk WAV audio for an announcement.
 * Deduplicates concurrent requests so all players in a room share a single synthesis call.
 */
export async function getOrSynthesizeRyukVoice(
  announcementId: string,
  voiceText: string,
): Promise<{ ok: true; wav: Buffer } | { ok: false; reason: 'missing_key' | 'empty_text' | 'error'; message: string }> {
  const existing = audioCache.get(announcementId);
  if (existing) {
    return { ok: true, wav: existing };
  }

  const ai = getAudioClient();
  if (!ai) {
    return {
      ok: false,
      reason: 'missing_key',
      message: 'GEMINI_API_KEY is not configured for Ryuk TTS.',
    };
  }

  const script = formatCreepyScript(voiceText);
  if (!script) {
    return {
      ok: false,
      reason: 'empty_text',
      message: 'Announcement has no narration text.',
    };
  }

  let promise = inFlightRequests.get(announcementId);
  if (!promise) {
    promise = (async (): Promise<Buffer | null> => {
      try {
        const interaction = await ai.interactions.create({
          model: RYUK_TTS_MODEL,
          input: [
            {
              type: 'text',
              text: script,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: RYUK_STYLE_DIRECTION,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: 'en-US',
                voice: RYUK_VOICE_NAME,
              },
            ],
          },
          store: false,
        });

        const base64Audio = interaction.output_audio?.data;
        if (!base64Audio || typeof base64Audio !== 'string') {
          return null;
        }
        const wavBuffer = Buffer.from(base64Audio, 'base64');
        if (wavBuffer.byteLength < 64) {
          return null;
        }
        rememberClip(announcementId, wavBuffer);
        return wavBuffer;
      } catch (err) {
        console.error('Ryuk TTS synthesis failed:', err instanceof Error ? err.message : err);
        return null;
      } finally {
        inFlightRequests.delete(announcementId);
      }
    })();
    inFlightRequests.set(announcementId, promise);
  }

  const wav = await promise;
  if (!wav) {
    return {
      ok: false,
      reason: 'error',
      message: 'Could not synthesize creepy Ryuk voice.',
    };
  }
  return { ok: true, wav };
}

/**
 * Starts synthesizing Ryuk's creepy voice clip in the background as soon as an announcement
 * is created so players hear it instantly when the decree overlay appears.
 */
export function prewarmRyukVoice(announcementId: string, voiceText: string): void {
  if (!hasRyukTtsConfigured() || !announcementId || !voiceText.trim()) return;
  void getOrSynthesizeRyukVoice(announcementId, voiceText);
}
