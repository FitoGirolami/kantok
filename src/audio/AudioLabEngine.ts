import { FeedbackGuard } from '../dsp/feedbackGuard';
import { linearToDb, midiToFrequency } from '../dsp/musicTheory';
import { renderSyntheticBackingTrack } from '../dsp/syntheticSignals';
import {
  analyzeVocalAudioBuffer,
  createDefaultRockVocalMatchProfile,
} from '../dsp/vocalMatchAnalyzer';
import type {
  CalibrationConfig,
  InputSourceMode,
  LatencyMetrics,
  MeterLevels,
  PitchAlgorithm,
  PitchDetectionFrame,
  SafetyStatus,
  TrackState,
} from '../types/audio';
import type { SyntheticPresetId } from '../types/catalog';
import type {
  KantokPitchConfig,
  KantokPitchTelemetry,
  KantokVoiceFxConfig,
  VocalMatchProfile,
} from '../types/kantokVoice';
import type { RockvoxStemMode } from '../types/rockvox';
import {
  runAcousticLatencyMeasurement,
  type LatencyMeasurementResult,
} from './latencyCalibrator';
import { VocalMatchChain } from './VocalMatchChain';

export interface EngineCallbacks {
  onPitchFrame: (frame: PitchDetectionFrame) => void;
  onMeters: (meters: MeterLevels) => void;
  onSafetyChange: (safety: SafetyStatus) => void;
  onTrackStateChange: (track: TrackState) => void;
  onLatencyChange: (latency: LatencyMetrics) => void;
  onKantokTelemetry?: (telemetry: KantokPitchTelemetry) => void;
  onVocalMatchProfile?: (profile: VocalMatchProfile) => void;
  onError: (message: string) => void;
}

const WINDOW_SIZE = 2048;
const HOP_SIZE = 512;
const RENDER_QUANTUM = 128;

/**
 * Motor de Audio Principal — ROCK & VOZ (Fase I)
 *
 * Topología del grafo Web Audio:
 *
 * [Micrófono getUserMedia] ─► [HighPass 80 Hz] ─► [MicGain] ─► [MicAnalyser (VU + FFT Feedback)]
 *                                                      │
 *                          ┌───────────────────────────┴─────────────────────────┐
 *                          ▼ (Rama de análisis paralela, sin añadir latencia)    ▼ (Rama de monitorización)
 *              [AudioWorklet PitchDetector]                            [VocalLimiter Compressor]
 *                     (YIN / MPM)                                                │
 *                                                                         [MonitorGain (0 por defecto)]
 *                                                                                │
 * [Pista AudioBufferSource] ─► [TrackGain] ─► [TrackAnalyser] ───────► [MasterBus + MasterLimiter] ─► [MasterAnalyser] ─► Destination
 *
 * [Generador de Calibración Sintética] ─► [CalibGain] ─► (Conmutable al PitchDetector y opcionalmente a Monitor)
 */
export class AudioLabEngine {
  private ctx: AudioContext | null = null;
  private workletLoaded = false;

  // Nodos de entrada de micrófono + supresor adaptativo de acoples (3 filtros notch Q=14 + atenuación progresiva)
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micHighPass: BiquadFilterNode | null = null;
  private micGain: GainNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private feedbackNotches: BiquadFilterNode[] = [];
  private feedbackNotchFreqs: number[] = [0, 0, 0];
  private feedbackNotchExpiresMs: number[] = [0, 0, 0];
  private feedbackDuckGain: GainNode | null = null;
  private emergencyRecoveryUntilMs = 0;

  // Rama vocal de monitorización con limitador (estándar + bypass sin lookahead en Modo Live)
  private vocalLimiter: DynamicsCompressorNode | null = null;
  private vocalStdLimiterGain: GainNode | null = null;
  private vocalLiveBypassGain: GainNode | null = null;
  private vocalOutSum: GainNode | null = null;
  private monitorGain: GainNode | null = null;

  // Derivación dual independiente para KANTOK Remote Monitor (WebRTC LAN experimental)
  private remoteVoiceDest: MediaStreamAudioDestinationNode | null = null;
  private remoteMusicDest: MediaStreamAudioDestinationNode | null = null;
  private nextNativeTapTime = 0;

  // Nodo AudioWorklet de pitch (rama de análisis), KANTOK Vocal Engine y Transpositor Musical estéreo
  private pitchWorklet: AudioWorkletNode | null = null;
  private workletSilentSink: GainNode | null = null;
  private kantokPitchWorklet: AudioWorkletNode | null = null;
  private musicTransposerWorklet: AudioWorkletNode | null = null;
  private songTransposeSemitones = 0;
  private vocalMatchChain: VocalMatchChain | null = null;
  private dryAbGain: GainNode | null = null;
  private processedAbGain: GainNode | null = null;
  private vocalChainInput: GainNode | null = null;

  private kantokPitchConfig: KantokPitchConfig = {
    enabled: true,
    mode: 'melody',
    key: 'E',
    scale: 'minor',
    intensity: 78,
    retuneSpeedMs: 32,
    naturalness: 44,
    octaveAdapt: true,
    formantPreserve: true,
    noiseGateDb: -48,
    latencyCompensationMs: 14,
    liveMode: true,
  };

  private kantokFxConfig: KantokVoiceFxConfig = {
    vocalMatchEnabled: true,
    vocalMatchIntensity: 80,
    reverbAmount: 24,
    compressionAmount: 55,
    abMode: 'processed',
    liveMode: true,
  };

  private vocalMatchProfile: VocalMatchProfile = createDefaultRockVocalMatchProfile();

  // Nodos de pista instrumental y pista guía vocal opcional (ROCKVOX Fase I-B)
  private trackBuffer: AudioBuffer | null = null;
  private trackSource: AudioBufferSourceNode | null = null;
  private trackGain: GainNode | null = null;
  private trackAnalyser: AnalyserNode | null = null;
  private trackStartCtxTime = 0;
  private trackOffsetSec = 0;

  private guideVocalBuffer: AudioBuffer | null = null;
  private guideVocalSource: AudioBufferSourceNode | null = null;
  private guideVocalGain: GainNode | null = null;
  private guideVocalEnabled = false;
  private guideVocalVolume = 0.65;
  private rockvoxInstBuffer: AudioBuffer | null = null;
  private extraStemFiles: Partial<Record<'drums' | 'bass' | 'other', File>> = {};
  private extraStemBuffers: Partial<Record<'drums' | 'bass' | 'other', AudioBuffer>> = {};
  private activeStemMode: RockvoxStemMode = 'karaoke_mix';
  private disposed = false;

  // Bus master con limitador protector
  private masterLimiter: DynamicsCompressorNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;

  // Generador de calibración sintética
  private calibOsc: OscillatorNode | null = null;
  private calibGain: GainNode | null = null;
  private calibMonitorGain: GainNode | null = null;
  private calibFormantFilters: BiquadFilterNode[] = [];
  private calibConfig: CalibrationConfig = {
    enabled: false,
    waveform: 'vocal_formant',
    midiNote: 69, // A4 = 440 Hz
    detuneCents: 0,
    gain: 0.35,
    audibleMonitor: false,
  };

  // Estado interno
  private inputMode: InputSourceMode = 'mic';
  private algorithm: PitchAlgorithm = 'yin';
  private micVolume = 0.85;
  private trackVolume = 0.7;

  private safety: SafetyStatus = {
    monitoringEnabled: false,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    clippingMic: false,
    clippingMaster: false,
    feedbackRiskDetected: false,
    feedbackFrequencyHz: null,
    feedbackAutoMuteCount: 0,
    limiterReductionDb: 0,
    noiseGateDb: -48,
    highPassHz: 80,
  };

  private trackState: TrackState = {
    loaded: false,
    title: 'Sin pista cargada',
    subtitle: 'Carga un archivo local (WAV/MP3/OGG/FLAC) o genera una base sintética',
    sourceType: 'none',
    isPlaying: false,
    currentTimeSec: 0,
    durationSec: 0,
    sampleRate: null,
    channels: null,
  };

  private measuredRoundTripMs: number | null = null;
  private measuredPeakRatio: number | null = null;
  private measuredAtIso: string | null = null;

  private readonly feedbackGuard = new FeedbackGuard();
  private readonly callbacks: EngineCallbacks;

  private rafId: number | null = null;
  private micTimeBuf = new Float32Array(2048);
  private micFreqBuf = new Float32Array(1024);
  private trackTimeBuf = new Float32Array(1024);
  private masterTimeBuf = new Float32Array(1024);
  private lastFeedbackCheckMs = 0;

  constructor(callbacks: EngineCallbacks) {
    this.callbacks = callbacks;
  }

  public async ensureContext(requireRunning = false): Promise<AudioContext> {
    if (this.disposed) {
      throw new Error('AudioLabEngine ha sido liberado.');
    }
    if (this.ctx) {
      if (requireRunning && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      this.emitLatencyMetrics();
      return this.ctx;
    }

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    // latencyHint: 'interactive' solicita al SO el menor tamaño de buffer seguro
    this.ctx = new AudioCtxCtor({ latencyHint: 'interactive' });

    // Bus master con limitador brickwall suave para evitar saturaciones
    this.masterLimiter = this.ctx.createDynamicsCompressor();
    this.masterLimiter.threshold.value = -3;
    this.masterLimiter.knee.value = 6;
    this.masterLimiter.ratio.value = 12;
    this.masterLimiter.attack.value = 0.002;
    this.masterLimiter.release.value = 0.08;

    this.masterAnalyser = this.ctx.createAnalyser();
    this.masterAnalyser.fftSize = 1024;
    this.masterAnalyser.smoothingTimeConstant = 0.6;

    this.masterLimiter.connect(this.masterAnalyser);
    this.masterAnalyser.connect(this.ctx.destination);

    // Cadena de pista instrumental
    this.trackGain = this.ctx.createGain();
    this.trackGain.gain.value = this.trackVolume;
    this.trackAnalyser = this.ctx.createAnalyser();
    this.trackAnalyser.fftSize = 1024;
    this.trackGain.connect(this.trackAnalyser);
    this.trackAnalyser.connect(this.masterLimiter);

    // Cadena de voz guía original aislada (silenciada por defecto, sincronizada con pista)
    this.guideVocalGain = this.ctx.createGain();
    this.guideVocalGain.gain.value = this.guideVocalEnabled ? this.guideVocalVolume : 0;
    this.guideVocalGain.connect(this.masterLimiter);

    // Cadena de micrófono (procesamiento preventivo de graves, limitador vocal y monitor apagado)
    this.micHighPass = this.ctx.createBiquadFilter();
    this.micHighPass.type = 'highpass';
    this.micHighPass.frequency.value = this.safety.highPassHz;
    this.micHighPass.Q.value = 0.707;

    this.micGain = this.ctx.createGain();
    this.micGain.gain.value = this.micVolume;

    this.micAnalyser = this.ctx.createAnalyser();
    this.micAnalyser.fftSize = 2048;
    this.micAnalyser.smoothingTimeConstant = 0.25;
    this.micTimeBuf = new Float32Array(this.micAnalyser.fftSize);
    this.micFreqBuf = new Float32Array(this.micAnalyser.frequencyBinCount);

    this.vocalLimiter = this.ctx.createDynamicsCompressor();
    this.vocalLimiter.threshold.value = -8;
    this.vocalLimiter.knee.value = 6;
    this.vocalLimiter.ratio.value = 8;
    this.vocalLimiter.attack.value = 0.003;
    this.vocalLimiter.release.value = 0.1;

    this.vocalStdLimiterGain = this.ctx.createGain();
    this.vocalStdLimiterGain.gain.value = 1;
    this.vocalLiveBypassGain = this.ctx.createGain();
    this.vocalLiveBypassGain.gain.value = 0;
    this.vocalOutSum = this.ctx.createGain();
    this.vocalOutSum.gain.value = 1;

    this.monitorGain = this.ctx.createGain();
    this.monitorGain.gain.value = 0; // SIEMPRE apagado por defecto para prevenir acoples

    // Bus de entrada a la cadena de procesamiento vocal KANTOK (con conmutador A/B real)
    this.vocalChainInput = this.ctx.createGain();
    this.vocalChainInput.gain.value = 1.0;

    this.dryAbGain = this.ctx.createGain();
    this.processedAbGain = this.ctx.createGain();
    this.vocalMatchChain = new VocalMatchChain(this.ctx);
    this.vocalMatchChain.setProfile(this.vocalMatchProfile);
    this.vocalMatchChain.setFxConfig(this.kantokFxConfig);

    // 3 filtros notch dinámicos (inactivos como allpass hasta detectar acople puro >= 720 Hz) + ducking suave
    this.feedbackNotches = [0, 1, 2].map(() => {
      const n = this.ctx!.createBiquadFilter();
      n.type = 'allpass';
      n.frequency.value = 2000;
      n.Q.value = 14;
      return n;
    });
    this.feedbackNotchFreqs = [0, 0, 0];
    this.feedbackNotchExpiresMs = [0, 0, 0];
    this.feedbackDuckGain = this.ctx.createGain();
    this.feedbackDuckGain.gain.value = 1.0;

    this.micHighPass.connect(this.micGain);
    this.micGain.connect(this.micAnalyser);
    this.micAnalyser.connect(this.feedbackNotches[0]);
    this.feedbackNotches[0].connect(this.feedbackNotches[1]);
    this.feedbackNotches[1].connect(this.feedbackNotches[2]);
    this.feedbackNotches[2].connect(this.feedbackDuckGain);
    this.feedbackDuckGain.connect(this.vocalChainInput);

    // Rama A (Original Dry directa sin corrección ni efectos)
    this.vocalChainInput.connect(this.dryAbGain);
    this.dryAbGain.connect(this.vocalLimiter);
    this.dryAbGain.connect(this.vocalLiveBypassGain);

    // Rama B procesada -> limitador estándar (Estudio) o bypass directo (Modo Live ya limitado en 0 ms)
    this.vocalMatchChain.output.connect(this.processedAbGain);
    this.processedAbGain.connect(this.vocalLimiter);
    this.processedAbGain.connect(this.vocalLiveBypassGain);

    this.vocalLimiter.connect(this.vocalStdLimiterGain);
    this.vocalStdLimiterGain.connect(this.vocalOutSum);
    this.vocalLiveBypassGain.connect(this.vocalOutSum);

    this.vocalOutSum.connect(this.monitorGain);
    this.monitorGain.connect(this.masterLimiter);

    // Cargar AudioWorklets (análisis f0 + corrector TD-PSOLA KANTOK)
    if (this.ctx.audioWorklet && !this.workletLoaded) {
      const detectorUrl = new URL(
        `${import.meta.env.BASE_URL}worklets/pitch-detector.worklet.js`,
        window.location.href
      ).toString();
      const correctorUrl = new URL(
        `${import.meta.env.BASE_URL}worklets/kantok-pitch-corrector.worklet.js`,
        window.location.href
      ).toString();
      const transposerUrl = new URL(
        `${import.meta.env.BASE_URL}worklets/kantok-music-transposer.worklet.js`,
        window.location.href
      ).toString();
      await Promise.all([
        this.ctx.audioWorklet.addModule(detectorUrl),
        this.ctx.audioWorklet.addModule(correctorUrl),
        this.ctx.audioWorklet.addModule(transposerUrl),
      ]);
      this.workletLoaded = true;

      // Transpositor musical estéreo en tiempo real (−12..+12 st sin alterar tempo ni letras)
      this.musicTransposerWorklet = new AudioWorkletNode(this.ctx, 'kantok-music-transposer', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 2,
        outputChannelCount: [2],
      });
      try {
        this.trackGain.disconnect(this.trackAnalyser);
        this.guideVocalGain.disconnect(this.masterLimiter);
      } catch {
        // ignorar
      }
      this.trackGain.connect(this.musicTransposerWorklet);
      this.guideVocalGain.connect(this.musicTransposerWorklet);
      this.musicTransposerWorklet.connect(this.trackAnalyser);
      this.musicTransposerWorklet.port.postMessage({
        type: 'transpose',
        semitones: this.songTransposeSemitones,
      });

      this.pitchWorklet = new AudioWorkletNode(this.ctx, 'rock-voz-pitch-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });

      this.workletSilentSink = this.ctx.createGain();
      this.workletSilentSink.gain.value = 0;
      this.pitchWorklet.connect(this.workletSilentSink);
      this.workletSilentSink.connect(this.ctx.destination);

      this.pitchWorklet.port.onmessage = (event) => {
        const data = event.data;
        if (data && data.type === 'pitch') {
          this.callbacks.onPitchFrame({
            frequency: data.frequency,
            clarity: data.clarity,
            rmsDb: data.rmsDb,
            peakDb: data.peakDb,
            voiced: data.voiced,
            algorithm: data.algorithm,
            timestampMs: data.timestampMs,
            sampleRate: data.sampleRate,
            windowSize: data.windowSize,
          });
        }
      };

      // Motor de corrección tonal KANTOK en la rama B (procesada)
      this.kantokPitchWorklet = new AudioWorkletNode(this.ctx, 'kantok-pitch-corrector', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });
      this.kantokPitchWorklet.port.onmessage = (event) => {
        const data = event.data;
        if (data && data.type === 'telemetry') {
          this.callbacks.onKantokTelemetry?.({
            inputFreqHz: data.inputFreqHz,
            targetFreqHz: data.targetFreqHz,
            appliedCents: data.appliedCents,
            pitchRatio: data.pitchRatio,
            voiced: data.voiced,
            unvoicedBypass: data.unvoicedBypass,
            bypassed: data.bypassed,
            algorithmicLatencyMs: data.algorithmicLatencyMs,
            referenceSource: data.referenceSource,
          });
        }
      };

      // Conectar rama B: vocalChainInput -> kantokPitchWorklet -> vocalMatchChain
      this.vocalChainInput.connect(this.kantokPitchWorklet);
      this.kantokPitchWorklet.connect(this.vocalMatchChain.input);

      // Conectar rama de análisis independiente al detector YIN/MPM
      this.micGain.connect(this.pitchWorklet);
      this.syncWorkletConfig();
      this.syncKantokWorkletConfig();
    } else {
      // Fallback sin AudioWorklet: conectar vocalChainInput directo a vocalMatchChain
      this.vocalChainInput.connect(this.vocalMatchChain.input);
    }

    this.applyAbRouting();

    if (requireRunning && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.startMeterLoop();
    this.emitLatencyMetrics();
    this.callbacks.onSafetyChange({ ...this.safety });
    return this.ctx;
  }

  public async enableMicrophone(overrides?: {
    echoCancellation?: boolean;
    noiseSuppression?: boolean;
    autoGainControl?: boolean;
  }): Promise<boolean> {
    try {
      const ctx = await this.ensureContext(true);

      if (overrides) {
        this.safety = {
          ...this.safety,
          echoCancellation: overrides.echoCancellation ?? this.safety.echoCancellation,
          noiseSuppression: overrides.noiseSuppression ?? this.safety.noiseSuppression,
          autoGainControl: overrides.autoGainControl ?? this.safety.autoGainControl,
        };
      }

      this.stopMicrophoneStream();

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(
          'Este navegador no expone navigator.mediaDevices.getUserMedia (se requiere HTTPS o localhost).'
        );
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: this.safety.echoCancellation,
          noiseSuppression: this.safety.noiseSuppression,
          autoGainControl: this.safety.autoGainControl,
          channelCount: 1,
        },
        video: false,
      });

      this.micStream = stream;
      this.micSource = ctx.createMediaStreamSource(stream);
      if (this.micHighPass) {
        this.micSource.connect(this.micHighPass);
      }

      this.setInputSourceMode('mic');
      this.callbacks.onSafetyChange({ ...this.safety });
      this.emitLatencyMetrics();
      return true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo acceder al micrófono. Verifica los permisos del navegador.';
      this.callbacks.onError(`Micrófono: ${msg}`);
      return false;
    }
  }

  public disableMicrophone(): void {
    this.setMonitoringEnabled(false);
    this.stopMicrophoneStream();
  }

  public isMicrophoneActive(): boolean {
    return this.micStream !== null && this.micStream.active;
  }

  private stopMicrophoneStream(): void {
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignorar
      }
      this.micSource = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop();
      }
      this.micStream = null;
    }
  }

  public setInputSourceMode(mode: InputSourceMode): void {
    this.inputMode = mode;
    if (!this.pitchWorklet || !this.micGain) return;

    try {
      this.micGain.disconnect(this.pitchWorklet);
    } catch {
      // no conectado
    }
    if (this.calibGain) {
      try {
        this.calibGain.disconnect(this.pitchWorklet);
      } catch {
        // no conectado
      }
    }

    if (mode === 'mic') {
      this.micGain.connect(this.pitchWorklet);
      this.stopCalibrationTone();
    } else if (mode === 'calibration') {
      if (this.calibConfig.enabled) {
        this.startCalibrationTone();
      }
    }
  }

  public async updateCalibration(partial: Partial<CalibrationConfig>): Promise<void> {
    const prevWaveform = this.calibConfig.waveform;
    this.calibConfig = { ...this.calibConfig, ...partial };

    if (!this.calibConfig.enabled) {
      this.stopCalibrationTone();
      if (this.inputMode === 'calibration') {
        this.setInputSourceMode('mic');
      }
      return;
    }

    await this.ensureContext(true);
    this.inputMode = 'calibration';

    if (!this.calibOsc || prevWaveform !== this.calibConfig.waveform) {
      this.startCalibrationTone();
    } else {
      this.applyCalibrationParameters();
    }
  }

  private startCalibrationTone(): void {
    this.stopCalibrationTone();
    if (!this.ctx || !this.pitchWorklet || !this.masterLimiter) return;

    // Desconectar mic del detector mientras se calibra
    if (this.micGain) {
      try {
        this.micGain.disconnect(this.pitchWorklet);
      } catch {
        // ignorar
      }
    }

    const osc = this.ctx.createOscillator();
    const outGain = this.ctx.createGain();
    const monGain = this.ctx.createGain();

    const baseFreq = midiToFrequency(this.calibConfig.midiNote);
    osc.frequency.value = baseFreq;
    osc.detune.value = this.calibConfig.detuneCents;

    if (this.calibConfig.waveform === 'vocal_formant') {
      // Síntesis glotal (sawtooth) filtrada por 3 formantes de vocal /a/ (730, 1090, 2440 Hz)
      osc.type = 'sawtooth';
      const formants = [
        { freq: 730, q: 7.5, gain: 0.7 },
        { freq: 1090, q: 9.0, gain: 0.45 },
        { freq: 2440, q: 11.0, gain: 0.25 },
      ];
      this.calibFormantFilters = formants.map((f) => {
        const bp = this.ctx!.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f.freq;
        bp.Q.value = f.q;
        const g = this.ctx!.createGain();
        g.gain.value = f.gain;
        osc.connect(bp);
        bp.connect(g);
        g.connect(outGain);
        return bp;
      });
    } else {
      osc.type = this.calibConfig.waveform;
      osc.connect(outGain);
    }

    outGain.gain.value = this.calibConfig.gain;
    monGain.gain.value = this.calibConfig.audibleMonitor ? 0.22 : 0;

    outGain.connect(this.pitchWorklet);
    // Conectar también outGain directamente a vocalChainInput para que el motor TD-PSOLA
    // procese la señal sintética incluso en modo silencioso (monitorGain permanece en 0 si monitor=OFF)
    if (this.vocalChainInput) {
      outGain.connect(this.vocalChainInput);
    }
    // Si el usuario activa 'Audio audible ON' en calibración sin micrófono activo,
    // habilitar salida desde vocalLimiter -> monGain -> masterLimiter para audición A/B real
    if (this.vocalLimiter) {
      this.vocalLimiter.connect(monGain);
      monGain.connect(this.masterLimiter);
    } else {
      outGain.connect(monGain);
      monGain.connect(this.masterLimiter);
    }

    osc.start();
    this.calibOsc = osc;
    this.calibGain = outGain;
    this.calibMonitorGain = monGain;
  }

  private applyCalibrationParameters(): void {
    if (!this.ctx || !this.calibOsc || !this.calibGain || !this.calibMonitorGain) return;
    const now = this.ctx.currentTime;
    const baseFreq = midiToFrequency(this.calibConfig.midiNote);
    this.calibOsc.frequency.setTargetAtTime(baseFreq, now, 0.01);
    this.calibOsc.detune.setTargetAtTime(this.calibConfig.detuneCents, now, 0.01);
    this.calibGain.gain.setTargetAtTime(this.calibConfig.gain, now, 0.015);
    this.calibMonitorGain.gain.setTargetAtTime(
      this.calibConfig.audibleMonitor ? 0.22 : 0,
      now,
      0.015
    );
  }

  private stopCalibrationTone(): void {
    if (this.calibOsc) {
      try {
        this.calibOsc.stop();
        this.calibOsc.disconnect();
      } catch {
        // ignorar
      }
      this.calibOsc = null;
    }
    for (const f of this.calibFormantFilters) {
      try {
        f.disconnect();
      } catch {
        // ignorar
      }
    }
    this.calibFormantFilters = [];
    if (this.calibGain) {
      try {
        this.calibGain.disconnect();
      } catch {
        // ignorar
      }
      this.calibGain = null;
    }
    if (this.calibMonitorGain) {
      if (this.vocalLimiter) {
        try {
          this.vocalLimiter.disconnect(this.calibMonitorGain);
        } catch {
          // ignorar
        }
      }
      try {
        this.calibMonitorGain.disconnect();
      } catch {
        // ignorar
      }
      this.calibMonitorGain = null;
    }
  }

  public setPitchAlgorithm(algorithm: PitchAlgorithm): void {
    this.algorithm = algorithm;
    this.syncWorkletConfig();
  }

  public setNoiseGateDb(db: number): void {
    this.safety = { ...this.safety, noiseGateDb: db };
    this.syncWorkletConfig();
    this.callbacks.onSafetyChange({ ...this.safety });
  }

  public setHighPassHz(hz: number): void {
    this.safety = { ...this.safety, highPassHz: hz };
    if (this.ctx && this.micHighPass) {
      this.micHighPass.frequency.setTargetAtTime(hz, this.ctx.currentTime, 0.02);
    }
    this.callbacks.onSafetyChange({ ...this.safety });
  }

  private syncWorkletConfig(): void {
    if (!this.pitchWorklet) return;
    this.pitchWorklet.port.postMessage({
      type: 'config',
      algorithm: this.algorithm,
      noiseGateDb: this.safety.noiseGateDb,
      yinThreshold: 0.15,
      minFreq: 65,
      maxFreq: 1100,
    });
  }

  private syncKantokWorkletConfig(): void {
    if (!this.kantokPitchWorklet) return;
    this.kantokPitchWorklet.port.postMessage({
      type: 'config',
      enabled: this.kantokPitchConfig.enabled,
      mode: this.kantokPitchConfig.mode,
      key: this.kantokPitchConfig.key,
      scale: this.kantokPitchConfig.scale,
      intensity: this.kantokPitchConfig.intensity,
      retuneSpeedMs: this.kantokPitchConfig.retuneSpeedMs,
      naturalness: this.kantokPitchConfig.naturalness,
      octaveAdapt: this.kantokPitchConfig.octaveAdapt,
      formantPreserve: this.kantokPitchConfig.formantPreserve,
      voicePitchShiftSemitones: this.kantokPitchConfig.voicePitchShiftSemitones ?? 0,
      formantShiftSemitones: this.kantokPitchConfig.formantShiftSemitones ?? 0,
      noiseGateDb: this.kantokPitchConfig.noiseGateDb,
      liveMode: Boolean(this.kantokPitchConfig.liveMode),
    });
  }

  public setSongTransposeSemitones(semitones: number): void {
    const clamped = Math.max(-12, Math.min(12, Math.round(semitones)));
    this.songTransposeSemitones = clamped;
    if (this.musicTransposerWorklet) {
      this.musicTransposerWorklet.port.postMessage({ type: 'transpose', semitones: clamped });
    }
  }

  private applyAbRouting(): void {
    if (!this.ctx || !this.dryAbGain || !this.processedAbGain) return;
    const now = this.ctx.currentTime;
    const isOriginal = this.kantokFxConfig.abMode === 'original';
    this.dryAbGain.gain.setTargetAtTime(isOriginal ? 1.0 : 0.0, now, 0.01);
    this.processedAbGain.gain.setTargetAtTime(isOriginal ? 0.0 : 1.0, now, 0.01);

    const isLive = Boolean(this.kantokFxConfig.liveMode || this.kantokPitchConfig.liveMode);
    if (this.vocalStdLimiterGain && this.vocalLiveBypassGain) {
      this.vocalStdLimiterGain.gain.setTargetAtTime(isLive ? 0.0 : 1.0, now, 0.01);
      this.vocalLiveBypassGain.gain.setTargetAtTime(isLive ? 1.0 : 0.0, now, 0.01);
    }
  }

  public setKantokPitchConfig(patch: Partial<KantokPitchConfig>): void {
    this.kantokPitchConfig = { ...this.kantokPitchConfig, ...patch };
    this.syncKantokWorkletConfig();
    this.applyAbRouting();
  }

  public setKantokFxConfig(patch: Partial<KantokVoiceFxConfig>): void {
    this.kantokFxConfig = { ...this.kantokFxConfig, ...patch };
    this.vocalMatchChain?.setFxConfig(this.kantokFxConfig);
    this.applyAbRouting();
  }

  public setKantokMelodyHint(midiNote: number | null, confidence = 1.0): void {
    if (!this.kantokPitchWorklet) return;
    this.kantokPitchWorklet.port.postMessage({
      type: 'melody',
      midiNote,
      confidence,
    });
  }

  public setMicVolume(volume: number): void {
    this.micVolume = Math.max(0, Math.min(1.5, volume));
    if (this.ctx && this.micGain) {
      this.micGain.gain.setTargetAtTime(this.micVolume, this.ctx.currentTime, 0.015);
    }
  }

  public setTrackVolume(volume: number): void {
    this.trackVolume = Math.max(0, Math.min(1.5, volume));
    if (this.ctx && this.trackGain) {
      this.trackGain.gain.setTargetAtTime(this.trackVolume, this.ctx.currentTime, 0.015);
    }
  }

  public setMonitoringEnabled(enabled: boolean): void {
    this.safety = {
      ...this.safety,
      monitoringEnabled: enabled,
      feedbackRiskDetected: enabled ? this.safety.feedbackRiskDetected : false,
      feedbackFrequencyHz: enabled ? this.safety.feedbackFrequencyHz : null,
    };
    if (!enabled) {
      this.feedbackGuard.reset();
      this.emergencyRecoveryUntilMs = 0;
      this.feedbackNotchFreqs = [0, 0, 0];
      this.feedbackNotchExpiresMs = [0, 0, 0];
      for (const notch of this.feedbackNotches) {
        notch.type = 'allpass';
      }
      if (this.ctx && this.feedbackDuckGain) {
        this.feedbackDuckGain.gain.setTargetAtTime(1.0, this.ctx.currentTime, 0.02);
      }
    }
    if (this.ctx && this.monitorGain) {
      // Rampa suave de 20 ms para evitar clics audibles al conmutar monitorización
      this.monitorGain.gain.setTargetAtTime(enabled ? 0.85 : 0, this.ctx.currentTime, 0.02);
    }
    this.callbacks.onSafetyChange({ ...this.safety });
  }

  public async loadLocalAudioFile(file: File): Promise<boolean> {
    try {
      const ctx = await this.ensureContext();
      this.stopTrack();
      const arrayBuffer = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));

      this.trackBuffer = decoded;
      this.guideVocalBuffer = null;
      this.trackOffsetSec = 0;
      this.trackState = {
        loaded: true,
        title: file.name.replace(/\.[^/.]+$/, ''),
        subtitle: `Archivo local · ${decoded.numberOfChannels} ch · ${decoded.sampleRate} Hz`,
        sourceType: 'local_file',
        isPlaying: false,
        currentTimeSec: 0,
        durationSec: decoded.duration,
        sampleRate: decoded.sampleRate,
        channels: decoded.numberOfChannels,
      };
      this.callbacks.onTrackStateChange({ ...this.trackState });
      return true;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Formato de audio no compatible con el navegador.';
      this.callbacks.onError(`Error al decodificar pista local: ${msg}`);
      return false;
    }
  }

  public async loadSyntheticBackingTrack(preset: SyntheticPresetId): Promise<boolean> {
    try {
      const ctx = await this.ensureContext();
      this.stopTrack();
      const rendered = await renderSyntheticBackingTrack(preset, ctx.sampleRate);
      this.trackBuffer = rendered.buffer;
      this.guideVocalBuffer = null;
      this.trackOffsetSec = 0;
      this.trackState = {
        loaded: true,
        title: rendered.title,
        subtitle: rendered.subtitle,
        sourceType: 'synthetic',
        isPlaying: false,
        currentTimeSec: 0,
        durationSec: rendered.buffer.duration,
        sampleRate: rendered.buffer.sampleRate,
        channels: rendered.buffer.numberOfChannels,
      };
      this.callbacks.onTrackStateChange({ ...this.trackState });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo sintetizar la pista.';
      this.callbacks.onError(msg);
      return false;
    }
  }

  public async loadRockvoxAudioFiles(
    instrumentalFile: File,
    vocalsFile: File | null,
    title: string,
    subtitle: string,
    extraStemFiles?: Partial<Record<'drums' | 'bass' | 'other', File>>,
    precomputedVocalMatch?: VocalMatchProfile | null
  ): Promise<boolean> {
    try {
      // No exigir ctx.resume() al decodificar (evita bloqueo por política autoplay sin gesto previo)
      const ctx = await this.ensureContext(false);
      this.stopTrack();
      const instDecoded = await ctx.decodeAudioData((await instrumentalFile.arrayBuffer()).slice(0));
      if (this.disposed) return false;

      // Aplicar de inmediato el perfil Vocal Match precalculado si existe (evita recalcular FFT en cada carga)
      if (precomputedVocalMatch) {
        this.vocalMatchProfile = precomputedVocalMatch;
        this.vocalMatchChain?.setProfile(precomputedVocalMatch);
        this.callbacks.onVocalMatchProfile?.(precomputedVocalMatch);
      }

      let vocalsDecoded: AudioBuffer | null = null;
      if (vocalsFile) {
        vocalsDecoded = await ctx.decodeAudioData((await vocalsFile.arrayBuffer()).slice(0));
        if (this.disposed) return false;
        if (!precomputedVocalMatch) {
          // Respaldo para paquetes ROCKVOX previos sin vocal_match.json
          this.vocalMatchProfile = analyzeVocalAudioBuffer(vocalsDecoded, `${title} · vocals.wav`);
          this.vocalMatchChain?.setProfile(this.vocalMatchProfile);
          this.callbacks.onVocalMatchProfile?.(this.vocalMatchProfile);
        }
      }

      // Los stems extra (drums, bass, other) se decodifican bajo demanda al seleccionarlos
      // para reducir consumo inmediato de RAM y acelerar la carga inicial
      this.rockvoxInstBuffer = instDecoded;
      this.extraStemFiles = extraStemFiles ? { ...extraStemFiles } : {};
      this.extraStemBuffers = {};
      this.activeStemMode = 'karaoke_mix';
      this.trackBuffer = instDecoded;
      this.guideVocalBuffer = vocalsDecoded;
      this.trackOffsetSec = 0;
      this.setGuideVocalEnabled(false); // Silenciada por defecto por diseño ROCKVOX
      this.trackState = {
        loaded: true,
        title,
        subtitle,
        sourceType: 'local_file',
        isPlaying: false,
        currentTimeSec: 0,
        durationSec: instDecoded.duration,
        sampleRate: instDecoded.sampleRate,
        channels: instDecoded.numberOfChannels,
      };
      this.callbacks.onTrackStateChange({ ...this.trackState });
      return true;
    } catch (err) {
      if (this.disposed) return false;
      const msg = err instanceof Error ? err.message : 'Error al decodificar pistas ROCKVOX.';
      this.callbacks.onError(msg);
      return false;
    }
  }

  public async setRockvoxStemMode(mode: RockvoxStemMode): Promise<void> {
    if (!this.rockvoxInstBuffer) return;
    const ctx = await this.ensureContext(false);

    // Decodificar bajo demanda el stem adicional si aún no está en memoria
    if (
      (mode === 'drums' || mode === 'bass' || mode === 'other') &&
      !this.extraStemBuffers[mode] &&
      this.extraStemFiles[mode]
    ) {
      const f = this.extraStemFiles[mode]!;
      this.extraStemBuffers[mode] = await ctx.decodeAudioData((await f.arrayBuffer()).slice(0));
      if (this.disposed) return;
    }

    const wasPlaying = this.trackState.isPlaying;
    const currentPos =
      wasPlaying && this.ctx
        ? Math.max(0, Math.min(this.trackState.durationSec, this.ctx.currentTime - this.trackStartCtxTime))
        : this.trackOffsetSec;

    this.activeStemMode = mode;

    if (mode === 'karaoke_mix' || mode === 'instrumental') {
      this.trackBuffer = this.rockvoxInstBuffer;
    } else if (mode === 'vocals' && this.guideVocalBuffer) {
      this.trackBuffer = this.guideVocalBuffer;
    } else if ((mode === 'drums' || mode === 'bass' || mode === 'other') && this.extraStemBuffers[mode]) {
      this.trackBuffer = this.extraStemBuffers[mode]!;
    } else {
      this.trackBuffer = this.rockvoxInstBuffer;
    }

    if (this.ctx && this.guideVocalGain) {
      const allowGuide = mode === 'karaoke_mix' && this.guideVocalEnabled;
      this.guideVocalGain.gain.setTargetAtTime(
        allowGuide ? this.guideVocalVolume : 0,
        this.ctx.currentTime,
        0.015
      );
    }

    this.stopTrackNodeOnly();
    this.trackOffsetSec = currentPos;
    if (wasPlaying) {
      await this.playTrack();
    }
  }

  public async loadRockvoxBuffers(
    instrumentalBuffer: AudioBuffer,
    vocalsBuffer: AudioBuffer | null,
    title: string,
    subtitle: string
  ): Promise<void> {
    await this.ensureContext();
    this.stopTrack();
    this.rockvoxInstBuffer = instrumentalBuffer;
    this.extraStemBuffers = {};
    this.activeStemMode = 'karaoke_mix';
    this.trackBuffer = instrumentalBuffer;
    this.guideVocalBuffer = vocalsBuffer;
    if (vocalsBuffer) {
      this.vocalMatchProfile = analyzeVocalAudioBuffer(vocalsBuffer, `${title} · vocals`);
      this.vocalMatchChain?.setProfile(this.vocalMatchProfile);
      this.callbacks.onVocalMatchProfile?.(this.vocalMatchProfile);
    }
    this.trackOffsetSec = 0;
    this.setGuideVocalEnabled(false);
    this.trackState = {
      loaded: true,
      title,
      subtitle,
      sourceType: 'synthetic',
      isPlaying: false,
      currentTimeSec: 0,
      durationSec: instrumentalBuffer.duration,
      sampleRate: instrumentalBuffer.sampleRate,
      channels: instrumentalBuffer.numberOfChannels,
    };
    this.callbacks.onTrackStateChange({ ...this.trackState });
  }

  public setGuideVocalEnabled(enabled: boolean): void {
    this.guideVocalEnabled = enabled;
    if (this.ctx && this.guideVocalGain) {
      const active = enabled && this.activeStemMode === 'karaoke_mix';
      this.guideVocalGain.gain.setTargetAtTime(
        active ? this.guideVocalVolume : 0,
        this.ctx.currentTime,
        0.02
      );
    }
  }

  public setGuideVocalVolume(volume: number): void {
    this.guideVocalVolume = Math.max(0, Math.min(1.2, volume));
    if (this.ctx && this.guideVocalGain && this.guideVocalEnabled) {
      this.guideVocalGain.gain.setTargetAtTime(this.guideVocalVolume, this.ctx.currentTime, 0.02);
    }
  }

  public async playTrack(): Promise<void> {
    if (!this.trackBuffer) return;
    const ctx = await this.ensureContext(true);
    if (!this.trackGain) return;

    this.stopTrackNodeOnly();

    if (this.trackOffsetSec >= this.trackBuffer.duration - 0.05) {
      this.trackOffsetSec = 0;
    }

    const src = ctx.createBufferSource();
    src.buffer = this.trackBuffer;
    src.connect(this.trackGain);

    src.onended = () => {
      if (this.trackSource === src && this.trackState.isPlaying) {
        this.stopTrackNodeOnly();
        this.trackOffsetSec = 0;
        this.trackState = {
          ...this.trackState,
          isPlaying: false,
          currentTimeSec: 0,
        };
        this.callbacks.onTrackStateChange({ ...this.trackState });
      }
    };

    // Arranque sincronizado al mismo instante del reloj maestro AudioContext
    const startAt = ctx.currentTime + 0.015;
    this.trackStartCtxTime = startAt - this.trackOffsetSec;
    src.start(startAt, this.trackOffsetSec);
    this.trackSource = src;

    if (this.guideVocalBuffer && this.guideVocalGain && this.trackOffsetSec < this.guideVocalBuffer.duration) {
      const vSrc = ctx.createBufferSource();
      vSrc.buffer = this.guideVocalBuffer;
      vSrc.connect(this.guideVocalGain);
      vSrc.start(startAt, this.trackOffsetSec);
      this.guideVocalSource = vSrc;
    }

    this.trackState = {
      ...this.trackState,
      isPlaying: true,
      currentTimeSec: this.trackOffsetSec,
    };
    this.callbacks.onTrackStateChange({ ...this.trackState });
  }

  public pauseTrack(): void {
    if (!this.trackState.isPlaying || !this.ctx) return;
    const elapsed = this.ctx.currentTime - this.trackStartCtxTime;
    this.trackOffsetSec = Math.max(0, Math.min(this.trackState.durationSec, elapsed));
    this.stopTrackNodeOnly();
    this.trackState = {
      ...this.trackState,
      isPlaying: false,
      currentTimeSec: this.trackOffsetSec,
    };
    this.callbacks.onTrackStateChange({ ...this.trackState });
  }

  public stopTrack(): void {
    this.stopTrackNodeOnly();
    this.trackOffsetSec = 0;
    this.trackState = {
      ...this.trackState,
      isPlaying: false,
      currentTimeSec: 0,
    };
    this.callbacks.onTrackStateChange({ ...this.trackState });
  }

  public seekTrack(timeSec: number): void {
    if (!this.trackBuffer) return;
    const clamped = Math.max(0, Math.min(this.trackBuffer.duration, timeSec));
    const wasPlaying = this.trackState.isPlaying;
    this.stopTrackNodeOnly();
    this.trackOffsetSec = clamped;
    this.trackState = {
      ...this.trackState,
      currentTimeSec: clamped,
      isPlaying: false,
    };
    this.callbacks.onTrackStateChange({ ...this.trackState });
    if (wasPlaying) {
      void this.playTrack();
    }
  }

  private stopTrackNodeOnly(): void {
    if (this.trackSource) {
      this.trackSource.onended = null;
      try {
        this.trackSource.stop();
        this.trackSource.disconnect();
      } catch {
        // ignorar si ya se detuvo
      }
      this.trackSource = null;
    }
    if (this.guideVocalSource) {
      try {
        this.guideVocalSource.stop();
        this.guideVocalSource.disconnect();
      } catch {
        // ignorar
      }
      this.guideVocalSource = null;
    }
  }

  public async measureRoundTripLatency(): Promise<LatencyMeasurementResult> {
    const ctx = await this.ensureContext(true);
    if (!this.micStream || !this.micAnalyser || !this.masterLimiter) {
      return {
        success: false,
        roundTripMs: null,
        peakRatio: 0,
        message: 'Activa primero el micrófono para ejecutar la medición de latencia ida y vuelta.',
      };
    }

    // Pausar temporalmente monitorización para no acoplar durante el impulso
    const prevMonitor = this.safety.monitoringEnabled;
    if (prevMonitor) this.setMonitoringEnabled(false);

    const result = await runAcousticLatencyMeasurement(ctx, this.micAnalyser, this.masterLimiter);

    if (result.success && result.roundTripMs !== null) {
      this.measuredRoundTripMs = result.roundTripMs;
      this.measuredPeakRatio = result.peakRatio;
      this.measuredAtIso = new Date().toISOString();
      this.emitLatencyMetrics();
    }

    if (prevMonitor) this.setMonitoringEnabled(true);
    return result;
  }

  public getLatencyMetrics(): LatencyMetrics {
    const sr = this.ctx?.sampleRate ?? 48000;
    const renderQuantumMs = (RENDER_QUANTUM / sr) * 1000;
    const analysisWindowMs = (WINDOW_SIZE / sr) * 1000;
    const hopSizeMs = (HOP_SIZE / sr) * 1000;

    const baseLatencyMs =
      this.ctx && typeof this.ctx.baseLatency === 'number' && Number.isFinite(this.ctx.baseLatency)
        ? Number((this.ctx.baseLatency * 1000).toFixed(2))
        : null;

    const outputLatencyMs =
      this.ctx &&
      typeof this.ctx.outputLatency === 'number' &&
      Number.isFinite(this.ctx.outputLatency) &&
      this.ctx.outputLatency > 0
        ? Number((this.ctx.outputLatency * 1000).toFixed(2))
        : null;

    const estimatedOutputChainMs = Number(
      ((baseLatencyMs ?? renderQuantumMs * 2) + (outputLatencyMs ?? 12)).toFixed(1)
    );

    // Estimación conservadora de ida y vuelta cuando no hay medición acústica todavía
    const estimatedRoundTripMs =
      baseLatencyMs !== null
        ? Number(
            (baseLatencyMs * 2 + (outputLatencyMs ?? 15) + renderQuantumMs).toFixed(1)
          )
        : null;

    return {
      sampleRate: sr,
      renderQuantumFrames: RENDER_QUANTUM,
      renderQuantumMs: Number(renderQuantumMs.toFixed(2)),
      analysisWindowFrames: WINDOW_SIZE,
      analysisWindowMs: Number(analysisWindowMs.toFixed(1)),
      hopSizeFrames: HOP_SIZE,
      hopSizeMs: Number(hopSizeMs.toFixed(1)),
      baseLatencyMs,
      outputLatencyMs,
      estimatedOutputChainMs,
      estimatedRoundTripMs,
      measuredRoundTripMs: this.measuredRoundTripMs,
      measuredPeakRatio: this.measuredPeakRatio,
      measuredAtIso: this.measuredAtIso,
      crossOriginIsolated: Boolean(window.crossOriginIsolated),
      platformSummary: detectPlatformSummary(),
      browserAudioWorkletSupported:
        typeof AudioWorkletNode !== 'undefined' && typeof AudioContext !== 'undefined',
    };
  }

  private emitLatencyMetrics(): void {
    this.callbacks.onLatencyChange(this.getLatencyMetrics());
  }

  private startMeterLoop(): void {
    if (this.rafId !== null) return;

    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      if (!this.ctx) return;

      const micStats = this.readAnalyserLevels(this.micAnalyser, this.micTimeBuf);
      const trackStats = this.readAnalyserLevels(this.trackAnalyser, this.trackTimeBuf);
      const masterStats = this.readAnalyserLevels(this.masterAnalyser, this.masterTimeBuf);

      this.vocalMatchChain?.updateDynamicDeEsser();

      this.callbacks.onMeters({
        micRmsDb: micStats.rmsDb,
        micPeakDb: micStats.peakDb,
        trackRmsDb: trackStats.rmsDb,
        trackPeakDb: trackStats.peakDb,
        masterRmsDb: masterStats.rmsDb,
        masterPeakDb: masterStats.peakDb,
      });

      // Actualizar tiempo actual de la pista si está reproduciendo
      if (this.trackState.isPlaying && this.trackBuffer) {
        const current = Math.min(
          this.trackBuffer.duration,
          Math.max(0, this.ctx.currentTime - this.trackStartCtxTime)
        );
        if (Math.abs(current - this.trackState.currentTimeSec) >= 0.08) {
          this.trackState = { ...this.trackState, currentTimeSec: current };
          this.callbacks.onTrackStateChange({ ...this.trackState });
        }
      }

      // Verificar saturación y protección anti-acople adaptativa cada ~70 ms (sin cortes permanentes)
      const nowPerf = performance.now();
      if (nowPerf - this.lastFeedbackCheckMs >= 70 && this.micAnalyser) {
        this.lastFeedbackCheckMs = nowPerf;
        this.micAnalyser.getFloatFrequencyData(this.micFreqBuf);

        const fb = this.feedbackGuard.evaluate({
          spectrumDb: this.micFreqBuf,
          sampleRate: this.ctx.sampleRate,
          fftSize: this.micAnalyser.fftSize,
          micPeakDb: micStats.peakDb,
          monitoringEnabled: this.safety.monitoringEnabled,
          speakerMode: true,
        });

        const clippingMic = micStats.peakDb >= -0.8;
        const clippingMaster = masterStats.peakDb >= -0.8;
        const limiterReductionDb = this.vocalLimiter
          ? Number(this.vocalLimiter.reduction.toFixed(1))
          : 0;

        // Liberar filtros notch expirados cuando desapareció el riesgo
        for (let i = 0; i < this.feedbackNotches.length; i++) {
          if (this.feedbackNotchFreqs[i] > 0 && nowPerf > this.feedbackNotchExpiresMs[i]) {
            this.feedbackNotches[i].type = 'allpass';
            this.feedbackNotchFreqs[i] = 0;
            this.feedbackNotchExpiresMs[i] = 0;
          }
        }

        let changed =
          clippingMic !== this.safety.clippingMic ||
          clippingMaster !== this.safety.clippingMaster ||
          fb.howlingDetected !== this.safety.feedbackRiskDetected ||
          Math.abs(limiterReductionDb - this.safety.limiterReductionDb) >= 0.5;

        if (this.safety.monitoringEnabled && this.feedbackDuckGain) {
          const ctxNow = this.ctx.currentTime;
          if (nowPerf < this.emergencyRecoveryUntilMs) {
            this.feedbackDuckGain.gain.setTargetAtTime(0, ctxNow, 0.008);
          } else if (fb.action === 'emergency_mute') {
            // Emergencia real (> -1.2 dBFS sostenido): atenuación temporal 2.0 s con recuperación automática
            this.emergencyRecoveryUntilMs = nowPerf + 2000;
            this.feedbackDuckGain.gain.setTargetAtTime(0, ctxNow, 0.005);
            if (fb.peakFrequencyHz) {
              this.deployAdaptiveFeedbackNotch(fb.peakFrequencyHz, nowPerf);
            }
            this.feedbackGuard.reset();
            this.safety = {
              ...this.safety,
              feedbackRiskDetected: true,
              feedbackFrequencyHz: fb.peakFrequencyHz ? Math.round(fb.peakFrequencyHz) : null,
              feedbackAutoMuteCount: this.safety.feedbackAutoMuteCount + 1,
              clippingMic,
              clippingMaster,
              limiterReductionDb,
            };
            changed = true;
          } else if (fb.action === 'notch_and_duck') {
            // Etapa adaptativa: filtro notch estrecho Q=14 + reducción suave de ganancia sin cortar la voz
            if (fb.peakFrequencyHz) {
              this.deployAdaptiveFeedbackNotch(fb.peakFrequencyHz, nowPerf);
            }
            this.feedbackDuckGain.gain.setTargetAtTime(
              Math.max(0.28, Math.min(1.0, fb.targetGainMultiplier)),
              ctxNow,
              0.04
            );
            this.safety = {
              ...this.safety,
              feedbackRiskDetected: true,
              feedbackFrequencyHz: fb.peakFrequencyHz ? Math.round(fb.peakFrequencyHz) : null,
              clippingMic,
              clippingMaster,
              limiterReductionDb,
            };
            changed = true;
          } else {
            // Sin riesgo: recuperar progresivamente la ganancia vocal normal hasta 1.0
            const recoverGain = Math.max(0.4, Math.min(1.0, fb.targetGainMultiplier));
            this.feedbackDuckGain.gain.setTargetAtTime(recoverGain, ctxNow, 0.35);
            if (changed) {
              this.safety = {
                ...this.safety,
                clippingMic,
                clippingMaster,
                feedbackRiskDetected: fb.howlingDetected,
                feedbackFrequencyHz: fb.peakFrequencyHz ? Math.round(fb.peakFrequencyHz) : null,
                limiterReductionDb,
              };
            }
          }
        } else if (changed) {
          this.safety = {
            ...this.safety,
            clippingMic,
            clippingMaster,
            feedbackRiskDetected: fb.howlingDetected,
            feedbackFrequencyHz: fb.peakFrequencyHz ? Math.round(fb.peakFrequencyHz) : null,
            limiterReductionDb,
          };
        }

        if (changed) {
          this.callbacks.onSafetyChange({ ...this.safety });
        }
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private deployAdaptiveFeedbackNotch(freqHz: number, nowPerf: number): void {
    if (!this.ctx || this.feedbackNotches.length === 0) return;
    const clampedHz = Math.max(700, Math.min(this.ctx.sampleRate * 0.42, freqHz));
    const expiresAt = nowPerf + 8000;

    // 1. Si ya hay un notch cercano (±5%), renovar su vigencia sin ocupar otro slot
    for (let i = 0; i < this.feedbackNotches.length; i++) {
      const existing = this.feedbackNotchFreqs[i];
      if (existing > 0 && Math.abs(existing - clampedHz) / existing < 0.05) {
        this.feedbackNotchExpiresMs[i] = expiresAt;
        return;
      }
    }

    // 2. Buscar slot libre o el más antiguo próximo a expirar
    let slot = this.feedbackNotchFreqs.findIndex((f) => f === 0);
    if (slot === -1) {
      let oldestExp = Infinity;
      slot = 0;
      for (let i = 0; i < this.feedbackNotchExpiresMs.length; i++) {
        if (this.feedbackNotchExpiresMs[i] < oldestExp) {
          oldestExp = this.feedbackNotchExpiresMs[i];
          slot = i;
        }
      }
    }

    const filter = this.feedbackNotches[slot];
    filter.type = 'notch';
    filter.Q.setTargetAtTime(14, this.ctx.currentTime, 0.01);
    filter.frequency.setTargetAtTime(clampedHz, this.ctx.currentTime, 0.01);
    this.feedbackNotchFreqs[slot] = clampedHz;
    this.feedbackNotchExpiresMs[slot] = expiresAt;
  }

  private readAnalyserLevels(
    analyser: AnalyserNode | null,
    buf: Float32Array<ArrayBuffer>
  ): { rmsDb: number; peakDb: number } {
    if (!analyser) return { rmsDb: -96, peakDb: -96 };
    analyser.getFloatTimeDomainData(buf);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const s = buf[i];
      sumSq += s * s;
      const a = s < 0 ? -s : s;
      if (a > peak) peak = a;
    }
    const rms = Math.sqrt(sumSq / buf.length);
    return {
      rmsDb: linearToDb(rms),
      peakDb: linearToDb(peak),
    };
  }

  /**
   * Expone derivaciones independientes de voz procesada (post TD-PSOLA + Vocal Match + limitador)
   * y pista musical para transmisión WebRTC LAN (KANTOK Remote Monitor experimental).
   * No altera ni interrumpe la salida principal (Focusrite / monitores externos) ni FeedbackGuard.
   */
  public async getRemoteMonitorStreams(): Promise<{
    voiceStream: MediaStream;
    musicStream: MediaStream;
    sampleRate: number;
  }> {
    const ctx = await this.ensureContext(true);
    if (!this.remoteVoiceDest) {
      this.remoteVoiceDest = ctx.createMediaStreamDestination();
      (this.vocalOutSum ?? this.vocalLimiter)?.connect(this.remoteVoiceDest);
    }
    if (!this.remoteMusicDest) {
      this.remoteMusicDest = ctx.createMediaStreamDestination();
      if (this.musicTransposerWorklet) {
        this.musicTransposerWorklet.connect(this.remoteMusicDest);
      } else {
        this.trackGain?.connect(this.remoteMusicDest);
        this.guideVocalGain?.connect(this.remoteMusicDest);
      }
    }
    return {
      voiceStream: this.remoteVoiceDest.stream,
      musicStream: this.remoteMusicDest.stream,
      sampleRate: ctx.sampleRate,
    };
  }

  /**
   * Inyecta bloques PCM provenientes del tap lock-free de KANTOK Native Audio Engine
   * directamente a los destinos MediaStream de Remote Companion (WebRTC), SIN conectarse
   * jamás a ctx.destination (cero audio duplicado en el PC y 0.00 ms añadidos a ASIO).
   */
  public injectNativeCompanionAudio(
    voiceSamples: Float32Array,
    musicSamples: Float32Array,
    sampleRate: number
  ): void {
    if (!this.ctx || voiceSamples.length === 0) return;
    if (!this.remoteVoiceDest || !this.remoteMusicDest) return;
    const frames = Math.min(voiceSamples.length, musicSamples.length);
    if (frames <= 0) return;

    const sr = Math.max(8000, Math.min(192000, sampleRate || this.ctx.sampleRate));
    const voiceBuf = this.ctx.createBuffer(1, frames, sr);
    voiceBuf.getChannelData(0).set(voiceSamples.subarray(0, frames));

    const musicBuf = this.ctx.createBuffer(1, frames, sr);
    musicBuf.getChannelData(0).set(musicSamples.subarray(0, frames));

    const now = this.ctx.currentTime;
    // Mantener cola corta (~25 ms) y evitar deriva acumulada
    if (this.nextNativeTapTime < now + 0.008 || this.nextNativeTapTime > now + 0.14) {
      this.nextNativeTapTime = now + 0.02;
    }

    const vSrc = this.ctx.createBufferSource();
    vSrc.buffer = voiceBuf;
    vSrc.connect(this.remoteVoiceDest);
    vSrc.start(this.nextNativeTapTime);

    const mSrc = this.ctx.createBufferSource();
    mSrc.buffer = musicBuf;
    mSrc.connect(this.remoteMusicDest);
    mSrc.start(this.nextNativeTapTime);

    this.nextNativeTapTime += frames / sr;
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stopTrack();
    this.stopCalibrationTone();
    this.stopMicrophoneStream();
    if (this.ctx) {
      await this.ctx.close();
      this.ctx = null;
    }
    this.workletLoaded = false;
  }
}

function detectPlatformSummary(): string {
  const ua = navigator.userAgent;
  let os = 'Desconocido';
  if (/Windows/i.test(ua)) os = 'Windows (WASAPI)';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS (CoreAudio / WebKit)';
  else if (/Mac OS X/i.test(ua)) os = 'macOS (CoreAudio)';
  else if (/Android/i.test(ua)) os = 'Android (AAudio / OpenSL ES)';
  else if (/Linux/i.test(ua)) os = 'Linux (PipeWire / PulseAudio)';

  let browser = 'Navegador';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome / Chromium';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  return `${os} · ${browser}`;
}
