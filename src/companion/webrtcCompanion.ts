/**
 * Motor WebRTC LAN de baja latencia para KANTOK Remote Monitor & Live Companion.
 *
 * - 100% P2P en red local Wi-Fi (iceServers: [] — cero STUN/TURN externos).
 * - Optimización SDP Opus para paquetes de 10 ms (minptime=10;useinbandfec=0;cbr=1).
 * - Dos pistas de audio independientes: voz procesada + instrumental.
 * - Canal de datos (DataChannel) para letras sincronizadas, controles remotos y medición real RTT.
 * - Micrófono del teléfono jamás solicitado (solo recepción recvonly).
 */

import type {
  CompanionBridgeSession,
  CompanionDataMessage,
  CompanionPendingClient,
  CompanionSyncPayload,
} from './types';

export const DEFAULT_COMPANION_BRIDGE_URL = 'http://127.0.0.1:47892';

/** Ajusta líneas a=fmtp de Opus en el SDP para minimizar latencia de empaquetado (10 ms). */
export function tuneOpusLowLatencySdp(sdp: string): string {
  const lines = sdp.split('\r\n');
  let opusPayloadType: string | null = null;
  for (const line of lines) {
    const m = /^a=rtpmap:(\d+)\s+opus\/48000/i.exec(line);
    if (m) {
      opusPayloadType = m[1];
      break;
    }
  }
  if (!opusPayloadType) return sdp;

  const targetPrefix = `a=fmtp:${opusPayloadType} `;
  let foundFmtp = false;
  const out = lines.map((line) => {
    if (!line.startsWith(targetPrefix)) return line;
    foundFmtp = true;
    let next = line;
    if (/minptime=\d+/i.test(next)) {
      next = next.replace(/minptime=\d+/gi, 'minptime=10');
    } else {
      next += ';minptime=10';
    }
    if (/(?:^|[;\s])ptime=\d+/i.test(next)) {
      next = next.replace(/(^|[;\s])ptime=\d+/gi, '$1ptime=10');
    } else {
      next += ';ptime=10';
    }
    if (!/(?:^|[;\s])cbr=/i.test(next)) next += ';cbr=1';
    if (!/maxaveragebitrate=/i.test(next)) next += ';maxaveragebitrate=128000';
    next = next.replace(/useinbandfec=1/g, 'useinbandfec=0');
    return next;
  });

  if (!foundFmtp) {
    out.push(`${targetPrefix}minptime=10;ptime=10;useinbandfec=0;cbr=1;maxaveragebitrate=128000`);
  }
  return out.join('\r\n');
}

export async function checkCompanionBridgeHealth(
  bridgeUrl = DEFAULT_COMPANION_BRIDGE_URL
): Promise<{ ok: boolean; lanIp?: string; port?: number; version?: string }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 1800);
  try {
    const res = await fetch(`${bridgeUrl}/signal/health`, {
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as {
      ok?: boolean;
      service?: string;
      lanIp?: string;
      port?: number;
      version?: string;
    };
    if (data.ok && data.service === 'kantok-live-companion-bridge') {
      return { ok: true, lanIp: data.lanIp, port: data.port, version: data.version };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function createCompanionBridgeSession(
  bridgeUrl = DEFAULT_COMPANION_BRIDGE_URL
): Promise<CompanionBridgeSession> {
  const res = await fetch(`${bridgeUrl}/signal/session/create`, {
    method: 'POST',
    mode: 'cors',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) {
    throw new Error('No se pudo iniciar la sesión en KANTOK Live Companion Bridge (127.0.0.1:47892).');
  }
  const data = (await res.json()) as CompanionBridgeSession & { ok: boolean };
  return {
    sessionId: data.sessionId,
    pin: data.pin,
    hostSecret: data.hostSecret,
    lanIp: data.lanIp,
    port: data.port,
    qrUrl: data.qrUrl,
    expiresAtEpochMs: data.expiresAtEpochMs,
    ttlSec: data.ttlSec,
  };
}

export interface HostCompanionCallbacks {
  onStatusChange: (status: string, pendingClient: CompanionPendingClient | null) => void;
  onRtcStateChange: (state: string) => void;
  onLatencySample: (rttMs: number | null, jitterMs: number | null, packetsLost: number) => void;
  onRemoteCommand: (action: 'play' | 'pause' | 'restart' | 'seek', sec?: number) => void;
  onClientTelemetry: (mode: 'wired' | 'bluetooth', jitterBufferMs: number | null, packetsLost: number) => void;
  onError: (msg: string) => void;
}

/**
 * Controlador WebRTC del lado PC (Anfitrión KANTOK).
 * Envía voz procesada + música como dos pistas independientes + sincronización por DataChannel.
 */
export class KantokCompanionHost {
  private readonly bridgeUrl: string;
  private readonly session: CompanionBridgeSession;
  private readonly callbacks: HostCompanionCallbacks;
  private readonly voiceStream: MediaStream;
  private readonly musicStream: MediaStream;

  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pollTimer: number | null = null;
  private statsTimer: number | null = null;
  private pingTimer: number | null = null;
  private lastGeneration = 0;
  private appliedAnswerGen = 0;
  private addedClientIceCount = 0;
  private disposed = false;
  private lastSyncPayload: CompanionSyncPayload | null = null;

  constructor(params: {
    bridgeUrl?: string;
    session: CompanionBridgeSession;
    voiceStream: MediaStream;
    musicStream: MediaStream;
    callbacks: HostCompanionCallbacks;
  }) {
    this.bridgeUrl = params.bridgeUrl ?? DEFAULT_COMPANION_BRIDGE_URL;
    this.session = params.session;
    this.voiceStream = params.voiceStream;
    this.musicStream = params.musicStream;
    this.callbacks = params.callbacks;
  }

  public startPolling(): void {
    this.pollTimer = window.setInterval(() => {
      void this.pollHostState();
    }, 900);
    void this.pollHostState();
  }

  public async authorizeClient(allow: boolean): Promise<void> {
    const res = await fetch(`${this.bridgeUrl}/signal/session/authorize`, {
      method: 'POST',
      mode: 'cors',
      headers: {
        'Content-Type': 'application/json',
        'X-Host-Secret': this.session.hostSecret,
      },
      body: JSON.stringify({ sessionId: this.session.sessionId, allow }),
    });
    if (!res.ok) {
      throw new Error('No se pudo actualizar la autorización del teléfono.');
    }
    const data = (await res.json()) as { status: string; generation?: number };
    this.callbacks.onStatusChange(data.status, null);
    if (allow) {
      const gen = data.generation ?? 1;
      this.lastGeneration = gen;
      await this.startWebRtcOffer(gen);
    }
  }

  public sendSyncState(payload: CompanionSyncPayload): void {
    this.lastSyncPayload = payload;
    this.sendDataMessage(payload);
  }

  private sendDataMessage(msg: CompanionDataMessage): void {
    if (!this.dc || this.dc.readyState !== 'open') return;
    try {
      this.dc.send(JSON.stringify(msg));
    } catch {
      // ignorar si el canal está reconectando
    }
  }

  private async startWebRtcOffer(generation: number): Promise<void> {
    this.cleanupPeerOnly();
    this.appliedAnswerGen = 0;
    this.addedClientIceCount = 0;

    // 100% P2P en red local Wi-Fi (sin servidores STUN/TURN externos)
    const pc = new RTCPeerConnection({ iceServers: [] });
    this.pc = pc;

    const voiceTrack = this.voiceStream.getAudioTracks()[0];
    const musicTrack = this.musicStream.getAudioTracks()[0];
    if (voiceTrack) pc.addTrack(voiceTrack, this.voiceStream);
    if (musicTrack) pc.addTrack(musicTrack, this.musicStream);

    const dc = pc.createDataChannel('kantok-companion', { ordered: true });
    this.dc = dc;

    dc.onopen = () => {
      this.callbacks.onRtcStateChange('connected');
      if (voiceTrack && musicTrack) {
        this.sendDataMessage({
          type: 'track_map',
          voiceTrackId: voiceTrack.id,
          musicTrackId: musicTrack.id,
        });
      }
      if (this.lastSyncPayload) {
        this.sendDataMessage(this.lastSyncPayload);
      }
      this.startPingAndStatsLoop();
    };

    dc.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as CompanionDataMessage;
        if (msg.type === 'cmd') {
          if (msg.action === 'seek') {
            this.callbacks.onRemoteCommand('seek', msg.sec);
          } else {
            this.callbacks.onRemoteCommand(msg.action);
          }
        } else if (msg.type === 'pong') {
          const rtt = Math.max(0.5, performance.now() - msg.sentAtMs);
          this.callbacks.onLatencySample(rtt, null, 0);
        } else if (msg.type === 'client_telemetry') {
          this.callbacks.onClientTelemetry(
            msg.headphoneMode,
            msg.jitterBufferMs,
            msg.packetsLost
          );
        }
      } catch {
        // ignorar mensaje malformado
      }
    };

    pc.onicecandidate = (ev) => {
      if (!ev.candidate || this.disposed) return;
      void fetch(`${this.bridgeUrl}/signal/host/ice`, {
        method: 'POST',
        mode: 'cors',
        headers: {
          'Content-Type': 'application/json',
          'X-Host-Secret': this.session.hostSecret,
        },
        body: JSON.stringify({
          sessionId: this.session.sessionId,
          candidate: ev.candidate.toJSON(),
        }),
      }).catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      this.callbacks.onRtcStateChange(pc.connectionState);
    };

    const offer = await pc.createOffer({
      offerToReceiveAudio: false,
      offerToReceiveVideo: false,
    });
    const tunedOffer: RTCSessionDescriptionInit = {
      type: offer.type,
      sdp: offer.sdp ? tuneOpusLowLatencySdp(offer.sdp) : offer.sdp,
    };
    await pc.setLocalDescription(tunedOffer);

    const res = await fetch(`${this.bridgeUrl}/signal/host/offer`, {
      method: 'POST',
      mode: 'cors',
      headers: {
        'Content-Type': 'application/json',
        'X-Host-Secret': this.session.hostSecret,
      },
      body: JSON.stringify({
        sessionId: this.session.sessionId,
        generation,
        sdp: pc.localDescription?.toJSON(),
      }),
    });
    if (!res.ok) {
      this.callbacks.onError('Error al publicar oferta WebRTC local.');
    }
  }

  private async pollHostState(): Promise<void> {
    if (this.disposed) return;
    try {
      const res = await fetch(
        `${this.bridgeUrl}/signal/host/state?sessionId=${encodeURIComponent(this.session.sessionId)}`,
        {
          mode: 'cors',
          cache: 'no-store',
          headers: { 'X-Host-Secret': this.session.hostSecret },
        }
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        status: string;
        generation: number;
        pendingClient: CompanionPendingClient | null;
        answer: RTCSessionDescriptionInit | null;
        clientIce: RTCIceCandidateInit[];
      };

      this.callbacks.onStatusChange(data.status, data.pendingClient);

      // Si el teléfono solicitó reconexión automática, emitir nueva oferta WebRTC
      if (data.status === 'authorized' && data.generation > this.lastGeneration) {
        this.lastGeneration = data.generation;
        await this.startWebRtcOffer(data.generation);
        return;
      }

      if (
        this.pc &&
        data.answer &&
        this.appliedAnswerGen !== data.generation &&
        this.pc.signalingState === 'have-local-offer'
      ) {
        await this.pc.setRemoteDescription(new RTCSessionDescription(data.answer));
        this.appliedAnswerGen = data.generation;
      }

      if (this.pc && this.pc.remoteDescription && data.clientIce.length > this.addedClientIceCount) {
        for (let i = this.addedClientIceCount; i < data.clientIce.length; i++) {
          try {
            await this.pc.addIceCandidate(new RTCIceCandidate(data.clientIce[i]));
          } catch {
            // ignorar candidato duplicado
          }
        }
        this.addedClientIceCount = data.clientIce.length;
      }
    } catch {
      // reintentar en siguiente ciclo
    }
  }

  private startPingAndStatsLoop(): void {
    this.stopPingAndStatsLoop();
    this.pingTimer = window.setInterval(() => {
      this.sendDataMessage({ type: 'ping', sentAtMs: performance.now() });
    }, 1500);

    this.statsTimer = window.setInterval(() => {
      if (!this.pc) return;
      void this.pc.getStats().then((report) => {
        let rttMs: number | null = null;
        let jitterMs: number | null = null;
        let lost = 0;
        report.forEach((stat) => {
          if (stat.type === 'candidate-pair' && stat.state === 'succeeded') {
            if (typeof stat.currentRoundTripTime === 'number') {
              rttMs = stat.currentRoundTripTime * 1000;
            }
          }
          if (stat.type === 'remote-inbound-rtp' && stat.kind === 'audio') {
            if (typeof stat.jitter === 'number') jitterMs = stat.jitter * 1000;
            if (typeof stat.packetsLost === 'number') lost += stat.packetsLost;
          }
        });
        if (rttMs !== null || jitterMs !== null) {
          this.callbacks.onLatencySample(rttMs, jitterMs, lost);
        }
      });
    }, 2000);
  }

  private stopPingAndStatsLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  private cleanupPeerOnly(): void {
    this.stopPingAndStatsLoop();
    if (this.dc) {
      try {
        this.dc.close();
      } catch {
        // ignorar
      }
      this.dc = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // ignorar
      }
      this.pc = null;
    }
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.cleanupPeerOnly();
    try {
      await fetch(`${this.bridgeUrl}/signal/session/close`, {
        method: 'POST',
        mode: 'cors',
        headers: {
          'Content-Type': 'application/json',
          'X-Host-Secret': this.session.hostSecret,
        },
        body: JSON.stringify({ sessionId: this.session.sessionId }),
      });
    } catch {
      // ignorar al cerrar
    }
  }
}
