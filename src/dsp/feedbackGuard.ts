/**
 * KANTOK Adaptive FeedbackGuard (Web Audio) — Supresor adaptativo de acoples para karaoke
 * con monitores externos (no requiere auriculares obligatorios).
 *
 * Distingue notas vocales sostenidas de acoples acústicos reales mediante:
 * 1. Banda crítica de realimentación >= 720 Hz (evita fundamentales vocales 100–650 Hz).
 * 2. Discriminación armónica: si existe energía significativa en f/2 o 2*f (dentro de 16 dB del pico),
 *    corresponde a una nota cantada con serie armónica y NO a un acople sinusoidal puro.
 * 3. Mitigación escalonada sin cortar innecesariamente la voz:
 *    - Etapa 1: despliegue de filtro NOTCH dinámico estrecho (Q = 14) en la frecuencia exacta.
 *    - Etapa 2: reducción progresiva suave de ganancia (hasta -12 dB) con recuperación automática al 100%.
 *    - Etapa 3: silenciamiento de emergencia SOLO ante saturación peligrosa sostenida (> -1.2 dBFS),
 *      con recuperación automática tras 2.0 s.
 */

export interface FeedbackCheckInput {
  spectrumDb: Float32Array;
  sampleRate: number;
  fftSize: number;
  micPeakDb: number;
  monitoringEnabled: boolean;
  speakerMode?: boolean;
}

export interface FeedbackEvaluation {
  howlingDetected: boolean;
  shouldAutoMute: boolean;
  action: 'none' | 'notch_and_duck' | 'emergency_mute';
  peakFrequencyHz: number | null;
  peakProminenceDb: number;
  sustainedFrames: number;
  targetGainMultiplier: number;
}

export class FeedbackGuard {
  private lastPeakBin = -1;
  private consecutiveHowlFrames = 0;
  private consecutiveDangerFrames = 0;
  private targetGain = 1.0;

  private readonly minFreqHz: number;
  private readonly maxFreqHz: number;
  private readonly minPeakDb: number;
  private readonly minProminenceDb: number;
  private readonly triggerFrames: number;

  constructor(options?: {
    minFreqHz?: number;
    maxFreqHz?: number;
    minPeakDb?: number;
    minProminenceDb?: number;
    triggerFrames?: number;
  }) {
    this.minFreqHz = options?.minFreqHz ?? 720;
    this.maxFreqHz = options?.maxFreqHz ?? 6500;
    this.minPeakDb = options?.minPeakDb ?? -18;
    this.minProminenceDb = options?.minProminenceDb ?? 24;
    this.triggerFrames = options?.triggerFrames ?? 5;
  }

  public reset(): void {
    this.lastPeakBin = -1;
    this.consecutiveHowlFrames = 0;
    this.consecutiveDangerFrames = 0;
    this.targetGain = 1.0;
  }

  public evaluate(input: FeedbackCheckInput): FeedbackEvaluation {
    if (!input.monitoringEnabled) {
      this.reset();
      return {
        howlingDetected: false,
        shouldAutoMute: false,
        action: 'none',
        peakFrequencyHz: null,
        peakProminenceDb: 0,
        sustainedFrames: 0,
        targetGainMultiplier: 1.0,
      };
    }

    const { spectrumDb, sampleRate, fftSize, micPeakDb } = input;
    const speakerMode = input.speakerMode ?? true;
    const binHz = sampleRate / fftSize;
    const minBin = Math.max(2, Math.floor(this.minFreqHz / binHz));
    const maxBin = Math.min(spectrumDb.length - 3, Math.ceil(this.maxFreqHz / binHz));

    // Buscar el pico espectral más alto en la banda crítica (>= 720 Hz)
    let maxVal = -Infinity;
    let maxBinIdx = -1;
    for (let i = minBin; i <= maxBin; i++) {
      const v = spectrumDb[i];
      if (v > maxVal) {
        maxVal = v;
        maxBinIdx = i;
      }
    }

    const effectivePeakThresh = speakerMode ? this.minPeakDb + 2 : this.minPeakDb;

    if (maxBinIdx === -1 || maxVal < effectivePeakThresh) {
      this.consecutiveHowlFrames = Math.max(0, this.consecutiveHowlFrames - 2);
      this.consecutiveDangerFrames = Math.max(0, this.consecutiveDangerFrames - 2);
      if (this.consecutiveHowlFrames === 0) {
        this.lastPeakBin = -1;
        this.targetGain = Math.min(1.0, this.targetGain + 0.08);
      }
      return {
        howlingDetected: false,
        shouldAutoMute: false,
        action: 'none',
        peakFrequencyHz: null,
        peakProminenceDb: 0,
        sustainedFrames: this.consecutiveHowlFrames,
        targetGainMultiplier: this.targetGain,
      };
    }

    // Promedio del vecindario local (±4..12 bins)
    let neighborSum = 0;
    let neighborCount = 0;
    for (let offset = -12; offset <= 12; offset++) {
      if (Math.abs(offset) < 4) continue;
      const idx = maxBinIdx + offset;
      if (idx >= minBin && idx <= maxBin) {
        neighborSum += spectrumDb[idx];
        neighborCount++;
      }
    }
    const localFloor = neighborCount > 0 ? neighborSum / neighborCount : -80;
    const prominence = maxVal - localFloor;

    // Discriminación armónica vocal: una nota cantada fuerte tiene fundamental en f/2 o armónico en 2*f
    const subBin = Math.round(maxBinIdx / 2);
    const harm2Bin = Math.round(maxBinIdx * 2);
    let maxHarmonicPartner = -120;
    for (const center of [subBin, harm2Bin]) {
      if (center >= 2 && center < spectrumDb.length - 2) {
        for (let off = -1; off <= 1; off++) {
          const val = spectrumDb[center + off];
          if (val > maxHarmonicPartner) maxHarmonicPartner = val;
        }
      }
    }
    const hasVocalHarmonicSeries = maxVal - maxHarmonicPartner < 15;

    const isNarrowNonHarmonicPeak =
      prominence >= this.minProminenceDb && !hasVocalHarmonicSeries;
    const isSameBin = this.lastPeakBin !== -1 && Math.abs(maxBinIdx - this.lastPeakBin) <= 1;

    if (isNarrowNonHarmonicPeak) {
      this.consecutiveHowlFrames = isSameBin ? this.consecutiveHowlFrames + 1 : 1;
      this.lastPeakBin = maxBinIdx;
    } else {
      this.consecutiveHowlFrames = Math.max(0, this.consecutiveHowlFrames - 2);
      if (this.consecutiveHowlFrames === 0) {
        this.lastPeakBin = -1;
        this.targetGain = Math.min(1.0, this.targetGain + 0.08);
      }
    }

    const peakFrequencyHz = maxBinIdx * binHz;
    const howlingDetected = this.consecutiveHowlFrames >= 3;

    // Emergencia acústica real: solo si el acople puro llega a saturación peligrosa sostenida (> -1.2 dBFS)
    if (howlingDetected && micPeakDb >= -1.2) {
      this.consecutiveDangerFrames++;
    } else {
      this.consecutiveDangerFrames = Math.max(0, this.consecutiveDangerFrames - 1);
    }

    const emergencyMute = this.consecutiveDangerFrames >= this.triggerFrames + 3;
    let action: FeedbackEvaluation['action'] = 'none';

    if (emergencyMute) {
      action = 'emergency_mute';
      this.targetGain = 0.0;
    } else if (this.consecutiveHowlFrames >= this.triggerFrames) {
      action = 'notch_and_duck';
      // Reducción progresiva suave sin cortar la voz
      this.targetGain = Math.max(0.28, this.targetGain * 0.82);
    }

    return {
      howlingDetected,
      shouldAutoMute: emergencyMute,
      action,
      peakFrequencyHz: howlingDetected ? peakFrequencyHz : null,
      peakProminenceDb: prominence,
      sustainedFrames: this.consecutiveHowlFrames,
      targetGainMultiplier: this.targetGain,
    };
  }
}
