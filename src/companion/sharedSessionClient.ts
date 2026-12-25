/**
 * Cliente unificado para KANTOK Modo Karaoke Compartido + Monitor Personal vía QR único.
 * - Host PC (127.0.0.1:47892 con X-Host-Secret): sincroniza letras en vivo, gestiona cola y revoca invitados.
 * - Invitado móvil Android/iOS (misma red Wi-Fi, X-Guest-Token recordado en localStorage):
 *   explora la biblioteca local de la sesión, busca, agrega canciones a la cola, sigue letras
 *   sincronizadas y activa opcionalmente el monitor personal experimental WebRTC.
 */

import { DEFAULT_COMPANION_BRIDGE_URL } from './webrtcCompanion';

const GUEST_TOKEN_STORAGE_KEY = 'kantok_shared_guest_token_v1';

export interface SharedSessionSong {
  songId: string;
  packageFolder: string;
  title: string;
  artist: string;
  durationSec: number;
}

export interface SharedQueueItem {
  queueItemId: string;
  songId: string;
  packageFolder: string;
  title: string;
  artist: string;
  durationSec: number;
  requestedBy: string;
  addedAtEpochMs: number;
}

export interface SharedNowPlaying {
  songId: string | null;
  title: string;
  artist: string;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  lines: Array<{ id: string | number; startSec: number; endSec: number; text: string }>;
  updatedAtEpochMs: number;
}

export interface SharedGuestDevice {
  guestId: string;
  deviceLabel: string;
  clientIp: string;
  lastSeenEpochMs: number;
  revoked: boolean;
}

export interface SharedKaraokeState {
  ok: boolean;
  sessionActive: boolean;
  sessionId?: string;
  library: SharedSessionSong[];
  queue: SharedQueueItem[];
  nowPlaying: SharedNowPlaying | null;
  monitorStatus?: string;
  pendingPlayRequest?: SharedQueueItem | null;
  guests?: SharedGuestDevice[];
}

export function getStoredGuestToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(GUEST_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveStoredGuestToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GUEST_TOKEN_STORAGE_KEY, token.trim());
  } catch {
    // ignorar
  }
}

export function clearStoredGuestToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(GUEST_TOKEN_STORAGE_KEY);
  } catch {
    // ignorar
  }
}

// --- Funciones del Anfitrión PC (127.0.0.1:47892) ---

export async function fetchHostKaraokeState(
  sessionId: string,
  hostSecret: string,
  bridgeUrl = DEFAULT_COMPANION_BRIDGE_URL
): Promise<SharedKaraokeState | null> {
  try {
    const res = await fetch(
      `${bridgeUrl}/api/karaoke/state?sessionId=${encodeURIComponent(sessionId)}`,
      {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        headers: { 'X-Host-Secret': hostSecret },
      }
    );
    if (!res.ok) return null;
    return (await res.json()) as SharedKaraokeState;
  } catch {
    return null;
  }
}

export async function syncHostNowPlaying(
  sessionId: string,
  hostSecret: string,
  nowPlaying: {
    songId: string | null;
    title: string;
    artist: string;
    isPlaying: boolean;
    currentTimeSec: number;
    durationSec: number;
    lines: Array<{ id: string | number; startSec: number; endSec: number; text: string }>;
  },
  bridgeUrl = DEFAULT_COMPANION_BRIDGE_URL
): Promise<boolean> {
  try {
    const res = await fetch(`${bridgeUrl}/api/karaoke/host/sync`, {
      method: 'POST',
      mode: 'cors',
      headers: { 'Content-Type': 'application/json', 'X-Host-Secret': hostSecret },
      body: JSON.stringify({ sessionId, ...nowPlaying }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function hostQueueAction(
  sessionId: string,
  hostSecret: string,
  action: 'pop' | 'remove' | 'clear' | 'consume_play_request',
  queueItemId = '',
  bridgeUrl = DEFAULT_COMPANION_BRIDGE_URL
): Promise<{ ok: boolean; item: SharedQueueItem | null; queue: SharedQueueItem[] } | null> {
  try {
    const res = await fetch(`${bridgeUrl}/api/karaoke/host/queue/action`, {
      method: 'POST',
      mode: 'cors',
      headers: { 'Content-Type': 'application/json', 'X-Host-Secret': hostSecret },
      body: JSON.stringify({ sessionId, action, queueItemId }),
    });
    if (!res.ok) return null;
    return (await res.json()) as {
      ok: boolean;
      item: SharedQueueItem | null;
      queue: SharedQueueItem[];
    };
  } catch {
    return null;
  }
}

export async function hostRevokeGuest(
  sessionId: string,
  hostSecret: string,
  guestId?: string,
  all = false,
  bridgeUrl = DEFAULT_COMPANION_BRIDGE_URL
): Promise<boolean> {
  try {
    const res = await fetch(`${bridgeUrl}/api/karaoke/host/revoke`, {
      method: 'POST',
      mode: 'cors',
      headers: { 'Content-Type': 'application/json', 'X-Host-Secret': hostSecret },
      body: JSON.stringify({ sessionId, guestId, all }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// --- Funciones del Invitado Móvil (Android / iOS en LAN Wi-Fi) ---

export async function joinSharedKaraokeSession(
  signalBase: string,
  opts: { sessionId: string; inviteToken?: string; guestToken?: string | null; deviceLabel: string }
): Promise<{
  ok: boolean;
  sessionId?: string;
  guestId?: string;
  guestToken?: string;
  deviceLabel?: string;
  remembered?: boolean;
  error?: string;
}> {
  try {
    const res = await fetch(`${signalBase}/api/karaoke/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: opts.sessionId,
        inviteToken: opts.inviteToken || '',
        guestToken: opts.guestToken || '',
        deviceLabel: opts.deviceLabel,
      }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      sessionId?: string;
      guestId?: string;
      guestToken?: string;
      deviceLabel?: string;
      remembered?: boolean;
      error?: string;
    };
    if (res.ok && data.ok && data.guestToken) {
      saveStoredGuestToken(data.guestToken);
      return {
        ok: true,
        sessionId: data.sessionId,
        guestId: data.guestId,
        guestToken: data.guestToken,
        deviceLabel: data.deviceLabel,
        remembered: Boolean(data.remembered),
      };
    }
    if (res.status === 401) {
      clearStoredGuestToken();
    }
    return { ok: false, error: data.error || 'No se pudo unir a la sesión QR.' };
  } catch {
    return { ok: false, error: 'No se pudo conectar con la PC anfitriona en la red Wi-Fi local.' };
  }
}

export async function fetchGuestKaraokeState(
  signalBase: string,
  sessionId: string,
  guestToken: string
): Promise<{ status: number; data: SharedKaraokeState | null }> {
  try {
    const res = await fetch(
      `${signalBase}/api/karaoke/state?sessionId=${encodeURIComponent(sessionId)}`,
      {
        method: 'GET',
        cache: 'no-store',
        headers: { 'X-Guest-Token': guestToken },
      }
    );
    if (!res.ok) {
      if (res.status === 401) clearStoredGuestToken();
      return { status: res.status, data: null };
    }
    return { status: res.status, data: (await res.json()) as SharedKaraokeState };
  } catch {
    return { status: 0, data: null };
  }
}

export async function addSongToSharedQueue(
  signalBase: string,
  sessionId: string,
  guestToken: string,
  songId: string,
  playNow = false
): Promise<{ ok: boolean; queue?: SharedQueueItem[]; error?: string }> {
  try {
    const res = await fetch(`${signalBase}/api/karaoke/queue/add`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Guest-Token': guestToken,
      },
      body: JSON.stringify({ sessionId, songId, playNow }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      queue?: SharedQueueItem[];
      error?: string;
    };
    return { ok: Boolean(res.ok && data.ok), queue: data.queue, error: data.error };
  } catch {
    return { ok: false, error: 'Error de red al agregar canción.' };
  }
}

export async function activateGuestPersonalMonitor(
  signalBase: string,
  sessionId: string,
  guestToken: string
): Promise<{ ok: boolean; clientToken?: string; error?: string }> {
  try {
    const res = await fetch(`${signalBase}/api/karaoke/monitor/activate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Guest-Token': guestToken,
      },
      body: JSON.stringify({ sessionId }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      clientToken?: string;
      error?: string;
    };
    return { ok: Boolean(res.ok && data.ok), clientToken: data.clientToken, error: data.error };
  } catch {
    return { ok: false, error: 'No se pudo activar el monitor personal.' };
  }
}
