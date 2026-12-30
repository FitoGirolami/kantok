/**
 * KANTOK Stereo Musical Transposer — AudioWorkletProcessor (cero asignaciones, tempo 1:1).
 *
 * Pitch-shifter estéreo de doble cabezal con ventana Hann complementaria (w_a + w_b ≡ 1.0)
 * que transpone pistas instrumentales y voz guía entre −12 y +12 semitonos manteniendo
 * exactamente el tempo, la duración y la sincronización de las letras.
 * Cuando semitones === 0 aplica bypass bit-exacto con 0.00 ms añadidos.
 */

const RING_SIZE = 8192;
const RING_MASK = RING_SIZE - 1;
const MIN_DELAY = 64.0;
const WIN_LEN = 3072.0;
const TAU = Math.PI * 2;

class KantokMusicTransposerWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufL = new Float32Array(RING_SIZE);
    this.bufR = new Float32Array(RING_SIZE);
    this.writePos = 0;
    this.phase = 0;
    this.semitones = 0;
    this.targetRatio = 1.0;
    this.smoothedRatio = 1.0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'transpose' && typeof msg.semitones === 'number') {
        const clamped = Math.max(-12, Math.min(12, Math.round(msg.semitones)));
        this.semitones = clamped;
        this.targetRatio = Math.pow(2, clamped / 12);
      } else if (msg.type === 'reset') {
        this.bufL.fill(0);
        this.bufR.fill(0);
        this.phase = 0;
        this.smoothedRatio = this.targetRatio;
      }
    };
  }

  readInterp(buf, wp, delay) {
    const dInt = Math.floor(delay);
    const frac = delay - dInt;
    const s0 = buf[(wp - dInt) & RING_MASK];
    const s1 = buf[(wp - dInt - 1) & RING_MASK];
    return s0 + (s1 - s0) * frac;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const inL = input && input.length > 0 ? input[0] : null;
    const inR = input && input.length > 1 ? input[1] : inL;

    if (!inL) {
      outL.fill(0);
      if (outR) outR.fill(0);
      return true;
    }

    const len = outL.length;
    for (let i = 0; i < len; i++) {
      const xL = inL[i];
      const xR = inR ? inR[i] : xL;
      const wp = this.writePos;
      this.bufL[wp & RING_MASK] = xL;
      this.bufR[wp & RING_MASK] = xR;

      this.smoothedRatio += (this.targetRatio - this.smoothedRatio) * 0.002;

      if (this.semitones === 0 && Math.abs(this.smoothedRatio - 1.0) < 1e-4) {
        outL[i] = xL;
        if (outR) outR[i] = xR;
        this.writePos = (wp + 1) & 0x7fffffff;
        continue;
      }

      const phaseA = this.phase;
      let phaseB = phaseA + 0.5;
      if (phaseB >= 1.0) phaseB -= 1.0;

      const wA = 0.5 * (1.0 - Math.cos(TAU * phaseA));
      const wB = 1.0 - wA;

      const delayA = MIN_DELAY + phaseA * WIN_LEN;
      const delayB = MIN_DELAY + phaseB * WIN_LEN;

      outL[i] =
        this.readInterp(this.bufL, wp, delayA) * wA +
        this.readInterp(this.bufL, wp, delayB) * wB;
      if (outR) {
        outR[i] =
          this.readInterp(this.bufR, wp, delayA) * wA +
          this.readInterp(this.bufR, wp, delayB) * wB;
      }

      const delta = 1.0 - this.smoothedRatio;
      let nextPhase = this.phase + delta / WIN_LEN;
      nextPhase -= Math.floor(nextPhase);
      this.phase = nextPhase;
      this.writePos = (wp + 1) & 0x7fffffff;
    }

    return true;
  }
}

registerProcessor('kantok-music-transposer', KantokMusicTransposerWorklet);
