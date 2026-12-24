/**
 * KANTOK Pitch Engine — Implementación DSP Pura (TD-PSOLA con preservación de formantes,
 * bypass diferencial en consonantes/segmentos sin voz, preservación de vibrato y
 * seguimiento melódico/escala/cromático con adaptación de octava).
 *
 * Esta clase TypeScript refleja exactamente la lógica del AudioWorklet
 * (public/worklets/kantok-pitch-corrector.worklet.js) para permitir pruebas unitarias
 * deterministas y benchmarks reproducibles en Node/Vitest.
 */

import {
  findNearestScaleMidi,
  frequencyToMidiFloat,
  midiToFrequency,
} from './musicTheory';
import { detectPitchYin } from './yin';
import type {
  KantokPitchConfig,
  KantokPitchTelemetry,
  PitchCorrectionMode,
} from '../types/kantokVoice';

const BUF_SIZE = 4096;
const BUF_MASK = BUF_SIZE - 1;
const YIN_WINDOW = 1024;
const YIN_HOP = 256; // 5.33 ms @ 48 kHz
const ANALYSIS_DELAY = 680; // Lookback suficiente para voces graves hasta ~75 Hz
const OUT_CENTER = 680; // Centro fijo de síntesis para latencia constante
const MAX_HALF_W = 660;
const TOTAL_ALGO_DELAY = ANALYSIS_DELAY + OUT_CENTER; // 1360 muestras (~28.3 ms @ 48 kHz)

export interface TargetMelodyHint {
  midiNote: number | null;
  confidence: number;
}

export class KantokPitchCorrector {
  private readonly sampleRate: number;
  private config: KantokPitchConfig;

  private readonly inBuf = new Float32Array(BUF_SIZE);
  private readonly outBuf = new Float32Array(BUF_SIZE);
  private readonly normBuf = new Float32Array(BUF_SIZE);
  private readonly yinFrameDown = new Float32Array(YIN_WINDOW >> 1);
  private readonly yinScratch = new Float32Array(YIN_WINDOW >> 1);

  private writePos = 0;
  private samplesSinceYin = 0;
  private totalSamples = 0;

  // Seguimiento de pitch y vibrato
  private currentFreqHz: number | null = null;
  private smoothedPeriod = 220;
  private baselineMidi: number | null = null;
  private smoothedRatio = 1.0;
  private targetFreqHz: number | null = null;
  private appliedCents = 0;
  private lastRefSource: KantokPitchTelemetry['referenceSource'] = 'none';

  // Estado TD-PSOLA
  private synthCountdown = 0;
  private lastEpochPos = 0;
  private wetMix = 0; // Crossfade suave 0 (dry/unvoiced) -> 1 (PSOLA procesado)
  private activeMix = 0; // Crossfade suave para bypass real inmediato

  // Referencia melódica externa (melody.json)
  private melodyHint: TargetMelodyHint = { midiNote: null, confidence: 0 };

  constructor(sampleRate: number, initialConfig?: Partial<KantokPitchConfig>) {
    this.sampleRate = sampleRate;
    this.config = {
      enabled: false,
      mode: 'scale',
      key: 'E',
      scale: 'minor',
      intensity: 70,
      retuneSpeedMs: 55,
      naturalness: 60,
      octaveAdapt: true,
      formantPreserve: true,
      noiseGateDb: -48,
      latencyCompensationMs: 0,
      ...initialConfig,
    };
  }

  public getAlgorithmicLatencySamples(): number {
    return TOTAL_ALGO_DELAY;
  }

  public getAlgorithmicLatencyMs(): number {
    return Number(((TOTAL_ALGO_DELAY / this.sampleRate) * 1000).toFixed(2));
  }

  public updateConfig(patch: Partial<KantokPitchConfig>): void {
    this.config = { ...this.config, ...patch };
  }

  public setMelodyHint(midiNote: number | null, confidence = 1.0): void {
    this.melodyHint = { midiNote, confidence };
  }

  public getTelemetry(): KantokPitchTelemetry {
    const bypassActive = !this.config.enabled || this.config.intensity <= 0.001;
    return {
      inputFreqHz: this.currentFreqHz,
      targetFreqHz: this.targetFreqHz,
      appliedCents: Number(this.appliedCents.toFixed(1)),
      pitchRatio: Number(this.smoothedRatio.toFixed(5)),
      voiced: this.currentFreqHz !== null,
      unvoicedBypass: this.currentFreqHz === null,
      bypassed: bypassActive,
      algorithmicLatencyMs: bypassActive ? 0 : this.getAlgorithmicLatencyMs(),
      referenceSource: this.lastRefSource,
    };
  }

  private resolveTargetMidi(
    detectedMidi: number,
    baselineMidi: number
  ): { targetMidi: number; source: KantokPitchTelemetry['referenceSource'] } {
    const mode: PitchCorrectionMode = this.config.mode;

    // 1. Modo Melodía ROCKVOX (con protección ante silencios o baja confianza de melody.json)
    if (mode === 'melody' && this.melodyHint.midiNote !== null && this.melodyHint.confidence >= 0.45) {
      let refMidi = this.melodyHint.midiNote;
      if (this.config.octaveAdapt) {
        // Adaptar octava automáticamente al registro vocal del cantante (±12 semitonos)
        while (refMidi - baselineMidi > 6) refMidi -= 12;
        while (baselineMidi - refMidi > 6) refMidi += 12;
      }
      // Protección contra errores melódicos extremos (> 5 semitonos tras adaptación): caer a escala
      if (Math.abs(refMidi - baselineMidi) <= 5.0) {
        return { targetMidi: refMidi, source: 'melody' };
      }
    }

    // 2. Modo Escala (o respaldo seguro del modo melodía cuando melody.json no tiene nota activa)
    if (mode === 'scale' || mode === 'melody') {
      return {
        targetMidi: findNearestScaleMidi(baselineMidi, this.config.key, this.config.scale),
        source: 'scale',
      };
    }

    // 3. Modo Cromático
    return {
      targetMidi: Math.round(detectedMidi),
      source: 'chromatic',
    };
  }

  private runPitchAnalysis(): void {
    // Submuestreo 2x con filtro anti-aliasing simple (media de pares) -> 4x menos CPU en YIN
    const start = this.writePos - YIN_WINDOW;
    const halfWin = YIN_WINDOW >> 1;
    for (let i = 0; i < halfWin; i++) {
      const a = this.inBuf[(start + i * 2) & BUF_MASK];
      const b = this.inBuf[(start + i * 2 + 1) & BUF_MASK];
      this.yinFrameDown[i] = (a + b) * 0.5;
    }

    const minRms = Math.pow(10, this.config.noiseGateDb / 20);
    const est = detectPitchYin(
      this.yinFrameDown,
      {
        sampleRate: this.sampleRate * 0.5,
        threshold: 0.14,
        minFreq: 73,
        maxFreq: 950,
        minRms,
      },
      this.yinScratch
    );

    const hopSec = YIN_HOP / this.sampleRate;

    // Tratamiento diferenciado de consonantes, respiraciones y tramos sin voz (clarity < 0.84)
    if (est.frequency === null || est.clarity < 0.84) {
      this.currentFreqHz = null;
      this.targetFreqHz = null;
      this.appliedCents = 0;
      this.lastRefSource = 'none';
      // Relajar suavemente hacia ratio 1.0
      this.smoothedRatio += (1.0 - this.smoothedRatio) * 0.25;
      return;
    }

    // Protección contra saltos de octava súbitos aislados
    let freq = est.frequency;
    if (this.currentFreqHz !== null) {
      const ratioToPrev = freq / this.currentFreqHz;
      if (ratioToPrev > 1.85 && ratioToPrev < 2.15 && est.clarity < 0.9) {
        freq *= 0.5;
      } else if (ratioToPrev > 0.45 && ratioToPrev < 0.55 && est.clarity < 0.9) {
        freq *= 2.0;
      }
    }

    this.currentFreqHz = freq;
    const rawPeriod = Math.max(48, Math.min(MAX_HALF_W, this.sampleRate / freq));
    this.smoothedPeriod = this.smoothedPeriod * 0.65 + rawPeriod * 0.35;

    const detectedMidi = frequencyToMidiFloat(freq);

    // Seguimiento de línea base lenta (~220 ms) para separar vibrato (4.5-7.5 Hz) de cambios de nota
    if (this.baselineMidi === null || Math.abs(detectedMidi - this.baselineMidi) > 0.75) {
      this.baselineMidi = detectedMidi;
    } else {
      const baseAlpha = 1 - Math.exp(-hopSec / 0.22);
      this.baselineMidi += (detectedMidi - this.baselineMidi) * baseAlpha;
    }

    const { targetMidi, source } = this.resolveTargetMidi(detectedMidi, this.baselineMidi);
    this.lastRefSource = source;

    // Preservación de vibrato proporcional a naturalness (0..100%)
    const natFactor = Math.max(0, Math.min(1, this.config.naturalness / 100));
    const vibratoOffsetSemitones = Math.max(
      -0.6,
      Math.min(0.6, detectedMidi - this.baselineMidi)
    );
    const preservedVibrato = vibratoOffsetSemitones * natFactor;

    // Zona muerta sutil solo con alta naturalidad (evita robotizar afinación ya precisa)
    const errorSemitones = targetMidi + preservedVibrato - detectedMidi;
    const deadZoneSemitones = natFactor * 0.08; // hasta ±8 cents con naturalness=100%
    let effectiveDelta = errorSemitones;
    if (Math.abs(effectiveDelta) <= deadZoneSemitones) {
      effectiveDelta = 0;
    } else if (deadZoneSemitones > 0) {
      effectiveDelta -= Math.sign(effectiveDelta) * deadZoneSemitones;
    }

    const intensityFactor = Math.max(0, Math.min(1, this.config.intensity / 100));
    const desiredShiftSemitones = effectiveDelta * intensityFactor;
    const desiredRatio = Math.max(
      0.55,
      Math.min(1.85, Math.pow(2, desiredShiftSemitones / 12))
    );

    // Velocidad de corrección (retuneSpeedMs: 10 ms rápido -> 200 ms suave)
    const tauSec = Math.max(0.006, this.config.retuneSpeedMs / 1000);
    const speedAlpha = 1 - Math.exp(-hopSec / tauSec);
    this.smoothedRatio += (desiredRatio - this.smoothedRatio) * speedAlpha;

    this.targetFreqHz = midiToFrequency(targetMidi);
    this.appliedCents = 1200 * Math.log2(this.smoothedRatio);
  }

  private placePsolaGrain(outWriteBase: number, fracOffset: number): void {
    const T0 = Math.max(48, Math.min(MAX_HALF_W, this.smoothedPeriod));
    const halfW = Math.min(MAX_HALF_W, Math.round(T0));
    const readCenter = this.writePos - ANALYSIS_DELAY;

    // Alinear época con la marca de pitch anterior para coherencia de fase sin jitter
    if (this.lastEpochPos === 0 || Math.abs(readCenter - this.lastEpochPos) > T0 * 3) {
      this.lastEpochPos = readCenter;
    } else {
      const steps = Math.round((readCenter - this.lastEpochPos) / T0);
      this.lastEpochPos += steps * T0;
    }

    // Refinamiento fino sobre el máximo local positivo (±15% de T0) alrededor de centerEpoch fijo
    const searchRad = Math.max(4, Math.floor(T0 * 0.15));
    const centerEpoch = Math.round(this.lastEpochPos);
    let bestEpoch = centerEpoch;
    let bestVal = -Infinity;
    for (let off = -searchRad; off <= searchRad; off++) {
      const v = this.inBuf[(centerEpoch + off) & BUF_MASK];
      if (v > bestVal) {
        bestVal = v;
        bestEpoch = centerEpoch + off;
      }
    }
    // Interpolación parabólica de época para precisión sub-muestra del pico glotal
    const epM1 = this.inBuf[(bestEpoch - 1) & BUF_MASK];
    const ep0 = this.inBuf[bestEpoch & BUF_MASK];
    const epP1 = this.inBuf[(bestEpoch + 1) & BUF_MASK];
    const epDen = 2 * (epM1 - 2 * ep0 + epP1);
    let exactEpoch = bestEpoch;
    if (Math.abs(epDen) > 1e-12) {
      const shift = (epM1 - epP1) / epDen;
      if (Math.abs(shift) <= 0.5) exactEpoch = bestEpoch + shift;
    }
    this.lastEpochPos = exactEpoch;

    const outCenter = outWriteBase + OUT_CENTER;

    if (this.config.formantPreserve) {
      // TD-PSOLA sub-muestra: preserva formantes manteniendo el paso temporal 1:1 dentro del grano
      for (let k = -halfW; k <= halfW; k++) {
        const w = 0.5 * (1 + Math.cos((Math.PI * k) / halfW));
        const srcPos = exactEpoch + k + fracOffset;
        const i0 = Math.floor(srcPos);
        const f = srcPos - i0;
        const s0 = this.inBuf[i0 & BUF_MASK];
        const s1 = this.inBuf[(i0 + 1) & BUF_MASK];
        const sample = s0 + (s1 - s0) * f;
        const oIdx = (outCenter + k) & BUF_MASK;
        this.outBuf[oIdx] += sample * w;
        this.normBuf[oIdx] += w;
      }
    } else {
      // OLA con remuestreo interno (desplaza formantes — para comparación A/B experimental)
      const r = this.smoothedRatio;
      for (let k = -halfW; k <= halfW; k++) {
        const w = 0.5 * (1 + Math.cos((Math.PI * k) / halfW));
        const srcPos = exactEpoch + (k + fracOffset) * r;
        const i0 = Math.floor(srcPos);
        const f = srcPos - i0;
        const s0 = this.inBuf[i0 & BUF_MASK];
        const s1 = this.inBuf[(i0 + 1) & BUF_MASK];
        const sample = s0 + (s1 - s0) * f;
        const oIdx = (outCenter + k) & BUF_MASK;
        this.outBuf[oIdx] += sample * w;
        this.normBuf[oIdx] += w;
      }
    }
  }

  public processBlock(input: Float32Array, output: Float32Array): void {
    const len = input.length;
    const isEffectActive = this.config.enabled && this.config.intensity > 0.001;
    const targetActiveMix = isEffectActive ? 1.0 : 0.0;
    const rampStep = 1 / (this.sampleRate * 0.008); // rampa 8 ms anti-clic

    for (let i = 0; i < len; i++) {
      const x = input[i];
      this.inBuf[this.writePos & BUF_MASK] = x;

      // Análisis f0 periódico cada YIN_HOP muestras
      this.samplesSinceYin++;
      if (this.totalSamples >= YIN_WINDOW && this.samplesSinceYin >= YIN_HOP) {
        this.samplesSinceYin = 0;
        this.runPitchAnalysis();
      }

      // Generación de granos TD-PSOLA sincronizados con T1 = T0 / ratio (precisión sub-muestra)
      if (this.totalSamples >= TOTAL_ALGO_DELAY) {
        if (this.synthCountdown <= 0) {
          const fracOffset = -this.synthCountdown;
          this.placePsolaGrain(this.writePos, fracOffset);
          const T0 = Math.max(48, Math.min(MAX_HALF_W, this.smoothedPeriod));
          const T1 = Math.max(32, T0 / this.smoothedRatio);
          this.synthCountdown += T1;
        }
        this.synthCountdown -= 1;
      }

      // Leer muestra PSOLA finalizada en writePos y limpiar casilla para reutilizar
      const outIdx = this.writePos & BUF_MASK;
      const wSum = this.normBuf[outIdx];
      const psolaSample = wSum > 0.05 ? this.outBuf[outIdx] / Math.max(wSum, 0.5) : 0;
      this.outBuf[outIdx] = 0;
      this.normBuf[outIdx] = 0;

      // Señal dry alineada exactamente a la latencia PSOLA para transiciones voiced <-> unvoiced sin faseo
      const dryAligned = this.inBuf[(this.writePos - TOTAL_ALGO_DELAY) & BUF_MASK];

      // Crossfade suave entre PSOLA (solo en segmentos sonoros con corrección != 0) y dry alineado (consonantes/respiración)
      const wantPsola =
        isEffectActive &&
        this.currentFreqHz !== null &&
        Math.abs(this.smoothedRatio - 1.0) > 0.002;
      const targetWet = wantPsola ? 1.0 : 0.0;
      if (this.wetMix < targetWet) this.wetMix = Math.min(targetWet, this.wetMix + rampStep);
      else if (this.wetMix > targetWet) this.wetMix = Math.max(targetWet, this.wetMix - rampStep);

      const processedSignal = dryAligned * (1 - this.wetMix) + psolaSample * this.wetMix;

      // Bypass real inmediato (intensidad 0% o OFF devuelve señal dry exacta de latencia 0)
      if (this.activeMix < targetActiveMix) {
        this.activeMix = Math.min(targetActiveMix, this.activeMix + rampStep);
      } else if (this.activeMix > targetActiveMix) {
        this.activeMix = Math.max(targetActiveMix, this.activeMix - rampStep);
      }

      if (this.activeMix <= 0.0001) {
        output[i] = x;
      } else if (this.activeMix >= 0.9999) {
        output[i] = processedSignal;
      } else {
        output[i] = x * (1 - this.activeMix) + processedSignal * this.activeMix;
      }

      this.writePos++;
      this.totalSamples++;
    }
  }
}
