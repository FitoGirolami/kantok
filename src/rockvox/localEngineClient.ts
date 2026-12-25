/**
 * Cliente híbrido para conectar https://kantok.app (o localhost) con KANTOK Local Engine
 * en 127.0.0.1:47891 de forma segura y autorizada (CORS estricto + Private Network Access + Bearer Token).
 *
 * - Nunca expone el token en parámetros de query ni en logs de red remotos.
 * - Soporta vinculación mediante código de 6 dígitos (POST /api/pair) o enlace local #local_token=.
 * - Cuando KANTOK Local Engine no está activo, cae silenciosamente a modo público (o dev local).
 */

import type { LocalLibraryResponse } from '../types/rockvox';

export const DEFAULT_LOCAL_ENGINE_URL = 'http://127.0.0.1:47891';
const STORAGE_TOKEN_KEY = 'kantok_local_engine_token_v1';
const STORAGE_DEVICE_ID_KEY = 'kantok_local_device_id_v1';
const STORAGE_URL_KEY = 'kantok_local_engine_url_v1';

export interface AuthorizedLocalDevice {
  deviceId: string;
  label: string;
  role: string;
  createdAt: string;
  lastSeenAt: string;
  revoked: boolean;
}

export type LocalEngineConnectionState =
  | 'disconnected'
  | 'pairing_required'
  | 'connected_engine'
  | 'connected_dev';

export interface LocalEngineStatus {
  state: LocalEngineConnectionState;
  engineUrl: string;
  version: string | null;
  readyCount: number;
  totalCount: number;
  queueStatus: string | null;
}

export function getLocalEngineUrl(): string {
  if (typeof window === 'undefined') return DEFAULT_LOCAL_ENGINE_URL;
  try {
    const saved = window.localStorage.getItem(STORAGE_URL_KEY);
    if (saved && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(saved)) {
      return saved;
    }
  } catch {
    // ignorar
  }
  return DEFAULT_LOCAL_ENGINE_URL;
}

export function getStoredEngineToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(STORAGE_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveStoredEngineToken(token: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_TOKEN_KEY, token.trim());
  } catch {
    // ignorar
  }
}

export function clearStoredEngineToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_TOKEN_KEY);
    window.localStorage.removeItem(STORAGE_DEVICE_ID_KEY);
  } catch {
    // ignorar
  }
}

export function getStoredDeviceId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(STORAGE_DEVICE_ID_KEY);
  } catch {
    return null;
  }
}

export function saveStoredDeviceId(deviceId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_DEVICE_ID_KEY, deviceId.trim());
  } catch {
    // ignorar
  }
}

function buildEngineAuthHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  const devId = getStoredDeviceId();
  if (devId) {
    headers['X-Kantok-Device-Id'] = devId;
  }
  return headers;
}

function detectLocalBrowserLabel(): string {
  if (typeof navigator === 'undefined') return 'Computadora local';
  const ua = navigator.userAgent || '';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : 'Navegador';
  const os = /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'macOS' : 'PC';
  return `${os} · ${browser}`;
}

/**
 * Extrae y consume #local_token=<token> o #qr_pair=<qrToken> del fragmento URL
 * (nunca enviado al servidor remoto), guarda el token y limpia la barra de direcciones.
 */
export function consumeUrlFragmentToken(): string | null {
  if (typeof window === 'undefined') return null;
  const rawHash = window.location.hash || '';
  if (!rawHash.includes('local_token=') && !rawHash.includes('qr_pair=')) return null;
  const params = new URLSearchParams(rawHash.replace(/^#/, ''));
  const token = params.get('local_token')?.trim() || null;
  const qrPair = params.get('qr_pair')?.trim() || null;
  if (token && token.length >= 16) {
    saveStoredEngineToken(token);
    params.delete('local_token');
    const remaining = params.toString();
    const cleanUrl = `${window.location.pathname}${window.location.search}${remaining ? `#${remaining}` : ''}`;
    try {
      window.history.replaceState(null, '', cleanUrl);
    } catch {
      // ignorar
    }
    return token;
  }
  if (qrPair && qrPair.length >= 12) {
    // Canjear en segundo plano el token QR temporal
    params.delete('qr_pair');
    const remaining = params.toString();
    const cleanUrl = `${window.location.pathname}${window.location.search}${remaining ? `#${remaining}` : ''}`;
    try {
      window.history.replaceState(null, '', cleanUrl);
    } catch {
      // ignorar
    }
    void redeemLocalQrToken(qrPair);
  }
  return null;
}

export async function redeemLocalQrToken(qrToken: string): Promise<boolean> {
  const engineUrl = getLocalEngineUrl();
  try {
    const res = await fetchWithTimeout(
      `${engineUrl}/api/pair/qr`,
      {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qrToken: qrToken.trim(), deviceLabel: detectLocalBrowserLabel() }),
      },
      3000
    );
    const data = (await res.json()) as { ok?: boolean; token?: string; deviceId?: string };
    if (res.ok && data.ok && data.token) {
      saveStoredEngineToken(data.token);
      if (data.deviceId) saveStoredDeviceId(data.deviceId);
      return true;
    }
  } catch {
    // ignorar
  }
  return false;
}

export async function autoPairLocalDevice(signal?: AbortSignal): Promise<string | null> {
  const engineUrl = getLocalEngineUrl();
  try {
    const res = await fetchWithTimeout(
      `${engineUrl}/api/pair/local-auto`,
      {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceLabel: detectLocalBrowserLabel() }),
        signal,
      },
      2500
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; token?: string; deviceId?: string };
    if (data.ok && data.token) {
      saveStoredEngineToken(data.token);
      if (data.deviceId) saveStoredDeviceId(data.deviceId);
      return data.token;
    }
  } catch {
    // ignorar
  }
  return null;
}

export async function fetchAuthorizedLocalDevices(): Promise<AuthorizedLocalDevice[]> {
  const engineUrl = getLocalEngineUrl();
  const token = getStoredEngineToken();
  if (!token) return [];
  try {
    const res = await fetchWithTimeout(
      `${engineUrl}/api/devices`,
      {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        headers: buildEngineAuthHeaders(token),
      },
      2500
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { devices?: AuthorizedLocalDevice[] };
    return Array.isArray(data.devices) ? data.devices : [];
  } catch {
    return [];
  }
}

export async function revokeAuthorizedLocalDevice(
  deviceId?: string,
  all = false
): Promise<AuthorizedLocalDevice[] | null> {
  const engineUrl = getLocalEngineUrl();
  const token = getStoredEngineToken();
  if (!token) return null;
  try {
    const res = await fetchWithTimeout(
      `${engineUrl}/api/devices/revoke`,
      {
        method: 'POST',
        mode: 'cors',
        headers: {
          ...buildEngineAuthHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ deviceId, all }),
      },
      2500
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { devices?: AuthorizedLocalDevice[] };
    if (all || (deviceId && deviceId === getStoredDeviceId())) {
      clearStoredEngineToken();
    }
    return Array.isArray(data.devices) ? data.devices : [];
  } catch {
    return null;
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 2200
): Promise<Response> {
  const controller = new AbortController();
  const external = init.signal;
  const onExternalAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
    if (external) external.removeEventListener('abort', onExternalAbort);
  }
}

export interface HybridLibraryFetchResult {
  status: LocalEngineStatus;
  library: LocalLibraryResponse | null;
}

/**
 * Detecta automáticamente KANTOK Local Engine en 127.0.0.1:47891 (válido desde https://kantok.app)
 * o el middleware de desarrollo local en Vite. Nunca produce errores intrusivos si no está activo.
 */
export async function probeAndFetchHybridLibrary(
  signal?: AbortSignal
): Promise<HybridLibraryFetchResult> {
  const engineUrl = getLocalEngineUrl();

  // 1. Intentar conexión con KANTOK Local Engine (127.0.0.1:47891)
  try {
    const healthRes = await fetchWithTimeout(
      `${engineUrl}/health`,
      {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        signal,
      },
      1800
    );

    if (healthRes.ok) {
      const health = (await healthRes.json()) as {
        service?: string;
        version?: string;
        readyCount?: number;
        totalCount?: number;
        queueStatus?: string;
      };

      if (health.service === 'kantok-local-engine') {
        let token = getStoredEngineToken();
        // Vinculación local inmediata en esta PC (elimina códigos manuales de 6 dígitos)
        if (!token && (health as { localAutoPairSupported?: boolean }).localAutoPairSupported) {
          token = await autoPairLocalDevice(signal);
        }
        if (token) {
          const libRes = await fetchWithTimeout(
            `${engineUrl}/api/library`,
            {
              method: 'GET',
              mode: 'cors',
              cache: 'no-store',
              headers: buildEngineAuthHeaders(token),
              signal,
            },
            3500
          );

          if (libRes.ok) {
            const library = (await libRes.json()) as LocalLibraryResponse;
            return {
              status: {
                state: 'connected_engine',
                engineUrl,
                version: health.version ?? null,
                readyCount: library.queue.completed,
                totalCount: library.queue.totalDetected,
                queueStatus: library.queue.status,
              },
              library,
            };
          }

          if (libRes.status === 401) {
            clearStoredEngineToken();
          }
        }

        return {
          status: {
            state: 'pairing_required',
            engineUrl,
            version: health.version ?? null,
            readyCount: health.readyCount ?? 0,
            totalCount: health.totalCount ?? 0,
            queueStatus: health.queueStatus ?? null,
          },
          library: null,
        };
      }
    }
  } catch {
    // Motor local no activo o no accesible: continuar limpiamente
  }

  // 2. Respaldo en entorno local de desarrollo Vite (/corpus/procesados/ vía /__local_pilot__)
  if (import.meta.env.DEV) {
    try {
      const devRes = await fetchWithTimeout(
        '/__local_pilot__/library',
        { method: 'GET', cache: 'no-store', signal },
        2000
      );
      if (devRes.ok) {
        const library = (await devRes.json()) as LocalLibraryResponse;
        if (library && Array.isArray(library.songs)) {
          return {
            status: {
              state: 'connected_dev',
              engineUrl: '/__local_pilot__',
              version: 'dev',
              readyCount: library.queue.completed,
              totalCount: library.queue.totalDetected,
              queueStatus: library.queue.status,
            },
            library,
          };
        }
      }
    } catch {
      // ignorar
    }
  }

  return {
    status: {
      state: 'disconnected',
      engineUrl,
      version: null,
      readyCount: 0,
      totalCount: 0,
      queueStatus: null,
    },
    library: null,
  };
}

/** Intercambia el código de vinculación de 6 dígitos (o token) por autorización persistente. */
export async function pairWithLocalEngine(
  code: string
): Promise<{ ok: boolean; error?: string }> {
  const engineUrl = getLocalEngineUrl();
  try {
    const res = await fetchWithTimeout(
      `${engineUrl}/api/pair`,
      {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim() }),
      },
      3500
    );
    const data = (await res.json()) as { ok?: boolean; token?: string; error?: string };
    if (res.ok && data.ok && data.token) {
      saveStoredEngineToken(data.token);
      return { ok: true };
    }
    return { ok: false, error: data.error || 'Código incorrecto.' };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'No se pudo conectar con KANTOK Local Engine en 127.0.0.1:47891.',
    };
  }
}

/** Sube un archivo de audio al motor local autorizado (inicia procesamiento GPU automáticamente). */
export async function uploadAudioToHybridEngine(
  file: File,
  connectionState: LocalEngineConnectionState
): Promise<{
  ok: boolean;
  filename?: string;
  alreadyExists?: boolean;
  processingStarted?: boolean;
  error?: string;
}> {
  if (connectionState === 'connected_engine') {
    const engineUrl = getLocalEngineUrl();
    const token = getStoredEngineToken();
    if (!token) {
      return { ok: false, error: 'Autorización requerida para enviar canciones al motor local.' };
    }
    try {
      const res = await fetch(`${engineUrl}/api/upload`, {
        method: 'POST',
        mode: 'cors',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': file.type || 'application/octet-stream',
          'X-Filename': encodeURIComponent(file.name),
        },
        body: file,
      });
      const data = (await res.json()) as {
        ok?: boolean;
        filename?: string;
        alreadyExists?: boolean;
        processingStarted?: boolean;
        error?: string;
      };
      return {
        ok: Boolean(res.ok && data.ok),
        filename: data.filename,
        alreadyExists: data.alreadyExists,
        processingStarted: data.processingStarted,
        error: data.error,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Error al enviar canción a KANTOK Local Engine.',
      };
    }
  }

  if (connectionState === 'connected_dev') {
    try {
      const res = await fetch('/__local_pilot__/upload', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-Filename': encodeURIComponent(file.name),
        },
        body: file,
      });
      const data = (await res.json()) as {
        ok?: boolean;
        filename?: string;
        alreadyExists?: boolean;
        error?: string;
      };
      return {
        ok: Boolean(res.ok && data.ok),
        filename: data.filename,
        alreadyExists: data.alreadyExists,
        error: data.error,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'No se pudo subir el archivo en modo local.',
      };
    }
  }

  return { ok: false, error: 'Motor local no conectado.' };
}
