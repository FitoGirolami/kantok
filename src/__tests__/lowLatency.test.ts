import { describe, expect, it } from 'vitest';
import { KantokPitchCorrector } from '../dsp/kantokPitchCorrector';
import { detectPitchYin } from '../dsp/yin';

const SR = 48000;

function synthRichVocal(freqHz: number, durationSec: number): Float32Array {
  const n = Math.floor(SR * durationSec);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    // Forma de onda vocal armónica con 4 parciales
    out[i] =
      0.42 * Math.sin(2 * Math.PI * freqHz * t) +
      0.22 * Math.sin(2 * Math.PI * freqHz * 2 * t + 0.4) +
      0.12 * Math.sin(2 * Math.PI * freqHz * 3 * t + 0.9) +
      0.06 * Math.sin(2 * Math.PI * freqHz * 4 * t + 1.3);
  }
  return out;
}

function measureSettledFreq(signal: Float32Array): number {
  // Analizar tramo estable final (últimos 0.35 s)
  const start = Math.floor(signal.length * 0.65);
  const win = 2048;
  const freqs: number[] = [];
  for (let p = start; p + win <= signal.length; p += 512) {
    const est = detectPitchYin(signal.subarray(p, p + win), {
      sampleRate: SR,
      threshold: 0.15,
      minFreq: 80,
      maxFreq: 950,
    });
    if (est.frequency !== null && est.clarity > 0.85) freqs.push(est.frequency);
  }
  freqs.sort((a, b) => a - b);
  return freqs[Math.floor(freqs.length / 2)] ?? 0;
}

describe('KANTOK Ultra Low Latency Engine — Standard (28.33 ms) vs Live (13.33 ms)', () => {
  it('reduce la latencia algorítmica TD-PSOLA de 28.33 ms (1360 muestras) a 13.33 ms (640 muestras)', () => {
    const std = new KantokPitchCorrector(SR, { enabled: true, liveMode: false });
    const live = new KantokPitchCorrector(SR, { enabled: true, liveMode: true });

    expect(std.getAlgorithmicLatencySamples()).toBe(1360);
    expect(std.getAlgorithmicLatencyMs()).toBe(28.33);

    expect(live.getAlgorithmicLatencySamples()).toBe(640);
    expect(live.getAlgorithmicLatencyMs()).toBe(13.33);
    expect(std.getAlgorithmicLatencyMs() - live.getAlgorithmicLatencyMs()).toBeCloseTo(15.0, 2);
  });

  it('mantiene precisión vocal < 5 cents en modo Live (13.33 ms) sobre E3, A3 y A4 con ±50 cents y baja carga CPU', () => {
    const cases = [
      { label: 'E3 (164.81 Hz, -50c)', targetMidi: 52, targetHz: 164.8138, detuneCents: -50 },
      { label: 'A3 (220.00 Hz, +50c)', targetMidi: 57, targetHz: 220.0, detuneCents: 50 },
      { label: 'A4 (440.00 Hz, -50c)', targetMidi: 69, targetHz: 440.0, detuneCents: -50 },
    ];

    for (const c of cases) {
      const inHz = c.targetHz * Math.pow(2, c.detuneCents / 1200);
      const input = synthRichVocal(inHz, 1.0);
      const output = new Float32Array(input.length);

      const engine = new KantokPitchCorrector(SR, {
        enabled: true,
        mode: 'melody',
        intensity: 100,
        retuneSpeedMs: 18,
        naturalness: 0,
        octaveAdapt: false,
        formantPreserve: true,
        liveMode: true,
      });
      engine.setMelodyHint(c.targetMidi, 1.0);

      const t0 = performance.now();
      for (let off = 0; off < input.length; off += 128) {
        const end = Math.min(off + 128, input.length);
        engine.processBlock(input.subarray(off, end), output.subarray(off, end));
      }
      const elapsedMs = performance.now() - t0;

      const outHz = measureSettledFreq(output);
      const residualCents = Math.abs(1200 * Math.log2(outHz / c.targetHz));

      expect(residualCents).toBeLessThan(5.0);
      // Presupuesto CPU: procesar 1000 ms de audio debe tomar muy por debajo de 250 ms (< 25% CPU)
      expect(elapsedMs).toBeLessThan(250);
    }
  });
});
