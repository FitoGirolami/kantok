/**
 * Cliente seguro para KANTOK Native Audio Engine 1.0 (127.0.0.1:47893).
 *
 * - Autenticación explícita Bearer Token compartida con KANTOK Local Engine.
 * - CORS estricto + Private Network Access para operar de forma transparente desde https://kantok.app.
 * - Detección automática no intrusiva y conmutación segura de respaldo al motor Web.
 */

import { getStoredEngineToken } from '../rockvox/localEngineClient';
import type { VoiceProfileId } from '../types/kantokVoice';

export type NativePresetParam = VoiceProfileId | 'intensa';

export const DEFAULT_NATIVE_ENGINE_URL = 'http://127.0.0.1:47893';

export type AudioEngineMode = 'web' | 'native';

export interface NativeEngineHealth {
  available: boolean;
  ready: boolean;
  version: string | null;
  backendType: string | null;
  asioActive: boolean;
  asioFallbackReason: string | null;
  driverMode: string | null;
  outputDevice: string | null;
  sampleRate: number | null;
  bufferSize: number | null;
}

export interface NativeSafetySnapshot {
  feedbackDetected: boolean;
  feedbackAutoMuted: boolean;
  feedbackAutoMuteCount: number;
  feedbackPeakHz: number;
  feedbackNotchCount?: number;
  feedbackGainMultiplier?: number;
  clippingMic: boolean;
  limiterReductionDb: number;
}

export interface NativeEngineStatus {
  service: string;
  version: string;
  ready: boolean;
  streamRunning: boolean;
  deviceDisconnected: boolean;
  driverMode: string;
  outputDevice: string;
  inputDevice: string;
  sampleRate: number;
  bufferSize: number;
  reportedDriverLatencyMs: number;
  algorithmicLatencyMs: number;
  activeSongId: string | null;
  activePackageFolder: string | null;
  playing: boolean;
  currentTimeSec: number;
  durationSec: number;
  micEnabled: boolean;
  guideVocalEnabled: boolean;
  panicMute: boolean;
  preset: NativePresetParam;
  songTransposeSemitones?: number;
  voicePitchShiftSemitones?: number;
  formantShiftSemitones?: number;
  micVolume: number;
  musicVolume: number;
  callbackCpuPct: number;
  callbackTimeUs: number;
  xrunCount: number;
  callbacksTotal: number;
  voiced: boolean;
  inputFreqHz?: number;
  appliedCents: number;
  safety: NativeSafetySnapshot;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 1500
): Promise<Response> {
  const controller = new AbortController();
  const ext = init.signal;
  const onAbort = () => controller.abort();
  if (ext) {
    if (ext.aborted) controller.abort();
    else ext.addEventListener('abort', onAbort, { once: true });
  }
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
    if (ext) ext.removeEventListener('abort', onAbort);
  }
}

function authHeaders(): Record<string, string> {
  const token = getStoredEngineToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function probeNativeEngineHealth(
  signal?: AbortSignal,
  baseUrl = DEFAULT_NATIVE_ENGINE_URL
): Promise<NativeEngineHealth> {
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/health`,
      { method: 'GET', mode: 'cors', cache: 'no-store', signal },
      1200
    );
    if (res.ok) {
      const data = (await res.json()) as {
        service?: string;
        version?: string;
        ready?: boolean;
        backendType?: string;
        asioActive?: boolean;
        asioFallbackReason?: string | null;
        driverMode?: string;
        outputDevice?: string;
        sampleRate?: number;
        bufferSize?: number;
      };
      if (data.service === 'kantok-native-engine') {
        return {
          available: true,
          ready: Boolean(data.ready),
          version: data.version ?? null,
          backendType: data.backendType ?? null,
          asioActive: Boolean(data.asioActive),
          asioFallbackReason: data.asioFallbackReason ?? null,
          driverMode: data.driverMode ?? null,
          outputDevice: data.outputDevice ?? null,
          sampleRate: data.sampleRate ?? null,
          bufferSize: data.bufferSize ?? null,
        };
      }
    }
  } catch {
    // Motor local no activo: caer silenciosamente al motor Web
  }
  return {
    available: false,
    ready: false,
    version: null,
    backendType: null,
    asioActive: false,
    asioFallbackReason: null,
    driverMode: null,
    outputDevice: null,
    sampleRate: null,
    bufferSize: null,
  };
}

export async function fetchNativeStatus(
  signal?: AbortSignal,
  baseUrl = DEFAULT_NATIVE_ENGINE_URL
): Promise<NativeEngineStatus | null> {
  const token = getStoredEngineToken();
  if (!token) return null;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/native/status`,
      {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
        signal,
      },
      1500
    );
    if (!res.ok) return null;
    return (await res.json()) as NativeEngineStatus;
  } catch {
    return null;
  }
}

export async function loadSongInNativeEngine(
  packageFolder: string,
  baseUrl = DEFAULT_NATIVE_ENGINE_URL
): Promise<{ ok: boolean; durationSec?: number; error?: string }> {
  const token = getStoredEngineToken();
  if (!token) {
    return { ok: false, error: 'Vincula KANTOK Local Engine primero para autorizar el motor nativo.' };
  }
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/native/load-song`,
      {
        method: 'POST',
        mode: 'cors',
        headers: authHeaders(),
        body: JSON.stringify({ packageFolder }),
      },
      12000
    );
    const data = (await res.json()) as { ok?: boolean; durationSec?: number; error?: string };
    return { ok: Boolean(res.ok && data.ok), durationSec: data.durationSec, error: data.error };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo cargar la canción en el motor nativo.',
    };
  }
}

export async function sendNativeTransport(
  action: 'play' | 'pause' | 'restart' | 'seek',
  positionSec?: number,
  baseUrl = DEFAULT_NATIVE_ENGINE_URL
): Promise<NativeEngineStatus | null> {
  if (!getStoredEngineToken()) return null;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/native/transport`,
      {
        method: 'POST',
        mode: 'cors',
        headers: authHeaders(),
        body: JSON.stringify({ action, positionSec }),
      },
      2000
    );
    if (!res.ok) return null;
    return (await res.json()) as NativeEngineStatus;
  } catch {
    return null;
  }
}

export async function sendNativeParams(
  params: {
    preset?: NativePresetParam;
    micEnabled?: boolean;
    micVolume?: number;
    musicVolume?: number;
    guideVocalEnabled?: boolean;
    companionTapEnabled?: boolean;
    panicMute?: boolean;
    resetFeedbackMute?: boolean;
    songTransposeSemitones?: number;
    voicePitchShiftSemitones?: number;
    formantShiftSemitones?: number;
    pitchIntensity?: number;
    retuneSpeedMs?: number;
    naturalness?: number;
    depth?: number;
    brightness?: number;
    reverbAmount?: number;
    compressionAmount?: number;
    saturationAmount?: number;
    doublerAmount?: number;
  },
  baseUrl = DEFAULT_NATIVE_ENGINE_URL
): Promise<NativeEngineStatus | null> {
  if (!getStoredEngineToken()) return null;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/native/params`,
      {
        method: 'POST',
        mode: 'cors',
        headers: authHeaders(),
        body: JSON.stringify(params),
      },
      2000
    );
    if (!res.ok) return null;
    return (await res.json()) as NativeEngineStatus;
  } catch {
    return null;
  }
}

export interface NativeCompanionTapChunk {
  sampleRate: number;
  frames: number;
  asioActive: boolean;
  voiceSamples: Float32Array;
  musicSamples: Float32Array;
}

export async function setNativeCompanionTapEnabled(
  enabled: boolean,
  baseUrl = DEFAULT_NATIVE_ENGINE_URL
): Promise<boolean> {
  if (!getStoredEngineToken()) return false;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/native/companion-tap`,
      {
        method: 'POST',
        mode: 'cors',
        headers: authHeaders(),
        body: JSON.stringify({ enabled }),
      },
      2000
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchNativeCompanionTapChunk(
  baseUrl = DEFAULT_NATIVE_ENGINE_URL
): Promise<NativeCompanionTapChunk | null> {
  const token = getStoredEngineToken();
  if (!token) return null;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/native/companion-tap`,
      {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      },
      1200
    );
    if (!res.ok) return null;
    const sr = Number(res.headers.get('X-Sample-Rate') || '48000') || 48000;
    const asioActive = res.headers.get('X-Asio-Active') === 'true';
    const buf = await res.arrayBuffer();
    const interleaved = new Float32Array(buf);
    const frames = Math.floor(interleaved.length / 2);
    const voiceSamples = new Float32Array(frames);
    const musicSamples = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      voiceSamples[i] = interleaved[i * 2];
      musicSamples[i] = interleaved[i * 2 + 1];
    }
    return { sampleRate: sr, frames, asioActive, voiceSamples, musicSamples };
  } catch {
    return null;
  }
}

export interface NativeLoopbackResult {
  ok: boolean;
  asioActive: boolean;
  measurement: {
    detected: boolean;
    sample_rate: number;
    measured_samples: number | null;
    measured_ms: number | null;
    peak_ratio: number;
    note: string;
  };
}

export async function runNativeLoopbackCalibration(
  baseUrl = DEFAULT_NATIVE_ENGINE_URL
): Promise<NativeLoopbackResult | null> {
  if (!getStoredEngineToken()) return null;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/native/calibrate`,
      {
        method: 'POST',
        mode: 'cors',
        headers: authHeaders(),
        body: '{}',
      },
      4500
    );
    if (!res.ok) return null;
    return (await res.json()) as NativeLoopbackResult;
  } catch {
    return null;
  }
}
