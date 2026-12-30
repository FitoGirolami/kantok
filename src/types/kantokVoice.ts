import type { MusicalKey, MusicalScaleId } from './audio';

export type PitchCorrectionMode = 'melody' | 'scale' | 'chromatic';

export type KantokPresetId =
  | 'smart_voice'
  | 'natural'
  | 'rock_studio'
  | 'live'
  | 'profesional'
  | 'intensa'
  | 'custom';

export type ABCompareMode = 'processed' | 'original';

export interface KantokPitchConfig {
  enabled: boolean;
  mode: PitchCorrectionMode;
  key: MusicalKey;
  scale: MusicalScaleId;
  intensity: number; // 0..100 (0 = señal vocal sin corrección)
  retuneSpeedMs: number; // 10..200 ms
  naturalness: number; // 0..100 (preservación de vibrato + micro-expresión)
  octaveAdapt: boolean; // adapta melodía de referencia al registro del usuario (±12 st)
  formantPreserve: boolean; // TD-PSOLA preservando formantes vs resampling
  noiseGateDb: number; // -65..-24 dBFS
  latencyCompensationMs: number; // compensación de referencia melódica
  liveMode?: boolean; // Modo Live ultrabaja latencia (TD-PSOLA 576 muestras = 12 ms @ 48 kHz)
}

export interface KantokPitchTelemetry {
  inputFreqHz: number | null;
  targetFreqHz: number | null;
  appliedCents: number;
  pitchRatio: number;
  voiced: boolean;
  unvoicedBypass: boolean;
  bypassed: boolean;
  algorithmicLatencyMs: number;
  referenceSource: 'melody' | 'scale' | 'chromatic' | 'none';
}

export interface VocalMatchMeasuredMetrics {
  sampleRate: number;
  analyzedDurationSec: number;
  voicedFrameRatio: number;
  rmsDbfs: number;
  peakDbfs: number;
  crestFactorDb: number;
  dynamicRangeDb: number; // P95 - P10 en tramos con voz
  spectralCentroidHz: number;
  bandsDbRelative: {
    subLow: number; // < 120 Hz
    warmth: number; // 120 - 350 Hz
    lowMid: number; // 350 - 800 Hz
    presence: number; // 1500 - 4500 Hz
    sibilance: number; // 5500 - 9000 Hz
    air: number; // 9000 - 15000 Hz
  };
  sibilanceRatioDb: number; // relación banda 5.5-9 kHz vs banda media
}

export interface VocalMatchEstimatedMetrics {
  reverbTailRatio: number; // 0..1 energía residual tras caída de frase (estimado)
  reverbCategory: 'dry' | 'studio_room' | 'hall';
  harmonicDensityHint: number; // 0..1 indicio de densidad armónica/saturación (estimado)
  compressionHint: number; // 0..1 indicio basado en crest factor y rango dinámico (estimado)
  disclaimer: string;
}

export interface VocalMatchDspTargets {
  highPassHz: number;
  warmthGainDb: number; // 240 Hz (acotado ±4.0 dB para preservar identidad vocal)
  lowMidGainDb: number; // 550 Hz (acotado ±3.5 dB)
  presenceGainDb: number; // 3200 Hz (acotado ±4.5 dB)
  airGainDb: number; // 10000 Hz (acotado ±4.0 dB)
  deEsserThresholdDb: number; // control adaptativo 6.8 kHz
  deEsserMaxCutDb: number;
  compressorThresholdDb: number;
  compressorRatio: number;
  saturationDrive: number; // 0..0.35 saturación armónica moderada
  reverbWet: number; // 0..0.35
  reverbDecaySec: number; // 0.8..2.2 s
  delayWet: number; // 0..0.16
  delayTimeMs: number; // 95..140 ms
}

export interface VocalMatchProfile {
  sourceName: string;
  analyzedAt: string;
  measured: VocalMatchMeasuredMetrics;
  estimated: VocalMatchEstimatedMetrics;
  dspTargets: VocalMatchDspTargets;
}

export interface KantokVoiceFxConfig {
  vocalMatchEnabled: boolean;
  vocalMatchIntensity: number; // 0..100
  reverbAmount: number; // 0..100
  compressionAmount: number; // 0..100
  abMode: ABCompareMode;
  liveMode?: boolean; // Cadena ligera sin lookahead (HPF + EQ + De-Esser + Soft-Limiter 0 ms)
}

export interface KantokVoicePreset {
  id: Exclude<KantokPresetId, 'custom'>;
  name: string;
  description: string;
  pitch: Pick<
    KantokPitchConfig,
    'enabled' | 'intensity' | 'retuneSpeedMs' | 'naturalness' | 'formantPreserve' | 'liveMode'
  >;
  fx: Pick<
    KantokVoiceFxConfig,
    'vocalMatchEnabled' | 'vocalMatchIntensity' | 'reverbAmount' | 'compressionAmount' | 'liveMode'
  >;
}

export const KANTOK_VOICE_PRESETS: readonly KantokVoicePreset[] = [
  {
    id: 'smart_voice',
    name: 'KANTOK Smart Voice',
    description:
      'Preset automático inteligente: afinación guiada por melodía (78%, 32 ms), vibrato natural, perfil Vocal Match por canción y baja latencia apta para monitores externos.',
    pitch: {
      enabled: true,
      intensity: 78,
      retuneSpeedMs: 32,
      naturalness: 44,
      formantPreserve: true,
      liveMode: true,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 80,
      reverbAmount: 24,
      compressionAmount: 55,
      liveMode: true,
    },
  },
  {
    id: 'natural',
    name: 'Natural',
    description: 'Corrección suave con alta preservación de vibrato y adaptación acústica sutil.',
    pitch: {
      enabled: true,
      intensity: 45,
      retuneSpeedMs: 110,
      naturalness: 82,
      formantPreserve: true,
      liveMode: false,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 45,
      reverbAmount: 18,
      compressionAmount: 35,
      liveMode: false,
    },
  },
  {
    id: 'rock_studio',
    name: 'Rock Studio',
    description: 'Presencia, compresión firme y afinación musical para rock argentino y latino.',
    pitch: {
      enabled: true,
      intensity: 72,
      retuneSpeedMs: 65,
      naturalness: 62,
      formantPreserve: true,
      liveMode: false,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 75,
      reverbAmount: 28,
      compressionAmount: 62,
      liveMode: false,
    },
  },
  {
    id: 'live',
    name: 'Live (Baja latencia)',
    description:
      'Procesamiento ligero de escenario: TD-PSOLA 12 ms, EQ + De-Esser + limitador cero-lookahead y protección anti-acople.',
    pitch: {
      enabled: true,
      intensity: 68,
      retuneSpeedMs: 40,
      naturalness: 65,
      formantPreserve: true,
      liveMode: true,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 60,
      reverbAmount: 0,
      compressionAmount: 0,
      liveMode: true,
    },
  },
  {
    id: 'profesional',
    name: 'Profesional',
    description: 'Afinación precisa con control dinámico equilibrado y espacio de estudio.',
    pitch: {
      enabled: true,
      intensity: 85,
      retuneSpeedMs: 42,
      naturalness: 52,
      formantPreserve: true,
      liveMode: false,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 85,
      reverbAmount: 24,
      compressionAmount: 68,
      liveMode: false,
    },
  },
  {
    id: 'intensa',
    name: 'Corrección intensa',
    description: 'Bloqueo tonal rápido al 100% con mínima deriva para evaluación y efecto marcado.',
    pitch: {
      enabled: true,
      intensity: 100,
      retuneSpeedMs: 14,
      naturalness: 12,
      formantPreserve: true,
      liveMode: false,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 70,
      reverbAmount: 22,
      compressionAmount: 74,
      liveMode: false,
    },
  },
];
