import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type express from 'express';
import type { RoomManager } from './roomManager.ts';

export type PlayerRegistrationAction =
  | 'CREATE'
  | 'JOIN'
  | 'QUICK_MATCH'
  | 'RECONNECT'
  | 'EXISTING_ROOM';

export interface RegisteredPlayerRecord {
  id: string;
  name: string;
  ip: string;
  device: string;
  location: string;
  firstSeenAt: number;
  lastSeenAt: number;
  lastRoomCode: string | null;
  lastAction: PlayerRegistrationAction;
  sessionsCount: number;
}

export interface RegisteredPlayerView extends RegisteredPlayerRecord {
  online: boolean;
}

export interface PlayerRegistrySnapshot {
  summary: {
    totalRegistered: number;
    onlineNow: number;
    uniqueIps: number;
    uniqueDevices: number;
  };
  players: RegisteredPlayerView[];
}

const MAX_RECORDS = 5000;
const GEO_TIMEOUT_MS = 2500;
const GEO_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

function normalizeIp(raw: string | undefined): string {
  if (!raw) return 'unknown';
  let ip = raw.trim();
  if (ip.includes(',')) {
    ip = ip.split(',')[0]?.trim() ?? '';
  }
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  // Remove port on IPv4 like "1.2.3.4:5678"
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.split(':')[0] ?? ip;
  }
  return net.isIP(ip) ? ip : 'unknown';
}

function isPrivateOrLocalIp(ip: string): boolean {
  if (ip === 'unknown' || ip === '127.0.0.1' || ip === '::1') return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd') || lower === '::';
  }
  return true;
}

export function extractClientIp(req: express.Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const first = normalizeIp(xff);
    if (first !== 'unknown') return first;
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    const parsed = normalizeIp(realIp);
    if (parsed !== 'unknown') return parsed;
  }
  return normalizeIp(req.ip || req.socket?.remoteAddress);
}

export function parseDeviceLabel(userAgentRaw: string | undefined): string {
  const ua = (userAgentRaw ?? '').slice(0, 260);
  if (!ua) return 'Unknown Device';

  let os = 'Unknown OS';
  if (/Android/i.test(ua)) {
    const m = ua.match(/Android\s([\d.]+)/i);
    os = m ? `Android ${m[1].split('.')[0]}` : 'Android';
  } else if (/iPhone/i.test(ua)) {
    os = 'iPhone (iOS)';
  } else if (/iPad/i.test(ua)) {
    os = 'iPad (iPadOS)';
  } else if (/Windows NT 10/i.test(ua)) {
    os = 'Windows 10/11';
  } else if (/Windows/i.test(ua)) {
    os = 'Windows';
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    os = 'macOS';
  } else if (/CrOS/i.test(ua)) {
    os = 'ChromeOS';
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  }

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) {
    browser = 'Edge';
  } else if (/OPR\/|Opera/i.test(ua)) {
    browser = 'Opera';
  } else if (/SamsungBrowser/i.test(ua)) {
    browser = 'Samsung';
  } else if (/Firefox\//i.test(ua)) {
    browser = 'Firefox';
  } else if (/Chrome\/|CriOS\//i.test(ua)) {
    browser = 'Chrome';
  } else if (/Safari\//i.test(ua)) {
    browser = 'Safari';
  }

  if (/HeadlessChrome|Playwright/i.test(ua)) {
    browser = 'Headless';
  }

  return `${os} · ${browser}`;
}

function readHeaderLocation(req: express.Request): string | null {
  const pick = (key: string) => {
    const v = req.headers[key];
    return typeof v === 'string' && v.trim() && v.trim().toUpperCase() !== 'ZZ'
      ? v.trim().slice(0, 64)
      : '';
  };

  const city = pick('x-appengine-city') || pick('x-vercel-ip-city') || pick('cf-ipcity');
  const region = pick('x-appengine-region') || pick('x-vercel-ip-country-region');
  const country = pick('cf-ipcountry') || pick('x-appengine-country') || pick('x-vercel-ip-country');

  const parts = [city, region && !city ? region : '', country].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

function sanitizeText(input: string, maxLen: number): string {
  return input.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

export class PlayerRegistry {
  private readonly filePath: string;
  private records = new Map<string, RegisteredPlayerRecord>();
  private geoCache = new Map<string, { label: string; expiresAt: number }>();
  private geoInFlight = new Set<string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(filePath?: string) {
    this.filePath = filePath ?? path.resolve(process.cwd(), '.data', 'players.json');
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown;
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Partial<RegisteredPlayerRecord>;
        if (typeof r.id !== 'string' || typeof r.name !== 'string') continue;
        this.records.set(r.id, {
          id: r.id,
          name: sanitizeText(r.name, 40),
          ip: typeof r.ip === 'string' ? sanitizeText(r.ip, 45) : 'unknown',
          device: typeof r.device === 'string' ? sanitizeText(r.device, 80) : 'Unknown Device',
          location: typeof r.location === 'string' ? sanitizeText(r.location, 80) : 'Unknown',
          firstSeenAt: typeof r.firstSeenAt === 'number' ? r.firstSeenAt : Date.now(),
          lastSeenAt: typeof r.lastSeenAt === 'number' ? r.lastSeenAt : Date.now(),
          lastRoomCode: typeof r.lastRoomCode === 'string' ? sanitizeText(r.lastRoomCode, 12) : null,
          lastAction: r.lastAction ?? 'JOIN',
          sessionsCount: typeof r.sessionsCount === 'number' && r.sessionsCount > 0 ? r.sessionsCount : 1,
        });
      }
    } catch {
      this.records = new Map();
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 350);
    if (typeof this.saveTimer.unref === 'function') {
      this.saveTimer.unref();
    }
  }

  public saveNow(): void {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const list = Array.from(this.records.values())
        .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
        .slice(0, MAX_RECORDS);
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(list), 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // ignore non-fatal persistence errors
    }
  }

  /** Seed registry with any human players already persisted in active rooms on startup. */
  public backfillFromRooms(roomManager: RoomManager): void {
    let added = false;
    const rooms = roomManager.getAdminRoomsSnapshot();
    const now = Date.now();
    for (const room of rooms) {
      for (const p of room.players) {
        if (p.isBot) continue;
        const cleanName = sanitizeText(p.name, 40);
        if (!cleanName) continue;
        const exists = Array.from(this.records.values()).some(
          (r) => r.name.toLowerCase() === cleanName.toLowerCase(),
        );
        if (!exists) {
          const id = `${cleanName.toLowerCase()}::legacy`;
          this.records.set(id, {
            id,
            name: cleanName,
            ip: 'Recorded Pre-Update',
            device: 'Unknown Device',
            location: 'Unknown',
            firstSeenAt: now,
            lastSeenAt: now,
            lastRoomCode: room.code,
            lastAction: 'EXISTING_ROOM',
            sessionsCount: 1,
          });
          added = true;
        }
      }
    }
    if (added) this.saveNow();
  }

  public recordFromRequest(
    req: express.Request,
    params: {
      name: string | undefined | null;
      roomCode?: string | null;
      action: PlayerRegistrationAction;
    },
  ): void {
    const cleanName = sanitizeText(String(params.name ?? ''), 40);
    if (!cleanName) return;

    const ip = extractClientIp(req);
    const device = parseDeviceLabel(req.headers['user-agent']);
    const headerLoc = readHeaderLocation(req);
    const now = Date.now();
    const key = `${cleanName.toLowerCase()}::${ip}`;

    const existing = this.records.get(key);
    const initialLoc =
      headerLoc ??
      (isPrivateOrLocalIp(ip) ? 'Local Network' : this.getCachedLocation(ip) ?? existing?.location ?? 'Looking up...');

    if (existing) {
      existing.name = cleanName;
      existing.device = device;
      existing.location = headerLoc ?? (existing.location !== 'Unknown' ? existing.location : initialLoc);
      existing.lastSeenAt = now;
      existing.lastRoomCode = params.roomCode ? sanitizeText(params.roomCode, 12) : existing.lastRoomCode;
      existing.lastAction = params.action;
      existing.sessionsCount += 1;
    } else {
      // Remove legacy placeholder for the same nickname once we have real IP/device info
      const legacyKey = `${cleanName.toLowerCase()}::legacy`;
      if (this.records.has(legacyKey)) {
        this.records.delete(legacyKey);
      }
      this.records.set(key, {
        id: key,
        name: cleanName,
        ip,
        device,
        location: initialLoc,
        firstSeenAt: now,
        lastSeenAt: now,
        lastRoomCode: params.roomCode ? sanitizeText(params.roomCode, 12) : null,
        lastAction: params.action,
        sessionsCount: 1,
      });
    }

    // Prune oldest records if exceeding MAX_RECORDS
    if (this.records.size > MAX_RECORDS) {
      const sorted = Array.from(this.records.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
      this.records = new Map(sorted.slice(0, MAX_RECORDS).map((r) => [r.id, r]));
    }

    this.scheduleSave();

    // Non-blocking best-effort GeoIP lookup strictly for valid public IPs
    if (!headerLoc && !isPrivateOrLocalIp(ip)) {
      void this.resolveGeoIpAsync(ip);
    }
  }

  private getCachedLocation(ip: string): string | null {
    const cached = this.geoCache.get(ip);
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) {
      this.geoCache.delete(ip);
      return null;
    }
    return cached.label;
  }

  private async resolveGeoIpAsync(ip: string): Promise<void> {
    if (!net.isIP(ip) || isPrivateOrLocalIp(ip)) return;
    if (this.geoInFlight.has(ip)) return;
    const cached = this.getCachedLocation(ip);
    if (cached) {
      this.applyLocationToIp(ip, cached);
      return;
    }

    this.geoInFlight.add(ip);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEO_TIMEOUT_MS);
    try {
      const url = `https://ipwho.is/${encodeURIComponent(ip)}?fields=success,city,region,country_code,country`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`geo ${res.status}`);
      const data = (await res.json()) as {
        success?: boolean;
        city?: string;
        region?: string;
        country_code?: string;
        country?: string;
      };
      if (data.success) {
        const city = typeof data.city === 'string' ? sanitizeText(data.city, 40) : '';
        const cc = typeof data.country_code === 'string' ? sanitizeText(data.country_code, 8) : '';
        const country = typeof data.country === 'string' ? sanitizeText(data.country, 40) : '';
        const label = [city, cc || country].filter(Boolean).join(', ') || 'Unknown';
        this.geoCache.set(ip, { label, expiresAt: Date.now() + GEO_CACHE_TTL_MS });
        this.applyLocationToIp(ip, label);
      } else {
        this.geoCache.set(ip, { label: 'Unknown', expiresAt: Date.now() + 30 * 60 * 1000 });
        this.applyLocationToIp(ip, 'Unknown');
      }
    } catch {
      this.geoCache.set(ip, { label: 'Unknown', expiresAt: Date.now() + 15 * 60 * 1000 });
      this.applyLocationToIp(ip, 'Unknown');
    } finally {
      clearTimeout(timer);
      this.geoInFlight.delete(ip);
    }
  }

  private applyLocationToIp(ip: string, label: string): void {
    let changed = false;
    for (const r of this.records.values()) {
      if (r.ip === ip && (r.location === 'Looking up...' || r.location === 'Unknown')) {
        r.location = label;
        changed = true;
      }
    }
    if (changed) this.scheduleSave();
  }

  public getSnapshot(roomManager: RoomManager): PlayerRegistrySnapshot {
    const liveOnlineNames = new Set<string>();
    for (const room of roomManager.getAdminRoomsSnapshot()) {
      for (const p of room.players) {
        if (!p.isBot && p.connected) {
          liveOnlineNames.add(p.name.trim().toLowerCase());
        }
      }
    }

    const sorted = Array.from(this.records.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
    const uniqueIps = new Set<string>();
    const uniqueDevices = new Set<string>();
    let onlineNow = 0;

    const players: RegisteredPlayerView[] = sorted.map((r) => {
      const online = liveOnlineNames.has(r.name.trim().toLowerCase());
      if (online) onlineNow += 1;
      if (r.ip && r.ip !== 'unknown' && r.ip !== 'Recorded Pre-Update') uniqueIps.add(r.ip);
      if (r.device && r.device !== 'Unknown Device') uniqueDevices.add(r.device);
      return { ...r, online };
    });

    return {
      summary: {
        totalRegistered: players.length,
        onlineNow,
        uniqueIps: uniqueIps.size,
        uniqueDevices: uniqueDevices.size,
      },
      players,
    };
  }

  public getRegionInfoForRequest(req: express.Request): {
    regionCode: string;
    regionLabel: string;
    country: string;
    city: string;
  } {
    const pickHeader = (key: string) => {
      const v = req.headers[key];
      return typeof v === 'string' && v.trim() && v.trim().toUpperCase() !== 'ZZ'
        ? sanitizeText(v.trim(), 48)
        : '';
    };

    const headerCity = pickHeader('x-appengine-city') || pickHeader('x-vercel-ip-city') || pickHeader('cf-ipcity');
    const headerCC = (
      pickHeader('cf-ipcountry') ||
      pickHeader('x-appengine-country') ||
      pickHeader('x-vercel-ip-country')
    ).toUpperCase();

    const formatCountryName = (code: string): string => {
      if (!code || code.length !== 2) return code;
      try {
        const dn = new Intl.DisplayNames(['en'], { type: 'region' });
        return dn.of(code.toUpperCase()) ?? code;
      } catch {
        return code;
      }
    };

    const envRegionRaw = (
      process.env.GOOGLE_CLOUD_REGION ||
      process.env.K_REGION ||
      process.env.FLY_REGION ||
      ''
    ).trim();

    if (headerCC) {
      const country = formatCountryName(headerCC);
      return {
        regionCode: headerCC,
        regionLabel: headerCity ? `${headerCity}, ${country}` : country,
        country,
        city: headerCity,
      };
    }

    const ip = extractClientIp(req);
    if (!isPrivateOrLocalIp(ip)) {
      const cached = this.getCachedLocation(ip);
      if (cached && cached !== 'Unknown' && cached !== 'Looking up...') {
        // cached format is usually "City, CC" or "CC"
        const parts = cached.split(',').map((s) => s.trim()).filter(Boolean);
        const last = parts[parts.length - 1] ?? '';
        const cc = /^[A-Z]{2}$/i.test(last) ? last.toUpperCase() : '';
        const city = parts.length > 1 ? parts.slice(0, -1).join(', ') : '';
        const country = cc ? formatCountryName(cc) : last;
        return {
          regionCode: cc || 'GLOBAL',
          regionLabel: city ? `${city}, ${country}` : country,
          country,
          city,
        };
      }
      // Kick off non-blocking GeoIP lookup so the next ping returns accurate BD/IN/etc.
      void this.resolveGeoIpAsync(ip);
    }

    if (envRegionRaw) {
      const upper = envRegionRaw.toUpperCase();
      return {
        regionCode: upper.includes('ASIA-SOUTH') ? 'IN' : upper.includes('ASIA-EAST') ? 'TW' : upper.slice(0, 6),
        regionLabel: envRegionRaw,
        country: envRegionRaw,
        city: '',
      };
    }

    return {
      regionCode: isPrivateOrLocalIp(ip) ? 'LOCAL' : 'GLOBAL',
      regionLabel: isPrivateOrLocalIp(ip) ? 'Local Server' : 'Global Server',
      country: isPrivateOrLocalIp(ip) ? 'Local' : 'Global',
      city: '',
    };
  }

  public getOfflinePlayers(onlineNamesLower: Set<string>): Array<{ name: string; lastSeenAt: number }> {
    const byName = new Map<string, { name: string; lastSeenAt: number }>();
    for (const r of this.records.values()) {
      const clean = sanitizeText(r.name, 40);
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (onlineNamesLower.has(lower)) continue;
      const prev = byName.get(lower);
      if (!prev || r.lastSeenAt > prev.lastSeenAt) {
        byName.set(lower, { name: clean, lastSeenAt: r.lastSeenAt });
      }
    }
    return Array.from(byName.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }
}

