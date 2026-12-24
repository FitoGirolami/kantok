import { describe, expect, it } from 'vitest';
import { detectPitchMpm } from '../dsp/mpm';
import { generateSyntheticSine, generateSyntheticVocalWave } from '../dsp/syntheticSignals';

function centsError(detected: number, expected: number): number {
  return Math.abs(1200 * Math.log2(detected / expected));
}

describe('McLeod Pitch Method (MPM / NSDF)', () => {
  const sampleRate = 48000;
  const windowSize = 2048;

  it.each([110.0, 164.81, 220.0, 261.63, 329.63, 440.0, 523.25, 659.25])(
    'detecta senoide pura a %f Hz con error < 4 cents',
    (freq) => {
      const signal = generateSyntheticSine(freq, sampleRate, windowSize, 0.5);
      const res = detectPitchMpm(signal, { sampleRate });
      expect(res.frequency).not.toBeNull();
      expect(centsError(res.frequency!, freq)).toBeLessThan(4);
      expect(res.clarity).toBeGreaterThan(0.9);
    }
  );

  it.each([146.83, 220.0, 329.63, 440.0])(
    'detecta señal vocal armónica a %f Hz sin salto de octava',
    (freq) => {
      const signal = generateSyntheticVocalWave(freq, sampleRate, windowSize, 0.5);
      const res = detectPitchMpm(signal, { sampleRate });
      expect(res.frequency).not.toBeNull();
      expect(centsError(res.frequency!, freq)).toBeLessThan(5);
    }
  );

  it('devuelve null para silencio y ruido blanco', () => {
    const silence = new Float32Array(windowSize);
    expect(detectPitchMpm(silence, { sampleRate }).frequency).toBeNull();

    const noise = new Float32Array(windowSize);
    let seed = 999;
    for (let i = 0; i < windowSize; i++) {
      seed = (1664525 * seed + 1013904223) >>> 0;
      noise[i] = ((seed / 0xffffffff) * 2 - 1) * 0.35;
    }
    expect(detectPitchMpm(noise, { sampleRate }).frequency).toBeNull();
  });
});
