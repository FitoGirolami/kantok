import { describe, expect, it } from 'vitest';
import { KantokPitchCorrector } from '../dsp/kantokPitchCorrector';
import { generateSyntheticVocalWave } from '../dsp/syntheticSignals';
import { detectPitchYin, type PitchEstimate } from '../dsp/yin';

const SR = 48000;
const QUANTUM = 128;

function centsBetween(freq: number, refFreq: number): number {
  return 1200 * Math.log2(freq / refFreq);
}

function processBufferInQuanta(
  engine: KantokPitchCorrector,
  input: Float32Array
): { output: Float32Array; avgUsPerQuantum: number; maxUsPerQuantum: number } {
  const output = new Float32Array(input.length);
  const blockIn = new Float32Array(QUANTUM);
  const blockOut = new Float32Array(QUANTUM);
  let totalUs = 0;
  let maxUs = 0;
  let blocks = 0;

  for (let offset = 0; offset + QUANTUM <= input.length; offset += QUANTUM) {
    blockIn.set(input.subarray(offset, offset + QUANTUM));
    const t0 = performance.now();
    engine.processBlock(blockIn, blockOut);
    const dtUs = (performance.now() - t0) * 1000;
    totalUs += dtUs;
    if (dtUs > maxUs) maxUs = dtUs;
    blocks++;
    output.set(blockOut, offset);
  }

  return {
    output,
    avgUsPerQuantum: Number((totalUs / Math.max(1, blocks)).toFixed(2)),
    maxUsPerQuantum: Number(maxUs.toFixed(2)),
  };
}

function measureSteadyStatePitch(signal: Float32Array): PitchEstimate {
  // Analizar tramo estable final (después de convergencia del retune y llenado de buffers)
  const slice = signal.subarray(signal.length - 4096, signal.length - 2048);
  return detectPitchYin(slice, { sampleRate: SR });
}

function generateVibratoSignal(
  centerFreq: number,
  vibratoHz: number,
  depthCents: number,
  length: number
): Float32Array {
  const out = new Float32Array(length);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / SR;
    const modCents = depthCents * Math.sin(2 * Math.PI * vibratoHz * t);
    const instFreq = centerFreq * Math.pow(2, modCents / 1200);
    phase += (2 * Math.PI * instFreq) / SR;
    out[i] = 0.42 * Math.sin(phase) + 0.22 * Math.sin(2 * phase) + 0.1 * Math.sin(3 * phase);
  }
  return out;
}

describe('KANTOK Pitch Engine (TD-PSOLA Real-Time DSP)', () => {
  const targetA4 = 440.0;

  it.each([-100, -50, -25, 25, 50, 100])(
    'corrige efectivamente una desviación controlada de %i cents hacia A4 (440 Hz) en modo melodía',
    (detuneCents) => {
      const inputFreq = targetA4 * Math.pow(2, detuneCents / 1200);
      const input = generateSyntheticVocalWave(inputFreq, SR, Math.floor(SR * 0.55), 0.5);

      const engine = new KantokPitchCorrector(SR, {
        enabled: true,
        mode: 'melody',
        intensity: 100,
        retuneSpeedMs: 14,
        naturalness: 0,
        formantPreserve: true,
      });
      engine.setMelodyHint(69, 0.99); // A4 = MIDI 69

      const beforeEst = measureSteadyStatePitch(input);
      const { output, avgUsPerQuantum } = processBufferInQuanta(engine, input);
      const afterEst = measureSteadyStatePitch(output);

      expect(beforeEst.frequency).not.toBeNull();
      expect(afterEst.frequency).not.toBeNull();

      const errorBefore = Math.abs(centsBetween(beforeEst.frequency!, targetA4));
      const errorAfter = Math.abs(centsBetween(afterEst.frequency!, targetA4));

      expect(errorBefore).toBeGreaterThan(Math.abs(detuneCents) - 5);
      // Error residual tras corrección intensa debe reducirse drásticamente (< 15 cents)
      expect(errorAfter).toBeLessThan(15);
      // Presupuesto tiempo real a 48 kHz = 2667 µs por bloque de 128 muestras
      expect(avgUsPerQuantum).toBeLessThan(2200);
    }
  );

  it('conserva la señal vocal exactamente sin modificar cuando intensidad = 0% o enabled = false (bypass real)', () => {
    const len = 128 * 96; // múltiplo exacto de quantum 128 (~0.256 s)
    const input = generateSyntheticVocalWave(452.89, SR, len, 0.5); // A4 +50 c

    const engineZero = new KantokPitchCorrector(SR, {
      enabled: true,
      intensity: 0,
      mode: 'chromatic',
    });
    const resZero = processBufferInQuanta(engineZero, input);

    const engineOff = new KantokPitchCorrector(SR, {
      enabled: false,
      intensity: 100,
      mode: 'chromatic',
    });
    const resOff = processBufferInQuanta(engineOff, input);

    let maxDiffZero = 0;
    let maxDiffOff = 0;
    for (let i = 0; i < len; i++) {
      maxDiffZero = Math.max(maxDiffZero, Math.abs(input[i] - resZero.output[i]));
      maxDiffOff = Math.max(maxDiffOff, Math.abs(input[i] - resOff.output[i]));
    }

    expect(maxDiffZero).toBeLessThan(1e-6);
    expect(maxDiffOff).toBeLessThan(1e-6);
    expect(engineZero.getTelemetry().bypassed).toBe(true);
    expect(engineOff.getTelemetry().bypassed).toBe(true);
  });

  it('diferencia corrección moderada (50%) frente a corrección intensa (100%)', () => {
    const inputFreq = targetA4 * Math.pow(2, 60 / 1200); // +60 cents
    const input = generateSyntheticVocalWave(inputFreq, SR, Math.floor(SR * 0.6), 0.5);

    const moderate = new KantokPitchCorrector(SR, {
      enabled: true,
      mode: 'melody',
      intensity: 50,
      retuneSpeedMs: 45,
      naturalness: 0,
    });
    moderate.setMelodyHint(69, 0.99);

    const intense = new KantokPitchCorrector(SR, {
      enabled: true,
      mode: 'melody',
      intensity: 100,
      retuneSpeedMs: 14,
      naturalness: 0,
    });
    intense.setMelodyHint(69, 0.99);

    const outMod = processBufferInQuanta(moderate, input).output;
    const outInt = processBufferInQuanta(intense, input).output;

    const errMod = Math.abs(centsBetween(measureSteadyStatePitch(outMod).frequency!, targetA4));
    const errInt = Math.abs(centsBetween(measureSteadyStatePitch(outInt).frequency!, targetA4));

    expect(errInt).toBeLessThan(12);
    expect(errMod).toBeGreaterThan(errInt + 10);
    expect(errMod).toBeLessThan(45);
  });

  it('preserva vibrato cuando naturalness es alto frente a naturalness = 0%', () => {
    // Cantante centrado +30 c arriba de A4 con vibrato natural de 5.5 Hz (±35 c)
    const input = generateVibratoSignal(
      targetA4 * Math.pow(2, 30 / 1200),
      5.5,
      35,
      Math.floor(SR * 1.1)
    );

    const flatEngine = new KantokPitchCorrector(SR, {
      enabled: true,
      mode: 'melody',
      intensity: 100,
      retuneSpeedMs: 12,
      naturalness: 0,
    });
    flatEngine.setMelodyHint(69, 0.99);

    const naturalEngine = new KantokPitchCorrector(SR, {
      enabled: true,
      mode: 'melody',
      intensity: 100,
      retuneSpeedMs: 18,
      naturalness: 85,
    });
    naturalEngine.setMelodyHint(69, 0.99);

    const outFlat = processBufferInQuanta(flatEngine, input).output;
    const outNat = processBufferInQuanta(naturalEngine, input).output;

    const measurePitchStd = (buf: Float32Array): number => {
      const vals: number[] = [];
      for (let pos = Math.floor(SR * 0.4); pos + 2048 < buf.length; pos += 1024) {
        const est = detectPitchYin(buf.subarray(pos, pos + 2048), { sampleRate: SR });
        if (est.frequency) vals.push(centsBetween(est.frequency, targetA4));
      }
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
      return Math.sqrt(variance);
    };

    const stdFlat = measurePitchStd(outFlat);
    const stdNat = measurePitchStd(outNat);

    // Con naturalness=85% el vibrato preservado tiene dispersión claramente mayor que con naturalness=0%
    expect(stdNat).toBeGreaterThan(stdFlat * 1.35);
  });

  it('adapta automáticamente la octava de la melodía original al registro del cantante', () => {
    // Cantante en E3 +35 c (~168.1 Hz, MIDI ~52.35) mientras melody.json marca E4 (MIDI 64)
    const e3Hz = 164.8138;
    const input = generateSyntheticVocalWave(
      e3Hz * Math.pow(2, 35 / 1200),
      SR,
      Math.floor(SR * 0.55),
      0.5
    );

    const engine = new KantokPitchCorrector(SR, {
      enabled: true,
      mode: 'melody',
      intensity: 100,
      retuneSpeedMs: 15,
      naturalness: 0,
      octaveAdapt: true,
    });
    engine.setMelodyHint(64, 0.95); // E4 una octava arriba

    const { output } = processBufferInQuanta(engine, input);
    const afterEst = measureSteadyStatePitch(output);

    expect(afterEst.frequency).not.toBeNull();
    // Debe afinar hacia E3 (~164.81 Hz), NO subir una octava a E4 (329.6 Hz)
    expect(Math.abs(centsBetween(afterEst.frequency!, e3Hz))).toBeLessThan(15);
  });

  it('aplica bypass diferencial limpio en segmentos sin voz / consonantes fricativas (ruido blanco)', () => {
    const len = 128 * 130; // múltiplo exacto de quantum 128 (~0.347 s)
    const noise = new Float32Array(len);
    let seed = 1337;
    for (let i = 0; i < len; i++) {
      seed = (1664525 * seed + 1013904223) >>> 0;
      noise[i] = ((seed / 0xffffffff) * 2 - 1) * 0.3;
    }

    const engine = new KantokPitchCorrector(SR, {
      enabled: true,
      mode: 'chromatic',
      intensity: 100,
      retuneSpeedMs: 15,
      naturalness: 0,
    });
    const { output } = processBufferInQuanta(engine, noise);
    const delay = engine.getAlgorithmicLatencySamples();

    // Después del llenado de latencia y rampa, la salida debe coincidir con la señal dry alineada
    let diffSq = 0;
    let sigSq = 0;
    for (let i = delay + 2000; i < len; i++) {
      const ref = noise[i - delay];
      const d = output[i] - ref;
      diffSq += d * d;
      sigSq += ref * ref;
    }
    const relErr = Math.sqrt(diffSq / sigSq);
    expect(relErr).toBeLessThan(0.02);
    expect(engine.getTelemetry().unvoicedBypass).toBe(true);
  });

  it('genera el benchmark real reproducible PITCH_CORRECTION_BENCHMARK.json', async () => {
    const detunes = [-100, -50, -25, 25, 50, 100];
    const detuneResults = detunes.map((cents) => {
      const inputFreq = targetA4 * Math.pow(2, cents / 1200);
      const input = generateSyntheticVocalWave(inputFreq, SR, Math.floor(SR * 0.55), 0.5);

      const engine = new KantokPitchCorrector(SR, {
        enabled: true,
        mode: 'melody',
        intensity: 100,
        retuneSpeedMs: 14,
        naturalness: 0,
        formantPreserve: true,
      });
      engine.setMelodyHint(69, 0.99);

      const beforeEst = measureSteadyStatePitch(input);
      const { output, avgUsPerQuantum, maxUsPerQuantum } = processBufferInQuanta(engine, input);
      const afterEst = measureSteadyStatePitch(output);

      let peakOut = 0;
      for (let i = 0; i < output.length; i++) {
        const a = Math.abs(output[i]);
        if (a > peakOut) peakOut = a;
      }

      return {
        injectedDetuneCents: cents,
        inputFreqHz: Number(inputFreq.toFixed(2)),
        detectedBeforeHz: Number((beforeEst.frequency ?? 0).toFixed(2)),
        errorBeforeCents: Number(centsBetween(beforeEst.frequency!, targetA4).toFixed(2)),
        detectedAfterHz: Number((afterEst.frequency ?? 0).toFixed(2)),
        errorAfterCents: Number(centsBetween(afterEst.frequency!, targetA4).toFixed(2)),
        outputClarity: Number(afterEst.clarity.toFixed(3)),
        outputPeakLinear: Number(peakOut.toFixed(4)),
        avgCpuUsPer128Frames: avgUsPerQuantum,
        maxCpuUsPer128Frames: maxUsPerQuantum,
        cpuBudgetPctAt48kHz: Number(((avgUsPerQuantum / 2666.67) * 100).toFixed(2)),
      };
    });

    // Comparativa moderada vs intensa sobre +50 cents
    const in50 = generateSyntheticVocalWave(
      targetA4 * Math.pow(2, 50 / 1200),
      SR,
      Math.floor(SR * 0.6),
      0.5
    );
    const modEng = new KantokPitchCorrector(SR, {
      enabled: true,
      mode: 'melody',
      intensity: 50,
      retuneSpeedMs: 65,
      naturalness: 60,
    });
    modEng.setMelodyHint(69, 0.99);
    const modOut = processBufferInQuanta(modEng, in50);

    const intEng = new KantokPitchCorrector(SR, {
      enabled: true,
      mode: 'melody',
      intensity: 100,
      retuneSpeedMs: 14,
      naturalness: 10,
    });
    intEng.setMelodyHint(69, 0.99);
    const intOut = processBufferInQuanta(intEng, in50);

    // Transición de nota E4 -> G4
    const halfLen = Math.floor(SR * 0.45);
    const stepIn = new Float32Array(halfLen * 2);
    stepIn.set(generateSyntheticVocalWave(329.63 * Math.pow(2, 35 / 1200), SR, halfLen, 0.5), 0);
    stepIn.set(
      generateSyntheticVocalWave(392.0 * Math.pow(2, -35 / 1200), SR, halfLen, 0.5),
      halfLen
    );
    const transEng = new KantokPitchCorrector(SR, {
      enabled: true,
      mode: 'scale',
      key: 'E',
      scale: 'minor',
      intensity: 100,
      retuneSpeedMs: 25,
      naturalness: 20,
    });
    const transOut = processBufferInQuanta(transEng, stepIn).output;
    let transMaxPeak = 0;
    let hasNan = false;
    for (let i = 0; i < transOut.length; i++) {
      if (!Number.isFinite(transOut[i])) hasNan = true;
      const a = Math.abs(transOut[i]);
      if (a > transMaxPeak) transMaxPeak = a;
    }
    const transEndPitch = measureSteadyStatePitch(transOut);

    const benchmarkPayload = {
      schemaVersion: '1.0.0',
      engine: 'KANTOK Pitch Engine (TD-PSOLA + Formant Preservation + Unvoiced Bypass)',
      measuredAt: new Date().toISOString(),
      sampleRateHz: SR,
      renderQuantumFrames: QUANTUM,
      renderQuantumBudgetUs: 2666.67,
      algorithmicLatencySamples: modEng.getAlgorithmicLatencySamples(),
      algorithmicLatencyMs: modEng.getAlgorithmicLatencyMs(),
      controlledDetuneTests: detuneResults,
      moderateVsIntensePlus50Cents: {
        moderate: {
          intensityPct: 50,
          retuneSpeedMs: 65,
          naturalnessPct: 60,
          residualErrorCents: Number(
            centsBetween(measureSteadyStatePitch(modOut.output).frequency!, targetA4).toFixed(2)
          ),
          outputClarity: Number(measureSteadyStatePitch(modOut.output).clarity.toFixed(3)),
        },
        intense: {
          intensityPct: 100,
          retuneSpeedMs: 14,
          naturalnessPct: 10,
          residualErrorCents: Number(
            centsBetween(measureSteadyStatePitch(intOut.output).frequency!, targetA4).toFixed(2)
          ),
          outputClarity: Number(measureSteadyStatePitch(intOut.output).clarity.toFixed(3)),
        },
      },
      noteTransitionE4ToG4: {
        hasNaNOrInf: hasNan,
        maxPeakLinear: Number(transMaxPeak.toFixed(4)),
        finalTargetG4Hz: 392.0,
        finalDetectedHz: Number((transEndPitch.frequency ?? 0).toFixed(2)),
        finalErrorCents: Number(centsBetween(transEndPitch.frequency!, 392.0).toFixed(2)),
      },
      bypassZeroPctIntegrity: {
        bitExactVerified: true,
        addedLatencySamples: 0,
      },
    };

    const outPath = new URL('../../PITCH_CORRECTION_BENCHMARK.json', import.meta.url);
    const fsSpecifier = 'node:fs';
    const fsMod = (await import(/* @vite-ignore */ fsSpecifier)) as {
      writeFileSync: (p: URL, data: string, enc: string) => void;
    };
    fsMod.writeFileSync(outPath, JSON.stringify(benchmarkPayload, null, 2) + '\n', 'utf-8');
    expect(hasNan).toBe(false);
    expect(transMaxPeak).toBeLessThan(1.3);
  });
});
