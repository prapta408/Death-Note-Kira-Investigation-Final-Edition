import type {
  HealthRegionInfo,
  PresencePlayerView,
  RoomInvitePayload,
  RoomSummary,
  RoomViewState,
} from '../../shared/protocol.ts';

export interface RoomSessionResponse {
  ok: boolean;
  token: string;
  roomCode: string;
  playerId: string;
  state: RoomViewState;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly requiresOwnerAuth: boolean;

  constructor(message: string, status: number, requiresOwnerAuth = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.requiresOwnerAuth = requiresOwnerAuth;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError('Could not reach the game server. Check your internet connection and try again.', 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg =
      data && typeof data.error === 'string'
        ? data.error
        : `Server error (${res.status}). Please try again.`;
    const requiresOwnerAuth = Boolean(data && typeof data === 'object' && data.requiresOwnerAuth);
    throw new ApiError(msg, res.status, requiresOwnerAuth);
  }
  if (!data || typeof data !== 'object') {
    throw new ApiError('Unexpected response from server. Refresh and try again.', res.status);
  }
  return data as T;
}

function ownerHeaders(ownerToken?: string | null): Record<string, string> {
  return ownerToken ? { Authorization: `Bearer ${ownerToken}` } : {};
}

export async function fetchHealthApi(): Promise<{ info: HealthRegionInfo; pingMs: number }> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? window.setTimeout(() => controller.abort(), 4500) : null;
  try {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const res = await fetch('/api/health', {
      cache: 'no-store',
      signal: controller?.signal,
    });
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!res.ok) {
      throw new Error(`health ${res.status}`);
    }
    const data = (await res.json()) as Partial<HealthRegionInfo>;
    return {
      pingMs: Math.max(1, Math.round(t1 - t0)),
      info: {
        ok: Boolean(data.ok),
        serverNow: typeof data.serverNow === 'number' ? data.serverNow : Date.now(),
        regionCode: typeof data.regionCode === 'string' && data.regionCode ? data.regionCode : 'GLOBAL',
        regionLabel: typeof data.regionLabel === 'string' && data.regionLabel ? data.regionLabel : 'Global Server',
        country: typeof data.country === 'string' ? data.country : '',
        city: typeof data.city === 'string' ? data.city : '',
      },
    };
  } finally {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
  }
}

export async function ownerLoginApi(password: string): Promise<string> {
  const data = await requestJson<{ ok?: boolean; token?: string; error?: string }>('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ nickname: 'PRAPTA', password }),
  });
  if (!data.token) {
    throw new ApiError(data.error ?? 'Access denied.', 401, true);
  }
  return data.token;
}

export async function fetchPresenceApi(): Promise<{
  online: PresencePlayerView[];
  offline: PresencePlayerView[];
}> {
  const data = await requestJson<{
    online?: PresencePlayerView[];
    offline?: PresencePlayerView[];
  }>('/api/presence', { cache: 'no-store' });
  return {
    online: Array.isArray(data.online) ? data.online : [],
    offline: Array.isArray(data.offline) ? data.offline : [],
  };
}

export async function sendRoomInviteApi(payload: {
  fromName: string;
  toName: string;
  roomCode: string;
  ownerToken?: string | null;
}): Promise<{ ok: boolean; deliveredLive: boolean; invite: RoomInvitePayload }> {
  return requestJson('/api/presence/invite', {
    method: 'POST',
    headers: ownerHeaders(payload.ownerToken),
    body: JSON.stringify({
      fromName: payload.fromName,
      toName: payload.toName,
      roomCode: payload.roomCode,
    }),
  });
}

export async function fetchRooms(query = ''): Promise<RoomSummary[]> {
  const q = encodeURIComponent(query.trim());
  const data = await requestJson<{ rooms: RoomSummary[] }>(`/api/rooms${q ? `?q=${q}` : ''}`);
  return data.rooms ?? [];
}

export async function createRoomApi(payload: {
  playerName: string;
  roomName: string;
  maxPlayers: number;
  investigationSeconds: number;
  votingSeconds: number;
  password?: string;
  ownerToken?: string | null;
}): Promise<RoomSessionResponse> {
  const { ownerToken, ...body } = payload;
  return requestJson<RoomSessionResponse>('/api/rooms', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
    body: JSON.stringify(body),
  });
}

export async function joinRoomApi(payload: {
  code: string;
  playerName: string;
  password?: string;
  ownerToken?: string | null;
}): Promise<RoomSessionResponse> {
  const { ownerToken, ...body } = payload;
  return requestJson<RoomSessionResponse>('/api/rooms/join', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
    body: JSON.stringify(body),
  });
}

export async function quickMatchApi(
  playerName: string,
  ownerToken?: string | null,
): Promise<RoomSessionResponse> {
  return requestJson<RoomSessionResponse>('/api/rooms/quick-match', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
    body: JSON.stringify({ playerName }),
  });
}

export async function fetchSessionApi(token: string): Promise<RoomSessionResponse> {
  return requestJson<RoomSessionResponse>('/api/rooms/session', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
}

export async function reconnectRoomApi(payload: {
  code: string;
  playerName: string;
  password?: string;
  ownerToken?: string | null;
}): Promise<RoomSessionResponse> {
  const { ownerToken, ...body } = payload;
  return requestJson<RoomSessionResponse>('/api/rooms/reconnect', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
    body: JSON.stringify(body),
  });
}

export async function leaveRoomApi(token: string): Promise<void> {
  await fetch('/api/rooms/leave', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  }).catch(() => {});
}

export async function fetchProfileApi(
  targetName: string,
  viewerName?: string | null,
): Promise<import('../../shared/profileRank.ts').PlayerProfileView> {
  const q = viewerName ? `?viewer=${encodeURIComponent(viewerName.trim())}` : '';
  const data = await requestJson<{ profile: import('../../shared/profileRank.ts').PlayerProfileView }>(
    `/api/profile/${encodeURIComponent(targetName.trim())}${q}`,
    { cache: 'no-store' },
  );
  return data.profile;
}

export async function toggleProfileLikeApi(
  targetName: string,
  viewerName: string,
  ownerToken?: string | null,
): Promise<import('../../shared/profileRank.ts').PlayerProfileView> {
  const data = await requestJson<{ profile: import('../../shared/profileRank.ts').PlayerProfileView }>(
    `/api/profile/${encodeURIComponent(targetName.trim())}/like`,
    {
      method: 'POST',
      headers: ownerHeaders(ownerToken),
      body: JSON.stringify({ viewerName }),
    },
  );
  return data.profile;
}

export async function selectAvatarApi(
  playerName: string,
  avatarId: import('../../shared/profileRank.ts').AvatarId,
  ownerToken?: string | null,
): Promise<import('../../shared/profileRank.ts').PlayerProfileView> {
  const data = await requestJson<{ ok: boolean; profile: import('../../shared/profileRank.ts').PlayerProfileView }>(
    '/api/profile/avatar',
    {
      method: 'POST',
      headers: ownerHeaders(ownerToken),
      body: JSON.stringify({ playerName, avatarId }),
    },
  );
  return data.profile;
}

export async function uploadCustomAvatarApi(
  playerName: string,
  dataUrl: string,
  ownerToken?: string | null,
): Promise<import('../../shared/profileRank.ts').PlayerProfileView> {
  const data = await requestJson<{ ok: boolean; profile: import('../../shared/profileRank.ts').PlayerProfileView }>(
    '/api/profile/custom-avatar',
    {
      method: 'POST',
      headers: ownerHeaders(ownerToken),
      body: JSON.stringify({ playerName, dataUrl }),
    },
  );
  return data.profile;
}

export async function unequipAvatarApi(
  playerName: string,
  ownerToken?: string | null,
): Promise<import('../../shared/profileRank.ts').PlayerProfileView> {
  const data = await requestJson<{ ok: boolean; profile: import('../../shared/profileRank.ts').PlayerProfileView }>(
    '/api/profile/unequip-avatar',
    {
      method: 'POST',
      headers: ownerHeaders(ownerToken),
      body: JSON.stringify({ playerName }),
    },
  );
  return data.profile;
}

export interface ClientAccountInfo {
  id: string;
  playerName: string;
  accountType: 'LOCAL' | 'GUEST';
  role: 'OWNER' | 'ADMIN' | 'PLAYER';
  permissions: {
    mic: 'granted' | 'denied' | 'prompt' | 'unknown';
    notifications: 'granted' | 'denied' | 'prompt' | 'unknown';
  };
}

export async function registerLocalAccountApi(payload: {
  playerName: string;
  password: string;
}): Promise<ClientAccountInfo> {
  const data = await requestJson<{ ok: boolean; account: ClientAccountInfo }>('/api/account/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.account;
}

export async function loginLocalAccountApi(payload: {
  playerName: string;
  password: string;
}): Promise<ClientAccountInfo> {
  const data = await requestJson<{ ok: boolean; account: ClientAccountInfo }>('/api/account/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.account;
}

export async function guestAccountApi(playerName: string): Promise<ClientAccountInfo> {
  const data = await requestJson<{ ok: boolean; account: ClientAccountInfo }>('/api/account/guest', {
    method: 'POST',
    body: JSON.stringify({ playerName }),
  });
  return data.account;
}

export async function syncPermissionsApi(payload: {
  playerName: string;
  mic?: string;
  notifications?: string;
  ownerToken?: string | null;
}): Promise<void> {
  await requestJson('/api/account/permissions', {
    method: 'POST',
    headers: ownerHeaders(payload.ownerToken),
    body: JSON.stringify({
      playerName: payload.playerName,
      mic: payload.mic,
      notifications: payload.notifications,
    }),
  }).catch(() => {});
}

export async function fetchFriendsApi(
  playerName: string,
): Promise<import('../../shared/profileRank.ts').FriendsSummaryView> {
  return requestJson<import('../../shared/profileRank.ts').FriendsSummaryView>(
    `/api/friends?name=${encodeURIComponent(playerName.trim())}`,
    { cache: 'no-store' },
  );
}

export async function sendFriendRequestApi(
  fromName: string,
  toName: string,
  ownerToken?: string | null,
): Promise<{ ok: boolean; status: string; friends: import('../../shared/profileRank.ts').FriendsSummaryView }> {
  return requestJson('/api/friends/request', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
    body: JSON.stringify({ fromName, toName }),
  });
}

export async function acceptFriendRequestApi(
  playerName: string,
  requesterName: string,
  ownerToken?: string | null,
): Promise<{ ok: boolean; status: string; friends: import('../../shared/profileRank.ts').FriendsSummaryView }> {
  return requestJson('/api/friends/accept', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
    body: JSON.stringify({ playerName, requesterName }),
  });
}

export async function declineFriendRequestApi(
  playerName: string,
  requesterName: string,
  ownerToken?: string | null,
): Promise<{ ok: boolean; status: string; friends: import('../../shared/profileRank.ts').FriendsSummaryView }> {
  return requestJson('/api/friends/decline', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
    body: JSON.stringify({ playerName, requesterName }),
  });
}

export async function removeFriendApi(
  playerName: string,
  friendName: string,
  ownerToken?: string | null,
): Promise<{ ok: boolean; status: string; friends: import('../../shared/profileRank.ts').FriendsSummaryView }> {
  return requestJson('/api/friends/remove', {
    method: 'POST',
    headers: ownerHeaders(ownerToken),
    body: JSON.stringify({ playerName, friendName }),
  });
}

export async function fetchDmThreadsApi(
  playerName: string,
): Promise<{
  threads: import('../../shared/protocol.ts').MenuDmThreadSummary[];
  totalUnread: number;
}> {
  return requestJson(
    `/api/dms/threads?name=${encodeURIComponent(playerName.trim())}`,
    { cache: 'no-store' },
  );
}

export async function fetchDmThreadApi(
  playerName: string,
  peerName: string,
): Promise<{ messages: import('../../shared/protocol.ts').MenuDirectMessage[] }> {
  return requestJson(
    `/api/dms/thread?name=${encodeURIComponent(playerName.trim())}&peer=${encodeURIComponent(peerName.trim())}`,
    { cache: 'no-store' },
  );
}

export async function sendMenuDmApi(payload: {
  fromName: string;
  toName: string;
  text: string;
  ownerToken?: string | null;
}): Promise<{ ok: boolean; message: import('../../shared/protocol.ts').MenuDirectMessage }> {
  return requestJson('/api/dms/send', {
    method: 'POST',
    headers: ownerHeaders(payload.ownerToken),
    body: JSON.stringify({
      fromName: payload.fromName,
      toName: payload.toName,
      text: payload.text,
    }),
  });
}
