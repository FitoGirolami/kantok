import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Headphones,
  ListMusic,
  Loader2,
  MicOff,
  Music2,
  Play,
  Plus,
  Radio,
  Search,
  Volume2,
  Wifi,
  WifiOff,
  AlertTriangle,
  X,
} from 'lucide-react';
import {
  activateGuestPersonalMonitor,
  addSongToSharedQueue,
  clearStoredGuestToken,
  fetchGuestKaraokeState,
  getStoredGuestToken,
  joinSharedKaraokeSession,
  type SharedNowPlaying,
  type SharedQueueItem,
  type SharedSessionSong,
} from '../companion/sharedSessionClient';
import {
  type CompanionDataMessage,
  type CompanionHeadphoneMode,
  type CompanionSyncPayload,
} from '../companion/types';
import { tuneOpusLowLatencySdp } from '../companion/webrtcCompanion';
import { findActiveLyricsIndex } from '../rockvox/lrcParser';
import { KantokLogo } from './KantokLogo';

function detectMobileLabel(): string {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/i.test(ua)
    ? 'iOS'
    : /Android/i.test(ua)
      ? 'Android'
      : /Windows/i.test(ua)
        ? 'Windows'
        : 'Móvil';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : 'Browser';
  return `${os} · ${browser}`;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  return `${Math.floor(safe / 60)}:${(safe % 60).toString().padStart(2, '0')}`;
}

type MobileTab = 'library' | 'stage' | 'monitor';

/**
 * Experiencia móvil unificada mediante UN ÚNICO QR (Android e iOS, sin app ni cuentas):
 * 1. Biblioteca musical compartida de la sesión local (buscar y elegir canciones).
 * 2. Cola de karaoke en vivo + Letras sincronizadas en tiempo real.
 * 3. Monitor personal inalámbrico experimental (WebRTC P2P LAN con micrófono del teléfono siempre desactivado).
 *
 * El anfitrión conserva el control exclusivo de volumen general, micrófono, reproducción y cierre.
 */
export function MobileCompanionView() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const initialSid = params.get('sid') || '';
  const initialInvite = params.get('invite') || params.get('pin') || '';
  const signalBase = useMemo(() => {
    const custom = params.get('signal');
    if (custom && /^http:\/\/(127\.0\.0\.1|localhost|192\.168\.|10\.|172\.)/.test(custom)) {
      return custom.replace(/\/$/, '');
    }
    return window.location.origin;
  }, [params]);

  const [activeTab, setActiveTab] = useState<MobileTab>('library');
  const [sessionId, setSessionId] = useState(initialSid);
  const [guestToken, setGuestToken] = useState<string | null>(() => getStoredGuestToken());
  const [sessionStatus, setSessionStatus] = useState<
    'joining' | 'ready' | 'revoked' | 'closed' | 'error'
  >('joining');
  const [statusError, setStatusError] = useState<string | null>(null);

  // Biblioteca compartida, cola y letras en vivo
  const [library, setLibrary] = useState<SharedSessionSong[]>([]);
  const [queue, setQueue] = useState<SharedQueueItem[]>([]);
  const [nowPlaying, setNowPlaying] = useState<SharedNowPlaying | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [addedSongIds, setAddedSongIds] = useState<Record<string, boolean>>({});
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Monitor personal WebRTC opcional (1 toque desde la pestaña Monitor)
  const [monitorPhase, setMonitorPhase] = useState<
    'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error'
  >('idle');
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [voiceVolume, setVoiceVolume] = useState(1.0);
  const [musicVolume, setMusicVolume] = useState(0.75);
  const [headphoneMode, setHeadphoneMode] = useState<CompanionHeadphoneMode>('wired');
  const [rtcSyncState, setRtcSyncState] = useState<CompanionSyncPayload | null>(null);

  const clientTokenRef = useRef<string | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const voiceGainRef = useRef<GainNode | null>(null);
  const musicGainRef = useRef<GainNode | null>(null);
  const voiceAudioElRef = useRef<HTMLAudioElement | null>(null);
  const musicAudioElRef = useRef<HTMLAudioElement | null>(null);
  const trackMapRef = useRef<{ voiceTrackId: string; musicTrackId: string } | null>(null);
  const receivedTracksRef = useRef<MediaStreamTrack[]>([]);
  const answeredGenRef = useRef<number>(0);
  const addedHostIceRef = useRef<number>(0);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);

  // 1. Autorización automática al escanear el QR único (o reutilización de dispositivo recordado)
  useEffect(() => {
    let cancelled = false;
    const connect = async () => {
      setSessionStatus('joining');
      setStatusError(null);
      const savedTok = getStoredGuestToken();
      const res = await joinSharedKaraokeSession(signalBase, {
        sessionId: initialSid,
        inviteToken: initialInvite,
        guestToken: savedTok,
        deviceLabel: detectMobileLabel(),
      });
      if (cancelled) return;
      if (res.ok && res.guestToken && res.sessionId) {
        setGuestToken(res.guestToken);
        setSessionId(res.sessionId);
        setSessionStatus('ready');
        // Limpiar el token temporal de invitación de la URL tras autorizar
        if (initialInvite) {
          try {
            const clean = `${window.location.pathname}?companion=1&sid=${encodeURIComponent(res.sessionId)}`;
            window.history.replaceState(null, '', clean);
          } catch {
            // ignorar
          }
        }
      } else {
        setSessionStatus('error');
        setStatusError(res.error || 'Escanea el código QR mostrado en la PC anfitriona.');
      }
    };
    void connect();
    return () => {
      cancelled = true;
    };
  }, [signalBase, initialSid, initialInvite]);

  // 2. Sondeo ligero de biblioteca compartida, cola y letras sincronizadas en vivo
  useEffect(() => {
    if (sessionStatus !== 'ready' || !guestToken || !sessionId) return;
    let cancelled = false;
    const poll = async () => {
      const res = await fetchGuestKaraokeState(signalBase, sessionId, guestToken);
      if (cancelled) return;
      if (res.status === 401) {
        clearStoredGuestToken();
        setGuestToken(null);
        setSessionStatus('revoked');
        return;
      }
      if (res.data) {
        if (!res.data.sessionActive) {
          setSessionStatus('closed');
          return;
        }
        setLibrary(res.data.library || []);
        setQueue(res.data.queue || []);
        setNowPlaying(res.data.nowPlaying || null);
      }
    };
    void poll();
    const ms = activeTab === 'stage' ? 600 : 2500;
    const id = window.setInterval(() => void poll(), ms);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [sessionStatus, guestToken, sessionId, signalBase, activeTab]);

  // --- Mezclador de audio móvil (WebRTC recvonly, micrófono del teléfono SIEMPRE apagado) ---
  const ensureMobileAudioMixer = useCallback(async (): Promise<AudioContext> => {
    if (!audioCtxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      const vGain = ctx.createGain();
      const mGain = ctx.createGain();
      vGain.gain.value = voiceVolume;
      mGain.gain.value = musicVolume;
      vGain.connect(ctx.destination);
      mGain.connect(ctx.destination);
      audioCtxRef.current = ctx;
      voiceGainRef.current = vGain;
      musicGainRef.current = mGain;
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => {});
    }
    setAudioUnlocked(audioCtxRef.current.state === 'running');
    return audioCtxRef.current;
  }, [voiceVolume, musicVolume]);

  const attachTracksToMixer = useCallback(async () => {
    const ctx = await ensureMobileAudioMixer();
    const tracks = receivedTracksRef.current;
    if (tracks.length === 0) return;

    const map = trackMapRef.current;
    const voiceTrack =
      (map ? tracks.find((t) => t.id === map.voiceTrackId) : null) || tracks[0] || null;
    const musicTrack =
      (map ? tracks.find((t) => t.id === map.musicTrackId) : null) || tracks[1] || null;

    if (voiceTrack && voiceGainRef.current) {
      const vs = new MediaStream([voiceTrack]);
      if (voiceAudioElRef.current) {
        voiceAudioElRef.current.srcObject = vs;
        voiceAudioElRef.current.muted = true;
        void voiceAudioElRef.current.play().catch(() => {});
      }
      try {
        const src = ctx.createMediaStreamSource(vs);
        src.connect(voiceGainRef.current);
      } catch {
        if (voiceAudioElRef.current) {
          voiceAudioElRef.current.muted = false;
          voiceAudioElRef.current.volume = Math.min(1, voiceVolume);
        }
      }
    }

    if (musicTrack && musicGainRef.current) {
      const ms = new MediaStream([musicTrack]);
      if (musicAudioElRef.current) {
        musicAudioElRef.current.srcObject = ms;
        musicAudioElRef.current.muted = true;
        void musicAudioElRef.current.play().catch(() => {});
      }
      try {
        const src = ctx.createMediaStreamSource(ms);
        src.connect(musicGainRef.current);
      } catch {
        if (musicAudioElRef.current) {
          musicAudioElRef.current.muted = false;
          musicAudioElRef.current.volume = Math.min(1, musicVolume);
        }
      }
    }
  }, [ensureMobileAudioMixer, voiceVolume, musicVolume]);

  useEffect(() => {
    if (voiceGainRef.current && audioCtxRef.current) {
      voiceGainRef.current.gain.setTargetAtTime(voiceVolume, audioCtxRef.current.currentTime, 0.015);
    }
  }, [voiceVolume]);

  useEffect(() => {
    if (musicGainRef.current && audioCtxRef.current) {
      musicGainRef.current.gain.setTargetAtTime(musicVolume, audioCtxRef.current.currentTime, 0.015);
    }
  }, [musicVolume]);

  const acceptOffer = useCallback(
    async (offer: RTCSessionDescriptionInit, generation: number) => {
      if (pcRef.current) {
        try {
          pcRef.current.close();
        } catch {
          // ignorar
        }
      }
      receivedTracksRef.current = [];
      addedHostIceRef.current = 0;

      const pc = new RTCPeerConnection({ iceServers: [] });
      pcRef.current = pc;

      pc.ontrack = (ev) => {
        if (ev.track.kind === 'audio') {
          const rx = ev.receiver as RTCRtpReceiver & {
            jitterBufferTarget?: number | null;
            playoutDelayHint?: number;
          };
          try {
            if (rx && 'jitterBufferTarget' in rx) rx.jitterBufferTarget = 15;
            if (rx && 'playoutDelayHint' in rx) rx.playoutDelayHint = 0.015;
          } catch {
            // ignorar
          }
          receivedTracksRef.current.push(ev.track);
          void attachTracksToMixer();
        }
      };

      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        dcRef.current = dc;
        dc.onmessage = (mEv) => {
          try {
            const msg = JSON.parse(String(mEv.data)) as CompanionDataMessage;
            if (msg.type === 'track_map') {
              trackMapRef.current = {
                voiceTrackId: msg.voiceTrackId,
                musicTrackId: msg.musicTrackId,
              };
              void attachTracksToMixer();
            } else if (msg.type === 'sync_state') {
              setRtcSyncState(msg);
            }
          } catch {
            // ignorar
          }
        };
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && clientTokenRef.current) {
          void fetch(`${signalBase}/signal/client/ice`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Client-Token': clientTokenRef.current,
            },
            body: JSON.stringify({ sessionId, candidate: ev.candidate.toJSON() }),
          }).catch(() => {});
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setMonitorPhase('connected');
          setMonitorError(null);
        } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
          setMonitorPhase('reconnecting');
        }
      };

      await pc.setRemoteDescription(offer);
      const answer = await pc.createAnswer();
      const tunedAnswer: RTCSessionDescriptionInit = {
        type: answer.type,
        sdp: answer.sdp ? tuneOpusLowLatencySdp(answer.sdp) : answer.sdp,
      };
      await pc.setLocalDescription(tunedAnswer);
      answeredGenRef.current = generation;

      if (clientTokenRef.current) {
        await fetch(`${signalBase}/signal/client/answer`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Token': clientTokenRef.current,
          },
          body: JSON.stringify({ sessionId, sdp: tunedAnswer }),
        });
      }
    },
    [attachTracksToMixer, sessionId, signalBase]
  );

  // Sondeo WebRTC solo cuando el invitado activa el monitor personal
  useEffect(() => {
    if (monitorPhase !== 'connecting' && monitorPhase !== 'connected' && monitorPhase !== 'reconnecting') {
      return;
    }
    const tok = clientTokenRef.current;
    if (!tok || !sessionId) return;
    let cancelled = false;
    const pollRtc = async () => {
      try {
        const res = await fetch(
          `${signalBase}/signal/client/state?sessionId=${encodeURIComponent(sessionId)}`,
          {
            method: 'GET',
            cache: 'no-store',
            headers: { 'X-Client-Token': tok },
          }
        );
        if (cancelled) return;
        if (res.status === 401) {
          setMonitorPhase('idle');
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          status: string;
          generation: number;
          offer?: RTCSessionDescriptionInit | null;
          hostIce?: RTCIceCandidateInit[];
        };
        if (data.status === 'authorized' && data.offer && answeredGenRef.current !== data.generation) {
          await acceptOffer(data.offer, data.generation);
        }
        if (pcRef.current && Array.isArray(data.hostIce)) {
          for (let i = addedHostIceRef.current; i < data.hostIce.length; i++) {
            await pcRef.current.addIceCandidate(data.hostIce[i]).catch(() => {});
          }
          addedHostIceRef.current = data.hostIce.length;
        }
      } catch {
        // reintentar
      }
    };
    void pollRtc();
    const id = window.setInterval(() => void pollRtc(), 900);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [monitorPhase, sessionId, signalBase, acceptOffer]);

  const handleActivateMonitor = async () => {
    if (!guestToken || !sessionId) return;
    setMonitorError(null);
    setMonitorPhase('connecting');
    await ensureMobileAudioMixer();
    const res = await activateGuestPersonalMonitor(signalBase, sessionId, guestToken);
    if (res.ok && res.clientToken) {
      clientTokenRef.current = res.clientToken;
      answeredGenRef.current = 0;
    } else {
      setMonitorPhase('error');
      setMonitorError(res.error || 'No se pudo iniciar el monitor personal.');
    }
  };

  const handleAddSong = async (song: SharedSessionSong, playNow = false) => {
    if (!guestToken || !sessionId) return;
    const res = await addSongToSharedQueue(signalBase, sessionId, guestToken, song.songId, playNow);
    if (res.ok) {
      if (res.queue) setQueue(res.queue);
      setAddedSongIds((prev) => ({ ...prev, [song.songId]: true }));
      setToastMsg(playNow ? `Lista para cantar: ${song.title}` : `Agregada a la cola: ${song.title}`);
      window.setTimeout(() => setToastMsg(null), 2600);
      if (playNow) setActiveTab('stage');
    } else if (res.error) {
      setToastMsg(res.error);
    }
  };

  const filteredSongs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return library;
    return library.filter(
      (s) => s.title.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q)
    );
  }, [library, searchQuery]);

  // Combinar estado de letras en vivo (WebRTC DataChannel si está conectado, o HTTP de sesión compartida)
  const effectiveTitle = rtcSyncState?.songTitle || nowPlaying?.title || '';
  const effectiveArtist = rtcSyncState?.artist || nowPlaying?.artist || '';
  const effectiveTime = rtcSyncState?.currentTimeSec ?? nowPlaying?.currentTimeSec ?? 0;
  const effectiveDuration = rtcSyncState?.durationSec ?? nowPlaying?.durationSec ?? 0;
  const effectiveLines = useMemo(
    () =>
      (rtcSyncState?.lines ?? nowPlaying?.lines ?? []).map((l, idx) => ({
        id: typeof l.id === 'number' ? l.id : idx,
        startSec: l.startSec,
        endSec: l.endSec,
        text: l.text,
        confidence: 1,
      })),
    [rtcSyncState, nowPlaying]
  );

  const activeIdx = useMemo(
    () => findActiveLyricsIndex(effectiveLines, effectiveTime),
    [effectiveLines, effectiveTime]
  );

  useEffect(() => {
    if (
      activeTab === 'stage' &&
      activeLineRef.current &&
      typeof activeLineRef.current.scrollIntoView === 'function'
    ) {
      activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIdx, activeTab]);

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#101113',
        color: '#F5F6F8',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
      }}
    >
      <audio ref={voiceAudioElRef} playsInline autoPlay style={{ display: 'none' }} />
      <audio ref={musicAudioElRef} playsInline autoPlay style={{ display: 'none' }} />

      {/* Cabecera móvil minimalista */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 16px',
          borderBottom: '1px solid #24262c',
          background: '#151619',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <KantokLogo size={26} />
          <strong style={{ letterSpacing: '0.08em', fontSize: '0.96rem' }}>KANTOK</strong>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: '0.78rem',
            color: sessionStatus === 'ready' ? '#4ADE80' : '#A1A5B0',
          }}
        >
          {sessionStatus === 'ready' ? <Wifi size={14} /> : <WifiOff size={14} />}
          <span>{sessionStatus === 'ready' ? 'Sesión activa' : 'Sin sesión'}</span>
        </div>
      </header>

      {sessionStatus === 'joining' && (
        <main
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            padding: 24,
          }}
        >
          <Loader2 size={30} color="#FFB343" className="k-spin" />
          <p style={{ color: '#A1A5B0', margin: 0 }}>Conectando con la sesión KANTOK…</p>
        </main>
      )}

      {(sessionStatus === 'error' || sessionStatus === 'revoked' || sessionStatus === 'closed') && (
        <main
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            gap: 12,
            padding: 28,
            maxWidth: 420,
            margin: '0 auto',
          }}
        >
          <AlertTriangle size={34} color="#FFB343" />
          <h2 style={{ margin: 0, fontSize: '1.2rem' }}>
            {sessionStatus === 'revoked'
              ? 'Acceso revocado por el anfitrión'
              : sessionStatus === 'closed'
                ? 'La sesión de karaoke finalizó'
                : 'Escanea el código QR en la computadora'}
          </h2>
          <p style={{ margin: 0, color: '#A1A5B0', fontSize: '0.9rem', lineHeight: 1.5 }}>
            {statusError ||
              'Apunta la cámara de tu teléfono al QR de la pantalla principal de KANTOK para entrar sin instalar apps ni crear cuentas.'}
          </p>
        </main>
      )}

      {sessionStatus === 'ready' && (
        <>
          {/* Navegación móvil de 3 pestañas limpias */}
          <nav
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: 6,
              padding: '10px 14px',
              background: '#141518',
              borderBottom: '1px solid #22242a',
            }}
          >
            <button
              type="button"
              onClick={() => setActiveTab('library')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                padding: '10px 8px',
                borderRadius: 10,
                border: 'none',
                fontWeight: 600,
                fontSize: '0.84rem',
                cursor: 'pointer',
                background: activeTab === 'library' ? '#FFB343' : '#1C1D20',
                color: activeTab === 'library' ? '#101113' : '#D2D5DD',
              }}
            >
              <Music2 size={15} />
              Canciones ({library.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('stage')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                padding: '10px 8px',
                borderRadius: 10,
                border: 'none',
                fontWeight: 600,
                fontSize: '0.84rem',
                cursor: 'pointer',
                background: activeTab === 'stage' ? '#FFB343' : '#1C1D20',
                color: activeTab === 'stage' ? '#101113' : '#D2D5DD',
              }}
            >
              <ListMusic size={15} />
              Letra · Cola ({queue.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('monitor')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                padding: '10px 8px',
                borderRadius: 10,
                border: 'none',
                fontWeight: 600,
                fontSize: '0.84rem',
                cursor: 'pointer',
                background: activeTab === 'monitor' ? '#FFB343' : '#1C1D20',
                color: activeTab === 'monitor' ? '#101113' : '#D2D5DD',
              }}
            >
              <Headphones size={15} />
              Monitor
            </button>
          </nav>

          {toastMsg && (
            <div
              role="status"
              style={{
                margin: '10px 14px 0',
                padding: '9px 12px',
                borderRadius: 10,
                background: 'rgba(255,179,67,0.14)',
                border: '1px solid rgba(255,179,67,0.35)',
                color: '#FFB343',
                fontSize: '0.84rem',
                fontWeight: 600,
              }}
            >
              {toastMsg}
            </div>
          )}

          {/* TAB 1: BIBLIOTECA COMPARTIDA DE LA SESIÓN */}
          {activeTab === 'library' && (
            <main style={{ flex: 1, padding: '14px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: '#1C1D20',
                  border: '1px solid #2C2E35',
                  borderRadius: 12,
                  padding: '0 12px',
                }}
              >
                <Search size={16} color="#A1A5B0" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar canción o artista"
                  style={{
                    flex: 1,
                    background: 'transparent',
                    border: 'none',
                    color: '#F5F6F8',
                    padding: '12px 4px',
                    fontSize: '0.94rem',
                    outline: 'none',
                  }}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: '#A1A5B0',
                      cursor: 'pointer',
                    }}
                  >
                    <X size={15} />
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {filteredSongs.map((song) => {
                  const isAdded = Boolean(addedSongIds[song.songId]);
                  return (
                    <div
                      key={song.songId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '12px 14px',
                        borderRadius: 14,
                        background: '#1C1D20',
                        border: '1px solid #26282E',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontWeight: 600,
                            fontSize: '0.95rem',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {song.title}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: '#A1A5B0', marginTop: 2 }}>
                          {song.artist}
                          {song.durationSec > 0 ? ` · ${formatTime(song.durationSec)}` : ''}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          onClick={() => void handleAddSong(song, false)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '8px 11px',
                            borderRadius: 10,
                            border: '1px solid #353842',
                            background: '#24262C',
                            color: '#F5F6F8',
                            fontWeight: 600,
                            fontSize: '0.8rem',
                            cursor: 'pointer',
                          }}
                        >
                          {isAdded ? <Check size={14} color="#4ADE80" /> : <Plus size={14} />}
                          Cola
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAddSong(song, true)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '8px 12px',
                            borderRadius: 10,
                            border: 'none',
                            background: '#FFB343',
                            color: '#101113',
                            fontWeight: 700,
                            fontSize: '0.8rem',
                            cursor: 'pointer',
                          }}
                        >
                          <Play size={13} fill="currentColor" />
                          Cantar
                        </button>
                      </div>
                    </div>
                  );
                })}
                {filteredSongs.length === 0 && (
                  <p style={{ textAlign: 'center', color: '#A1A5B0', marginTop: 24 }}>
                    Sin resultados para esa búsqueda.
                  </p>
                )}
              </div>
            </main>
          )}

          {/* TAB 2: LETRAS SINCRONIZADAS + COLA DE KARAOKE */}
          {activeTab === 'stage' && (
            <main style={{ flex: 1, padding: '14px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <section
                style={{
                  background: '#1C1D20',
                  borderRadius: 16,
                  padding: '16px',
                  minHeight: '46vh',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline',
                    marginBottom: 12,
                    borderBottom: '1px solid #282A31',
                    paddingBottom: 10,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '1rem' }}>
                      {effectiveTitle || 'Esperando canción en la pantalla principal'}
                    </div>
                    {effectiveArtist && (
                      <div style={{ fontSize: '0.8rem', color: '#A1A5B0' }}>{effectiveArtist}</div>
                    )}
                  </div>
                  {effectiveDuration > 0 && (
                    <span style={{ fontSize: '0.8rem', color: '#FFB343', fontWeight: 600 }}>
                      {formatTime(effectiveTime)} / {formatTime(effectiveDuration)}
                    </span>
                  )}
                </div>

                {effectiveLines.length > 0 ? (
                  <div
                    style={{
                      flex: 1,
                      maxHeight: '44vh',
                      overflowY: 'auto',
                      textAlign: 'center',
                      padding: '8px 4px',
                    }}
                  >
                    {effectiveLines.map((line, idx) => {
                      const isActive = idx === activeIdx;
                      const isPast = idx < activeIdx;
                      return (
                        <p
                          key={line.id}
                          ref={isActive ? activeLineRef : null}
                          style={{
                            margin: '12px 0',
                            fontSize: isActive ? '1.35rem' : '1rem',
                            fontWeight: isActive ? 700 : 500,
                            color: isActive ? '#FFB343' : isPast ? '#5E626E' : '#C2C6D1',
                            transition: 'all 0.2s ease',
                          }}
                        >
                          {line.text}
                        </p>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    style={{
                      flex: 1,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#A1A5B0',
                      fontSize: '0.9rem',
                      textAlign: 'center',
                    }}
                  >
                    Elige una canción en la pestaña «Canciones» para seguir aquí la letra
                    sincronizada en vivo.
                  </div>
                )}
              </section>

              <section style={{ background: '#1C1D20', borderRadius: 16, padding: '14px 16px' }}>
                <div style={{ fontWeight: 700, fontSize: '0.92rem', marginBottom: 10 }}>
                  Próximas en la cola ({queue.length})
                </div>
                {queue.length === 0 ? (
                  <div style={{ color: '#A1A5B0', fontSize: '0.84rem' }}>
                    La cola está vacía. Agrega canciones desde la biblioteca.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {queue.map((item, idx) => (
                      <div
                        key={item.queueItemId}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '8px 10px',
                          borderRadius: 10,
                          background: '#141518',
                          fontSize: '0.86rem',
                        }}
                      >
                        <div>
                          <strong>
                            {idx + 1}. {item.title}
                          </strong>
                          <div style={{ fontSize: '0.76rem', color: '#A1A5B0' }}>
                            {item.artist} · {item.requestedBy}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </main>
          )}

          {/* TAB 3: MONITOR PERSONAL INALÁMBRICO EXPERIMENTAL */}
          {activeTab === 'monitor' && (
            <main style={{ flex: 1, padding: '16px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <section style={{ background: '#1C1D20', borderRadius: 16, padding: 18 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <Radio size={18} color="#FFB343" />
                  <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Monitor personal (Experimental)</h2>
                </div>
                <p style={{ margin: '0 0 14px', color: '#A1A5B0', fontSize: '0.86rem', lineHeight: 1.5 }}>
                  Escucha tu voz procesada y la música desde la PC por tu red Wi-Fi local. El
                  micrófono de tu teléfono permanece desactivado.
                </p>

                {monitorError && (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'rgba(239,68,68,0.14)',
                      color: '#FCA5A5',
                      fontSize: '0.82rem',
                      marginBottom: 12,
                    }}
                  >
                    {monitorError}
                  </div>
                )}

                {monitorPhase === 'idle' || monitorPhase === 'error' ? (
                  <button
                    type="button"
                    onClick={() => void handleActivateMonitor()}
                    style={{
                      width: '100%',
                      padding: '13px 16px',
                      borderRadius: 12,
                      border: 'none',
                      background: '#FFB343',
                      color: '#101113',
                      fontWeight: 700,
                      fontSize: '0.94rem',
                      cursor: 'pointer',
                    }}
                  >
                    Activar monitor en este teléfono
                  </button>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: '0.85rem',
                        color: monitorPhase === 'connected' ? '#4ADE80' : '#FFB343',
                      }}
                    >
                      <span>
                        {monitorPhase === 'connected'
                          ? 'Conectado en red local Wi-Fi'
                          : 'Conectando audio…'}
                      </span>
                      {!audioUnlocked && (
                        <button
                          type="button"
                          onClick={() => void ensureMobileAudioMixer()}
                          style={{
                            padding: '6px 10px',
                            borderRadius: 8,
                            border: 'none',
                            background: '#FFB343',
                            color: '#101113',
                            fontWeight: 700,
                            fontSize: '0.78rem',
                          }}
                        >
                          Activar sonido
                        </button>
                      )}
                    </div>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.85rem' }}>
                      <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>Voz procesada</span>
                        <strong>{Math.round(voiceVolume * 100)}%</strong>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1.3}
                        step={0.01}
                        value={voiceVolume}
                        onChange={(e) => setVoiceVolume(Number(e.target.value))}
                      />
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.85rem' }}>
                      <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <Volume2 size={14} /> Música
                        </span>
                        <strong>{Math.round(musicVolume * 100)}%</strong>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1.3}
                        step={0.01}
                        value={musicVolume}
                        onChange={(e) => setMusicVolume(Number(e.target.value))}
                      />
                    </label>

                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => setHeadphoneMode('wired')}
                        style={{
                          flex: 1,
                          padding: '8px',
                          borderRadius: 10,
                          border: '1px solid #30323a',
                          background: headphoneMode === 'wired' ? '#FFB343' : '#16171a',
                          color: headphoneMode === 'wired' ? '#101113' : '#D2D5DD',
                          fontWeight: 600,
                          fontSize: '0.8rem',
                        }}
                      >
                        Cableados (Menor latencia)
                      </button>
                      <button
                        type="button"
                        onClick={() => setHeadphoneMode('bluetooth')}
                        style={{
                          flex: 1,
                          padding: '8px',
                          borderRadius: 10,
                          border: '1px solid #30323a',
                          background: headphoneMode === 'bluetooth' ? '#FFB343' : '#16171a',
                          color: headphoneMode === 'bluetooth' ? '#101113' : '#D2D5DD',
                          fontWeight: 600,
                          fontSize: '0.8rem',
                        }}
                      >
                        Bluetooth
                      </button>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: '0.78rem',
                        color: '#A1A5B0',
                      }}
                    >
                      <MicOff size={14} />
                      <span>Micrófono del teléfono desactivado por diseño</span>
                    </div>
                  </div>
                )}
              </section>
            </main>
          )}
        </>
      )}
    </div>
  );
}
