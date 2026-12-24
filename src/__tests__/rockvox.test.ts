import { describe, expect, it } from 'vitest';
import { findActiveLyricsIndex, parseLrc } from '../rockvox/lrcParser';
import {
  compareUserPitchToMelody,
  findActiveChord,
  findActiveMelodyNote,
} from '../rockvox/melodyComparator';
import { validateRockvoxManifest } from '../rockvox/rockvoxLoader';
import type { RockvoxChordSegment, RockvoxMelodyNote } from '../types/rockvox';

describe('ROCKVOX — Parser LRC y Sincronización', () => {
  it('parsea correctamente timestamps [mm:ss.xx] y ordena líneas', () => {
    const lrc = `
[ti:Ensayo Demo]
[00:10.50]Segunda línea
[00:04.25]Primera línea
[01:02.00]Tercera línea
`;
    const lines = parseLrc(lrc);
    expect(lines).toHaveLength(3);
    expect(lines[0].text).toBe('Primera línea');
    expect(lines[0].startSec).toBeCloseTo(4.25, 2);
    expect(lines[1].text).toBe('Segunda línea');
    expect(lines[2].startSec).toBeCloseTo(62.0, 2);
  });

  it('encuentra la línea activa exacta por búsqueda binaria', () => {
    const lines = parseLrc('[00:05.00]A\n[00:10.00]B\n[00:15.00]C');
    expect(findActiveLyricsIndex(lines, 2.0)).toBe(-1);
    expect(findActiveLyricsIndex(lines, 5.0)).toBe(0);
    expect(findActiveLyricsIndex(lines, 12.4)).toBe(1);
    expect(findActiveLyricsIndex(lines, 25.0)).toBe(2);
  });
});

describe('ROCKVOX — Comparador Melódico y Acordes', () => {
  const melody: RockvoxMelodyNote[] = [
    {
      startSec: 2.0,
      durationSec: 1.5,
      endSec: 3.5,
      midiNote: 64, // E4
      noteNameEn: 'E4',
      noteNameEs: 'Mi 4',
      medianHz: 329.63,
      confidence: 0.95,
    },
    {
      startSec: 4.0,
      durationSec: 1.0,
      endSec: 5.0,
      midiNote: 69, // A4
      noteNameEn: 'A4',
      noteNameEs: 'La 4',
      medianHz: 440.0,
      confidence: 0.96,
    },
  ];

  const chords: RockvoxChordSegment[] = [
    { startSec: 0, endSec: 2, chord: 'Em', confidence: 0.92, uncertain: false },
    { startSec: 2, endSec: 4, chord: 'C', confidence: 0.89, uncertain: false },
  ];

  it('detecta nota melódica activa y compara desviación en cents', () => {
    expect(findActiveMelodyNote(melody, 1.0)).toBeNull();
    expect(findActiveMelodyNote(melody, 2.5)?.midiNote).toBe(64);

    // Usuario canta E4 +15 cents -> on_target
    const exact = compareUserPitchToMelody(64.15, melody, 2.5);
    expect(exact.status).toBe('on_target');
    expect(exact.centsDelta).toBeCloseTo(15, 1);

    // Usuario canta medio semitono bajo (-50 cents) -> close
    const close = compareUserPitchToMelody(68.5, melody, 4.5);
    expect(close.status).toBe('close');
    expect(close.centsDelta).toBeCloseTo(-50, 1);

    // Usuario canta 2 semitonos arriba (+200 cents) -> off_target
    const off = compareUserPitchToMelody(71.0, melody, 4.5);
    expect(off.status).toBe('off_target');
    expect(off.centsDelta).toBeCloseTo(200, 1);
  });

  it('resuelve acorde activo y valida manifiesto ROCKVOX', () => {
    expect(findActiveChord(chords, 2.5)?.chord).toBe('C');
    expect(() => validateRockvoxManifest({ format: 'OTHER' })).toThrow();
    const valid = validateRockvoxManifest({
      format: 'ROCKVOX',
      schemaVersion: '1.0.0',
      assets: { instrumental: 'stems/instrumental.wav' },
    });
    expect(valid.format).toBe('ROCKVOX');
  });
});
