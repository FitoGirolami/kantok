/**
 * Tipos compartidos para KANTOK Remote Monitor & Live Companion (Experimental).
 */

import type { RockvoxLyricsLine } from '../types/rockvox';

export type CompanionHeadphoneMode = 'wired' | 'bluetooth';

export interface CompanionBridgeSession {
  sessionId: string;
  pin: string;
  hostSecret: string;
  lanIp: string;
  port: number;
  qrUrl: string;
  expiresAtEpochMs: number;
  ttlSec: number;
}

export interface CompanionPendingClient {
  deviceLabel: string;
  clientIp: string;
  requestedAtEpochMs: number;
}

export interface CompanionLatencyBreakdown {
  pcDspMs: number;
  webrtcRttMs: number | null;
  estimatedOneWayWifiMs: number | null;
  jitterBufferMs: number | null;
  jitterMs: number | null;
  packetsLost: number;
  headphoneMode: CompanionHeadphoneMode;
  estimatedPhoneOutputMs: number;
  estimatedTotalEndToEndMs: number | null;
  liveSuitability: 'unverified_wired' | 'unsuitable_bluetooth';
}

export interface CompanionSyncPayload {
  type: 'sync_state';
  songTitle: string;
  artist: string;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  activePreset: string;
  lines: Pick<RockvoxLyricsLine, 'id' | 'startSec' | 'endSec' | 'text'>[];
  pcDspMs: number;
  sentAtMs: number;
}

export interface CompanionTrackMapPayload {
  type: 'track_map';
  voiceTrackId: string;
  musicTrackId: string;
}

export type CompanionControlCommand =
  | { type: 'cmd'; action: 'play' | 'pause' | 'restart' }
  | { type: 'cmd'; action: 'seek'; sec: number }
  | { type: 'ping'; sentAtMs: number }
  | { type: 'pong'; sentAtMs: number; echoedAtMs: number }
  | { type: 'client_telemetry'; headphoneMode: CompanionHeadphoneMode; jitterBufferMs: number | null; packetsLost: number };

export type CompanionDataMessage =
  | CompanionSyncPayload
  | CompanionTrackMapPayload
  | CompanionControlCommand;

export function estimatePhoneOutputMs(mode: CompanionHeadphoneMode): number {
  // Referencias acústicas documentadas (pendientes de medición real en hardware del usuario):
  // Cableado móvil típico: ~12 ms; Bluetooth A2DP/AAC/SBC típico: ~180 ms (rango 120–250 ms).
  return mode === 'wired' ? 12 : 180;
}

export function computeLatencyBreakdown(params: {
  pcDspMs: number;
  webrtcRttMs: number | null;
  jitterBufferMs: number | null;
  jitterMs: number | null;
  packetsLost: number;
  headphoneMode: CompanionHeadphoneMode;
}): CompanionLatencyBreakdown {
  const oneWay = params.webrtcRttMs !== null ? Number((params.webrtcRttMs / 2).toFixed(1)) : null;
  const phoneOut = estimatePhoneOutputMs(params.headphoneMode);
  const jb = params.jitterBufferMs ?? 15;
  const total =
    oneWay !== null
      ? Number((params.pcDspMs + oneWay + jb + phoneOut).toFixed(1))
      : null;

  return {
    pcDspMs: Number(params.pcDspMs.toFixed(1)),
    webrtcRttMs: params.webrtcRttMs !== null ? Number(params.webrtcRttMs.toFixed(1)) : null,
    estimatedOneWayWifiMs: oneWay,
    jitterBufferMs:
      params.jitterBufferMs !== null ? Number(params.jitterBufferMs.toFixed(1)) : null,
    jitterMs: params.jitterMs !== null ? Number(params.jitterMs.toFixed(1)) : null,
    packetsLost: params.packetsLost,
    headphoneMode: params.headphoneMode,
    estimatedPhoneOutputMs: phoneOut,
    estimatedTotalEndToEndMs: total,
    liveSuitability:
      params.headphoneMode === 'bluetooth' ? 'unsuitable_bluetooth' : 'unverified_wired',
  };
}
