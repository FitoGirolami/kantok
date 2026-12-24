import { describe, expect, it } from 'vitest';
import {
  analyzePitch,
  findNearestScaleMidi,
  frequencyToMidiFloat,
  getScalePitchClasses,
  midiToFrequency,
} from '../dsp/musicTheory';

describe('Teoría musical y cuantización tonal', () => {
  it('convierte A4 = 440 Hz exactamente a MIDI 69 y viceversa', () => {
    expect(frequencyToMidiFloat(440)).toBeCloseTo(69, 6);
    expect(midiToFrequency(69)).toBeCloseTo(440, 6);
  });

  it('calcula desviación exacta de +25 cents sobre A4', () => {
    const freqPlus25 = 440 * Math.pow(2, 25 / 1200);
    const analysis = analyzePitch(freqPlus25, 'A', 'minor');
    expect(analysis.noteNameEn).toBe('A');
    expect(analysis.noteNameEs).toBe('La');
    expect(analysis.octave).toBe(4);
    expect(analysis.centsOff).toBeCloseTo(25, 1);
    expect(analysis.inScale).toBe(true);
  });

  it('identifica notas fuera de escala y calcula el objetivo más cercano en Mi menor', () => {
    // Em contiene: E, F#, G, A, B, C, D -> G#4 (MIDI 68, ~415.3 Hz) está fuera de escala
    const gSharp4 = midiToFrequency(68);
    const analysis = analyzePitch(gSharp4, 'E', 'minor');
    expect(analysis.noteNameEn).toBe('G#');
    expect(analysis.inScale).toBe(false);
    // Vecinos en escala son G4 (67) y A4 (69) a 1 semitono (100 cents)
    expect([67, 69]).toContain(analysis.nearestScaleMidi);
    expect(Math.abs(analysis.centsToScaleTarget)).toBeCloseTo(100, 1);
  });

  it('construye correctamente las clases de altura de La menor natural', () => {
    const am = getScalePitchClasses('A', 'minor');
    // A(9), B(11), C(0), D(2), E(4), F(5), G(7)
    expect([...am].sort((a, b) => a - b)).toEqual([0, 2, 4, 5, 7, 9, 11]);
    // F# (6) cerca de G (7) -> cuantiza a G4 (67) cuando MIDI es 66.6
    expect(findNearestScaleMidi(66.6, 'A', 'minor')).toBe(67);
  });
});
