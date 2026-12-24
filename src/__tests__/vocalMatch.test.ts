import { describe, expect, it } from 'vitest';
import { analyzeVocalStemSamples } from '../dsp/vocalMatchAnalyzer';

describe('KANTOK Vocal Match — Analizador Acústico Real', () => {
  const sr = 44100;

  it('distingue parámetros medidos de estimados y mide diferencias espectrales reales', () => {
    const len = sr * 2;
    const warmVoice = new Float32Array(len);
    const brightVoice = new Float32Array(len);

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // Voz cálida: energía dominante en 200-400 Hz
      warmVoice[i] = 0.45 * Math.sin(2 * Math.PI * 220 * t) + 0.12 * Math.sin(2 * Math.PI * 660 * t);
      // Voz brillante/presente: fuerte contenido en 2.8 kHz y 6.5 kHz
      brightVoice[i] =
        0.2 * Math.sin(2 * Math.PI * 220 * t) +
        0.35 * Math.sin(2 * Math.PI * 2800 * t) +
        0.22 * Math.sin(2 * Math.PI * 6500 * t);
    }

    const warmProfile = analyzeVocalStemSamples(warmVoice, sr, 'warm.wav');
    const brightProfile = analyzeVocalStemSamples(brightVoice, sr, 'bright.wav');

    // Centroide y presencia medidos deben ser claramente más altos en la señal brillante
    expect(brightProfile.measured.spectralCentroidHz).toBeGreaterThan(
      warmProfile.measured.spectralCentroidHz + 1500
    );
    expect(brightProfile.measured.bandsDbRelative.presence).toBeGreaterThan(
      warmProfile.measured.bandsDbRelative.presence + 10
    );
    expect(brightProfile.measured.sibilanceRatioDb).toBeGreaterThan(
      warmProfile.measured.sibilanceRatioDb + 10
    );

    // Los objetivos EQ deben estar estrictamente acotados para preservar la identidad vocal del usuario
    expect(Math.abs(brightProfile.dspTargets.presenceGainDb)).toBeLessThanOrEqual(4.5);
    expect(Math.abs(warmProfile.dspTargets.warmthGainDb)).toBeLessThanOrEqual(3.5);
    expect(brightProfile.estimated.disclaimer).toContain('no identifican');
  });

  it('estima mayor cola de reverberación en una señal con decaimiento exponencial que en una señal seca', () => {
    const len = sr * 2;
    const dry = new Float32Array(len);
    const wet = new Float32Array(len);

    // Frase activa de 0.1s a 0.6s, luego caída brusca (dry) vs cola exponencial (wet)
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const carrier = 0.5 * Math.sin(2 * Math.PI * 330 * t) + 0.2 * Math.sin(2 * Math.PI * 660 * t);
      if (t >= 0.1 && t <= 0.6) {
        dry[i] = carrier;
        wet[i] = carrier;
      } else if (t > 0.6) {
        const dt = t - 0.6;
        dry[i] = dt < 0.01 ? carrier * (1 - dt / 0.01) : 0;
        wet[i] = carrier * Math.exp(-3.2 * dt) * 0.45;
      }
    }

    const dryProf = analyzeVocalStemSamples(dry, sr, 'dry.wav');
    const wetProf = analyzeVocalStemSamples(wet, sr, 'wet.wav');

    expect(wetProf.estimated.reverbTailRatio).toBeGreaterThan(dryProf.estimated.reverbTailRatio);
  });
});
