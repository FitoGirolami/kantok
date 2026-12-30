/**
 * KANTOK Vocal Match — Cadena real de procesamiento acústico Web Audio API:
 *
 * Input ─► HighPass ─► EQ 4 bandas (Warmth / LowMid / Presence / Air)
 *       ─► De-Esser dinámico (6.8 kHz reactivo a sibilancia 5.5-9 kHz)
 *       ─► Compresor vocal (DynamicsCompressorNode)
 *       ─► Saturación armónica moderada (WaveShaperNode tanh 2x oversample, mezcla paralela)
 *       ─► Bus de efectos paralelos:
 *            • Reverberación de sala/plate (ConvolverNode con IR procedural CC0)
 *            • Delay corto de estudio (DelayNode + filtro pasa-bajos + feedback suave)
 *       ─► Limitador de salida (-3 dBFS) ─► Output
 */

import { createDefaultRockVocalMatchProfile } from '../dsp/vocalMatchAnalyzer';
import type { KantokVoiceFxConfig, VocalMatchProfile } from '../types/kantokVoice';

function createSoftTubeCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const k = 1 + Math.max(0.01, drive) * 5.5;
  const norm = Math.tanh(k);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

function createZeroLatencySafetyCurve(): Float32Array<ArrayBuffer> {
  // Curva soft-knee brickwall a -0.8 dBFS (0.00 ms de lookahead, sin oversampling)
  const samples = 2048;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const ceiling = 0.912; // ~ -0.8 dBFS
  const kneeStart = 0.65;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    const ax = Math.abs(x);
    if (ax <= kneeStart) {
      curve[i] = x;
    } else {
      const excess = (ax - kneeStart) / (1 - kneeStart);
      const shaped = kneeStart + (ceiling - kneeStart) * Math.tanh(excess * 1.85);
      curve[i] = Math.sign(x) * Math.min(ceiling, shaped);
    }
  }
  return curve;
}
function createStudioReverbImpulse(
  ctx: AudioContext,
  decaySec = 1.4,
  preDelaySec = 0.018
): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(sr * 0.5, Math.floor(sr * (decaySec + preDelaySec)));
  const buffer = ctx.createBuffer(2, length, sr);
  const preSamples = Math.floor(preDelaySec * sr);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let seed = ch === 0 ? 0x2468ace1 : 0x13579bdf;
    let lpState = 0;
    for (let i = 0; i < length; i++) {
      if (i < preSamples) {
        data[i] = 0;
        continue;
      }
      const t = (i - preSamples) / (sr * decaySec);
      const env = Math.exp(-3.6 * t);
      seed = (1664525 * seed + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      // Amortiguación progresiva de agudos para cola natural cálida
      const lpAlpha = Math.max(0.12, 0.55 * (1 - t * 0.7));
      lpState = lpState + lpAlpha * (white - lpState);
      data[i] = lpState * env * 0.45;
    }
  }
  return buffer;
}

export class VocalMatchChain {
  private readonly ctx: AudioContext;
  public readonly input: GainNode;
  public readonly output: GainNode;

  // EQ Paramétrica 4 bandas + HighPass
  private readonly highPass: BiquadFilterNode;
  private readonly eqWarmth: BiquadFilterNode;
  private readonly eqLowMid: BiquadFilterNode;
  private readonly eqPresence: BiquadFilterNode;
  private readonly eqAir: BiquadFilterNode;

  // De-esser dinámico
  private readonly deEsserFilter: BiquadFilterNode;
  private readonly sibilanceAnalyser: AnalyserNode;
  private readonly sibilanceFreqBuf: Float32Array<ArrayBuffer>;

  // Compresión y saturación armónica paralela
  private readonly compressor: DynamicsCompressorNode;
  private readonly satDryGain: GainNode;
  private readonly satWetGain: GainNode;
  private readonly shaper: WaveShaperNode;
  private readonly postSatSum: GainNode;

  // Reverberación y Delay paralelos
  private readonly reverbSend: GainNode;
  private readonly convolver: ConvolverNode;
  private readonly reverbTone: BiquadFilterNode;

  private readonly delaySend: GainNode;
  private readonly delayNode: DelayNode;
  private readonly delayTone: BiquadFilterNode;
  private readonly delayFeedback: GainNode;

  // Doblador vocal paralelo (micro-retardo modulado 17.5 ms ± 3.2 ms, 0.00 ms sobre voz seca)
  private readonly doublerSend: GainNode;
  private readonly doublerDelay: DelayNode;
  private readonly doublerLfo: OscillatorNode;
  private readonly doublerLfoDepth: GainNode;

  // Saturación armónica cero-latencia para rama Live / Smart Voice
  private readonly liveSatDry: GainNode;
  private readonly liveSatWet: GainNode;
  private readonly liveSatShaper: WaveShaperNode;
  private readonly livePreSum: GainNode;

  // Limitador de salida de la cadena vocal (estándar con lookahead + rama Live 0 ms)
  private readonly outLimiter: DynamicsCompressorNode;
  private readonly stdOutGain: GainNode;
  private readonly liveLevelDrive: GainNode;
  private readonly liveSoftLimiter: WaveShaperNode;
  private readonly liveOutGain: GainNode;

  private profile: VocalMatchProfile = createDefaultRockVocalMatchProfile();
  private fxConfig: KantokVoiceFxConfig = {
    vocalMatchEnabled: true,
    vocalMatchIntensity: 65,
    reverbAmount: 24,
    compressionAmount: 55,
    abMode: 'processed',
    liveMode: false,
  };

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();

    this.highPass = ctx.createBiquadFilter();
    this.highPass.type = 'highpass';
    this.highPass.frequency.value = 85;
    this.highPass.Q.value = 0.707;

    this.eqWarmth = ctx.createBiquadFilter();
    this.eqWarmth.type = 'peaking';
    this.eqWarmth.frequency.value = 240;
    this.eqWarmth.Q.value = 1.1;

    this.eqLowMid = ctx.createBiquadFilter();
    this.eqLowMid.type = 'peaking';
    this.eqLowMid.frequency.value = 550;
    this.eqLowMid.Q.value = 1.2;

    this.eqPresence = ctx.createBiquadFilter();
    this.eqPresence.type = 'peaking';
    this.eqPresence.frequency.value = 3200;
    this.eqPresence.Q.value = 1.0;

    this.eqAir = ctx.createBiquadFilter();
    this.eqAir.type = 'highshelf';
    this.eqAir.frequency.value = 10000;

    // De-esser en 6.8 kHz
    this.deEsserFilter = ctx.createBiquadFilter();
    this.deEsserFilter.type = 'peaking';
    this.deEsserFilter.frequency.value = 6800;
    this.deEsserFilter.Q.value = 2.4;
    this.deEsserFilter.gain.value = 0;

    this.sibilanceAnalyser = ctx.createAnalyser();
    this.sibilanceAnalyser.fftSize = 1024;
    this.sibilanceAnalyser.smoothingTimeConstant = 0.35;
    this.sibilanceFreqBuf = new Float32Array(
      new ArrayBuffer(this.sibilanceAnalyser.frequencyBinCount * 4)
    );

    // Compresor vocal
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.knee.value = 10;
    this.compressor.attack.value = 0.008;
    this.compressor.release.value = 0.14;

    // Saturación armónica moderada en paralelo
    this.satDryGain = ctx.createGain();
    this.satWetGain = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = '2x';
    this.shaper.curve = createSoftTubeCurve(0.16);
    this.postSatSum = ctx.createGain();

    // Reverberación (ConvolverNode)
    this.reverbSend = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = createStudioReverbImpulse(ctx, 1.35, 0.018);
    this.reverbTone = ctx.createBiquadFilter();
    this.reverbTone.type = 'lowpass';
    this.reverbTone.frequency.value = 6200;

    // Delay corto de estudio
    this.delaySend = ctx.createGain();
    this.delayNode = ctx.createDelay(0.5);
    this.delayNode.delayTime.value = 0.118;
    this.delayTone = ctx.createBiquadFilter();
    this.delayTone.type = 'lowpass';
    this.delayTone.frequency.value = 2800;
    this.delayFeedback = ctx.createGain();
    this.delayFeedback.gain.value = 0.15;

    // Doblador vocal paralelo de estudio (0.00 ms sobre voz seca)
    this.doublerSend = ctx.createGain();
    this.doublerSend.gain.value = 0;
    this.doublerDelay = ctx.createDelay(0.1);
    this.doublerDelay.delayTime.value = 0.0175;
    this.doublerLfo = ctx.createOscillator();
    this.doublerLfo.type = 'sine';
    this.doublerLfo.frequency.value = 0.85;
    this.doublerLfoDepth = ctx.createGain();
    this.doublerLfoDepth.gain.value = 0.0032;
    this.doublerLfo.connect(this.doublerLfoDepth);
    this.doublerLfoDepth.connect(this.doublerDelay.delayTime);
    this.doublerLfo.start();

    // Saturación armónica cero-latencia para rama Live / Smart Voice
    this.liveSatDry = ctx.createGain();
    this.liveSatDry.gain.value = 1;
    this.liveSatWet = ctx.createGain();
    this.liveSatWet.gain.value = 0;
    this.liveSatShaper = ctx.createWaveShaper();
    this.liveSatShaper.oversample = 'none';
    this.liveSatShaper.curve = createSoftTubeCurve(0.24);
    this.livePreSum = ctx.createGain();
    this.livePreSum.gain.value = 1;

    // Limitador de salida estándar (6 ms lookahead en Blink) + rama Live de 0.00 ms
    this.outLimiter = ctx.createDynamicsCompressor();
    this.outLimiter.threshold.value = -3;
    this.outLimiter.knee.value = 4;
    this.outLimiter.ratio.value = 12;
    this.outLimiter.attack.value = 0.002;
    this.outLimiter.release.value = 0.07;

    this.stdOutGain = ctx.createGain();
    this.stdOutGain.gain.value = 1;

    this.liveLevelDrive = ctx.createGain();
    this.liveLevelDrive.gain.value = 1.0;

    this.liveSoftLimiter = ctx.createWaveShaper();
    this.liveSoftLimiter.oversample = 'none'; // 0.00 ms de latencia
    this.liveSoftLimiter.curve = createZeroLatencySafetyCurve();

    this.liveOutGain = ctx.createGain();
    this.liveOutGain.gain.value = 0;

    // Conexiones de la cadena principal
    this.input.connect(this.highPass);
    this.highPass.connect(this.eqWarmth);
    this.eqWarmth.connect(this.eqLowMid);
    this.eqLowMid.connect(this.eqPresence);
    this.eqPresence.connect(this.eqAir);
    this.eqAir.connect(this.sibilanceAnalyser);
    this.eqAir.connect(this.deEsserFilter);

    // Rama A (Estudio estándar): compresor + saturación 2x + reverb/delay + limitador
    this.deEsserFilter.connect(this.compressor);

    // Rama paralela de saturación
    this.compressor.connect(this.satDryGain);
    this.compressor.connect(this.shaper);
    this.shaper.connect(this.satWetGain);
    this.satDryGain.connect(this.postSatSum);
    this.satWetGain.connect(this.postSatSum);

    // Envío directo + Reverb + Delay -> Limitador -> Salida estándar
    this.postSatSum.connect(this.outLimiter);

    this.postSatSum.connect(this.reverbSend);
    this.reverbSend.connect(this.convolver);
    this.convolver.connect(this.reverbTone);
    this.reverbTone.connect(this.outLimiter);

    this.postSatSum.connect(this.delaySend);
    this.delaySend.connect(this.delayNode);
    this.delayNode.connect(this.delayTone);
    this.delayTone.connect(this.outLimiter);
    this.delayTone.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayNode);

    this.outLimiter.connect(this.stdOutGain);
    this.stdOutGain.connect(this.output);

    // Rama B (Modo Live / Smart Voice ultrabaja latencia):
    // Dry 0.00 ms: HPF + EQ 4 bandas + De-Esser -> Saturación armónica 0 ms + Doblador paralelo + Reverb paralela -> Soft-Limiter 0 ms
    this.deEsserFilter.connect(this.liveSatDry);
    this.deEsserFilter.connect(this.liveSatShaper);
    this.liveSatShaper.connect(this.liveSatWet);
    this.liveSatDry.connect(this.livePreSum);
    this.liveSatWet.connect(this.livePreSum);

    this.deEsserFilter.connect(this.doublerSend);
    this.doublerSend.connect(this.doublerDelay);
    this.doublerDelay.connect(this.livePreSum);
    this.doublerDelay.connect(this.outLimiter);

    this.livePreSum.connect(this.liveLevelDrive);
    this.liveLevelDrive.connect(this.liveSoftLimiter);
    this.reverbTone.connect(this.liveSoftLimiter);
    this.liveSoftLimiter.connect(this.liveOutGain);
    this.liveOutGain.connect(this.output);

    this.applyParameters();
  }

  public setProfile(profile: VocalMatchProfile): void {
    this.profile = profile;
    // Regenerar IR si cambia de forma apreciable el decaimiento estimado
    this.convolver.buffer = createStudioReverbImpulse(
      this.ctx,
      profile.dspTargets.reverbDecaySec,
      0.018
    );
    this.shaper.curve = createSoftTubeCurve(profile.dspTargets.saturationDrive);
    this.applyParameters();
  }

  public setFxConfig(config: KantokVoiceFxConfig): void {
    this.fxConfig = { ...config };
    this.applyParameters();
  }

  private applyParameters(): void {
    const now = this.ctx.currentTime;
    const t = this.profile.dspTargets;
    const matchAmt = this.fxConfig.vocalMatchEnabled
      ? Math.max(0, Math.min(1, this.fxConfig.vocalMatchIntensity / 100))
      : 0;

    // 1. EQ paramétrica escalada por vocalMatchIntensity + controles de Profundidad y Brillo del Voice Designer
    const depthDb = (Math.max(-100, Math.min(100, this.fxConfig.depth ?? 0)) / 100) * 5.5;
    const brightDb = (Math.max(-100, Math.min(100, this.fxConfig.brightness ?? 0)) / 100) * 5.0;

    this.highPass.frequency.setTargetAtTime(matchAmt > 0 ? t.highPassHz : 75, now, 0.02);
    this.eqWarmth.gain.setTargetAtTime(
      Math.max(-7.5, Math.min(8.0, t.warmthGainDb * matchAmt + depthDb)),
      now,
      0.025
    );
    this.eqLowMid.gain.setTargetAtTime(
      Math.max(-5.5, Math.min(5.5, t.lowMidGainDb * matchAmt + depthDb * 0.25)),
      now,
      0.025
    );
    this.eqPresence.gain.setTargetAtTime(
      Math.max(-6.5, Math.min(7.5, t.presenceGainDb * matchAmt + brightDb * 0.85)),
      now,
      0.025
    );
    this.eqAir.gain.setTargetAtTime(
      Math.max(-6.5, Math.min(7.5, t.airGainDb * matchAmt + brightDb * 0.9)),
      now,
      0.025
    );

    // 2. Compresión (control directo de usuario + contribución del perfil Vocal Match)
    const compCtrl = Math.max(0, Math.min(1, this.fxConfig.compressionAmount / 100));
    const effComp = Math.max(compCtrl, matchAmt * 0.65);
    const compThresh = -6 - effComp * 22; // -6 dB (0%) hasta -28 dB (100%)
    const compRatio = 1.2 + effComp * (t.compressorRatio - 1.2 + 1.5);
    this.compressor.threshold.setTargetAtTime(compThresh, now, 0.025);
    this.compressor.ratio.setTargetAtTime(Math.min(10, compRatio), now, 0.025);

    // 3. Saturación armónica moderada (Vocal Match + slider Voice Designer, en Studio y Live/Smart Voice)
    const satCtrl = Math.max(0, Math.min(1, (this.fxConfig.saturationAmount ?? 0) / 100));
    const satMix = Math.min(0.42, matchAmt * t.saturationDrive * 0.7 + satCtrl * 0.36);
    this.satDryGain.gain.setTargetAtTime(1 - satMix * 0.45, now, 0.025);
    this.satWetGain.gain.setTargetAtTime(satMix, now, 0.025);
    this.liveSatDry.gain.setTargetAtTime(1 - satMix * 0.45, now, 0.025);
    this.liveSatWet.gain.setTargetAtTime(satMix, now, 0.025);

    // 3b. Doblador vocal paralelo (0..100%)
    const dblCtrl = Math.max(0, Math.min(1, (this.fxConfig.doublerAmount ?? 0) / 100));
    this.doublerSend.gain.setTargetAtTime(dblCtrl * 0.36, now, 0.025);

    // 4. Reverberación (slider usuario 0..100% modulado por perfil; en Live/Smart Voice acotada apta para altavoces)
    const isLive = Boolean(this.fxConfig.liveMode);
    const revCtrl = Math.max(0, Math.min(1, this.fxConfig.reverbAmount / 100));
    const revGain = isLive
      ? revCtrl * (0.2 + t.reverbWet * 0.48)
      : revCtrl * (0.28 + t.reverbWet * 0.65);
    this.reverbSend.gain.setTargetAtTime(revGain, now, 0.03);

    // 5. Delay corto sutil (activado en estudio con Vocal Match + reverb)
    this.delayNode.delayTime.setTargetAtTime(t.delayTimeMs / 1000, now, 0.04);
    const delayGain = isLive ? 0 : matchAmt * t.delayWet * (0.4 + revCtrl * 0.6);
    this.delaySend.gain.setTargetAtTime(delayGain, now, 0.03);

    // Nivelación dinámica cero-latencia para modo Live / Smart Voice (empuja suavemente al soft-knee)
    const liveDrive = 1.0 + compCtrl * 0.32;
    this.liveLevelDrive.gain.setTargetAtTime(liveDrive, now, 0.02);

    this.stdOutGain.gain.setTargetAtTime(isLive ? 0 : 1, now, 0.01);
    this.liveOutGain.gain.setTargetAtTime(isLive ? 1 : 0, now, 0.01);
  }

  /**
   * Actualización reactiva del De-Esser (~60 Hz desde el bucle de medidores).
   * Mide energía en 5.5-9 kHz y atenúa dinámicamente 6.8 kHz cuando supera el umbral.
   */
  public updateDynamicDeEsser(): void {
    const matchAmt = this.fxConfig.vocalMatchEnabled
      ? this.fxConfig.vocalMatchIntensity / 100
      : 0;
    if (matchAmt <= 0.02) {
      this.deEsserFilter.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
      return;
    }

    this.sibilanceAnalyser.getFloatFrequencyData(this.sibilanceFreqBuf);
    const binHz = this.ctx.sampleRate / this.sibilanceAnalyser.fftSize;
    const loBin = Math.floor(5500 / binHz);
    const hiBin = Math.min(this.sibilanceFreqBuf.length - 1, Math.ceil(9000 / binHz));

    let maxSibDb = -96;
    for (let i = loBin; i <= hiBin; i++) {
      if (this.sibilanceFreqBuf[i] > maxSibDb) maxSibDb = this.sibilanceFreqBuf[i];
    }

    const thresh = this.profile.dspTargets.deEsserThresholdDb;
    const excess = Math.max(0, maxSibDb - thresh);
    const cutDb = -Math.min(this.profile.dspTargets.deEsserMaxCutDb, excess * 0.45) * matchAmt;
    this.deEsserFilter.gain.setTargetAtTime(cutDb, this.ctx.currentTime, 0.015);
  }

  public dispose(): void {
    try {
      this.doublerLfo.stop();
      this.input.disconnect();
      this.output.disconnect();
      this.delayFeedback.disconnect();
    } catch {
      // ignorar
    }
  }
}
