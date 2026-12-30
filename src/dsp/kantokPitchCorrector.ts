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
const STD_PROFILE = {
  yinWindow: 1024,
  yinHop: 256, // 5.33 ms @ 48 kHz
  analysisDelay: 680, // Lookback para voces graves hasta ~73 Hz
  outCenter: 680,
  maxHalfW: 660,
  minFreq: 73,
};
const LIVE_PROFILE = {
  yinWindow: 1024, // Mira hacia atrás en inBuf (0 ms extra de salida) para detectar hasta ~95 Hz (G2)
  yinHop: 128, // 2.67 ms @ 48 kHz (1 quantum)
  analysisDelay: 320, // Lookback optimizado para escenario (640 muestras = 13.33 ms @ 48 kHz)
  outCenter: 320,
  maxHalfW: 308,
  minFreq: 95,
};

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
  private yinFrameDown = new Float32Array(STD_PROFILE.yinWindow >> 1);
  private yinScratch = new Float32Array(STD_PROFILE.yinWindow >> 1);

  private yinWindow = STD_PROFILE.yinWindow;
  private yinHop = STD_PROFILE.yinHop;
  private analysisDelay = STD_PROFILE.analysisDelay;
  private outCenter = STD_PROFILE.outCenter;
  private maxHalfW = STD_PROFILE.maxHalfW;
  private minFreq = STD_PROFILE.minFreq;
  private totalAlgoDelay = STD_PROFILE.analysisDelay + STD_PROFILE.outCenter;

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
  private voicedHoldHops = 0;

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
      voicePitchShiftSemitones: 0,
      formantShiftSemitones: 0,
      noiseGateDb: -48,
      latencyCompensationMs: 0,
      liveMode: false,
      ...initialConfig,
    };
    if (this.config.liveMode) {
      this.applyLatencyProfile(true);
    }
  }

  private applyLatencyProfile(live: boolean): void {
    const p = live ? LIVE_PROFILE : STD_PROFILE;
    this.yinWindow = p.yinWindow;
    this.yinHop = p.yinHop;
    this.analysisDelay = p.analysisDelay;
    this.outCenter = p.outCenter;
    this.maxHalfW = p.maxHalfW;
    this.minFreq = p.minFreq;
    this.totalAlgoDelay = p.analysisDelay + p.outCenter;
    this.yinFrameDown = new Float32Array(p.yinWindow >> 1);
    this.yinScratch = new Float32Array(p.yinWindow >> 1);
    this.outBuf.fill(0);
    this.normBuf.fill(0);
    this.lastEpochPos = 0;
    this.synthCountdown = 0;
    this.samplesSinceYin = 0;
  }

  public getAlgorithmicLatencySamples(): number {
    return this.totalAlgoDelay;
  }

  public getAlgorithmicLatencyMs(): number {
    return Number(((this.totalAlgoDelay / this.sampleRate) * 1000).toFixed(2));
  }

  public updateConfig(patch: Partial<KantokPitchConfig>): void {
    const prevLive = Boolean(this.config.liveMode);
    this.config = { ...this.config, ...patch };
    const nextLive = Boolean(this.config.liveMode);
    if (nextLive !== prevLive) {
      this.applyLatencyProfile(nextLive);
    }
  }

  public setMelodyHint(midiNote: number | null, confidence = 1.0): void {
    this.melodyHint = { midiNote, confidence };
  }

  private hasActiveTransform(): boolean {
    return (
      (this.config.enabled && this.config.intensity > 0.001) ||
      Math.abs(this.config.voicePitchShiftSemitones ?? 0) > 0.05 ||
      Math.abs(this.config.formantShiftSemitones ?? 0) > 0.05
    );
  }

  public getTelemetry(): KantokPitchTelemetry {
    const bypassActive = !this.hasActiveTransform();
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
    const start = this.writePos - this.yinWindow;
    const halfWin = this.yinWindow >> 1;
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
        threshold: 0.16,
        minFreq: this.minFreq,
        maxFreq: 950,
        minRms,
      },
      this.yinScratch
    );

    const hopSec = this.yinHop / this.sampleRate;

    // Umbral calibrado para voz humana real con monitores externos (clarity >= 0.66) + histéresis 50 ms
    if (est.frequency === null || est.clarity < 0.66) {
      if (this.voicedHoldHops > 0) {
        this.voicedHoldHops--;
        return;
      }
      this.currentFreqHz = null;
      this.targetFreqHz = null;
      this.appliedCents = 0;
      this.lastRefSource = 'none';
      this.smoothedRatio += (1.0 - this.smoothedRatio) * 0.2;
      return;
    }
    this.voicedHoldHops = Math.max(6, Math.min(22, Math.round(0.05 / hopSec)));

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
    const rawPeriod = Math.max(48, Math.min(this.maxHalfW, this.sampleRate / freq));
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
    const deadZoneSemitones = natFactor * 0.035; // hasta ±3.5 cents con naturalness=100%
    let effectiveDelta = errorSemitones;
    if (Math.abs(effectiveDelta) <= deadZoneSemitones) {
      effectiveDelta = 0;
    } else if (deadZoneSemitones > 0) {
      effectiveDelta -= Math.sign(effectiveDelta) * deadZoneSemitones;
    }

    const intensityFactor = this.config.enabled
      ? Math.max(0, Math.min(1, this.config.intensity / 100))
      : 0;
    const correctionShift = effectiveDelta * intensityFactor;
    const voiceShift = Math.max(-12, Math.min(12, this.config.voicePitchShiftSemitones ?? 0));
    const totalShift = correctionShift + voiceShift;
    const desiredRatio = Math.max(0.45, Math.min(2.25, Math.pow(2, totalShift / 12)));

    // Velocidad de corrección (retuneSpeedMs: 10 ms rápido -> 200 ms suave)
    const tauSec = Math.max(0.006, this.config.retuneSpeedMs / 1000);
    const speedAlpha = 1 - Math.exp(-hopSec / tauSec);
    this.smoothedRatio += (desiredRatio - this.smoothedRatio) * speedAlpha;

    this.targetFreqHz = midiToFrequency(targetMidi + voiceShift);
    this.appliedCents = 1200 * Math.log2(this.smoothedRatio);
  }

  private placePsolaGrain(outWriteBase: number, fracOffset: number): void {
    const T0 = Math.max(48, Math.min(this.maxHalfW, this.smoothedPeriod));
    const halfW = Math.min(this.maxHalfW, Math.round(T0));
    const readCenter = this.writePos - this.analysisDelay;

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

    const outCenter = outWriteBase + this.outCenter;
    const readStep = this.config.formantPreserve
      ? Math.max(0.68, Math.min(1.48, Math.pow(2, (this.config.formantShiftSemitones ?? 0) / 12)))
      : this.smoothedRatio;

    if (Math.abs(readStep - 1.0) < 1e-4) {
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
      // Desplazamiento independiente de formantes (o resampling cuando formantPreserve=false)
      for (let k = -halfW; k <= halfW; k++) {
        const w = 0.5 * (1 + Math.cos((Math.PI * k) / halfW));
        const srcPos = exactEpoch + (k + fracOffset) * readStep;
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
    const isEffectActive = this.hasActiveTransform();
    const targetActiveMix = isEffectActive ? 1.0 : 0.0;
    const rampStep = 1 / (this.sampleRate * 0.008); // rampa 8 ms anti-clic

    for (let i = 0; i < len; i++) {
      const x = input[i];
      this.inBuf[this.writePos & BUF_MASK] = x;

      // Análisis f0 periódico cada yinHop muestras
      this.samplesSinceYin++;
      if (this.totalSamples >= this.yinWindow && this.samplesSinceYin >= this.yinHop) {
        this.samplesSinceYin = 0;
        this.runPitchAnalysis();
      }

      // Generación de granos TD-PSOLA sincronizados con T1 = T0 / ratio (precisión sub-muestra)
      if (this.totalSamples >= this.totalAlgoDelay) {
        if (this.synthCountdown <= 0) {
          const fracOffset = -this.synthCountdown;
          this.placePsolaGrain(this.writePos, fracOffset);
          const T0 = Math.max(48, Math.min(this.maxHalfW, this.smoothedPeriod));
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
      const dryAligned = this.inBuf[(this.writePos - this.totalAlgoDelay) & BUF_MASK];

      // Crossfade suave entre PSOLA (solo en segmentos sonoros con corrección != 0) y dry alineado (consonantes/respiración)
      const wantPsola =
        isEffectActive &&
        this.currentFreqHz !== null &&
        (Math.abs(this.smoothedRatio - 1.0) > 0.001 ||
          Math.abs(this.config.formantShiftSemitones ?? 0) > 0.05);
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
