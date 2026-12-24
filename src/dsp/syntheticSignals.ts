import type { SyntheticPresetId } from '../types/catalog';
import { midiToFrequency } from './musicTheory';

/**
 * Genera una pista instrumental de rock 100% sintética y original (CC0)
 * usando OfflineAudioContext para pruebas reproducibles sin derechos de autor.
 */
export async function renderSyntheticBackingTrack(
  preset: SyntheticPresetId,
  sampleRate = 48000
): Promise<{ buffer: AudioBuffer; title: string; subtitle: string }> {
  const configs: Record<
    SyntheticPresetId,
    {
      title: string;
      subtitle: string;
      bpm: number;
      chords: number[][]; // Acordes en notas MIDI [bajo, tónica, quinta, octava/tercera]
      bars: number;
    }
  > = {
    'rock-em-116': {
      title: 'Ensayo Rioplatense — Em (116 BPM)',
      subtitle: 'Base sintética procedural original · Em – C – G – D',
      bpm: 116,
      chords: [
        [40, 52, 59, 64], // Em
        [36, 48, 55, 60], // C
        [43, 55, 62, 67], // G
        [38, 50, 57, 62], // D
      ],
      bars: 16,
    },
    'postpunk-am-128': {
      title: 'Pulso Austral — Am (128 BPM)',
      subtitle: 'Base sintética procedural original · Am – F – C – G',
      bpm: 128,
      chords: [
        [45, 57, 64, 69], // Am
        [41, 53, 60, 65], // F
        [36, 48, 55, 60], // C
        [43, 55, 62, 67], // G
      ],
      bars: 16,
    },
    'ballad-g-92': {
      title: 'Acústico de Estudio — G (92 BPM)',
      subtitle: 'Base sintética procedural original · G – Em – C – D',
      bpm: 92,
      chords: [
        [43, 55, 59, 62], // G
        [40, 52, 55, 59], // Em
        [36, 48, 52, 55], // C
        [38, 50, 54, 57], // D
      ],
      bars: 12,
    },
  };

  const cfg = configs[preset];
  const beatSec = 60 / cfg.bpm;
  const barSec = beatSec * 4;
  const durationSec = cfg.bars * barSec;
  const lengthFrames = Math.ceil(durationSec * sampleRate);

  const offline = new OfflineAudioContext(2, lengthFrames, sampleRate);

  // Bus de compresión master para sonido cohesivo de sala de ensayo
  const masterComp = offline.createDynamicsCompressor();
  masterComp.threshold.value = -10;
  masterComp.knee.value = 8;
  masterComp.ratio.value = 3.5;
  masterComp.attack.value = 0.005;
  masterComp.release.value = 0.12;

  const masterGain = offline.createGain();
  masterGain.gain.value = 0.72;
  masterComp.connect(masterGain);
  masterGain.connect(offline.destination);

  // Ruido blanco reutilizable para caja y hi-hat
  const noiseBuffer = offline.createBuffer(1, sampleRate, sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  let seed = 0x12345678;
  for (let i = 0; i < noiseData.length; i++) {
    seed = (1664525 * seed + 1013904223) >>> 0;
    noiseData[i] = (seed / 0xffffffff) * 2 - 1;
  }

  for (let bar = 0; bar < cfg.bars; bar++) {
    const barStart = bar * barSec;
    const chord = cfg.chords[bar % cfg.chords.length];
    const bassFreq = midiToFrequency(chord[0]);

    // 1. Bajo en corcheas (estilo rock latino / post-punk)
    for (let eighth = 0; eighth < 8; eighth++) {
      const t = barStart + eighth * (beatSec / 2);
      const osc = offline.createOscillator();
      const filter = offline.createBiquadFilter();
      const gain = offline.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(bassFreq, t);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(420, t);
      filter.frequency.exponentialRampToValueAtTime(160, t + beatSec * 0.45);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(eighth % 2 === 0 ? 0.28 : 0.2, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, t + beatSec * 0.46);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(masterComp);
      osc.start(t);
      osc.stop(t + beatSec * 0.48);
    }

    // 2. Guitarra rítmica / pad eléctrico con leve panning estéreo
    const chordVoices = chord.slice(1);
    const strumOffsets = preset === 'ballad-g-92' ? [0, 2] : [0, 1.5, 2.5];
    for (const beatPos of strumOffsets) {
      const strumStart = barStart + beatPos * beatSec;
      chordVoices.forEach((midi, idx) => {
        const t = strumStart + idx * 0.012;
        const osc = offline.createOscillator();
        const filter = offline.createBiquadFilter();
        const panner = offline.createStereoPanner();
        const gain = offline.createGain();

        osc.type = preset === 'ballad-g-92' ? 'triangle' : 'sawtooth';
        osc.frequency.setValueAtTime(midiToFrequency(midi), t);
        osc.detune.setValueAtTime((idx - 1) * 4, t);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(preset === 'ballad-g-92' ? 1900 : 1450, t);
        filter.Q.value = 0.8;

        panner.pan.value = idx === 0 ? -0.35 : idx === 1 ? 0.35 : 0;

        const dur = preset === 'ballad-g-92' ? beatSec * 1.9 : beatSec * 0.85;
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.085, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(panner);
        panner.connect(masterComp);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      });
    }

    // 3. Batería sintetizada (Bombo, Caja, Hi-Hat)
    for (let beat = 0; beat < 4; beat++) {
      const t = barStart + beat * beatSec;

      // Bombo en tiempos 1 y 3 (+ síncopa en 3.5 para rock)
      if (beat === 0 || beat === 2) {
        scheduleKick(offline, masterComp, t);
      }
      if (beat === 2 && preset !== 'ballad-g-92') {
        scheduleKick(offline, masterComp, t + beatSec * 0.5);
      }

      // Caja en tiempos 2 y 4
      if (beat === 1 || beat === 3) {
        scheduleSnare(offline, masterComp, noiseBuffer, t);
      }

      // Hi-hat en corcheas
      scheduleHiHat(offline, masterComp, noiseBuffer, t, 0.07);
      scheduleHiHat(offline, masterComp, noiseBuffer, t + beatSec * 0.5, 0.045);
    }
  }

  const buffer = await offline.startRendering();
  return { buffer, title: cfg.title, subtitle: cfg.subtitle };
}

function scheduleKick(ctx: OfflineAudioContext, dest: AudioNode, time: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(145, time);
  osc.frequency.exponentialRampToValueAtTime(48, time + 0.09);

  gain.gain.setValueAtTime(0.55, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);

  osc.connect(gain);
  gain.connect(dest);
  osc.start(time);
  osc.stop(time + 0.2);
}

function scheduleSnare(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  noiseBuffer: AudioBuffer,
  time: number
): void {
  // Componente de ruido (bordona)
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1800;
  bp.Q.value = 0.8;
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.24, time);
  nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
  noise.connect(bp);
  bp.connect(nGain);
  nGain.connect(dest);
  noise.start(time);
  noise.stop(time + 0.17);

  // Cuerpo tonal
  const body = ctx.createOscillator();
  body.type = 'triangle';
  body.frequency.setValueAtTime(210, time);
  body.frequency.exponentialRampToValueAtTime(125, time + 0.08);
  const bGain = ctx.createGain();
  bGain.gain.setValueAtTime(0.22, time);
  bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
  body.connect(bGain);
  bGain.connect(dest);
  body.start(time);
  body.stop(time + 0.12);
}

function scheduleHiHat(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  noiseBuffer: AudioBuffer,
  time: number,
  amp: number
): void {
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 7500;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(amp, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.045);
  noise.connect(hp);
  hp.connect(gain);
  gain.connect(dest);
  noise.start(time);
  noise.stop(time + 0.05);
}

/**
 * Genera una señal de prueba determinista (Float32Array) para tests unitarios DSP.
 */
export function generateSyntheticSine(
  frequency: number,
  sampleRate: number,
  length: number,
  amplitude = 0.6
): Float32Array {
  const out = new Float32Array(length);
  const phaseStep = (2 * Math.PI * frequency) / sampleRate;
  for (let i = 0; i < length; i++) {
    out[i] = amplitude * Math.sin(phaseStep * i);
  }
  return out;
}

/**
 * Genera una señal rica en armónicos (similar a una vocal cantada) para validar
 * resistencia a errores de octava en YIN y MPM.
 */
export function generateSyntheticVocalWave(
  frequency: number,
  sampleRate: number,
  length: number,
  amplitude = 0.5
): Float32Array {
  const out = new Float32Array(length);
  const harmonics = [
    { mult: 1, weight: 1.0 },
    { mult: 2, weight: 0.72 },
    { mult: 3, weight: 0.48 },
    { mult: 4, weight: 0.26 },
    { mult: 5, weight: 0.14 },
  ];
  let maxAbs = 0;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let sum = 0;
    for (const h of harmonics) {
      if (frequency * h.mult < sampleRate * 0.45) {
        sum += h.weight * Math.sin(2 * Math.PI * frequency * h.mult * t);
      }
    }
    out[i] = sum;
    if (Math.abs(sum) > maxAbs) maxAbs = Math.abs(sum);
  }
  if (maxAbs > 0) {
    const scale = amplitude / maxAbs;
    for (let i = 0; i < length; i++) out[i] *= scale;
  }
  return out;
}
