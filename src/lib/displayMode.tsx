import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

export type OrientationMode = 'portrait' | 'landscape';

const ORIENTATION_KEY = 'dn_orientation_mode';

interface DisplayModeContextValue {
  orientation: OrientationMode;
  isEffectiveLandscape: boolean;
  setOrientation: (mode: OrientationMode) => void;
  isFullscreen: boolean;
  toggleFullscreen: () => Promise<void>;
  enterFullscreen: () => Promise<void>;
}

const DisplayModeContext = createContext<DisplayModeContextValue>({
  orientation: 'portrait',
  isEffectiveLandscape: false,
  setOrientation: () => {},
  isFullscreen: false,
  toggleFullscreen: async () => {},
  enterFullscreen: async () => {},
});

function readOrientation(): OrientationMode {
  try {
    return window.localStorage.getItem(ORIENTATION_KEY) === 'landscape' ? 'landscape' : 'portrait';
  } catch {
    return 'portrait';
  }
}

function readViewportIsLandscape(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth > window.innerHeight && window.innerWidth >= 560;
}

export function DisplayModeProvider({ children }: { children: ReactNode }) {
  const [orientation, setOrientationState] = useState<OrientationMode>(() => readOrientation());
  const [viewportLandscape, setViewportLandscape] = useState<boolean>(() => readViewportIsLandscape());
  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  );

  useEffect(() => {
    const syncViewport = () => {
      setViewportLandscape(readViewportIsLandscape());
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    document.addEventListener('fullscreenchange', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
      document.removeEventListener('fullscreenchange', syncViewport);
    };
  }, []);

  const tryLockOrientation = useCallback(async (mode: OrientationMode, requestFsFirst = false) => {
    try {
      if (
        requestFsFirst &&
        mode === 'landscape' &&
        !document.fullscreenElement &&
        document.documentElement.requestFullscreen
      ) {
        // Android Chrome requires fullscreen before screen.orientation.lock() can rotate the screen
        await document.documentElement.requestFullscreen();
      }
      const ori = (screen as unknown as {
        orientation?: { lock?: (m: string) => Promise<void>; unlock?: () => void };
      }).orientation;
      if (ori) {
        if (mode === 'landscape' && typeof ori.lock === 'function') {
          await ori.lock('landscape');
        } else if (mode === 'portrait' && typeof ori.lock === 'function') {
          await ori.lock('portrait');
        }
      }
    } catch {
      // Browser/iframe blocked programmatic lock; layout stays safely matched to actual viewport shape
    }
  }, []);

  const setOrientation = useCallback(
    (mode: OrientationMode) => {
      setOrientationState(mode);
      try {
        window.localStorage.setItem(ORIENTATION_KEY, mode);
      } catch {
        // ignore storage errors
      }
      void tryLockOrientation(mode, mode === 'landscape');
    },
    [tryLockOrientation],
  );

  const enterFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      void tryLockOrientation(orientation, false);
    } catch {
      // browser may require direct user gesture
    }
  }, [orientation, tryLockOrientation]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      } else {
        await enterFullscreen();
      }
    } catch {
      // ignore unsupported fullscreen errors
    }
  }, [enterFullscreen]);

  // Only switch to the wide 2-column landscape layout when the viewport itself is actually landscape
  const isEffectiveLandscape = orientation === 'landscape' && viewportLandscape;

  return (
    <DisplayModeContext.Provider
      value={{
        orientation,
        isEffectiveLandscape,
        setOrientation,
        isFullscreen,
        toggleFullscreen,
        enterFullscreen,
      }}
    >
      {children}
    </DisplayModeContext.Provider>
  );
}

export function useDisplayMode(): DisplayModeContextValue {
  return useContext(DisplayModeContext);
}
