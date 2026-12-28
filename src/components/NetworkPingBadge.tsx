import { useEffect, useRef, useState } from 'react';
import { Globe, Wifi, WifiOff, X } from 'lucide-react';
import type { HealthRegionInfo } from '../../shared/protocol.ts';
import { fetchHealthApi } from '../lib/api.ts';
import { gameAudio } from '../lib/audio.ts';
import { useI18n } from '../lib/i18n.tsx';

interface NetworkPingBadgeProps {
  compact?: boolean;
  /** Optional live WebSocket RTT override (ms) when inside a room/match */
  wsPingMs?: number | null;
}

function getPingColor(online: boolean, pingMs: number | null): {
  text: string;
  dot: string;
  border: string;
} {
  if (!online) {
    return {
      text: 'text-[#FF8C94]',
      dot: 'bg-[#E0313E]',
      border: 'border-[#E0313E]/60',
    };
  }
  if (pingMs === null || pingMs < 110) {
    return {
      text: 'text-[#6EE7B7]',
      dot: 'bg-[#34D399]',
      border: 'border-[#34D399]/40',
    };
  }
  if (pingMs < 220) {
    return {
      text: 'text-[#FCD34D]',
      dot: 'bg-[#F59E0B]',
      border: 'border-[#F59E0B]/45',
    };
  }
  return {
    text: 'text-[#FCA5A5]',
    dot: 'bg-[#E0313E]',
    border: 'border-[#E0313E]/55',
  };
}

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function NetworkPingBadge({ compact = false, wsPingMs = null }: NetworkPingBadgeProps) {
  const { t } = useI18n();
  const [online, setOnline] = useState(true);
  const [httpPingMs, setHttpPingMs] = useState<number | null>(null);
  const [region, setRegion] = useState<HealthRegionInfo | null>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const httpSamplesRef = useRef<number[]>([]);
  const inFlightRef = useRef(false);
  const usingWs = wsPingMs !== null && wsPingMs > 0;

  useEffect(() => {
    let active = true;
    const probe = (force = false) => {
      if (!active || inFlightRef.current) return;
      if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      inFlightRef.current = true;
      fetchHealthApi()
        .then(({ info, pingMs }) => {
          if (!active) return;
          setOnline(info.ok);
          setRegion(info);
          const prevSamples = httpSamplesRef.current;
          const prevMedian = prevSamples.length > 0 ? medianOf(prevSamples) : null;
          // Ignore single head-of-line queue spikes (e.g. during 14 MB intro download) when we have a healthier reading
          if (pingMs > 1500 && prevMedian !== null && prevMedian < 900) {
            return;
          }
          const samples = [...prevSamples.slice(-2), pingMs];
          httpSamplesRef.current = samples;
          setHttpPingMs(medianOf(samples));
          // If the very first sample looks like a cold-start/queue spike, re-probe once shortly after
          if (prevSamples.length === 0 && pingMs > 1200 && !usingWs) {
            window.setTimeout(() => {
              if (active) probe(true);
            }, 1800);
          }
        })
        .catch(() => {
          if (!active) return;
          // Don't flip offline on a single aborted slow probe if live WS ping is healthy
          if (!usingWs) {
            httpSamplesRef.current = [];
            setOnline(false);
            setHttpPingMs(null);
          }
        })
        .finally(() => {
          inFlightRef.current = false;
        });
    };

    probe(true);
    const intervalMs = usingWs ? 12000 : 5000;
    const id = window.setInterval(() => probe(false), intervalMs);
    const onOnline = () => probe(true);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        probe(true);
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.clearInterval(id);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [usingWs]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    window.addEventListener('pointerdown', onOutside);
    return () => window.removeEventListener('pointerdown', onOutside);
  }, [popoverOpen]);

  const effectivePing = usingWs ? wsPingMs : httpPingMs;
  const regionCode = region?.regionCode || '...';
  const regionDisplay =
    region?.regionCode === 'LOCAL'
      ? t.localServer
      : region?.regionLabel || region?.country || regionCode;
  const colors = getPingColor(online, effectivePing);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          gameAudio.playClick();
          setPopoverOpen((prev) => !prev);
        }}
        aria-label={online ? `Server ${regionCode}, ${effectivePing ?? '--'} ms` : 'Server offline'}
        title={online ? `${regionDisplay} · ${effectivePing ?? '--'} ms` : t.serverOffline}
        className={`flex items-center gap-1.5 rounded-full border bg-black/88 shadow-[0_2px_10px_rgba(0,0,0,0.65)] transition hover:bg-black active:scale-95 ${
          compact ? 'h-7 px-2' : 'h-9 px-2.5'
        } ${colors.border}`}
      >
        {online ? (
          <Wifi className={`${compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} shrink-0 ${colors.text}`} />
        ) : (
          <WifiOff className={`${compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} shrink-0 text-[#E0313E]`} />
        )}
        <span className="flex items-center gap-1 whitespace-nowrap font-mono text-[10px] font-bold leading-none tabular-nums">
          <span className="text-[#F0CF89]">{online ? regionCode : 'OFF'}</span>
          <span className="text-white/35">·</span>
          <span className={colors.text}>
            {online && effectivePing !== null ? `${effectivePing}ms` : '--'}
          </span>
        </span>
      </button>

      {popoverOpen && (
        <div
          role="dialog"
          aria-label="Network and server region details"
          className="animate-dossier-in absolute right-0 top-full z-50 mt-2 w-56 rounded-lg border border-[#C9A25B]/45 bg-[linear-gradient(155deg,rgba(19,17,22,0.98)_0%,rgba(7,8,12,0.99)_100%)] p-3 shadow-[0_14px_34px_rgba(0,0,0,0.88)]"
        >
          <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-1.5">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#F0CF89]">
              <Globe className="h-3.5 w-3.5 text-[#C9A25B]" />
              {t.serverRegion}
            </span>
            <button
              type="button"
              aria-label="Close network info"
              onClick={() => setPopoverOpen(false)}
              className="rounded p-0.5 text-[#8A909E] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-1.5 font-mono text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8A909E]">{t.connected}</span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                <span className={`h-2 w-2 rounded-full ${colors.dot}`} />
                {online ? t.connected : t.serverOffline}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8A909E]">{t.livePing}</span>
              <span className={`font-bold tabular-nums ${colors.text}`}>
                {online && effectivePing !== null ? `${effectivePing} ms` : '--'}
                <span className="ml-1 text-[9px] font-normal text-[#8A909E]">
                  {usingWs ? 'WS' : 'HTTP'}
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8A909E]">Region</span>
              <span className="truncate font-semibold text-[#F0CF89]">
                {regionDisplay} ({regionCode})
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
