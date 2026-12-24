export type PitchAlgorithm = 'yin' | 'mpm';

export type MusicalKey =
  | 'C'
  | 'C#'
  | 'D'
  | 'D#'
  | 'E'
  | 'F'
  | 'F#'
  | 'G'
  | 'G#'
  | 'A'
  | 'A#'
  | 'B';

export type MusicalScaleId =
  | 'chromatic'
  | 'major'
  | 'minor'
  | 'minor_pentatonic'
  | 'major_pentatonic'
  | 'dorian'
  | 'mixolydian';

export interface PitchDetectionFrame {
  frequency: number | null;
  clarity: number;
  rmsDb: number;
  peakDb: number;
  voiced: boolean;
  algorithm: PitchAlgorithm;
  timestampMs: number;
  sampleRate: number;
  windowSize: number;
}

export interface NoteAnalysis {
  frequency: number;
  midiFloat: number;
  nearestMidi: number;
  noteNameEn: string;
  noteNameEs: string;
  octave: number;
  targetFrequency: number;
  centsOff: number;
  inScale: boolean;
  nearestScaleMidi: number;
  nearestScaleNoteEn: string;
  nearestScaleNoteEs: string;
  nearestScaleOctave: number;
  nearestScaleFrequency: number;
  centsToScaleTarget: number;
}

export interface LatencyMetrics {
  sampleRate: number;
  renderQuantumFrames: number;
  renderQuantumMs: number;
  analysisWindowFrames: number;
  analysisWindowMs: number;
  hopSizeFrames: number;
  hopSizeMs: number;
  baseLatencyMs: number | null;
  outputLatencyMs: number | null;
  estimatedOutputChainMs: number;
  estimatedRoundTripMs: number | null;
  measuredRoundTripMs: number | null;
  measuredPeakRatio: number | null;
  measuredAtIso: string | null;
  crossOriginIsolated: boolean;
  platformSummary: string;
  browserAudioWorkletSupported: boolean;
}

export interface SafetyStatus {
  monitoringEnabled: boolean;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  clippingMic: boolean;
  clippingMaster: boolean;
  feedbackRiskDetected: boolean;
  feedbackFrequencyHz: number | null;
  feedbackAutoMuteCount: number;
  limiterReductionDb: number;
  noiseGateDb: number;
  highPassHz: number;
}

export type InputSourceMode = 'mic' | 'calibration';

export type CalibrationWaveform = 'sine' | 'vocal_formant' | 'sawtooth';

export interface CalibrationConfig {
  enabled: boolean;
  waveform: CalibrationWaveform;
  midiNote: number;
  detuneCents: number;
  gain: number;
  audibleMonitor: boolean;
}

export interface TrackState {
  loaded: boolean;
  title: string;
  subtitle: string;
  sourceType: 'none' | 'local_file' | 'synthetic';
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  sampleRate: number | null;
  channels: number | null;
}

export interface MeterLevels {
  micRmsDb: number;
  micPeakDb: number;
  trackRmsDb: number;
  trackPeakDb: number;
  masterRmsDb: number;
  masterPeakDb: number;
}
