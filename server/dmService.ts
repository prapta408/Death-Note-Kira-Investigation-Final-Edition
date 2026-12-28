import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  isAuthorizedConsoleOwner,
  type MenuDirectMessage,
  type MenuDmThreadSummary,
} from '../shared/protocol.ts';

const MAX_MESSAGES_PER_THREAD = 120;
const MAX_MESSAGE_LENGTH = 400;

function sanitizeName(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24);
}

function sanitizeText(raw: string): string {
  return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, MAX_MESSAGE_LENGTH);
}

function threadKeyFor(aRaw: string, bRaw: string): string {
  const a = aRaw.trim().toLowerCase();
  const b = bRaw.trim().toLowerCase();
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

export class DmService {
  private readonly filePath: string | null;
  private threads = new Map<string, MenuDirectMessage[]>();

  constructor(options?: { persistPath?: string | null }) {
    this.filePath =
      options && 'persistPath' in options
        ? (options.persistPath ?? null)
        : path.resolve(process.cwd(), '.data', 'dms.json');
    this.load();
  }

  private load(): void {
    if (!this.filePath) return;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown;
      if (!raw || typeof raw !== 'object') return;
      for (const [key, list] of Object.entries(raw as Record<string, unknown>)) {
        if (!Array.isArray(list)) continue;
        const clean = list
          .filter((item): item is MenuDirectMessage => {
            if (!item || typeof item !== 'object') return false;
            const m = item as Partial<MenuDirectMessage>;
            return (
              typeof m.id === 'string' &&
              typeof m.fromName === 'string' &&
              typeof m.toName === 'string' &&
              typeof m.text === 'string' &&
              typeof m.createdAt === 'number'
            );
          })
          .map((m) => ({
            ...m,
            read: Boolean(m.read),
          }))
          .slice(-MAX_MESSAGES_PER_THREAD);
        if (clean.length > 0) {
          this.threads.set(key, clean);
        }
      }
    } catch {
      this.threads = new Map();
    }
  }

  private saveNow(): void {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const out: Record<string, MenuDirectMessage[]> = {};
      for (const [key, msgs] of this.threads.entries()) {
        out[key] = msgs;
      }
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(out), 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // ignore non-fatal persistence errors
    }
  }

  public sendMessage(params: {
    fromName: string;
    toName: string;
    text: string;
  }): { ok: true; message: MenuDirectMessage } | { ok: false; error: string } {
    const fromName = sanitizeName(params.fromName);
    const toName = sanitizeName(params.toName);
    const text = sanitizeText(params.text);

    if (fromName.length < 2) return { ok: false, error: 'Enter your player name first.' };
    if (toName.length < 2) return { ok: false, error: 'Enter a valid recipient nickname.' };
    if (fromName.toLowerCase() === toName.toLowerCase()) {
      return { ok: false, error: 'You cannot whisper to yourself.' };
    }
    if (!text) return { ok: false, error: 'Write a message first.' };

    const canonicalTo = isAuthorizedConsoleOwner(toName) ? 'PRAPTA' : toName;
    const canonicalFrom = isAuthorizedConsoleOwner(fromName) ? 'PRAPTA' : fromName;

    const msg: MenuDirectMessage = {
      id: `dm_${crypto.randomBytes(6).toString('hex')}`,
      fromName: canonicalFrom,
      toName: canonicalTo,
      text,
      createdAt: Date.now(),
      read: false,
    };

    const key = threadKeyFor(canonicalFrom, canonicalTo);
    const list = this.threads.get(key) ?? [];
    list.push(msg);
    if (list.length > MAX_MESSAGES_PER_THREAD) {
      list.splice(0, list.length - MAX_MESSAGES_PER_THREAD);
    }
    this.threads.set(key, list);
    this.saveNow();

    return { ok: true, message: msg };
  }

  public getConversation(
    playerNameRaw: string,
    peerNameRaw: string,
    markRead = true,
  ): MenuDirectMessage[] {
    const playerName = sanitizeName(playerNameRaw);
    const peerName = sanitizeName(peerNameRaw);
    if (!playerName || !peerName) return [];
    const key = threadKeyFor(playerName, peerName);
    const list = this.threads.get(key) ?? [];
    const selfLower = playerName.toLowerCase();

    if (markRead) {
      let changed = false;
      for (const m of list) {
        if (!m.read && m.toName.toLowerCase() === selfLower) {
          m.read = true;
          changed = true;
        }
      }
      if (changed) this.saveNow();
    }

    return list.slice(-MAX_MESSAGES_PER_THREAD);
  }

  public getThreads(playerNameRaw: string): { threads: MenuDmThreadSummary[]; totalUnread: number } {
    const playerName = sanitizeName(playerNameRaw);
    if (!playerName) return { threads: [], totalUnread: 0 };
    const selfLower = playerName.toLowerCase();

    const byPeer = new Map<string, MenuDmThreadSummary>();
    let totalUnread = 0;

    for (const list of this.threads.values()) {
      if (list.length === 0) continue;
      const sample = list[list.length - 1];
      const fromLower = sample.fromName.toLowerCase();
      const toLower = sample.toName.toLowerCase();
      if (fromLower !== selfLower && toLower !== selfLower) continue;

      const peerName = fromLower === selfLower ? sample.toName : sample.fromName;
      const peerLower = peerName.toLowerCase();
      const unreadCount = list.filter((m) => !m.read && m.toName.toLowerCase() === selfLower).length;
      totalUnread += unreadCount;

      byPeer.set(peerLower, {
        peerName,
        peerIsOwner: isAuthorizedConsoleOwner(peerName),
        lastMessage: sample,
        unreadCount,
      });
    }

    // Always ensure non-owners have a direct quick-whisper thread with the Game Owner (PRAPTA)
    if (!isAuthorizedConsoleOwner(playerName) && !byPeer.has('prapta')) {
      byPeer.set('prapta', {
        peerName: 'PRAPTA',
        peerIsOwner: true,
        lastMessage: null,
        unreadCount: 0,
      });
    }

    const threads = Array.from(byPeer.values()).sort((a, b) => {
      if (a.unreadCount > 0 && b.unreadCount === 0) return -1;
      if (a.unreadCount === 0 && b.unreadCount > 0) return 1;
      const aTime = a.lastMessage?.createdAt ?? 0;
      const bTime = b.lastMessage?.createdAt ?? 0;
      if (aTime !== bTime) return bTime - aTime;
      if (a.peerIsOwner && !b.peerIsOwner) return -1;
      if (!a.peerIsOwner && b.peerIsOwner) return 1;
      return a.peerName.localeCompare(b.peerName);
    });

    return { threads, totalUnread };
  }
}
