/**
 * KANTOK Vocal Match — Analizador acústico real de la pista vocals.wav.
 *
 * Extrae parámetros MEDIDOS (perfil espectral por bandas, centroide, sibilancia,
 * RMS, pico, crest factor, rango dinámico) y los distingue explícitamente de los
 * parámetros ESTIMADOS (indicios de reverberación, compresión y densidad armónica).
 *
 * No realiza clonación vocal ni conversión de identidad: genera objetivos DSP
 * acotados (±3.5 a ±4.5 dB) para integrar la voz del usuario en la mezcla preservando su timbre.
 */

import { linearToDb } from './musicTheory';
import type {
  VocalMatchDspTargets,
  VocalMatchEstimatedMetrics,
  VocalMatchMeasuredMetrics,
  VocalMatchProfile,
} from '../types/kantokVoice';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** FFT radix-2 iterativa in-place para análisis espectral determinista sin dependencias externas. */
function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wCos = Math.cos(angle);
    const wSin = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let curCos = 1;
      let curSin = 0;
      for (let j = 0; j < half; j++) {
        const uR = re[i + j];
        const uI = im[i + j];
        const vR = re[i + j + half] * curCos - im[i + j + half] * curSin;
        const vI = re[i + j + half] * curSin + im[i + j + half] * curCos;
        re[i + j] = uR + vR;
        im[i + j] = uI + vI;
        re[i + j + half] = uR - vR;
        im[i + j + half] = uI - vI;
        const nextCos = curCos * wCos - curSin * wSin;
        curSin = curCos * wSin + curSin * wCos;
        curCos = nextCos;
      }
    }
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return -60;
  const idx = clamp(Math.floor((sorted.length - 1) * p), 0, sorted.length - 1);
  return sorted[idx];
}

export function analyzeVocalStemSamples(
  samples: Float32Array,
  sampleRate: number,
  sourceName = 'vocals.wav'
): VocalMatchProfile {
  const n = samples.length;
  const durationSec = n / sampleRate;

  // 1. Nivel global RMS y Peak
  let totalSq = 0;
  let globalPeak = 0;
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    totalSq += s * s;
    const a = Math.abs(s);
    if (a > globalPeak) globalPeak = a;
  }
  const globalRms = Math.sqrt(totalSq / Math.max(1, n));
  const rmsDbfs = Number(linearToDb(globalRms).toFixed(2));
  const peakDbfs = Number(linearToDb(globalPeak).toFixed(2));
  const crestFactorDb = Number(Math.max(0, peakDbfs - rmsDbfs).toFixed(2));

  // 2. Análisis por tramas (50 ms) para rango dinámico y decaimiento temporal (indicio de reverb)
  const frameLen = Math.max(256, Math.round(sampleRate * 0.05));
  const frameCount = Math.floor(n / frameLen);
  const frameRmsDbs: number[] = [];
  const voicedRmsDbs: number[] = [];

  for (let f = 0; f < frameCount; f++) {
    let sq = 0;
    const base = f * frameLen;
    for (let i = 0; i < frameLen; i++) {
      const s = samples[base + i];
      sq += s * s;
    }
    const db = linearToDb(Math.sqrt(sq / frameLen));
    frameRmsDbs.push(db);
    if (db > -40) {
      voicedRmsDbs.push(db);
    }
  }

  const voicedFrameRatio = Number((voicedRmsDbs.length / Math.max(1, frameCount)).toFixed(3));
  const sortedVoiced = [...voicedRmsDbs].sort((a, b) => a - b);
  const dynamicRangeDb = Number(
    Math.max(0, percentile(sortedVoiced, 0.95) - percentile(sortedVoiced, 0.1)).toFixed(2)
  );

  // Indicio estimado de cola de reverberación: observar tramas que caen tras un pico vocal > -22 dB
  let tailSum = 0;
  let tailObs = 0;
  for (let f = 1; f < frameRmsDbs.length - 6; f++) {
    if (frameRmsDbs[f] > -22 && frameRmsDbs[f + 1] < frameRmsDbs[f] - 6) {
      // Medir cuánta energía persiste 150-300 ms después de la caída de frase
      const decay300 = (frameRmsDbs[f + 3] + frameRmsDbs[f + 5]) * 0.5;
      const drop = frameRmsDbs[f] - decay300;
      // Caída menor (10..22 dB en 200-300 ms) sugiere mayor cola reverberante; caída > 35 dB sugiere señal seca
      const score = clamp(1 - (drop - 12) / 26, 0, 1);
      tailSum += score;
      tailObs++;
    }
  }
  const reverbTailRatio = Number((tailObs > 0 ? tailSum / tailObs : 0.25).toFixed(3));
  const reverbCategory: VocalMatchEstimatedMetrics['reverbCategory'] =
    reverbTailRatio < 0.28 ? 'dry' : reverbTailRatio < 0.58 ? 'studio_room' : 'hall';

  // 3. Análisis espectral por bandas sobre hasta 160 tramas vocales activas (FFT 2048)
  const fftSize = 2048;
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const activeIndices: number[] = [];
  for (let f = 0; f < frameCount; f++) {
    if (frameRmsDbs[f] > -36 && f * frameLen + fftSize <= n) {
      activeIndices.push(f * frameLen);
    }
  }

  const maxWindows = 160;
  const stride = Math.max(1, Math.floor(activeIndices.length / maxWindows));
  const halfFft = fftSize >> 1;
  const binHz = sampleRate / fftSize;

  let eSubLow = 0;
  let eWarmth = 0;
  let eLowMid = 0;
  let ePresence = 0;
  let eSibilance = 0;
  let eAir = 0;
  let eTotal = 0;
  let centroidNum = 0;
  let centroidDen = 0;
  let windowsAnalyzed = 0;

  for (let idx = 0; idx < activeIndices.length; idx += stride) {
    const start = activeIndices[idx];
    for (let i = 0; i < fftSize; i++) {
      re[i] = samples[start + i] * hann[i];
      im[i] = 0;
    }
    fftRadix2(re, im);

    for (let b = 1; b < halfFft; b++) {
      const freq = b * binHz;
      const magSq = re[b] * re[b] + im[b] * im[b];
      const mag = Math.sqrt(magSq);

      eTotal += magSq;
      centroidNum += freq * mag;
      centroidDen += mag;

      if (freq < 120) eSubLow += magSq;
      else if (freq < 350) eWarmth += magSq;
      else if (freq < 800) eLowMid += magSq;
      else if (freq >= 1500 && freq < 4500) ePresence += magSq;
      else if (freq >= 5500 && freq < 9000) eSibilance += magSq;
      else if (freq >= 9000 && freq <= 15000) eAir += magSq;
    }
    windowsAnalyzed++;
    if (windowsAnalyzed >= maxWindows) break;
  }

  const safeTotal = Math.max(eTotal, 1e-12);
  const relDb = (e: number) => Number(clamp(10 * Math.log10(Math.max(e, 1e-12) / safeTotal), -48, 0).toFixed(2));

  const bandsDbRelative = {
    subLow: relDb(eSubLow),
    warmth: relDb(eWarmth),
    lowMid: relDb(eLowMid),
    presence: relDb(ePresence),
    sibilance: relDb(eSibilance),
    air: relDb(eAir),
  };

  const spectralCentroidHz = Number((centroidDen > 0 ? centroidNum / centroidDen : 1400).toFixed(1));
  const sibilanceRatioDb = Number(
    clamp(bandsDbRelative.sibilance - bandsDbRelative.lowMid, -30, 15).toFixed(2)
  );

  // 4. Indicios estimados (claramente etiquetados como estimaciones, no cadena original verificada)
  const compressionHint = Number(
    clamp(1 - (crestFactorDb - 7) / 14, 0.15, 0.92).toFixed(3)
  );
  const harmonicDensityHint = Number(
    clamp((bandsDbRelative.presence + 18) / 16 * 0.6 + compressionHint * 0.4, 0.05, 0.85).toFixed(3)
  );

  const measured: VocalMatchMeasuredMetrics = {
    sampleRate,
    analyzedDurationSec: Number(durationSec.toFixed(2)),
    voicedFrameRatio,
    rmsDbfs,
    peakDbfs,
    crestFactorDb,
    dynamicRangeDb,
    spectralCentroidHz,
    bandsDbRelative,
    sibilanceRatioDb,
  };

  const estimated: VocalMatchEstimatedMetrics = {
    reverbTailRatio,
    reverbCategory,
    harmonicDensityHint,
    compressionHint,
    disclaimer:
      'Los parámetros de reverberación, compresión y densidad armónica son estimaciones acústicas derivadas de vocals.wav; no identifican ni garantizan la cadena de hardware/plugins original del estudio.',
  };

  // 5. Derivar objetivos DSP seguros y acotados (preservan la identidad vocal del usuario)
  // Referencia neutra de micrófono de estudio sin procesar: warmth ~-9 dB, lowMid ~-6 dB, presence ~-11 dB, air ~-22 dB
  const warmthGainDb = Number(clamp((bandsDbRelative.warmth - -9.5) * 0.32, -3.5, 3.5).toFixed(1));
  const lowMidGainDb = Number(clamp((bandsDbRelative.lowMid - -6.5) * 0.25, -3.0, 2.5).toFixed(1));
  const presenceGainDb = Number(clamp((bandsDbRelative.presence - -11.5) * 0.35 + 1.2, -2.5, 4.5).toFixed(1));
  const airGainDb = Number(clamp((bandsDbRelative.air - -22.0) * 0.28 + 0.8, -2.5, 4.0).toFixed(1));

  const dspTargets: VocalMatchDspTargets = {
    highPassHz: bandsDbRelative.subLow < -18 ? 95 : 80,
    warmthGainDb,
    lowMidGainDb,
    presenceGainDb,
    airGainDb,
    deEsserThresholdDb: sibilanceRatioDb > -8 ? -24 : -18,
    deEsserMaxCutDb: sibilanceRatioDb > -8 ? 5.5 : 3.5,
    compressorThresholdDb: Number(clamp(-12 - compressionHint * 14, -26, -12).toFixed(1)),
    compressorRatio: Number(clamp(2.5 + compressionHint * 4.0, 2.5, 6.5).toFixed(1)),
    saturationDrive: Number(clamp(harmonicDensityHint * 0.28, 0.04, 0.26).toFixed(3)),
    reverbWet: Number(clamp(0.08 + reverbTailRatio * 0.26, 0.08, 0.34).toFixed(3)),
    reverbDecaySec: Number(clamp(0.9 + reverbTailRatio * 1.2, 0.9, 2.1).toFixed(2)),
    delayWet: Number(clamp(0.04 + reverbTailRatio * 0.1, 0.04, 0.14).toFixed(3)),
    delayTimeMs: reverbCategory === 'dry' ? 95 : reverbCategory === 'studio_room' ? 118 : 138,
  };

  return {
    sourceName,
    analyzedAt: new Date().toISOString(),
    measured,
    estimated,
    dspTargets,
  };
}

/** Mezcla un AudioBuffer estéreo/mono a Float32Array mono y analiza la firma acústica vocal. */
export function analyzeVocalAudioBuffer(
  buffer: AudioBuffer,
  sourceName = 'vocals.wav'
): VocalMatchProfile {
  const len = buffer.length;
  const mono = new Float32Array(len);
  const ch0 = buffer.getChannelData(0);
  if (buffer.numberOfChannels === 1) {
    mono.set(ch0);
  } else {
    const ch1 = buffer.getChannelData(1);
    for (let i = 0; i < len; i++) {
      mono[i] = (ch0[i] + ch1[i]) * 0.5;
    }
  }
  return analyzeVocalStemSamples(mono, buffer.sampleRate, sourceName);
}

/** Perfil neutro por defecto cuando aún no se ha cargado una pista vocals.wav. */
export function createDefaultRockVocalMatchProfile(): VocalMatchProfile {
  return {
    sourceName: 'Perfil base Rock Studio (sin vocals.wav)',
    analyzedAt: new Date().toISOString(),
    measured: {
      sampleRate: 48000,
      analyzedDurationSec: 0,
      voicedFrameRatio: 0,
      rmsDbfs: -18,
      peakDbfs: -2,
      crestFactorDb: 16,
      dynamicRangeDb: 18,
      spectralCentroidHz: 1850,
      bandsDbRelative: {
        subLow: -24,
        warmth: -9.5,
        lowMid: -7.0,
        presence: -9.5,
        sibilance: -16.5,
        air: -21.0,
      },
      sibilanceRatioDb: -9.5,
    },
    estimated: {
      reverbTailRatio: 0.38,
      reverbCategory: 'studio_room',
      harmonicDensityHint: 0.42,
      compressionHint: 0.52,
      disclaimer:
        'Perfil base genérico de estudio de rock hasta analizar una pista vocals.wav real.',
    },
    dspTargets: {
      highPassHz: 85,
      warmthGainDb: 1.0,
      lowMidGainDb: -1.0,
      presenceGainDb: 2.5,
      airGainDb: 1.5,
      deEsserThresholdDb: -22,
      deEsserMaxCutDb: 4.5,
      compressorThresholdDb: -18,
      compressorRatio: 4.2,
      saturationDrive: 0.14,
      reverbWet: 0.2,
      reverbDecaySec: 1.35,
      delayWet: 0.08,
      delayTimeMs: 118,
    },
  };
}
