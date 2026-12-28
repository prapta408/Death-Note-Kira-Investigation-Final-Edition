import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isAuthorizedConsoleOwner } from '../shared/protocol.ts';

export type AccountType = 'LOCAL' | 'GUEST';
export type AccountRole = 'OWNER' | 'ADMIN' | 'PLAYER';
export type PermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

export interface AccountPermissions {
  mic: PermissionState;
  notifications: PermissionState;
}

interface StoredAccount {
  id: string;
  playerName: string;
  accountType: AccountType;
  role: AccountRole;
  salt: string | null;
  passwordHash: string | null;
  permissions: AccountPermissions;
  ip: string;
  device: string;
  createdAt: number;
  lastLoginAt: number;
}

export interface PublicAccountView {
  id: string;
  playerName: string;
  accountType: AccountType;
  role: AccountRole;
  permissions: AccountPermissions;
  createdAt: number;
  lastLoginAt: number;
}

export interface AdminAccountView extends PublicAccountView {
  ip: string;
  device: string;
}

function sanitizeName(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24);
}

function sanitizePerm(val: unknown): PermissionState {
  if (val === 'granted' || val === 'denied' || val === 'prompt') return val;
  return 'granted';
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

function verifyPassword(password: string, salt: string, expectedHex: string): boolean {
  const derived = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export class AccountService {
  private readonly filePath: string | null;
  private accountsByName = new Map<string, StoredAccount>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options?: { persistPath?: string | null }) {
    this.filePath =
      options && 'persistPath' in options
        ? (options.persistPath ?? null)
        : path.resolve(process.cwd(), '.data', 'accounts.json');
    this.load();
    // Ensure owner account is always recorded in the Ryuk Panel account list
    if (!this.accountsByName.has('prapta')) {
      this.accountsByName.set('prapta', {
        id: 'OWN_PRAPTA',
        playerName: 'PRAPTA',
        accountType: 'LOCAL',
        role: 'OWNER',
        salt: null,
        passwordHash: null,
        permissions: { mic: 'granted', notifications: 'granted' },
        ip: 'Owner',
        device: 'Verified Owner',
        createdAt: Date.now(),
        lastLoginAt: Date.now(),
      });
      this.saveNow();
    }
  }

  private load(): void {
    if (!this.filePath) return;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown;
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const a = item as Partial<StoredAccount> & { accountType?: string };
        if (typeof a.playerName !== 'string' || !a.playerName.trim()) continue;
        const cleanName = sanitizeName(a.playerName);
        const rawType = String(a.accountType ?? '');
        const migratedType: AccountType =
          rawType === 'LOCAL' || rawType === 'GMAIL' || (a.salt && a.passwordHash)
            ? 'LOCAL'
            : 'GUEST';
        this.accountsByName.set(cleanName.toLowerCase(), {
          id: typeof a.id === 'string' && a.id ? a.id : `acc_${crypto.randomBytes(4).toString('hex')}`,
          playerName: cleanName,
          accountType: migratedType,
          role: isAuthorizedConsoleOwner(cleanName)
            ? 'OWNER'
            : a.role === 'ADMIN'
              ? 'ADMIN'
              : 'PLAYER',
          salt: typeof a.salt === 'string' ? a.salt : null,
          passwordHash: typeof a.passwordHash === 'string' ? a.passwordHash : null,
          permissions: {
            mic: sanitizePerm(a.permissions?.mic),
            notifications: sanitizePerm(a.permissions?.notifications),
          },
          ip: typeof a.ip === 'string' ? a.ip.slice(0, 80) : 'Unknown',
          device: typeof a.device === 'string' ? a.device.slice(0, 120) : 'Unknown',
          createdAt: typeof a.createdAt === 'number' ? a.createdAt : Date.now(),
          lastLoginAt: typeof a.lastLoginAt === 'number' ? a.lastLoginAt : Date.now(),
        });
      }
    } catch {
      this.accountsByName = new Map();
    }
  }

  private scheduleSave(): void {
    if (!this.filePath || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 250);
    if (typeof this.saveTimer.unref === 'function') this.saveTimer.unref();
  }

  public saveNow(): void {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Array.from(this.accountsByName.values())), 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // ignore non-fatal persistence errors
    }
  }

  private toPublic(acc: StoredAccount): PublicAccountView {
    return {
      id: acc.id,
      playerName: acc.playerName,
      accountType: acc.accountType,
      role: acc.role,
      permissions: { ...acc.permissions },
      createdAt: acc.createdAt,
      lastLoginAt: acc.lastLoginAt,
    };
  }

  public registerLocal(params: {
    playerName: string;
    password: string;
    ip?: string;
    device?: string;
  }): { ok: boolean; account?: PublicAccountView; error?: string } {
    const cleanName = sanitizeName(params.playerName);
    const password = String(params.password ?? '');

    if (cleanName.length < 2) {
      return { ok: false, error: 'Nickname must be at least 2 characters.' };
    }
    if (isAuthorizedConsoleOwner(cleanName)) {
      return { ok: false, error: 'PRAPTA is reserved for the owner. Use owner password login.' };
    }
    if (password.length < 4) {
      return { ok: false, error: 'Password must be at least 4 characters.' };
    }

    const lowerName = cleanName.toLowerCase();
    const existing = this.accountsByName.get(lowerName);
    if (existing && existing.accountType === 'LOCAL' && existing.passwordHash) {
      return { ok: false, error: 'That nickname already has an account. Switch to Sign In.' };
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const acc: StoredAccount = {
      id: existing?.id ?? `acc_${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
      playerName: cleanName,
      accountType: 'LOCAL',
      role: existing?.role ?? 'PLAYER',
      salt,
      passwordHash: hashPassword(password, salt),
      permissions: { mic: 'granted', notifications: 'granted' },
      ip: (params.ip ?? 'Local').slice(0, 80),
      device: (params.device ?? 'Unknown').slice(0, 120),
      createdAt: existing?.createdAt ?? Date.now(),
      lastLoginAt: Date.now(),
    };
    this.accountsByName.set(lowerName, acc);
    this.scheduleSave();
    return { ok: true, account: this.toPublic(acc) };
  }

  public loginLocal(params: {
    playerName: string;
    password: string;
    ip?: string;
    device?: string;
  }): { ok: boolean; account?: PublicAccountView; error?: string } {
    const cleanName = sanitizeName(params.playerName);
    const password = String(params.password ?? '');
    if (cleanName.length < 2 || !password) {
      return { ok: false, error: 'Enter your nickname and password.' };
    }
    if (isAuthorizedConsoleOwner(cleanName)) {
      return { ok: false, error: 'PRAPTA is protected. Sign in via owner password prompt.' };
    }

    const found = this.accountsByName.get(cleanName.toLowerCase());
    if (!found || found.accountType !== 'LOCAL' || !found.salt || !found.passwordHash) {
      return { ok: false, error: 'Invalid nickname or password.' };
    }
    if (!verifyPassword(password, found.salt, found.passwordHash)) {
      return { ok: false, error: 'Invalid nickname or password.' };
    }

    found.lastLoginAt = Date.now();
    if (params.ip) found.ip = params.ip.slice(0, 80);
    if (params.device) found.device = params.device.slice(0, 120);
    this.scheduleSave();
    return { ok: true, account: this.toPublic(found) };
  }

  public createOrResumeGuest(params: {
    playerName: string;
    ip?: string;
    device?: string;
  }): { ok: boolean; account?: PublicAccountView; error?: string } {
    const cleanName = sanitizeName(params.playerName);
    if (cleanName.length < 2) return { ok: false, error: 'Nickname must be at least 2 characters.' };
    if (isAuthorizedConsoleOwner(cleanName)) {
      return { ok: false, error: 'PRAPTA is reserved for the owner.' };
    }

    const lower = cleanName.toLowerCase();
    const existing = this.accountsByName.get(lower);
    if (existing) {
      if (existing.accountType === 'LOCAL' && existing.passwordHash) {
        return { ok: false, error: 'This nickname is password-protected. Please sign in with your password.' };
      }
      existing.lastLoginAt = Date.now();
      if (params.ip) existing.ip = params.ip.slice(0, 80);
      if (params.device) existing.device = params.device.slice(0, 120);
      this.scheduleSave();
      return { ok: true, account: this.toPublic(existing) };
    }

    const acc: StoredAccount = {
      id: `gst_${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
      playerName: cleanName,
      accountType: 'GUEST',
      role: 'PLAYER',
      salt: null,
      passwordHash: null,
      permissions: { mic: 'granted', notifications: 'granted' },
      ip: (params.ip ?? 'Local').slice(0, 80),
      device: (params.device ?? 'Unknown').slice(0, 120),
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
    };
    this.accountsByName.set(lower, acc);
    this.scheduleSave();
    return { ok: true, account: this.toPublic(acc) };
  }

  public updatePermissions(params: {
    playerName: string;
    mic?: unknown;
    notifications?: unknown;
    ip?: string;
    device?: string;
  }): PublicAccountView | null {
    const cleanName = sanitizeName(params.playerName);
    if (!cleanName) return null;
    const lower = cleanName.toLowerCase();
    let acc = this.accountsByName.get(lower);
    if (!acc) {
      acc = {
        id: isAuthorizedConsoleOwner(cleanName) ? 'OWN_PRAPTA' : `gst_${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
        playerName: cleanName,
        accountType: isAuthorizedConsoleOwner(cleanName) ? 'LOCAL' : 'GUEST',
        role: isAuthorizedConsoleOwner(cleanName) ? 'OWNER' : 'PLAYER',
        salt: null,
        passwordHash: null,
        permissions: { mic: 'granted', notifications: 'granted' },
        ip: (params.ip ?? 'Local').slice(0, 80),
        device: (params.device ?? 'Unknown').slice(0, 120),
        createdAt: Date.now(),
        lastLoginAt: Date.now(),
      };
      this.accountsByName.set(lower, acc);
    }
    if (params.mic !== undefined) acc.permissions.mic = sanitizePerm(params.mic);
    if (params.notifications !== undefined) acc.permissions.notifications = sanitizePerm(params.notifications);
    acc.lastLoginAt = Date.now();
    this.scheduleSave();
    return this.toPublic(acc);
  }

  public setRole(playerName: string, role: AccountRole): boolean {
    const cleanName = sanitizeName(playerName);
    const acc = this.accountsByName.get(cleanName.toLowerCase());
    if (!acc || isAuthorizedConsoleOwner(acc.playerName)) return false;
    acc.role = role === 'ADMIN' ? 'ADMIN' : 'PLAYER';
    this.scheduleSave();
    return true;
  }

  public getAdminAccountsSnapshot(): {
    summary: { total: number; local: number; guest: number; admins: number; micAllowed: number; notifAllowed: number };
    accounts: AdminAccountView[];
  } {
    const accounts: AdminAccountView[] = Array.from(this.accountsByName.values())
      .map((a) => ({
        ...this.toPublic(a),
        ip: a.ip,
        device: a.device,
      }))
      .sort((a, b) => {
        if (a.role === 'OWNER' && b.role !== 'OWNER') return -1;
        if (b.role === 'OWNER' && a.role !== 'OWNER') return 1;
        return b.lastLoginAt - a.lastLoginAt;
      });

    return {
      summary: {
        total: accounts.length,
        local: accounts.filter((a) => a.accountType === 'LOCAL').length,
        guest: accounts.filter((a) => a.accountType === 'GUEST').length,
        admins: accounts.filter((a) => a.role === 'ADMIN' || a.role === 'OWNER').length,
        micAllowed: accounts.filter((a) => a.permissions.mic === 'granted').length,
        notifAllowed: accounts.filter((a) => a.permissions.notifications === 'granted').length,
      },
      accounts,
    };
  }
}
