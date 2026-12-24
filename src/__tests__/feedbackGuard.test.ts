import { describe, expect, it } from 'vitest';
import { FeedbackGuard } from '../dsp/feedbackGuard';

describe('FeedbackGuard (Protección anti-acople y saturación)', () => {
  const sampleRate = 48000;
  const fftSize = 2048;
  const bins = fftSize / 2;

  it('no dispara alarma cuando la monitorización está apagada', () => {
    const guard = new FeedbackGuard({ triggerFrames: 4 });
    const spectrum = new Float32Array(bins).fill(-75);
    spectrum[80] = -5; // Pico agudo fuerte

    for (let i = 0; i < 10; i++) {
      const res = guard.evaluate({
        spectrumDb: spectrum,
        sampleRate,
        fftSize,
        micPeakDb: -1,
        monitoringEnabled: false,
      });
      expect(res.shouldAutoMute).toBe(false);
    }
  });

  it('detecta howling sostenido de banda estrecha y ordena auto-mute', () => {
    const guard = new FeedbackGuard({ triggerFrames: 4 });
    const spectrum = new Float32Array(bins).fill(-72);
    // Simular acople estrecho en ~1875 Hz (bin 80)
    spectrum[80] = -8;
    spectrum[79] = -18;
    spectrum[81] = -18;

    let muted = false;
    let detectedFreq: number | null = null;

    for (let i = 0; i < 5; i++) {
      const res = guard.evaluate({
        spectrumDb: spectrum,
        sampleRate,
        fftSize,
        micPeakDb: -6,
        monitoringEnabled: true,
      });
      if (res.shouldAutoMute) {
        muted = true;
        detectedFreq = res.peakFrequencyHz;
      }
    }

    expect(muted).toBe(true);
    expect(detectedFreq).not.toBeNull();
    expect(detectedFreq!).toBeCloseTo((80 * sampleRate) / fftSize, 0);
  });

  it('no dispara falsos positivos con espectro vocal ancho moderado', () => {
    const guard = new FeedbackGuard({ triggerFrames: 4 });
    const spectrum = new Float32Array(bins).fill(-35);
    // Energía repartida suavemente (sin pico estrecho >= 20 dB sobre vecindario)
    for (let i = 10; i < 120; i++) {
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
      expect(res.shouldAutoMute).toBe(false);
    }
  });
});
