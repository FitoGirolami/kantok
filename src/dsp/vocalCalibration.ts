/**
 * KANTOK — Adaptación inteligente al cantante (calibración vocal breve + recomendación de tonalidad).
 *
 * - Analiza el registro cómodo del cantante a partir de muestras reales de f0 (YIN).
 * - Compara la tesitura de la canción (`melody.json`) con el registro del usuario.
 * - Recomienda una transposición óptima (−12..+12 st) SIN modificar jamás la tonalidad
 *   automáticamente sin autorización explícita del usuario.
 */

import type { RockvoxMelodyNote } from '../types/rockvox';
import { frequencyToMidiFloat, midiToNoteParts } from './musicTheory';

export interface VocalRangeProfile {
  minMidi: number;
  maxMidi: number;
  comfortCenterMidi: number;
  minNoteLabel: string;
  maxNoteLabel: string;
  voiceType: string;
  sampleCount: number;
  calibratedAt: string;
}

export interface SongKeyRecommendation {
  recommendedSemitones: number;
  songMedianMidi: number;
  songLowMidi: number;
  songHighMidi: number;
  reason: string;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q)));
  return sorted[idx];
}

export function formatMidiNote(midi: number): string {
  const parts = midiToNoteParts(Math.round(midi));
  return `${parts.noteNameEn}${parts.octave}`;
}

export function classifyVocalTessitura(centerMidi: number): string {
  if (centerMidi < 48) return 'Bajo';
  if (centerMidi < 53) return 'Barítono';
  if (centerMidi < 58) return 'Tenor';
  if (centerMidi < 63) return 'Contralto';
  if (centerMidi < 68) return 'Mezzosoprano';
  return 'Soprano';
}

export function analyzeVocalCalibrationSamples(
  freqHzSamples: number[]
): VocalRangeProfile | null {
  const validMidis = freqHzSamples
    .filter((f) => Number.isFinite(f) && f >= 75 && f <= 1050)
    .map((f) => frequencyToMidiFloat(f))
    .sort((a, b) => a - b);

  if (validMidis.length < 6) return null;

  // Filtrar picos aislados usando percentiles P08 y P92 para estimar el rango cómodo real
  const low = Math.round(quantile(validMidis, 0.08));
  const high = Math.round(quantile(validMidis, 0.92));
  const minMidi = Math.min(low, high);
  const maxMidi = Math.max(high, minMidi + 4);
  const comfortCenterMidi = Number(((minMidi + maxMidi) * 0.5).toFixed(1));

  return {
    minMidi,
    maxMidi,
    comfortCenterMidi,
    minNoteLabel: formatMidiNote(minMidi),
    maxNoteLabel: formatMidiNote(maxMidi),
    voiceType: classifyVocalTessitura(comfortCenterMidi),
    sampleCount: validMidis.length,
    calibratedAt: new Date().toISOString(),
  };
}

export function recommendSongTransposition(
  melodyNotes: readonly RockvoxMelodyNote[],
  profile: VocalRangeProfile
): SongKeyRecommendation | null {
  const valid = melodyNotes
    .filter((n) => n.confidence >= 0.45 && Number.isFinite(n.midiNote))
    .map((n) => n.midiNote)
    .sort((a, b) => a - b);

  if (valid.length < 5) return null;

  const songLowMidi = Math.round(quantile(valid, 0.1));
  const songMedianMidi = Number(quantile(valid, 0.5).toFixed(1));
  const songHighMidi = Math.round(quantile(valid, 0.9));

  // Buscar el desplazamiento en [-12..+12] que minimiza el esfuerzo fuera del rango cómodo del cantante,
  // privilegiando el menor desplazamiento posible (naturalidad de la pista instrumental).
  let bestSemi = 0;
  let bestScore = Infinity;

  for (let s = -12; s <= 12; s++) {
    const shiftedLow = songLowMidi + s;
    const shiftedHigh = songHighMidi + s;
    const shiftedCenter = songMedianMidi + s;

    // Permitir equivalencia de octava cómoda: si el usuario canta 1 octava abajo/arriba con comodidad,
    // evaluar la distancia a la octava más cercana dentro de su rango.
    let bestOctPenalty = Infinity;
    for (const oct of [-12, 0, 12]) {
      const oLow = shiftedLow + oct;
      const oHigh = shiftedHigh + oct;
      const oCenter = shiftedCenter + oct;
      const below = Math.max(0, profile.minMidi - oLow);
      const above = Math.max(0, oHigh - profile.maxMidi);
      const centerDist = Math.abs(oCenter - profile.comfortCenterMidi);
      const octJumpCost = oct === 0 ? 0 : 2.4;
      const pen = above * 3.2 + below * 2.4 + centerDist * 0.65 + octJumpCost;
      if (pen < bestOctPenalty) bestOctPenalty = pen;
    }

    // Penalización ligera a transposiciones extremas para conservar la calidad acústica de la pista
    const shiftCost = Math.abs(s) * 0.28 + (Math.abs(s) > 5 ? (Math.abs(s) - 5) * 0.45 : 0);
    const totalScore = bestOctPenalty + shiftCost;

    if (totalScore < bestScore) {
      bestScore = totalScore;
      bestSemi = s;
    }
  }

  let reason: string;
  if (bestSemi === 0) {
    reason = `La tonalidad original encaja bien con tu registro (${profile.minNoteLabel}–${profile.maxNoteLabel}).`;
  } else if (bestSemi < 0) {
    reason = `Bajar ${Math.abs(bestSemi)} semitono${Math.abs(bestSemi) === 1 ? '' : 's'} reduce agudos exigentes para tu registro (${profile.minNoteLabel}–${profile.maxNoteLabel}).`;
  } else {
    reason = `Subir +${bestSemi} semitono${bestSemi === 1 ? '' : 's'} lleva la melodía al centro cómodo de tu voz (${profile.minNoteLabel}–${profile.maxNoteLabel}).`;
  }

  return {
    recommendedSemitones: bestSemi,
    songMedianMidi,
    songLowMidi,
    songHighMidi,
    reason,
  };
}
