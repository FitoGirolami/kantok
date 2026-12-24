/**
 * Implementación pura del algoritmo YIN (de Cheveigné & Kawahara, 2002)
 * para detección de frecuencia fundamental (f0) en señales vocales.
 *
 * Referencia: "YIN, a fundamental frequency estimator for speech and music",
 * J. Acoust. Soc. Am. 111 (4), April 2002.
 */

export interface YinOptions {
  sampleRate: number;
  threshold?: number; // Umbral absoluto CMNDF (típicamente 0.10 - 0.20)
  minFreq?: number; // Hz (65 Hz ≈ C2, bajo masculino profundo)
  maxFreq?: number; // Hz (1100 Hz ≈ C#6, soprano alto)
  minRms?: number; // Puerta de ruido lineal
}

export interface PitchEstimate {
  frequency: number | null;
  clarity: number; // 0..1 (1 = periodicidad perfecta)
  rms: number;
}

export function detectPitchYin(
  buffer: Float32Array,
  options: YinOptions,
  scratchYinBuffer?: Float32Array
): PitchEstimate {
  const {
    sampleRate,
    threshold = 0.15,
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

  const yin =
    scratchYinBuffer && scratchYinBuffer.length >= maxLag + 1
      ? scratchYinBuffer
      : new Float32Array(maxLag + 1);

  yin[0] = 1;

  // Paso 1 y 2 combinados: función de diferencia y CMNDF
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    let diffSum = 0;
    for (let j = 0; j < halfN; j++) {
      const delta = buffer[j] - buffer[j + tau];
      diffSum += delta * delta;
    }
    runningSum += diffSum;
    yin[tau] = runningSum > 0 ? (diffSum * tau) / runningSum : 1;
  }

  // Paso 3: umbral absoluto dentro del rango vocal [minLag, maxLag]
  let tauEstimate = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (yin[tau] < threshold) {
      while (tau + 1 <= maxLag && yin[tau + 1] < yin[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  // Respaldo: mínimo global si es suficientemente claro (< 0.32)
  if (tauEstimate === -1) {
    let minVal = 1;
    let bestTau = -1;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (yin[tau] < minVal) {
        minVal = yin[tau];
        bestTau = tau;
      }
    }
    if (bestTau !== -1 && minVal < 0.32) {
      tauEstimate = bestTau;
    } else {
      return { frequency: null, clarity: Math.max(0, 1 - minVal), rms };
    }
  }

  // Paso 4: interpolación parabólica alrededor de tauEstimate
  let betterTau = tauEstimate;
  if (tauEstimate > minLag && tauEstimate < maxLag) {
    const s0 = yin[tauEstimate - 1];
    const s1 = yin[tauEstimate];
    const s2 = yin[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) <= 1) {
        betterTau = tauEstimate + shift;
      }
    }
  }

  const frequency = sampleRate / betterTau;
  const clarity = Math.max(0, Math.min(1, 1 - yin[tauEstimate]));

  if (!Number.isFinite(frequency) || frequency < minFreq || frequency > maxFreq) {
    return { frequency: null, clarity: 0, rms };
  }

  return { frequency, clarity, rms };
}
