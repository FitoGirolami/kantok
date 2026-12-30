import { describe, expect, it } from 'vitest';
import { FeedbackGuard } from '../dsp/feedbackGuard';

describe('FeedbackGuard adaptativo (Protección anti-acople para altavoces externos)', () => {
  const sampleRate = 48000;
  const fftSize = 2048;
  const bins = fftSize / 2;
  const binHz = sampleRate / fftSize;

  it('no dispara alarma cuando la monitorización está apagada', () => {
    const guard = new FeedbackGuard({ triggerFrames: 4 });
    const spectrum = new Float32Array(bins).fill(-75);
    const bin2800 = Math.round(2800 / binHz);
    spectrum[bin2800] = -5;

    for (let i = 0; i < 10; i++) {
      const res = guard.evaluate({
        spectrumDb: spectrum,
        sampleRate,
        fftSize,
        micPeakDb: -1,
        monitoringEnabled: false,
      });
      expect(res.action).toBe('none');
      expect(res.shouldAutoMute).toBe(false);
    }
  });

  it('NO silencia ni dispara falsos positivos ante notas vocales sostenidas con serie armónica', () => {
    const guard = new FeedbackGuard({ triggerFrames: 4 });
    const spectrum = new Float32Array(bins).fill(-68);
    // Simular nota cantada sostenida fuerte en A4 (440 Hz) con 2do (880 Hz), 3er (1320 Hz) y 4to (1760 Hz) armónicos
    const f0 = 440;
    const harmonicLevels = [
      { mult: 1, db: -9 },
      { mult: 2, db: -11 },
      { mult: 3, db: -14 },
      { mult: 4, db: -17 },
    ];
    for (const h of harmonicLevels) {
      const b = Math.round((f0 * h.mult) / binHz);
      spectrum[b] = h.db;
      spectrum[b - 1] = h.db - 6;
      spectrum[b + 1] = h.db - 6;
    }

    for (let i = 0; i < 20; i++) {
      const res = guard.evaluate({
        spectrumDb: spectrum,
        sampleRate,
        fftSize,
        micPeakDb: -4,
        monitoringEnabled: true,
        speakerMode: true,
      });
      expect(res.action).toBe('none');
      expect(res.shouldAutoMute).toBe(false);
      expect(res.targetGainMultiplier).toBe(1.0);
    }
  });

  it('aplica filtro notch + atenuación progresiva ante acople puro en 2800 Hz y se recupera automáticamente', () => {
    const guard = new FeedbackGuard({ triggerFrames: 4 });
    const howlSpectrum = new Float32Array(bins).fill(-72);
    const bin2800 = Math.round(2800 / binHz);
    // Acople sinusoidal estrecho en 2800 Hz sin armónicos en f/2 ni 2*f
    howlSpectrum[bin2800] = -8;
    howlSpectrum[bin2800 - 1] = -18;
    howlSpectrum[bin2800 + 1] = -18;

    let sawNotchAction = false;
    let minGain = 1.0;
    let detectedFreq: number | null = null;

    for (let i = 0; i < 7; i++) {
      const res = guard.evaluate({
        spectrumDb: howlSpectrum,
        sampleRate,
        fftSize,
        micPeakDb: -6,
        monitoringEnabled: true,
        speakerMode: true,
      });
      expect(res.shouldAutoMute).toBe(false);
      if (res.action === 'notch_and_duck') {
        sawNotchAction = true;
        detectedFreq = res.peakFrequencyHz;
      }
      if (res.targetGainMultiplier < minGain) {
        minGain = res.targetGainMultiplier;
      }
    }

    expect(sawNotchAction).toBe(true);
    expect(detectedFreq).not.toBeNull();
    expect(detectedFreq!).toBeCloseTo(bin2800 * binHz, 0);
    expect(minGain).toBeLessThan(0.9);
    expect(minGain).toBeGreaterThanOrEqual(0.28);

    // Simular desaparición del acople: la ganancia debe recuperarse automáticamente hasta 1.0
    const cleanSpectrum = new Float32Array(bins).fill(-65);
    let finalGain = minGain;
    for (let i = 0; i < 20; i++) {
      const res = guard.evaluate({
        spectrumDb: cleanSpectrum,
        sampleRate,
        fftSize,
        micPeakDb: -24,
        monitoringEnabled: true,
        speakerMode: true,
      });
      finalGain = res.targetGainMultiplier;
    }
    expect(finalGain).toBeCloseTo(1.0, 2);
  });

  it('reserva emergency_mute únicamente para saturación peligrosa sostenida (> -1.2 dBFS)', () => {
    const guard = new FeedbackGuard({ triggerFrames: 4 });
    const runaway = new Float32Array(bins).fill(-72);
    const bin3100 = Math.round(3100 / binHz);
    runaway[bin3100] = -2;

    let emergencyTriggered = false;
    for (let i = 0; i < 12; i++) {
      const res = guard.evaluate({
        spectrumDb: runaway,
        sampleRate,
        fftSize,
        micPeakDb: -0.5,
        monitoringEnabled: true,
        speakerMode: true,
      });
      if (res.action === 'emergency_mute' && res.shouldAutoMute) {
        emergencyTriggered = true;
      }
    }

    expect(emergencyTriggered).toBe(true);
  });

  it('no dispara falsos positivos con espectro vocal ancho moderado', () => {
    const guard = new FeedbackGuard({ triggerFrames: 4 });
    const spectrum = new Float32Array(bins).fill(-35);
    for (let i = 10; i < 140; i++) {
      spectrum[i] = -26 + Math.sin(i / 6) * 4;
    }

    for (let i = 0; i < 8; i++) {
      const res = guard.evaluate({
        spectrumDb: spectrum,
        sampleRate,
        fftSize,
        micPeakDb: -10,
        monitoringEnabled: true,
      });
      expect(res.action).toBe('none');
      expect(res.shouldAutoMute).toBe(false);
    }
  });
});
