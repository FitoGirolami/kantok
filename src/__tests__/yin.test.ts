import { describe, expect, it } from 'vitest';
import { detectPitchYin } from '../dsp/yin';
import { generateSyntheticSine, generateSyntheticVocalWave } from '../dsp/syntheticSignals';

function centsError(detected: number, expected: number): number {
  return Math.abs(1200 * Math.log2(detected / expected));
}

describe('YIN Pitch Detector (de Cheveigné & Kawahara)', () => {
  const sampleRate = 48000;
  const windowSize = 2048;

  it.each([
    { note: 'E2 (Barítono grave)', freq: 82.41 },
    { note: 'A2', freq: 110.0 },
    { note: 'E3 (Voz masculina rock)', freq: 164.81 },
    { note: 'A3', freq: 220.0 },
    { note: 'C4 (Do central)', freq: 261.63 },
    { note: 'E4', freq: 329.63 },
    { note: 'A4 (Referencia 440 Hz)', freq: 440.0 },
    { note: 'E5 (Agudo rock)', freq: 659.25 },
    { note: 'A5', freq: 880.0 },
  ])('detecta senoide pura $note ($freq Hz) con error < 3 cents', ({ freq }) => {
    const signal = generateSyntheticSine(freq, sampleRate, windowSize, 0.5);
    const res = detectPitchYin(signal, { sampleRate });
    expect(res.frequency).not.toBeNull();
    expect(centsError(res.frequency!, freq)).toBeLessThan(3);
    expect(res.clarity).toBeGreaterThan(0.9);
  });

  it.each([110.0, 196.0, 293.66, 440.0, 587.33])(
    'detecta onda vocal rica en armónicos a %f Hz sin error de octava (< 4 cents)',
    (freq) => {
      const signal = generateSyntheticVocalWave(freq, sampleRate, windowSize, 0.5);
      const res = detectPitchYin(signal, { sampleRate });
      expect(res.frequency).not.toBeNull();
      expect(centsError(res.frequency!, freq)).toBeLessThan(4);
      expect(res.clarity).toBeGreaterThan(0.85);
    }
  );

  it('rechaza silencio por debajo de la puerta de ruido', () => {
    const silence = new Float32Array(windowSize);
    const res = detectPitchYin(silence, { sampleRate });
    expect(res.frequency).toBeNull();
    expect(res.clarity).toBe(0);
  });

  it('rechaza ruido blanco aperiódico', () => {
    const noise = new Float32Array(windowSize);
    let seed = 42;
    for (let i = 0; i < windowSize; i++) {
      seed = (1664525 * seed + 1013904223) >>> 0;
      noise[i] = ((seed / 0xffffffff) * 2 - 1) * 0.4;
    }
    const res = detectPitchYin(noise, { sampleRate });
    expect(res.frequency).toBeNull();
  });
});
