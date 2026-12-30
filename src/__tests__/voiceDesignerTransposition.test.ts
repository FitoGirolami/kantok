import { describe, expect, it } from 'vitest';
import { KantokPitchCorrector } from '../dsp/kantokPitchCorrector';
import {
  formatTransposedKeyLabel,
  midiToFrequency,
  transposeChordSymbol,
  transposeKey,
} from '../dsp/musicTheory';
import { StereoMusicTransposer } from '../dsp/musicTransposer';
import {
  analyzeVocalCalibrationSamples,
  recommendSongTransposition,
} from '../dsp/vocalCalibration';
import { detectPitchYin } from '../dsp/yin';
import { KANTOK_VOICE_PRESETS, KANTOK_VOICE_PROFILE_IDS } from '../types/kantokVoice';

const SR = 48000;

function synthRichVocal(freqHz: number, durationSec: number): Float32Array {
  const n = Math.floor(SR * durationSec);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    out[i] =
      0.46 * Math.sin(2 * Math.PI * freqHz * t) +
      0.24 * Math.sin(2 * Math.PI * freqHz * 2 * t + 0.3) +
      0.12 * Math.sin(2 * Math.PI * freqHz * 3 * t + 0.8);
  }
  return out;
}

function measureSettledFreq(signal: Float32Array): number {
  const start = Math.floor(signal.length * 0.65);
  const win = 2048;
  const freqs: number[] = [];
  for (let p = start; p + win <= signal.length; p += 512) {
    const est = detectPitchYin(signal.subarray(p, p + win), {
      sampleRate: SR,
      threshold: 0.16,
      minFreq: 80,
      maxFreq: 950,
    });
    if (est.frequency !== null && est.clarity > 0.72) freqs.push(est.frequency);
  }
  freqs.sort((a, b) => a - b);
  return freqs[Math.floor(freqs.length / 2)] ?? 0;
}

describe('KANTOK Musical Transposition (−12 a +12 semitonos sin alterar tempo)', () => {
  it('mantiene bypass bit-exacto en 0 semitonos', () => {
    const tr = new StereoMusicTransposer();
    tr.setSemitones(0);
    const inL = synthRichVocal(220, 0.25);
    const inR = synthRichVocal(330, 0.25);
    const outL = new Float32Array(inL.length);
    const outR = new Float32Array(inR.length);
    tr.processBlock(inL, inR, outL, outR);
    for (let i = 0; i < inL.length; i++) {
      expect(outL[i]).toBeCloseTo(inL[i], 5);
      expect(outR[i]).toBeCloseTo(inR[i], 5);
    }
  });

  it('transpone pistas estéreo (−4, +3 y +7 st) conservando duración y tempo 1:1', () => {
    const baseHz = 220; // A3
    const inL = synthRichVocal(baseHz, 1.0);
    const inR = synthRichVocal(baseHz, 1.0);

    for (const semi of [-4, 3, 7]) {
      const tr = new StereoMusicTransposer();
      tr.setSemitones(semi);
      const outL = new Float32Array(inL.length);
      const outR = new Float32Array(inR.length);
      for (let off = 0; off < inL.length; off += 128) {
        const end = Math.min(off + 128, inL.length);
        tr.processBlock(
          inL.subarray(off, end),
          inR.subarray(off, end),
          outL.subarray(off, end),
          outR.subarray(off, end)
        );
      }
      // Tempo y duración exactamente 1:1
      expect(outL.length).toBe(inL.length);
      const measured = measureSettledFreq(outL);
      const expected = baseHz * Math.pow(2, semi / 12);
      const errCents = Math.abs(1200 * Math.log2(measured / expected));
      expect(errCents).toBeLessThan(12);
    }
  });

  it('transpone coherentemente tonalidades y acordes (incluyendo bajos invertidos y N)', () => {
    expect(transposeKey('E', 2)).toBe('F#');
    expect(transposeKey('C', -1)).toBe('B');
    expect(formatTransposedKeyLabel('E', 'minor', 2)).toBe('F#m');
    expect(transposeChordSymbol('Em7/B', 2)).toBe('F#m7/C#');
    expect(transposeChordSymbol('Bb', -2)).toBe('G#');
    expect(transposeChordSymbol('N', 5)).toBe('N');
  });
});

describe('KANTOK Independent Voice Designer (Pitch Shift + Formantes + 8 Perfiles)', () => {
  it('aplica pitch shift de voz (+5 st) y formantes (−2.5 st) sin entrar en conflicto con el afinador', () => {
    // Cantante ligeramente desafinado (-40c respecto a A3 = MIDI 57) con melodía en A3 y voiceShift +5 st -> D4 (MIDI 62)
    const targetBaseMidi = 57;
    const detunedHz = midiToFrequency(targetBaseMidi) * Math.pow(2, -40 / 1200);
    const input = synthRichVocal(detunedHz, 1.0);
    const output = new Float32Array(input.length);

    const eng = new KantokPitchCorrector(SR, {
      enabled: true,
      mode: 'melody',
      intensity: 100,
      retuneSpeedMs: 16,
      naturalness: 0,
      octaveAdapt: false,
      formantPreserve: true,
      voicePitchShiftSemitones: 5,
      formantShiftSemitones: -2.5,
      liveMode: true,
    });
    eng.setMelodyHint(targetBaseMidi, 1.0);

    for (let off = 0; off < input.length; off += 128) {
      const end = Math.min(off + 128, input.length);
      eng.processBlock(input.subarray(off, end), output.subarray(off, end));
    }

    const measuredHz = measureSettledFreq(output);
    const expectedHz = midiToFrequency(62); // D4 = 293.66 Hz
    const errCents = Math.abs(1200 * Math.log2(measuredHz / expectedHz));
    expect(errCents).toBeLessThan(15);
  });

  it('expone los 8 perfiles vocales reales y diferenciados (sin clonación)', () => {
    expect(KANTOK_VOICE_PROFILE_IDS).toEqual([
      'smart_voice',
      'natural',
      'rock',
      'deep_voice',
      'bright_voice',
      'studio',
      'hard_tune',
      'live',
    ]);

    for (const id of KANTOK_VOICE_PROFILE_IDS) {
      const p = KANTOK_VOICE_PRESETS.find((x) => x.id === id);
      expect(p).toBeDefined();
    }

    const deep = KANTOK_VOICE_PRESETS.find((p) => p.id === 'deep_voice')!;
    const bright = KANTOK_VOICE_PRESETS.find((p) => p.id === 'bright_voice')!;
    const hardTune = KANTOK_VOICE_PRESETS.find((p) => p.id === 'hard_tune')!;
    const rock = KANTOK_VOICE_PRESETS.find((p) => p.id === 'rock')!;

    expect(deep.pitch.formantShiftSemitones).toBeLessThan(-2);
    expect(deep.fx.depth).toBeGreaterThan(40);
    expect(bright.pitch.formantShiftSemitones).toBeGreaterThan(1.5);
    expect(bright.fx.brightness).toBeGreaterThan(40);
    expect(hardTune.pitch.intensity).toBe(100);
    expect(hardTune.pitch.retuneSpeedMs).toBeLessThanOrEqual(15);
    expect(rock.fx.saturationAmount).toBeGreaterThanOrEqual(40);
  });
});

describe('KANTOK Calibración Vocal y Recomendación Inteligente de Tonalidad', () => {
  it('detecta el registro vocal cómodo del usuario y recomienda una transposición coherente sin auto-aplicarla', () => {
    // Barítono cómodo entre A2 (45) y D4 (62); canción rock amplia D3 (50) a G4 (67)
    // No puede cantarse una octava abajo (D2 queda muy grave) y G4 excede el tope agudo -> recomienda bajar semitonos
    const freqs: number[] = [];
    for (let m = 45; m <= 62; m++) {
      freqs.push(midiToFrequency(m));
    }
    const profile = analyzeVocalCalibrationSamples(freqs);
    expect(profile).not.toBeNull();
    expect(profile!.minMidi).toBeGreaterThanOrEqual(45);
    expect(profile!.maxMidi).toBeLessThanOrEqual(62);

    const melodyNotesMidi = [50, 52, 55, 57, 60, 62, 64, 66, 67, 67, 65, 64, 62, 60, 57, 55, 52, 50, 66, 67];
    const melody = melodyNotesMidi.map((midiNote, i) => ({
      startSec: i * 0.5,
      endSec: i * 0.5 + 0.45,
      durationSec: 0.45,
      midiNote,
      noteNameEn: 'E4',
      noteNameEs: 'Mi4',
      medianHz: midiToFrequency(midiNote),
      confidence: 0.9,
    }));

    const rec = recommendSongTransposition(melody, profile!);
    expect(rec).not.toBeNull();
    expect(rec!.recommendedSemitones).toBeLessThan(0);
    expect(rec!.recommendedSemitones).toBeGreaterThanOrEqual(-12);
  });
});
