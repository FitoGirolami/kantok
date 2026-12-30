/**
 * KANTOK Stereo Musical Transposer — Implementación DSP Pura (espejo exacto del AudioWorklet
 * y del motor nativo Rust `transpose.rs`) para pruebas reproducibles en Vitest.
 */

const RING_SIZE = 8192;
const RING_MASK = RING_SIZE - 1;
const MIN_DELAY = 64.0;
const WIN_LEN = 3072.0;
const TAU = Math.PI * 2;

export class StereoMusicTransposer {
  private readonly bufL = new Float32Array(RING_SIZE);
  private readonly bufR = new Float32Array(RING_SIZE);
  private writePos = 0;
  private phase = 0;
  private semitones = 0;
  private targetRatio = 1.0;
  private smoothedRatio = 1.0;

  public setSemitones(semitones: number): void {
    const clamped = Math.max(-12, Math.min(12, Math.round(semitones)));
    this.semitones = clamped;
    this.targetRatio = Math.pow(2, clamped / 12);
  }

  public getSemitones(): number {
    return this.semitones;
  }

  public reset(): void {
    this.bufL.fill(0);
    this.bufR.fill(0);
    this.phase = 0;
    this.smoothedRatio = this.targetRatio;
  }

  private readInterp(buf: Float32Array, wp: number, delay: number): number {
    const dInt = Math.floor(delay);
    const frac = delay - dInt;
    const s0 = buf[(wp - dInt) & RING_MASK];
    const s1 = buf[(wp - dInt - 1) & RING_MASK];
    return s0 + (s1 - s0) * frac;
  }

  public processBlock(
    inL: Float32Array,
    inR: Float32Array,
    outL: Float32Array,
    outR: Float32Array
  ): void {
    const len = Math.min(inL.length, inR.length, outL.length, outR.length);
    for (let i = 0; i < len; i++) {
      const xL = inL[i];
      const xR = inR[i];
      const wp = this.writePos;
      this.bufL[wp & RING_MASK] = xL;
      this.bufR[wp & RING_MASK] = xR;

      this.smoothedRatio += (this.targetRatio - this.smoothedRatio) * 0.002;

      if (this.semitones === 0 && Math.abs(this.smoothedRatio - 1.0) < 1e-4) {
        outL[i] = xL;
        outR[i] = xR;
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
      outR[i] =
        this.readInterp(this.bufR, wp, delayA) * wA +
        this.readInterp(this.bufR, wp, delayB) * wB;

      const delta = 1.0 - this.smoothedRatio;
      let nextPhase = this.phase + delta / WIN_LEN;
      nextPhase -= Math.floor(nextPhase);
      this.phase = nextPhase;
      this.writePos = (wp + 1) & 0x7fffffff;
    }
  }
}
