import { useCallback, useRef } from 'react';

/**
 * Triggers a hidden action when tapped `requiredTaps` times within `windowMs`.
 * Renders no visual hint or label so the trigger stays completely discreet.
 */
export function useHiddenTapTrigger(
  onTrigger: (() => void) | undefined,
  requiredTaps = 5,
  windowMs = 3000,
) {
  const tapsRef = useRef<number[]>([]);

  return useCallback(() => {
    if (!onTrigger) return;
    const now = Date.now();
    const recent = tapsRef.current.filter((ts) => now - ts <= windowMs);
    recent.push(now);
    if (recent.length >= requiredTaps) {
      tapsRef.current = [];
      onTrigger();
      return;
    }
    tapsRef.current = recent;
  }, [onTrigger, requiredTaps, windowMs]);
}
