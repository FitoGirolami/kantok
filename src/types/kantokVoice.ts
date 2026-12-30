import type { MusicalKey, MusicalScaleId } from './audio';

export type PitchCorrectionMode = 'melody' | 'scale' | 'chromatic';

export type VoiceProfileId =
  | 'smart_voice'
  | 'natural'
  | 'rock'
  | 'deep_voice'
  | 'bright_voice'
  | 'studio'
  | 'hard_tune'
  | 'live';

export type KantokPresetId =
  | VoiceProfileId
  | 'rock_studio'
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
  voicePitchShiftSemitones?: number; // −12..+12 (desplazamiento independiente post-afinación)
  formantShiftSemitones?: number; // −6..+6 (modificación independiente de formantes)
  noiseGateDb: number; // -65..-24 dBFS
  latencyCompensationMs: number; // compensación de referencia melódica
  liveMode?: boolean; // Modo Live ultrabaja latencia (TD-PSOLA 640 muestras = 13.33 ms @ 48 kHz)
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
  saturationAmount?: number; // 0..100 (saturación armónica moderada)
  doublerAmount?: number; // 0..100 (doblaje vocal de estudio)
  depth?: number; // −100..+100 (profundidad / cuerpo grave)
  brightness?: number; // −100..+100 (brillo / aire vocal)
  abMode: ABCompareMode;
  liveMode?: boolean; // Cadena ligera sin lookahead (HPF + EQ + De-Esser + Soft-Limiter 0 ms)
}

export interface KantokVoicePreset {
  id: Exclude<KantokPresetId, 'custom'>;
  name: string;
  shortLabel?: string;
  description: string;
  pitch: Pick<
    KantokPitchConfig,
    | 'enabled'
    | 'intensity'
    | 'retuneSpeedMs'
    | 'naturalness'
    | 'formantPreserve'
    | 'voicePitchShiftSemitones'
    | 'formantShiftSemitones'
    | 'liveMode'
  >;
  fx: Pick<
    KantokVoiceFxConfig,
    | 'vocalMatchEnabled'
    | 'vocalMatchIntensity'
    | 'reverbAmount'
    | 'compressionAmount'
    | 'saturationAmount'
    | 'doublerAmount'
    | 'depth'
    | 'brightness'
    | 'liveMode'
  >;
}

/** Los 8 perfiles vocales reales seleccionables en «Mi voz» (sin clonación de identidad vocal). */
export const KANTOK_VOICE_PROFILE_IDS: readonly VoiceProfileId[] = [
  'smart_voice',
  'natural',
  'rock',
  'deep_voice',
  'bright_voice',
  'studio',
  'hard_tune',
  'live',
] as const;

export const KANTOK_VOICE_PRESETS: readonly KantokVoicePreset[] = [
  {
    id: 'smart_voice',
    name: 'Smart Voice',
    description:
      'Preset automático inteligente: afinación guiada por melodía (78%, 32 ms), vibrato natural, perfil Vocal Match por canción y baja latencia apta para monitores externos.',
    pitch: {
      enabled: true,
      intensity: 78,
      retuneSpeedMs: 32,
      naturalness: 44,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: 0,
      liveMode: true,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 80,
      reverbAmount: 24,
      compressionAmount: 55,
      saturationAmount: 18,
      doublerAmount: 12,
      depth: 5,
      brightness: 10,
      liveMode: true,
    },
  },
  {
    id: 'natural',
    name: 'Natural',
    description: 'Corrección suave con alta preservación de vibrato y carácter orgánico limpio.',
    pitch: {
      enabled: true,
      intensity: 48,
      retuneSpeedMs: 95,
      naturalness: 78,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: 0,
      liveMode: true,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 45,
      reverbAmount: 16,
      compressionAmount: 30,
      saturationAmount: 0,
      doublerAmount: 0,
      depth: 0,
      brightness: 5,
      liveMode: true,
    },
  },
  {
    id: 'rock',
    name: 'Rock',
    description:
      'Presencia agresiva, saturación armónica cálida, compresión firme y doblaje sutil para rock en español.',
    pitch: {
      enabled: true,
      intensity: 74,
      retuneSpeedMs: 38,
      naturalness: 48,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: -0.5,
      liveMode: true,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 85,
      reverbAmount: 26,
      compressionAmount: 72,
      saturationAmount: 48,
      doublerAmount: 28,
      depth: 22,
      brightness: 30,
      liveMode: true,
    },
  },
  {
    id: 'deep_voice',
    name: 'Deep Voice',
    description:
      'Formantes graves (−3.2 st) y mayor profundidad corporal manteniendo la afinación exacta con la canción.',
    pitch: {
      enabled: true,
      intensity: 76,
      retuneSpeedMs: 36,
      naturalness: 46,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: -3.2,
      liveMode: true,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 65,
      reverbAmount: 22,
      compressionAmount: 62,
      saturationAmount: 28,
      doublerAmount: 18,
      depth: 65,
      brightness: -20,
      liveMode: true,
    },
  },
  {
    id: 'bright_voice',
    name: 'Bright Voice',
    description:
      'Timbre abierto, aéreo y brillante con desplazamiento positivo de formantes (+2.4 st) y presencia clara.',
    pitch: {
      enabled: true,
      intensity: 78,
      retuneSpeedMs: 30,
      naturalness: 42,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: 2.4,
      liveMode: true,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 70,
      reverbAmount: 28,
      compressionAmount: 58,
      saturationAmount: 15,
      doublerAmount: 24,
      depth: -22,
      brightness: 68,
      liveMode: true,
    },
  },
  {
    id: 'studio',
    name: 'Studio',
    description:
      'Producción de estudio pulida con compresión controlada, reverberación equilibrada y doblaje estéreo.',
    pitch: {
      enabled: true,
      intensity: 82,
      retuneSpeedMs: 40,
      naturalness: 50,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: 0,
      liveMode: true,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 88,
      reverbAmount: 32,
      compressionAmount: 68,
      saturationAmount: 24,
      doublerAmount: 32,
      depth: 12,
      brightness: 22,
      liveMode: true,
    },
  },
  {
    id: 'hard_tune',
    name: 'Hard Tune',
    description:
      'Bloqueo tonal instantáneo al 100% (12 ms) con doblaje marcado y presencia moderna.',
    pitch: {
      enabled: true,
      intensity: 100,
      retuneSpeedMs: 12,
      naturalness: 6,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: 0,
      liveMode: true,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 75,
      reverbAmount: 26,
      compressionAmount: 78,
      saturationAmount: 22,
      doublerAmount: 38,
      depth: 10,
      brightness: 35,
      liveMode: true,
    },
  },
  {
    id: 'live',
    name: 'Live',
    description:
      'Escenario ultrabaja latencia: TD-PSOLA 13.3 ms, EQ + De-Esser + limitador cero-lookahead y mínima reverb.',
    pitch: {
      enabled: true,
      intensity: 70,
      retuneSpeedMs: 34,
      naturalness: 55,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: 0,
      liveMode: true,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 65,
      reverbAmount: 8,
      compressionAmount: 48,
      saturationAmount: 12,
      doublerAmount: 0,
      depth: 8,
      brightness: 18,
      liveMode: true,
    },
  },
  // Presets de compatibilidad para el laboratorio técnico (Fases II–III)
  {
    id: 'rock_studio',
    name: 'Rock Studio (Lab)',
    description: 'Presencia, compresión firme y afinación musical para rock argentino y latino.',
    pitch: {
      enabled: true,
      intensity: 72,
      retuneSpeedMs: 65,
      naturalness: 62,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: 0,
      liveMode: false,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 75,
      reverbAmount: 28,
      compressionAmount: 62,
      saturationAmount: 24,
      doublerAmount: 15,
      depth: 10,
      brightness: 18,
      liveMode: false,
    },
  },
  {
    id: 'profesional',
    name: 'Profesional (Lab)',
    description: 'Afinación precisa con control dinámico equilibrado y espacio de estudio.',
    pitch: {
      enabled: true,
      intensity: 85,
      retuneSpeedMs: 42,
      naturalness: 52,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: 0,
      liveMode: false,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 85,
      reverbAmount: 24,
      compressionAmount: 68,
      saturationAmount: 18,
      doublerAmount: 20,
      depth: 8,
      brightness: 20,
      liveMode: false,
    },
  },
  {
    id: 'intensa',
    name: 'Corrección intensa (Lab)',
    description: 'Bloqueo tonal rápido al 100% con mínima deriva para evaluación y efecto marcado.',
    pitch: {
      enabled: true,
      intensity: 100,
      retuneSpeedMs: 14,
      naturalness: 12,
      formantPreserve: true,
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: 0,
      liveMode: false,
    },
    fx: {
      vocalMatchEnabled: true,
      vocalMatchIntensity: 70,
      reverbAmount: 22,
      compressionAmount: 74,
      saturationAmount: 18,
      doublerAmount: 25,
      depth: 5,
      brightness: 25,
      liveMode: false,
    },
  },
];
