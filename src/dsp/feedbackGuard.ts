/**
 * Detector de riesgo de acople acústico (feedback / howling) y saturación sostenida.
 * Opera sobre datos de espectro FFT (dBFS) y picos de nivel del canal vocal.
 */

export interface FeedbackCheckInput {
  spectrumDb: Float32Array;
  sampleRate: number;
  fftSize: number;
  micPeakDb: number;
  monitoringEnabled: boolean;
}

export interface FeedbackEvaluation {
  howlingDetected: boolean;
  shouldAutoMute: boolean;
  peakFrequencyHz: number | null;
  peakProminenceDb: number;
  sustainedFrames: number;
}

export class FeedbackGuard {
  private lastPeakBin = -1;
  private consecutiveHowlFrames = 0;
  private consecutiveClipFrames = 0;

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
    this.minFreqHz = options?.minFreqHz ?? 220;
    this.maxFreqHz = options?.maxFreqHz ?? 6500;
    this.minPeakDb = options?.minPeakDb ?? -20;
    this.minProminenceDb = options?.minProminenceDb ?? 20;
    this.triggerFrames = options?.triggerFrames ?? 5;
  }

  public reset(): void {
    this.lastPeakBin = -1;
    this.consecutiveHowlFrames = 0;
    this.consecutiveClipFrames = 0;
  }

  public evaluate(input: FeedbackCheckInput): FeedbackEvaluation {
    if (!input.monitoringEnabled) {
      this.reset();
      return {
        howlingDetected: false,
        shouldAutoMute: false,
        peakFrequencyHz: null,
        peakProminenceDb: 0,
        sustainedFrames: 0,
      };
    }

    const { spectrumDb, sampleRate, fftSize, micPeakDb } = input;
    const binHz = sampleRate / fftSize;
    const minBin = Math.max(2, Math.floor(this.minFreqHz / binHz));
    const maxBin = Math.min(spectrumDb.length - 3, Math.ceil(this.maxFreqHz / binHz));

    // Detección de saturación severa sostenida con monitorización activa
    if (micPeakDb >= -0.6) {
      this.consecutiveClipFrames++;
    } else {
      this.consecutiveClipFrames = Math.max(0, this.consecutiveClipFrames - 1);
    }

    // Buscar el pico espectral más alto en banda crítica de acople
    let maxVal = -Infinity;
    let maxBinIdx = -1;
    for (let i = minBin; i <= maxBin; i++) {
      const v = spectrumDb[i];
      if (v > maxVal) {
        maxVal = v;
        maxBinIdx = i;
      }
    }

    if (maxBinIdx === -1 || maxVal < this.minPeakDb) {
      this.consecutiveHowlFrames = 0;
      this.lastPeakBin = -1;
      const clipAutoMute = this.consecutiveClipFrames >= this.triggerFrames + 2;
      return {
        howlingDetected: clipAutoMute,
        shouldAutoMute: clipAutoMute,
        peakFrequencyHz: null,
        peakProminenceDb: 0,
        sustainedFrames: this.consecutiveClipFrames,
      };
    }

    // Calcular promedio del vecindario fuera del lóbulo principal (±4..12 bins)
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

    const isNarrowPeak = prominence >= this.minProminenceDb;
    const isSameBin = this.lastPeakBin !== -1 && Math.abs(maxBinIdx - this.lastPeakBin) <= 2;

    if (isNarrowPeak) {
      this.consecutiveHowlFrames = isSameBin ? this.consecutiveHowlFrames + 1 : 1;
      this.lastPeakBin = maxBinIdx;
    } else {
      this.consecutiveHowlFrames = 0;
      this.lastPeakBin = -1;
    }

    const peakFrequencyHz = maxBinIdx * binHz;
    const howlingDetected = this.consecutiveHowlFrames >= 2;
    const shouldAutoMute =
      this.consecutiveHowlFrames >= this.triggerFrames ||
      this.consecutiveClipFrames >= this.triggerFrames + 2;

    return {
      howlingDetected,
      shouldAutoMute,
      peakFrequencyHz: howlingDetected ? peakFrequencyHz : null,
      peakProminenceDb: prominence,
      sustainedFrames: this.consecutiveHowlFrames,
    };
  }
}
