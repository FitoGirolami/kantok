import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchNativeCompanionTapChunk,
  fetchNativeStatus,
  loadSongInNativeEngine,
  probeNativeEngineHealth,
  sendNativeParams,
  sendNativeTransport,
} from '../nativeEngineClient';
import { clearStoredEngineToken, saveStoredEngineToken } from '../../rockvox/localEngineClient';

describe('KANTOK Native Engine Client (127.0.0.1:47893)', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    store.clear();
  });

  it('detecta salud del motor nativo cuando responde kantok-native-engine', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          service: 'kantok-native-engine',
          version: '1.0.0-exp.1',
          ready: true,
          driverMode: 'WASAPI (cpal Pro Audio)',
          outputDevice: 'Focusrite USB Audio',
          sampleRate: 48000,
          bufferSize: 64,
        }),
      })
    );

    const h = await probeNativeEngineHealth();
    expect(h.available).toBe(true);
    expect(h.ready).toBe(true);
    expect(h.sampleRate).toBe(48000);
    expect(h.bufferSize).toBe(64);
  });

  it('cae silenciosamente a available=false cuando el motor nativo no responde', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const h = await probeNativeEngineHealth();
    expect(h.available).toBe(false);
    expect(h.ready).toBe(false);
  });

  it('exige token Bearer almacenado para consultar estado o cargar canciones', async () => {
    clearStoredEngineToken();
    const statusNoToken = await fetchNativeStatus();
    expect(statusNoToken).toBeNull();

    const loadNoToken = await loadSongInNativeEngine('14-ciudad-baig-n.rockvox');
    expect(loadNoToken.ok).toBe(false);
  });

  it('envía cabecera Bearer correcta para transporte y parámetros en modo Native', async () => {
    saveStoredEngineToken('test_native_token_1234567890');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        service: 'kantok-native-engine',
        playing: true,
        micEnabled: true,
        preset: 'live',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const tr = await sendNativeTransport('play');
    expect(tr?.playing).toBe(true);
    const pr = await sendNativeParams({ preset: 'live', micEnabled: true, micVolume: 0.7 });
    expect(pr?.micEnabled).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstCallHeaders = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<
      string,
      string
    >;
    expect(firstCallHeaders.Authorization).toBe('Bearer test_native_token_1234567890');
  });

  it('decodifica correctamente el tap binario estéreo (voz procesada + música) para Remote Companion', async () => {
    saveStoredEngineToken('test_native_token_1234567890');
    const interleaved = new Float32Array([0.25, -0.5, 0.75, 0.1, -0.3, 0.4]);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        headers: {
          get: (k: string) =>
            k === 'X-Sample-Rate' ? '48000' : k === 'X-Asio-Active' ? 'true' : '3',
        },
        arrayBuffer: async () => interleaved.buffer,
      })
    );

    const chunk = await fetchNativeCompanionTapChunk();
    expect(chunk).not.toBeNull();
    expect(chunk?.sampleRate).toBe(48000);
    expect(chunk?.asioActive).toBe(true);
    expect(chunk?.frames).toBe(3);
    expect(chunk?.voiceSamples[0]).toBeCloseTo(0.25, 5);
    expect(chunk?.musicSamples[0]).toBeCloseTo(-0.5, 5);
    expect(chunk?.voiceSamples[1]).toBeCloseTo(0.75, 5);
    expect(chunk?.musicSamples[2]).toBeCloseTo(0.4, 5);
  });
});
