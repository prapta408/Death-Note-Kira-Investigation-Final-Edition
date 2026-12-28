export type GraphicsQualityMode = 'ultra' | 'smooth';

const SKIP_INTRO_KEY = 'kira_inv_skip_intro_launch';
const GRAPHICS_MODE_KEY = 'kira_inv_graphics_mode';

export function getSkipIntroOnLaunch(): boolean {
  try {
    return window.localStorage.getItem(SKIP_INTRO_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSkipIntroOnLaunch(enabled: boolean): void {
  try {
    if (enabled) {
      window.localStorage.setItem(SKIP_INTRO_KEY, '1');
    } else {
      window.localStorage.removeItem(SKIP_INTRO_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getGraphicsMode(): GraphicsQualityMode {
  try {
    const raw = window.localStorage.getItem(GRAPHICS_MODE_KEY);
    return raw === 'smooth' ? 'smooth' : 'ultra';
  } catch {
    return 'ultra';
  }
}

export function applyGraphicsModeToDom(mode: GraphicsQualityMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.graphics = mode;
}

export function setGraphicsMode(mode: GraphicsQualityMode): void {
  try {
    window.localStorage.setItem(GRAPHICS_MODE_KEY, mode);
  } catch {
    // ignore storage errors
  }
  applyGraphicsModeToDom(mode);
}
