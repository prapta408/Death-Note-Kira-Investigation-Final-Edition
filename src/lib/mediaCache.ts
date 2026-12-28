const INTRO_MEDIA_CACHE_NAME = 'dn-intro-media-v1';

const objectUrlMemoryCache = new Map<string, string>();
const inFlightCacheWarmers = new Map<string, Promise<string | null>>();

function hasCacheStorage(): boolean {
  return typeof window !== 'undefined' && 'caches' in window && typeof caches.open === 'function';
}

export function getInMemoryMediaUrl(url: string): string | null {
  return objectUrlMemoryCache.get(url) ?? null;
}

/**
 * Checks persistent Cache Storage for a previously downloaded intro asset (MP4 / WAV).
 * Returns a local blob: URL so subsequent plays use zero mobile data and start instantly.
 */
export async function getCachedMediaUrl(url: string): Promise<string | null> {
  const existing = objectUrlMemoryCache.get(url);
  if (existing) return existing;
  if (!hasCacheStorage()) return null;

  try {
    const cache = await caches.open(INTRO_MEDIA_CACHE_NAME);
    const match = await cache.match(url);
    if (!match || !match.ok) return null;
    const blob = await match.blob();
    if (!blob || blob.size === 0) {
      await cache.delete(url).catch(() => {});
      return null;
    }
    const objUrl = URL.createObjectURL(blob);
    objectUrlMemoryCache.set(url, objUrl);
    return objUrl;
  } catch {
    return null;
  }
}

/**
 * Downloads the complete asset ONCE (reporting 0..1 progress if Content-Length is provided),
 * saves it persistently in Cache Storage, and returns a local blob: URL for smooth zero-buffer
 * playback. Falls back to the raw network URL only if downloading/caching fails.
 */
export function downloadAndCacheMedia(
  url: string,
  mimeType: string,
  onProgress?: (ratio: number) => void,
): Promise<{ src: string; fromCache: boolean }> {
  const existing = objectUrlMemoryCache.get(url);
  if (existing) {
    return Promise.resolve({ src: existing, fromCache: true });
  }

  const running = inFlightCacheWarmers.get(url);
  if (running) {
    return running.then((localUrl) => ({
      src: localUrl ?? url,
      fromCache: Boolean(localUrl),
    }));
  }

  const task = (async (): Promise<string | null> => {
    const cachedUrl = await getCachedMediaUrl(url);
    if (cachedUrl) return cachedUrl;
    if (typeof fetch !== 'function') return null;

    try {
      const response = await fetch(url, { cache: 'force-cache' });
      if (!response.ok || response.status !== 200) return null;

      const totalBytes = Number(response.headers.get('content-length')) || 0;
      const resolvedType = response.headers.get('content-type') || mimeType;
      let blob: Blob;

      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks: BlobPart[] = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            chunks.push(value);
            received += value.byteLength;
            if (totalBytes > 0 && onProgress) {
              onProgress(Math.min(1, received / totalBytes));
            }
          }
        }
        blob = new Blob(chunks, { type: resolvedType });
      } else {
        blob = await response.blob();
      }

      if (!blob || blob.size === 0) return null;

      if (hasCacheStorage()) {
        try {
          const cache = await caches.open(INTRO_MEDIA_CACHE_NAME);
          await cache.put(
            url,
            new Response(blob, {
              status: 200,
              headers: {
                'Content-Type': resolvedType,
                'Content-Length': String(blob.size),
              },
            }),
          );
        } catch {
          // Storage quota exceeded or restricted WebView — still play smoothly from memory blob
        }
      }

      const objUrl = URL.createObjectURL(blob);
      objectUrlMemoryCache.set(url, objUrl);
      return objUrl;
    } catch {
      return null;
    } finally {
      inFlightCacheWarmers.delete(url);
    }
  })();

  inFlightCacheWarmers.set(url, task);
  return task.then((localUrl) => ({
    src: localUrl ?? url,
    fromCache: Boolean(localUrl),
  }));
}

/**
 * Convenience background warmer for smaller assets like ryuk_welcome.wav.
 */
export function warmMediaCache(url: string, mimeType = 'audio/wav'): Promise<string | null> {
  return downloadAndCacheMedia(url, mimeType).then((res) => (res.fromCache ? res.src : null));
}

export async function resolveCachedMedia(url: string): Promise<{
  src: string;
  fromCache: boolean;
}> {
  const cached = await getCachedMediaUrl(url);
  if (cached) {
    return { src: cached, fromCache: true };
  }
  return { src: url, fromCache: false };
}
