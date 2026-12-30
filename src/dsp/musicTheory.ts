import type { MusicalKey, MusicalScaleId, NoteAnalysis } from '../types/audio';

export const CHROMATIC_KEYS: readonly MusicalKey[] = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

export const NOTE_NAMES_ES: readonly string[] = [
  'Do',
  'Do#',
  'Re',
  'Re#',
  'Mi',
  'Fa',
  'Fa#',
  'Sol',
  'Sol#',
  'La',
  'La#',
  'Si',
] as const;

export interface ScaleDefinition {
  id: MusicalScaleId;
  name: string;
  shortName: string;
  intervals: readonly number[];
  description: string;
}

export const SCALE_DEFINITIONS: Record<MusicalScaleId, ScaleDefinition> = {
  minor: {
    id: 'minor',
    name: 'Menor Natural (Eólica)',
    shortName: 'Menor',
    intervals: [0, 2, 3, 5, 7, 8, 10],
    description: 'Predominante en rock argentino, post-punk chileno y rock alternativo.',
  },
  major: {
    id: 'major',
    name: 'Mayor (Jónica)',
    shortName: 'Mayor',
    intervals: [0, 2, 4, 5, 7, 9, 11],
    description: 'Ideal para baladas rock, pop-rock y estribillos abiertos.',
  },
  minor_pentatonic: {
    id: 'minor_pentatonic',
    name: 'Pentatónica Menor',
    shortName: 'Pent. Menor',
    intervals: [0, 3, 5, 7, 10],
    description: 'Fraseo clásico de rock & roll y blues-rock rioplatense.',
  },
  major_pentatonic: {
    id: 'major_pentatonic',
    name: 'Pentatónica Mayor',
    shortName: 'Pent. Mayor',
    intervals: [0, 2, 4, 7, 9],
    description: 'Melodías brillantes de rock acústico y folk-rock.',
  },
  dorian: {
    id: 'dorian',
    name: 'Dórica',
    shortName: 'Dórica',
    intervals: [0, 2, 3, 5, 7, 9, 10],
    description: 'Coloración característica del funk-rock y rock latino.',
  },
  mixolydian: {
    id: 'mixolydian',
    name: 'Mixolidia',
    shortName: 'Mixolidia',
    intervals: [0, 2, 4, 5, 7, 9, 10],
    description: 'Séptima menor sobre acorde mayor; clásica en rock de estadios.',
  },
  chromatic: {
    id: 'chromatic',
    name: 'Cromática (12 notas)',
    shortName: 'Cromática',
    intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    description: 'Sin restricción tonal; útil para calibración y modulaciones libres.',
  },
};

export interface RockKeyPreset {
  id: string;
  label: string;
  key: MusicalKey;
  scale: MusicalScaleId;
  context: string;
}

export const LATIN_ROCK_KEY_PRESETS: readonly RockKeyPreset[] = [
  {
    id: 'em-arg',
    label: 'Mi Menor (Em)',
    key: 'E',
    scale: 'minor',
    context: 'Rock nacional clásico / guitarras al aire',
  },
  {
    id: 'am-cl',
    label: 'La Menor (Am)',
    key: 'A',
    scale: 'minor',
    context: 'Post-punk y rock chileno / registro tenor',
  },
  {
    id: 'g-balada',
    label: 'Sol Mayor (G)',
    key: 'G',
    scale: 'major',
    context: 'Baladas rock y acústicos de fogón',
  },
  {
    id: 'dm-latam',
    label: 'Re Menor (Dm)',
    key: 'D',
    scale: 'minor',
    context: 'Rock latino / registro barítono-alto',
  },
  {
    id: 'bm-alt',
    label: 'Si Menor (Bm)',
    key: 'B',
    scale: 'minor',
    context: 'Rock alternativo / synth-rock',
  },
];

export function keyToPitchClass(key: MusicalKey): number {
  return CHROMATIC_KEYS.indexOf(key);
}

export function transposeKey(key: MusicalKey, semitones: number): MusicalKey {
  const pc = keyToPitchClass(key);
  const safePc = pc >= 0 ? pc : 0;
  const shifted = (((safePc + Math.round(semitones)) % 12) + 12) % 12;
  return CHROMATIC_KEYS[shifted];
}

const FLAT_TO_SHARP: Record<string, MusicalKey> = {
  Db: 'C#',
  Eb: 'D#',
  Gb: 'F#',
  Ab: 'G#',
  Bb: 'A#',
};

function parseRootToken(token: string): { key: MusicalKey; rest: string } | null {
  const m = /^([A-G])([#b]?)(.*)$/.exec(token.trim());
  if (!m) return null;
  const base = `${m[1]}${m[2]}`;
  const key = (FLAT_TO_SHARP[base] ?? base) as MusicalKey;
  if (!CHROMATIC_KEYS.includes(key)) return null;
  return { key, rest: m[3] };
}

/**
 * Transpone cualquier símbolo de acorde (p. ej. "Em", "F#m7", "Bb/D", "Gmaj7")
 * manteniendo intactos sufijos armónicos y conservando "N" (sin acorde).
 */
export function transposeChordSymbol(chord: string, semitones: number): string {
  const trimmed = chord.trim();
  if (!trimmed || trimmed === 'N' || trimmed === '—' || Math.round(semitones) === 0) {
    return trimmed;
  }
  const slashIdx = trimmed.indexOf('/');
  const mainPart = slashIdx >= 0 ? trimmed.slice(0, slashIdx) : trimmed;
  const bassPart = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : null;

  const parsedMain = parseRootToken(mainPart);
  if (!parsedMain) return trimmed;
  const newMain = `${transposeKey(parsedMain.key, semitones)}${parsedMain.rest}`;

  if (!bassPart) return newMain;
  const parsedBass = parseRootToken(bassPart);
  if (!parsedBass) return `${newMain}/${bassPart}`;
  return `${newMain}/${transposeKey(parsedBass.key, semitones)}${parsedBass.rest}`;
}

export function formatTransposedKeyLabel(
  key: MusicalKey,
  scale: MusicalScaleId,
  semitones: number
): string {
  const trKey = transposeKey(key, semitones);
  const suffix = scale === 'minor' || scale === 'minor_pentatonic' ? 'm' : '';
  return `${trKey}${suffix}`;
}

export function frequencyToMidiFloat(freq: number, a4Hz = 440): number {
  return 69 + 12 * Math.log2(freq / a4Hz);
}

export function midiToFrequency(midi: number, a4Hz = 440): number {
  return a4Hz * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteParts(midi: number): {
  pitchClass: number;
  noteNameEn: MusicalKey;
  noteNameEs: string;
  octave: number;
} {
  const rounded = Math.round(midi);
  const pitchClass = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return {
    pitchClass,
    noteNameEn: CHROMATIC_KEYS[pitchClass],
    noteNameEs: NOTE_NAMES_ES[pitchClass],
    octave,
  };
}

export function getScalePitchClasses(key: MusicalKey, scale: MusicalScaleId): Set<number> {
  const root = keyToPitchClass(key);
  const intervals = SCALE_DEFINITIONS[scale].intervals;
  return new Set(intervals.map((interval) => (root + interval) % 12));
}

export function findNearestScaleMidi(
  midiFloat: number,
  key: MusicalKey,
  scale: MusicalScaleId
): number {
  const allowed = getScalePitchClasses(key, scale);
  const center = Math.round(midiFloat);

  let bestMidi = center;
  let bestDist = Infinity;

  // Buscar en un radio de ±12 semitonos para garantizar hallar la nota más cercana de la escala
  for (let offset = -12; offset <= 12; offset++) {
    const candidate = center + offset;
    const pc = ((candidate % 12) + 12) % 12;
    if (!allowed.has(pc)) continue;
    const dist = Math.abs(candidate - midiFloat);
    if (dist < bestDist) {
      bestDist = dist;
      bestMidi = candidate;
    }
  }

  return bestMidi;
}

export function analyzePitch(
  frequency: number,
  key: MusicalKey,
  scale: MusicalScaleId,
  a4Hz = 440
): NoteAnalysis {
  const midiFloat = frequencyToMidiFloat(frequency, a4Hz);
  const nearestMidi = Math.round(midiFloat);
  const parts = midiToNoteParts(nearestMidi);
  const targetFrequency = midiToFrequency(nearestMidi, a4Hz);
  const centsOff = (midiFloat - nearestMidi) * 100;

  const scaleSet = getScalePitchClasses(key, scale);
  const inScale = scaleSet.has(parts.pitchClass);

  const nearestScaleMidi = findNearestScaleMidi(midiFloat, key, scale);
  const scaleParts = midiToNoteParts(nearestScaleMidi);
  const nearestScaleFrequency = midiToFrequency(nearestScaleMidi, a4Hz);
  const centsToScaleTarget = (midiFloat - nearestScaleMidi) * 100;

  return {
    frequency,
    midiFloat,
    nearestMidi,
    noteNameEn: parts.noteNameEn,
    noteNameEs: parts.noteNameEs,
    octave: parts.octave,
    targetFrequency,
    centsOff,
    inScale,
    nearestScaleMidi,
    nearestScaleNoteEn: scaleParts.noteNameEn,
    nearestScaleNoteEs: scaleParts.noteNameEs,
    nearestScaleOctave: scaleParts.octave,
    nearestScaleFrequency,
    centsToScaleTarget,
  };
}

export function linearToDb(value: number, floorDb = -96): number {
  if (value <= 0) return floorDb;
  const db = 20 * Math.log10(value);
  return Math.max(floorDb, db);
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}
