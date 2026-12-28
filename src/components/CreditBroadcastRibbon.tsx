import { useEffect, useRef } from 'react';

/**
 * Signature Death Note creator broadcast ribbon.
 * Clean engraved obsidian & antique-brass marquee with a custom inline quill seal
 * and zero "LIVE" label or pulsing status dots.
 * Uses a lightweight requestAnimationFrame loop so it scrolls smoothly even on
 * Android devices with reduced CSS animation settings.
 */
export function CreditBroadcastRibbon() {
  const items = [0, 1];
  const trackRef = useRef<HTMLDivElement | null>(null);
  const offsetRef = useRef(0);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;

    let rafId = 0;
    let lastTime = performance.now();
    const speedPxPerSec = 42;

    const tick = (now: number) => {
      const dt = Math.min(0.08, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      const halfWidth = el.scrollWidth / 2;
      if (halfWidth > 0) {
        offsetRef.current = (offsetRef.current + speedPxPerSec * dt) % halfWidth;
        el.style.transform = `translate3d(-${offsetRef.current.toFixed(2)}px, 0, 0)`;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div
      role="marquee"
      aria-label="Game crafted and scripted by Prapta Chakma"
      className="relative z-30 w-full shrink-0"
    >
      {/* Top & bottom antique-brass micro hairline framing */}
      <div className="relative overflow-hidden border-b border-[#C9A25B]/45 bg-[linear-gradient(90deg,rgba(6,6,9,0.92)_0%,rgba(16,10,12,0.95)_18%,rgba(24,10,14,0.96)_50%,rgba(16,10,12,0.95)_82%,rgba(6,6,9,0.92)_100%)] shadow-[0_6px_18px_rgba(0,0,0,0.65)]">
        {/* Subtle crimson ink accent sheen */}
        <div
          aria-hidden="true"
          className="animate-ribbon-sheen pointer-events-none absolute inset-y-0 left-0 w-24 bg-[linear-gradient(90deg,transparent,rgba(201,162,91,0.16),rgba(224,49,62,0.18),transparent)]"
        />

        <div className="relative z-10 flex items-center py-1.5">
          {/* Custom inline quill & gothic diamond seal (no text badge, no LIVE) */}
          <div
            aria-hidden="true"
            className="flex shrink-0 items-center justify-center border-r border-[#C9A25B]/30 pl-3 pr-2.5"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 text-[#E7C988]" fill="none">
              <path
                d="M19.5 3.5C13.8 4.4 9.1 8.4 6.5 14.5L4.5 19.5L9.5 17.5C15.6 14.9 19.6 10.2 20.5 4.5C20.5 3.9 20.1 3.4 19.5 3.5Z"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <path d="M5 19L12.5 11.5" stroke="#E0313E" strokeWidth="1.5" strokeLinecap="round" />
              <circle cx="15.5" cy="8.5" r="1.1" fill="currentColor" />
            </svg>
          </div>

          {/* Smooth feathered scrolling inscription */}
          <div className="relative min-w-0 flex-1 overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_9%,black_91%,transparent)] [-webkit-mask-image:linear-gradient(90deg,transparent,black_9%,black_91%,transparent)]">
            <div
              ref={trackRef}
              className="flex w-max items-center whitespace-nowrap will-change-transform"
            >
              {items.map((dup) => (
                <div key={dup} className="flex shrink-0 items-center">
                  <span className="inline-flex items-center gap-2 px-5 font-display text-[13.5px] font-semibold tracking-[0.06em] text-[#EAE4D7]">
                    <span className="italic text-[#C9A25B]">Edition by</span>
                    <span className="font-sans text-[11px] font-semibold tracking-[0.18em] text-white">
                      PRAPTA CHAKMA
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-[10px] text-[#E0313E]">
                    ◆
                  </span>
                  <span className="inline-flex items-center gap-2 px-5 font-display text-[13.5px] font-semibold tracking-[0.06em] text-[#EAE4D7]">
                    <span className="italic text-[#C9A25B]">Crafted &amp; Scripted by</span>
                    <span className="font-sans text-[11px] font-semibold tracking-[0.18em] text-white">
                      PRAPTA CHAKMA
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-[10px] text-[#C9A25B]/80">
                    ◆
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Right mirror diamond ornament */}
          <div aria-hidden="true" className="shrink-0 pl-1.5 pr-3">
            <span className="block h-1.5 w-1.5 rotate-45 border border-[#C9A25B]/75 bg-[#E0313E]/70" />
          </div>
        </div>
      </div>
    </div>
  );
}
