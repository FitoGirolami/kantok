import type { RockvoxChordSegment, RockvoxMelodyNote } from '../types/rockvox';

export type MelodyMatchStatus = 'rest' | 'waiting_voice' | 'on_target' | 'close' | 'off_target';

export interface MelodyComparisonResult {
  referenceNote: RockvoxMelodyNote | null;
  centsDelta: number | null;
  semitonesDelta: number | null;
  status: MelodyMatchStatus;
}

export function findActiveMelodyNote(
  notes: readonly RockvoxMelodyNote[],
  currentTimeSec: number
): RockvoxMelodyNote | null {
  if (notes.length === 0) return null;

  let lo = 0;
  let hi = notes.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const n = notes[mid];
    if (currentTimeSec < n.startSec) {
      hi = mid - 1;
    } else if (currentTimeSec > n.endSec) {
      lo = mid + 1;
    } else {
      return n;
    }
  }
  return null;
}

export function findActiveChord(
  chords: readonly RockvoxChordSegment[],
  currentTimeSec: number
): RockvoxChordSegment | null {
  for (let i = 0; i < chords.length; i++) {
    const c = chords[i];
    if (currentTimeSec >= c.startSec && currentTimeSec <= c.endSec) {
      return c;
    }
  }
  return null;
}

/**
 * Compara la altura detectada del cantante (YIN/MPM en MIDI continuo)
 * contra la nota melódica de referencia de la voz original en el instante actual.
 * Soporta tolerancia opcional de octava (cantar exactamente 1 octava arriba/abajo
 * se reporta como desplazamiento real en cents sin disfrazarlo).
 */
export function compareUserPitchToMelody(
  userMidiFloat: number | null,
  notes: readonly RockvoxMelodyNote[],
  currentTimeSec: number
): MelodyComparisonResult {
  const ref = findActiveMelodyNote(notes, currentTimeSec);
  if (!ref) {
    return {
      referenceNote: null,
      centsDelta: null,
      semitonesDelta: null,
      status: 'rest',
    };
  }

  if (userMidiFloat === null || !Number.isFinite(userMidiFloat)) {
    return {
      referenceNote: ref,
      centsDelta: null,
      semitonesDelta: null,
      status: 'waiting_voice',
    };
  }

  const semitonesDelta = userMidiFloat - ref.midiNote;
  const centsDelta = semitonesDelta * 100;
  const absCents = Math.abs(centsDelta);

  let status: MelodyMatchStatus = 'off_target';
  if (absCents <= 25) {
    status = 'on_target';
  } else if (absCents <= 60) {
    status = 'close';
  }

  return {
    referenceNote: ref,
    centsDelta: Number(centsDelta.toFixed(1)),
    semitonesDelta: Number(semitonesDelta.toFixed(2)),
    status,
  };
}
