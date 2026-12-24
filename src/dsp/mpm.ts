/**
 * Implementación pura del algoritmo McLeod Pitch Method (MPM)
 * basado en la Función de Diferencia Cuadrática Normalizada (NSDF).
 *
 * Referencia: McLeod & Wyvill (2005), "A Smarter Way to Find Pitch", ICMC.
 */

import type { PitchEstimate } from './yin';

export interface MpmOptions {
  sampleRate: number;
  cutoff?: number; // Factor k para selección del primer máximo clave (0.80 - 0.93)
  clarityThreshold?: number; // Mínima claridad NSDF aceptable
  minFreq?: number;
  maxFreq?: number;
  minRms?: number;
}

export function detectPitchMpm(
  buffer: Float32Array,
  options: MpmOptions,
  scratchNsdf?: Float32Array
): PitchEstimate {
  const {
    sampleRate,
    cutoff = 0.88,
    clarityThreshold = 0.72,
    minFreq = 65,
    maxFreq = 1100,
    minRms = 0.008,
  } = options;

  const n = buffer.length;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const s = buffer[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / n);
  if (rms < minRms) {
    return { frequency: null, clarity: 0, rms };
  }

  const halfN = Math.floor(n / 2);
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(halfN - 1, Math.ceil(sampleRate / minFreq));
  if (maxLag <= minLag) {
    return { frequency: null, clarity: 0, rms };
  }

  const nsdf =
    scratchNsdf && scratchNsdf.length >= maxLag + 1
      ? scratchNsdf
      : new Float32Array(maxLag + 1);

  // Cálculo NSDF(tau) = 2 * r'(tau) / m'(tau)
  for (let tau = 0; tau <= maxLag; tau++) {
    let acf = 0;
    let m = 0;
    const limit = n - tau;
    for (let j = 0; j < limit; j++) {
      const a = buffer[j];
      const b = buffer[j + tau];
      acf += a * b;
      m += a * a + b * b;
    }
    nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
  }

  // Selección de máximos clave (key maxima) después del primer cruce positivo por cero
  const keyMaxLags: number[] = [];
  const keyMaxVals: number[] = [];

  let pos = 1;
  while (pos < maxLag && nsdf[pos] > 0) {
    pos++;
  }

  let currentMaxPos = -1;
  let currentMaxVal = -Infinity;
  let globalMaxVal = -Infinity;

  for (let tau = pos; tau <= maxLag; tau++) {
    const val = nsdf[tau];
    if (val > 0) {
      if (val > currentMaxVal) {
        currentMaxVal = val;
        currentMaxPos = tau;
      }
    } else if (currentMaxPos !== -1) {
      if (currentMaxPos >= minLag) {
        keyMaxLags.push(currentMaxPos);
        keyMaxVals.push(currentMaxVal);
        if (currentMaxVal > globalMaxVal) {
          globalMaxVal = currentMaxVal;
        }
      }
      currentMaxPos = -1;
      currentMaxVal = -Infinity;
    }
  }

  if (currentMaxPos !== -1 && currentMaxPos >= minLag) {
    keyMaxLags.push(currentMaxPos);
    keyMaxVals.push(currentMaxVal);
    if (currentMaxVal > globalMaxVal) {
      globalMaxVal = currentMaxVal;
    }
  }

  if (keyMaxLags.length === 0 || globalMaxVal < clarityThreshold) {
    return { frequency: null, clarity: Math.max(0, globalMaxVal), rms };
  }

  const threshold = cutoff * globalMaxVal;
  let chosenLag = keyMaxLags[0];
  let chosenClarity = keyMaxVals[0];
  for (let i = 0; i < keyMaxLags.length; i++) {
    if (keyMaxVals[i] >= threshold) {
      chosenLag = keyMaxLags[i];
      chosenClarity = keyMaxVals[i];
      break;
    }
  }

  // Interpolación parabólica
  let betterLag = chosenLag;
  if (chosenLag > 1 && chosenLag < maxLag) {
    const y0 = nsdf[chosenLag - 1];
    const y1 = nsdf[chosenLag];
    const y2 = nsdf[chosenLag + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-12) {
      const shift = (y0 - y2) / denom;
      if (Math.abs(shift) <= 1) {
        betterLag = chosenLag + shift;
      }
    }
  }

  const frequency = sampleRate / betterLag;
  if (!Number.isFinite(frequency) || frequency < minFreq || frequency > maxFreq) {
    return { frequency: null, clarity: 0, rms };
  }

  return {
    frequency,
    clarity: Math.max(0, Math.min(1, chosenClarity)),
    rms,
  };
}
