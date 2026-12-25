import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activateGuestPersonalMonitor,
  addSongToSharedQueue,
  fetchGuestKaraokeState,
  getStoredGuestToken,
  joinSharedKaraokeSession,
} from '../sharedSessionClient';

describe('KANTOK Shared Karaoke Session & Single-QR Client', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('autoriza y recuerda el dispositivo invitado al escanear el QR único', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          sessionId: 'sess123',
          guestId: 'guest_abc',
          guestToken: 'guest_secret_token_xyz',
          deviceLabel: 'Android · Chrome',
          remembered: false,
        }),
      })
    );

    const res = await joinSharedKaraokeSession('http://192.168.1.31:47892', {
      sessionId: 'sess123',
      inviteToken: 'qr_invite_tok',
      deviceLabel: 'Android · Chrome',
    });

    expect(res.ok).toBe(true);
    expect(res.guestToken).toBe('guest_secret_token_xyz');
    expect(getStoredGuestToken()).toBe('guest_secret_token_xyz');
  });

  it('limpia el token recordado cuando el anfitrión revoca el dispositivo (401)', async () => {
    store.set('kantok_shared_guest_token_v1', 'revoked_token');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ ok: false, error: 'Revocado' }),
      })
    );

    const res = await fetchGuestKaraokeState('http://192.168.1.31:47892', 'sess123', 'revoked_token');
    expect(res.status).toBe(401);
    expect(getStoredGuestToken()).toBeNull();
  });

  it('agrega canciones a la cola y activa el monitor personal en 1 toque', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          queue: [
            {
              queueItemId: 'q_1',
              songId: 'demo',
              packageFolder: 'demo.rockvox',
              title: 'Tema Local',
              artist: 'Banda',
              durationSec: 180,
              requestedBy: 'iOS · Safari',
              addedAtEpochMs: Date.now(),
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          clientToken: 'guest_secret_token_xyz',
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const added = await addSongToSharedQueue(
      'http://192.168.1.31:47892',
      'sess123',
      'guest_secret_token_xyz',
      'demo',
      true
    );
    expect(added.ok).toBe(true);
    expect(added.queue?.length).toBe(1);

    const mon = await activateGuestPersonalMonitor(
      'http://192.168.1.31:47892',
      'sess123',
      'guest_secret_token_xyz'
    );
    expect(mon.ok).toBe(true);
    expect(mon.clientToken).toBe('guest_secret_token_xyz');
  });
});
