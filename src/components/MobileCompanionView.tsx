import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Headphones,
  Loader2,
  MicOff,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Volume2,
  Wifi,
  WifiOff,
  AlertTriangle,
} from 'lucide-react';
import {
  computeLatencyBreakdown,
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

/**
 * Interfaz móvil independiente: KANTOK Remote Monitor & Live Companion.
 * Se carga al abrir ?companion=1 desde el código QR en la red Wi-Fi local.
 * - Micrófono del teléfono DESACTIVADO por diseño (nunca solicita getUserMedia).
 * - Recibe 2 pistas WebRTC independientes (Voz procesada + Música) con mezclador local.
 * - Letras sincronizadas, controles remotos de reproducción, latencia en vivo y reconexión automática.
 */
export function MobileCompanionView() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const initialSid = params.get('sid') || '';
  const initialPin = params.get('pin') || '';
  const signalBase = useMemo(() => {
    const custom = params.get('signal');
    if (custom && /^http:\/\/(127\.0\.0\.1|localhost|192\.168\.|10\.|172\.)/.test(custom)) {
      return custom.replace(/\/$/, '');
    }
    return window.location.origin;
  }, [params]);

  const [sessionId, setSessionId] = useState(initialSid);
  const [pin, setPin] = useState(initialPin);
  const [phase, setPhase] = useState<
    'join' | 'waiting_approval' | 'connecting' | 'connected' | 'reconnecting' | 'denied' | 'closed'
  >(initialSid && initialPin ? 'connecting' : 'join');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [audioUnlocked, setAudioUnlocked] = useState(false);

  const [voiceVolume, setVoiceVolume] = useState(1.0);
  const [musicVolume, setMusicVolume] = useState(0.75);
  const [headphoneMode, setHeadphoneMode] = useState<CompanionHeadphoneMode>('wired');

  const [syncState, setSyncState] = useState<CompanionSyncPayload | null>(null);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [jitterBufferMs, setJitterBufferMs] = useState<number | null>(null);
  const [jitterMs, setJitterMs] = useState<number | null>(null);
  const [packetsLost, setPacketsLost] = useState(0);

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
  const reconnectingRef = useRef<boolean>(false);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);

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
        // Fallback: audio directo si el navegador no permite MediaStreamAudioSourceNode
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

  const sendData = useCallback((msg: CompanionDataMessage) => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== 'open') return;
    try {
      dc.send(JSON.stringify(msg));
    } catch {
      // ignorar
    }
  }, []);

  const triggerReconnect = useCallback(async () => {
    if (reconnectingRef.current || !clientTokenRef.current || !sessionId) return;
    reconnectingRef.current = true;
    setPhase('reconnecting');
    try {
      await fetch(`${signalBase}/signal/client/reconnect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Token': clientTokenRef.current,
        },
        body: JSON.stringify({ sessionId }),
      });
    } catch {
      // reintento en próximo ciclo
    } finally {
      window.setTimeout(() => {
        reconnectingRef.current = false;
      }, 3000);
    }
  }, [signalBase, sessionId]);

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

      // 100% LAN P2P — sin STUN/TURN externos, sin micrófono local (recvonly)
      const pc = new RTCPeerConnection({ iceServers: [] });
      pcRef.current = pc;

      pc.ontrack = (ev) => {
        if (ev.track.kind === 'audio') {
          // Optimización WebRTC de baja latencia mediante jitterBufferTarget (W3C) y playoutDelayHint
          const rx = ev.receiver as RTCRtpReceiver & {
            jitterBufferTarget?: number | null;
            playoutDelayHint?: number;
          };
          try {
            if (rx && 'jitterBufferTarget' in rx) {
              rx.jitterBufferTarget = 15; // objetivo 15 ms en red Wi-Fi LAN
            }
            if (rx && 'playoutDelayHint' in rx) {
              rx.playoutDelayHint = 0.015;
            }
          } catch {
            // Navegador sin soporte para jitterBufferTarget
          }

          if (!receivedTracksRef.current.some((t) => t.id === ev.track.id)) {
            receivedTracksRef.current.push(ev.track);
          }
          void attachTracksToMixer();
        }
      };

      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        dcRef.current = dc;
        dc.onopen = () => {
          setPhase('connected');
          sendData({
            type: 'client_telemetry',
            headphoneMode,
            jitterBufferMs,
            packetsLost,
          });
        };
        dc.onmessage = (msgEv) => {
          try {
            const msg = JSON.parse(String(msgEv.data)) as CompanionDataMessage;
            if (msg.type === 'sync_state') {
              setSyncState(msg);
            } else if (msg.type === 'track_map') {
              trackMapRef.current = {
                voiceTrackId: msg.voiceTrackId,
                musicTrackId: msg.musicTrackId,
              };
              void attachTracksToMixer();
            } else if (msg.type === 'ping') {
              sendData({ type: 'pong', sentAtMs: msg.sentAtMs, echoedAtMs: performance.now() });
            }
          } catch {
            // ignorar
          }
        };
      };

      pc.onicecandidate = (ev) => {
        if (!ev.candidate || !clientTokenRef.current) return;
        void fetch(`${signalBase}/signal/client/ice`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Client-Token': clientTokenRef.current,
          },
          body: JSON.stringify({
            sessionId,
            candidate: ev.candidate.toJSON(),
          }),
        }).catch(() => {});
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setPhase('connected');
        } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
          void triggerReconnect();
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await pc.createAnswer();
      const tunedAnswer: RTCSessionDescriptionInit = {
        type: answer.type,
        sdp: answer.sdp ? tuneOpusLowLatencySdp(answer.sdp) : answer.sdp,
      };
      await pc.setLocalDescription(tunedAnswer);

      await fetch(`${signalBase}/signal/client/answer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Client-Token': clientTokenRef.current || '',
        },
        body: JSON.stringify({
          sessionId,
          sdp: pc.localDescription?.toJSON(),
        }),
      });
      answeredGenRef.current = generation;
    },
    [attachTracksToMixer, headphoneMode, jitterBufferMs, packetsLost, sendData, sessionId, signalBase, triggerReconnect]
  );

  const joinSession = useCallback(
    async (sid: string, tempPin: string) => {
      setErrorMsg(null);
      setPhase('waiting_approval');
      try {
        const res = await fetch(`${signalBase}/signal/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: sid.trim(),
            pin: tempPin.trim(),
            deviceLabel: detectMobileLabel(),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          clientToken?: string;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.clientToken) {
          setErrorMsg(data.error || 'No se pudo vincular con la sesión.');
          setPhase('join');
          return;
        }
        clientTokenRef.current = data.clientToken;
      } catch {
        setErrorMsg('No se pudo contactar con la PC en el Wi-Fi local.');
        setPhase('join');
      }
    },
    [signalBase]
  );

  // Auto-join cuando se abre desde el QR (?companion=1&sid=...&pin=...)
  useEffect(() => {
    if (initialSid && initialPin) {
      void joinSession(initialSid, initialPin);
    }
  }, [initialSid, initialPin, joinSession]);

  // Sondeo de estado de autorización + oferta WebRTC + candidatos ICE
  useEffect(() => {
    if (!sessionId) return;
    const poll = window.setInterval(async () => {
      const tok = clientTokenRef.current;
      if (!tok) return;
      try {
        const res = await fetch(
          `${signalBase}/signal/client/state?sessionId=${encodeURIComponent(sessionId)}`,
          { cache: 'no-store', headers: { 'X-Client-Token': tok } }
        );
        if (res.status === 401) {
          setPhase('closed');
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          status: string;
          generation: number;
          offer: RTCSessionDescriptionInit | null;
          hostIce: RTCIceCandidateInit[];
        };

        if (data.status === 'denied') {
          setPhase('denied');
          return;
        }
        if (data.status === 'closed') {
          setPhase('closed');
          return;
        }
        if (data.status === 'authorized' && data.offer && data.generation > answeredGenRef.current) {
          await acceptOffer(data.offer, data.generation);
        }
        if (pcRef.current && pcRef.current.remoteDescription && data.hostIce.length > addedHostIceRef.current) {
          for (let i = addedHostIceRef.current; i < data.hostIce.length; i++) {
            try {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(data.hostIce[i]));
            } catch {
              // ignorar
            }
          }
          addedHostIceRef.current = data.hostIce.length;
        }
      } catch {
        // reintentar
      }
    }, 850);

    return () => window.clearInterval(poll);
  }, [sessionId, signalBase, acceptOffer]);

  // Recolección real de estadísticas WebRTC (RTT, Jitter Buffer, Paquetes perdidos)
  useEffect(() => {
    if (phase !== 'connected') return;
    const timer = window.setInterval(() => {
      const pc = pcRef.current;
      if (!pc) return;
      void pc.getStats().then((report) => {
        let nextRtt: number | null = null;
        let nextJb: number | null = null;
        let nextJitter: number | null = null;
        let nextLost = 0;

        report.forEach((stat) => {
          if (stat.type === 'candidate-pair' && stat.state === 'succeeded') {
            if (typeof stat.currentRoundTripTime === 'number') {
              nextRtt = stat.currentRoundTripTime * 1000;
            }
          }
          if (stat.type === 'inbound-rtp' && stat.kind === 'audio') {
            if (typeof stat.jitter === 'number') nextJitter = stat.jitter * 1000;
            if (typeof stat.packetsLost === 'number') nextLost += stat.packetsLost;
            if (
              typeof stat.jitterBufferDelay === 'number' &&
              typeof stat.jitterBufferEmittedCount === 'number' &&
              stat.jitterBufferEmittedCount > 0
            ) {
              nextJb = (stat.jitterBufferDelay / stat.jitterBufferEmittedCount) * 1000;
            }
          }
        });

        if (nextRtt !== null) setRttMs(nextRtt);
        if (nextJb !== null) setJitterBufferMs(nextJb);
        if (nextJitter !== null) setJitterMs(nextJitter);
        setPacketsLost(nextLost);

        const jbRounded: number | null =
          typeof nextJb === 'number' ? Number((nextJb as number).toFixed(1)) : null;

        sendData({
          type: 'client_telemetry',
          headphoneMode,
          jitterBufferMs: jbRounded,
          packetsLost: nextLost,
        });
      });
    }, 1800);
    return () => window.clearInterval(timer);
  }, [phase, headphoneMode, sendData]);

  const lines = syncState?.lines ?? [];
  const activeIdx = useMemo(
    () =>
      findActiveLyricsIndex(
        lines.map((l) => ({ ...l, confidence: 1 })),
        syncState?.currentTimeSec ?? 0
      ),
    [lines, syncState?.currentTimeSec]
  );

  useEffect(() => {
    if (activeLineRef.current && typeof activeLineRef.current.scrollIntoView === 'function') {
      activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIdx]);

  const breakdown = computeLatencyBreakdown({
    pcDspMs: syncState?.pcDspMs ?? 28.3,
    webrtcRttMs: rttMs,
    jitterBufferMs,
    jitterMs,
    packetsLost,
    headphoneMode,
  });

  return (
    <div className="kantok-app" style={{ minHeight: '100dvh' }}>
      {/* Elementos ocultos para desbloquear flujo WebRTC en Chrome/iOS Safari */}
      <audio ref={voiceAudioElRef} autoPlay playsInline style={{ display: 'none' }} />
      <audio ref={musicAudioElRef} autoPlay playsInline style={{ display: 'none' }} />

      <header className="kantok-topbar">
        <div className="kantok-brand">
          <KantokLogo size={30} />
          <span className="kantok-wordmark">KANTOK</span>
          <span className="kantok-alpha">Live Monitor</span>
        </div>

        <div className="kantok-top-actions">
          <span
            className="k-engine-badge"
            style={
              phase === 'connected'
                ? undefined
                : {
                    background: 'rgba(255,179,67,0.14)',
                    color: '#FFB343',
                    borderColor: 'rgba(255,179,67,0.35)',
                  }
            }
          >
            {phase === 'connected' ? <Wifi size={12} /> : <WifiOff size={12} />}
            {phase === 'connected'
              ? breakdown.webrtcRttMs !== null
                ? `${breakdown.webrtcRttMs} ms RTT`
                : 'Conectado'
              : phase === 'reconnecting'
                ? 'Reconectando…'
                : phase === 'waiting_approval'
                  ? 'Esperando PC'
                  : 'Desconectado'}
          </span>
        </div>
      </header>

      <main className="kantok-stage" style={{ padding: '16px 16px 12px', justifyContent: 'flex-start' }}>
        {errorMsg && (
          <div className="kantok-pill-notice warn" style={{ marginBottom: 12 }} role="alert">
            <AlertTriangle size={14} />
            <span>{errorMsg}</span>
          </div>
        )}

        {phase === 'join' && (
          <div className="k-modal" style={{ maxWidth: 420, margin: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Radio size={18} color="#FFB343" />
              <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Conectar Monitor Personal</h2>
            </div>
            <input
              type="text"
              className="k-search-input"
              style={{ paddingLeft: 14 }}
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              placeholder="ID de sesión"
            />
            <input
              type="text"
              className="k-search-input"
              style={{ paddingLeft: 14 }}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="PIN temporal de 6 dígitos"
            />
            <button
              type="button"
              className="k-btn k-btn-amber"
              disabled={!sessionId.trim() || !pin.trim()}
              onClick={() => {
                void ensureMobileAudioMixer();
                void joinSession(sessionId, pin);
              }}
            >
              Solicitar acceso a la PC
            </button>
          </div>
        )}

        {(phase === 'waiting_approval' || phase === 'connecting') && (
          <div className="kantok-welcome" style={{ margin: 'auto' }}>
            <Loader2 size={32} color="#FFB343" className="k-spin" />
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>
              {phase === 'waiting_approval'
                ? 'Esperando autorización en la PC…'
                : 'Estableciendo enlace WebRTC local…'}
            </h2>
            <p>Confirma el aviso en KANTOK en tu computadora para iniciar el monitor.</p>
          </div>
        )}

        {(phase === 'denied' || phase === 'closed') && (
          <div className="kantok-welcome" style={{ margin: 'auto' }}>
            <h2 style={{ margin: 0, fontSize: '1.25rem' }}>
              {phase === 'denied' ? 'Acceso rechazado por la PC' : 'Sesión finalizada'}
            </h2>
            <p>Escanea un nuevo código QR desde la PC para volver a conectar.</p>
          </div>
        )}

        {(phase === 'connected' || phase === 'reconnecting') && (
          <>
            {/* Desbloqueo explícito de audio en iOS Safari / Android Chrome */}
            {!audioUnlocked && (
              <button
                type="button"
                className="k-btn k-btn-amber"
                style={{ marginBottom: 12, width: '100%', maxWidth: 460 }}
                onClick={() => void attachTracksToMixer()}
              >
                <Headphones size={16} />
                Tocar para activar audio del monitor personal
              </button>
            )}

            {/* Encabezado de canción + selector Cableado / Bluetooth + Micrófono apagado */}
            <div className="kantok-stage-bar" style={{ maxWidth: 760 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.98rem' }}>
                  {syncState?.songTitle || 'Conectado a KANTOK PC'}
                </div>
                <div style={{ fontSize: '0.78rem', color: '#a1a5b0' }}>
                  {syncState?.artist || 'Esperando canción…'}
                </div>
              </div>

              <div className="k-presets" role="group" aria-label="Salida de auriculares">
                <button
                  type="button"
                  className={headphoneMode === 'wired' ? 'active' : ''}
                  onClick={() => setHeadphoneMode('wired')}
                >
                  Cableado
                </button>
                <button
                  type="button"
                  className={headphoneMode === 'bluetooth' ? 'active' : ''}
                  onClick={() => setHeadphoneMode('bluetooth')}
                >
                  Bluetooth
                </button>
              </div>
            </div>

            {/* Letras sincronizadas con la PC */}
            <div className="kantok-lyrics-viewport" style={{ maxHeight: '46dvh', minHeight: '34dvh' }}>
              {lines.length > 0 ? (
                lines.map((line, idx) => {
                  const stateClass =
                    idx === activeIdx ? 'active' : idx < activeIdx ? 'past' : 'upcoming';
                  return (
                    <p
                      key={line.id}
                      ref={idx === activeIdx ? activeLineRef : null}
                      className={`kantok-lyric-line ${stateClass}`}
                      onClick={() => sendData({ type: 'cmd', action: 'seek', sec: line.startSec })}
                    >
                      {line.text}
                    </p>
                  );
                })
              ) : (
                <p className="kantok-lyric-line upcoming">
                  Elige una canción en la PC para ver la letra sincronizada aquí
                </p>
              )}
            </div>

            {/* Indicadores de micrófono desactivado y latencia real */}
            <div className="kantok-notice-bar">
              <span className="kantok-pill-notice">
                <MicOff size={12} color="#34d399" />
                Micrófono del teléfono desactivado
              </span>
              <span className="kantok-pill-notice">
                Total est.:{' '}
                <strong>
                  {breakdown.estimatedTotalEndToEndMs !== null
                    ? `~${breakdown.estimatedTotalEndToEndMs} ms`
                    : 'Midiendo…'}
                </strong>
                {breakdown.jitterBufferMs !== null ? ` · JB ${breakdown.jitterBufferMs} ms` : ''}
              </span>
              {headphoneMode === 'bluetooth' && (
                <span className="kantok-pill-notice warn">
                  <AlertTriangle size={12} />
                  Bluetooth añade ~120–250 ms: usa cableado para cantar en vivo
                </span>
              )}
            </div>
          </>
        )}
      </main>

      {/* Mezclador personal independiente + controles remotos de reproducción */}
      {(phase === 'connected' || phase === 'reconnecting') && (
        <footer className="kantok-dock">
          <div className="kantok-progress-wrap">
            <span>{formatTime(syncState?.currentTimeSec ?? 0)}</span>
            <input
              type="range"
              className="k-slider"
              min={0}
              max={Math.max(syncState?.durationSec ?? 0, 0.1)}
              step={0.5}
              value={Math.min(syncState?.currentTimeSec ?? 0, syncState?.durationSec ?? 0)}
              onChange={(e) => sendData({ type: 'cmd', action: 'seek', sec: Number(e.target.value) })}
              aria-label="Progreso remoto"
            />
            <span>{formatTime(syncState?.durationSec ?? 0)}</span>
          </div>

          <div
            style={{
              maxWidth: 760,
              width: '100%',
              margin: '0 auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            {/* Volúmenes independientes del monitor personal */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div className="k-vol-group">
                <Headphones size={15} color="#FFB343" />
                <span className="k-vol-label">Voz</span>
                <input
                  type="range"
                  className="k-slider"
                  min={0}
                  max={1.5}
                  step={0.01}
                  value={voiceVolume}
                  onChange={(e) => setVoiceVolume(Number(e.target.value))}
                  aria-label="Volumen de voz del monitor personal"
                />
              </div>
              <div className="k-vol-group">
                <Volume2 size={15} color="#A1A5B0" />
                <span className="k-vol-label">Música</span>
                <input
                  type="range"
                  className="k-slider"
                  min={0}
                  max={1.5}
                  step={0.01}
                  value={musicVolume}
                  onChange={(e) => setMusicVolume(Number(e.target.value))}
                  aria-label="Volumen de música del monitor personal"
                />
              </div>
            </div>

            {/* Controles remotos de reproducción */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
              <button
                type="button"
                className="k-btn k-btn-icon"
                onClick={() => sendData({ type: 'cmd', action: 'restart' })}
                aria-label="Reiniciar en PC"
              >
                <RotateCcw size={16} />
              </button>
              <button
                type="button"
                className="k-btn k-btn-play"
                onClick={() =>
                  sendData({
                    type: 'cmd',
                    action: syncState?.isPlaying ? 'pause' : 'play',
                  })
                }
                aria-label={syncState?.isPlaying ? 'Pausar en PC' : 'Reproducir en PC'}
              >
                {syncState?.isPlaying ? (
                  <Pause size={22} />
                ) : (
                  <Play size={22} style={{ marginLeft: 2 }} />
                )}
              </button>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
