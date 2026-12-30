/**
 * KANTOK Pitch Engine — AudioWorkletProcessor en tiempo real (TD-PSOLA zero-allocation).
 *
 * Implementa corrección vocal real en el hilo dedicado de audio:
 * - Detección continua f0 (YIN optimizado, hop 256 muestras)
 * - Síntesis TD-PSOLA sincronizada por época con preservación de formantes
 * - Tratamiento diferenciado de consonantes / respiraciones / segmentos sin voz
 * - Seguimiento de melodía ROCKVOX (con adaptación de octava) o escala / cromática
 * - Preservación de vibrato controlada por naturalness (0..100%)
 * - Bypass real e inmediato cuando enabled=false o intensity=0%
 */

const BUF_SIZE = 4096;
const BUF_MASK = BUF_SIZE - 1;
const STD_PROFILE = {
  yinWindow: 1024,
  yinHop: 256,
  analysisDelay: 680,
  outCenter: 680,
  maxHalfW: 660,
  minFreq: 73,
};
const LIVE_PROFILE = {
  yinWindow: 1024, // Mira hacia atrás en inBuf (0 ms extra de retardo de salida), cubre hasta ~95 Hz
  yinHop: 128, // Actualización f0 cada 1 quantum (2.67 ms @ 48 kHz)
  analysisDelay: 320,
  outCenter: 320,
  maxHalfW: 308,
  minFreq: 95,
};

const SCALE_INTERVALS = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor_pentatonic: [0, 3, 5, 7, 10],
  major_pentatonic: [0, 2, 4, 7, 9],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

const KEY_TO_PC = {
  C: 0,
  'C#': 1,
  D: 2,
  'D#': 3,
  E: 4,
  F: 5,
  'F#': 6,
  G: 7,
  'G#': 8,
  A: 9,
  'A#': 10,
  B: 11,
};

class KantokPitchCorrectorWorklet extends AudioWorkletProcessor {
  constructor() {
    super();

    this.enabled = false;
    this.mode = 'scale'; // 'melody' | 'scale' | 'chromatic'
    this.keyPc = 4; // E
    this.scaleMask = new Uint8Array(12);
    this.setScale('E', 'minor');

    this.intensity = 70;
    this.retuneSpeedMs = 55;
    this.naturalness = 60;
    this.octaveAdapt = true;
    this.formantPreserve = true;
    this.voicePitchShiftSemitones = 0;
    this.formantShiftSemitones = 0;
    this.noiseGateDb = -48;
    this.minRms = Math.pow(10, this.noiseGateDb / 20);

    // Perfil de ventana DSP activo (Standard 28.33 ms vs Live 12.00 ms @ 48 kHz)
    this.liveMode = false;
    this.yinWindow = STD_PROFILE.yinWindow;
    this.yinHop = STD_PROFILE.yinHop;
    this.analysisDelay = STD_PROFILE.analysisDelay;
    this.outCenter = STD_PROFILE.outCenter;
    this.maxHalfW = STD_PROFILE.maxHalfW;
    this.minFreq = STD_PROFILE.minFreq;
    this.totalAlgoDelay = this.analysisDelay + this.outCenter;

    // Referencia melódica externa (melody.json)
    this.melodyMidi = null;
    this.melodyConfidence = 0;

    // Buffers preasignados (cero asignaciones en process())
    this.inBuf = new Float32Array(BUF_SIZE);
    this.outBuf = new Float32Array(BUF_SIZE);
    this.normBuf = new Float32Array(BUF_SIZE);
    this.yinFrame = new Float32Array(STD_PROFILE.yinWindow >> 1);
    this.yinBuf = new Float32Array(STD_PROFILE.yinWindow >> 1);

    this.writePos = 0;
    this.samplesSinceYin = 0;
    this.totalSamples = 0;
    this.telemetryCounter = 0;

    this.currentFreqHz = null;
    this.smoothedPeriod = 220;
    this.baselineMidi = null;
    this.smoothedRatio = 1.0;
    this.targetFreqHz = null;
    this.appliedCents = 0;
    this.lastRefSource = 'none';

    this.synthCountdown = 0;
    this.lastEpochPos = 0;
    this.wetMix = 0;
    this.activeMix = 0;
    this.voicedHoldHops = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'config') {
        if (typeof msg.enabled === 'boolean') this.enabled = msg.enabled;
        if (msg.mode === 'melody' || msg.mode === 'scale' || msg.mode === 'chromatic') {
          this.mode = msg.mode;
        }
        if (typeof msg.key === 'string' && typeof msg.scale === 'string') {
          this.setScale(msg.key, msg.scale);
        }
        if (typeof msg.intensity === 'number') {
          this.intensity = Math.max(0, Math.min(100, msg.intensity));
        }
        if (typeof msg.retuneSpeedMs === 'number') {
          this.retuneSpeedMs = Math.max(8, Math.min(250, msg.retuneSpeedMs));
        }
        if (typeof msg.naturalness === 'number') {
          this.naturalness = Math.max(0, Math.min(100, msg.naturalness));
        }
        if (typeof msg.octaveAdapt === 'boolean') this.octaveAdapt = msg.octaveAdapt;
        if (typeof msg.formantPreserve === 'boolean') this.formantPreserve = msg.formantPreserve;
        if (typeof msg.voicePitchShiftSemitones === 'number') {
          this.voicePitchShiftSemitones = Math.max(-12, Math.min(12, msg.voicePitchShiftSemitones));
        }
        if (typeof msg.formantShiftSemitones === 'number') {
          this.formantShiftSemitones = Math.max(-6, Math.min(6, msg.formantShiftSemitones));
        }
        if (typeof msg.noiseGateDb === 'number') {
          this.noiseGateDb = Math.max(-72, Math.min(-20, msg.noiseGateDb));
          this.minRms = Math.pow(10, this.noiseGateDb / 20);
        }
        if (typeof msg.liveMode === 'boolean' && msg.liveMode !== this.liveMode) {
          this.applyLatencyProfile(msg.liveMode);
        }
      } else if (msg.type === 'melody') {
        this.melodyMidi = typeof msg.midiNote === 'number' ? msg.midiNote : null;
        this.melodyConfidence = typeof msg.confidence === 'number' ? msg.confidence : 0;
      }
    };
  }

  applyLatencyProfile(live) {
    this.liveMode = Boolean(live);
    const p = this.liveMode ? LIVE_PROFILE : STD_PROFILE;
    this.yinWindow = p.yinWindow;
    this.yinHop = p.yinHop;
    this.analysisDelay = p.analysisDelay;
    this.outCenter = p.outCenter;
    this.maxHalfW = p.maxHalfW;
    this.minFreq = p.minFreq;
    this.totalAlgoDelay = p.analysisDelay + p.outCenter;
    // Limpiar acumuladores PSOLA para evitar artefactos al cambiar de ventana
    this.outBuf.fill(0);
    this.normBuf.fill(0);
    this.lastEpochPos = 0;
    this.synthCountdown = 0;
    this.samplesSinceYin = 0;
  }

  setScale(key, scaleId) {
    const root = KEY_TO_PC[key] !== undefined ? KEY_TO_PC[key] : 4;
    const intervals = SCALE_INTERVALS[scaleId] || SCALE_INTERVALS.minor;
    this.keyPc = root;
    this.scaleMask.fill(0);
    for (let i = 0; i < intervals.length; i++) {
      this.scaleMask[(root + intervals[i]) % 12] = 1;
    }
  }

  findNearestScaleMidi(midiFloat) {
    const center = Math.round(midiFloat);
    let bestMidi = center;
    let bestDist = 1e9;
    for (let offset = -12; offset <= 12; offset++) {
      const cand = center + offset;
      const pc = ((cand % 12) + 12) % 12;
      if (this.scaleMask[pc] === 0) continue;
      const dist = Math.abs(cand - midiFloat);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = cand;
      }
    }
    return bestMidi;
  }

  detectYinFast() {
    // Submuestreo 2x para reducir 4x la carga de CPU en el hilo de AudioWorklet
    const start = this.writePos - this.yinWindow;
    const dsLen = this.yinWindow >> 1;
    const dsRate = sampleRate * 0.5;
    let sumSq = 0;
    for (let i = 0; i < dsLen; i++) {
      const a = this.inBuf[(start + i * 2) & BUF_MASK];
      const b = this.inBuf[(start + i * 2 + 1) & BUF_MASK];
      const s = (a + b) * 0.5;
      this.yinFrame[i] = s;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / dsLen);
    if (rms < this.minRms) return { freq: null, clarity: 0 };

    const halfN = dsLen >> 1;
    const minLag = Math.max(2, Math.floor(dsRate / 950));
    const maxLag = Math.min(halfN - 1, Math.ceil(dsRate / this.minFreq));
    if (maxLag <= minLag) return { freq: null, clarity: 0 };

    const yin = this.yinBuf;
    yin[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= maxLag; tau++) {
      let diffSum = 0;
      for (let j = 0; j < halfN; j++) {
        const d = this.yinFrame[j] - this.yinFrame[j + tau];
        diffSum += d * d;
      }
      runningSum += diffSum;
      yin[tau] = runningSum > 0 ? (diffSum * tau) / runningSum : 1;
    }

    let tauEst = -1;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (yin[tau] < 0.16) {
        while (tau + 1 <= maxLag && yin[tau + 1] < yin[tau]) tau++;
        tauEst = tau;
        break;
      }
    }
    if (tauEst === -1) {
      let minVal = 1;
      let bestTau = -1;
      for (let tau = minLag; tau <= maxLag; tau++) {
        if (yin[tau] < minVal) {
          minVal = yin[tau];
          bestTau = tau;
        }
      }
      if (bestTau !== -1 && minVal < 0.34) tauEst = bestTau;
      else return { freq: null, clarity: Math.max(0, 1 - minVal) };
    }

    let betterTau = tauEst;
    if (tauEst > minLag && tauEst < maxLag) {
      const s0 = yin[tauEst - 1];
      const s1 = yin[tauEst];
      const s2 = yin[tauEst + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (Math.abs(denom) > 1e-12) {
        const shift = (s2 - s0) / denom;
        if (Math.abs(shift) <= 1) betterTau = tauEst + shift;
      }
    }

    const freq = dsRate / betterTau;
    const clarity = Math.max(0, Math.min(1, 1 - yin[tauEst]));
    if (!Number.isFinite(freq) || freq < this.minFreq || freq > 950) return { freq: null, clarity: 0 };
    return { freq, clarity };
  }

  runPitchAnalysis() {
    const est = this.detectYinFast();
    const hopSec = this.yinHop / sampleRate;

    if (est.freq === null || est.clarity < 0.66) {
      if (this.voicedHoldHops > 0) {
        this.voicedHoldHops--;
        return;
      }
      this.currentFreqHz = null;
      this.targetFreqHz = null;
      this.appliedCents = 0;
      this.lastRefSource = 'none';
      this.smoothedRatio += (1.0 - this.smoothedRatio) * 0.2;
      return;
    }
    this.voicedHoldHops = Math.max(6, Math.min(22, Math.round(0.05 / hopSec)));

    let freq = est.freq;
    if (this.currentFreqHz !== null) {
      const rPrev = freq / this.currentFreqHz;
      if (rPrev > 1.85 && rPrev < 2.15 && est.clarity < 0.9) freq *= 0.5;
      else if (rPrev > 0.45 && rPrev < 0.55 && est.clarity < 0.9) freq *= 2.0;
    }

    this.currentFreqHz = freq;
    const rawPeriod = Math.max(48, Math.min(this.maxHalfW, sampleRate / freq));
    this.smoothedPeriod = this.smoothedPeriod * 0.65 + rawPeriod * 0.35;

    const detectedMidi = 69 + 12 * Math.log2(freq / 440);
    if (this.baselineMidi === null || Math.abs(detectedMidi - this.baselineMidi) > 0.75) {
      this.baselineMidi = detectedMidi;
    } else {
      const baseAlpha = 1 - Math.exp(-hopSec / 0.22);
      this.baselineMidi += (detectedMidi - this.baselineMidi) * baseAlpha;
    }

    let targetMidi = Math.round(detectedMidi);
    let source = 'chromatic';

    if (this.mode === 'melody' && this.melodyMidi !== null && this.melodyConfidence >= 0.45) {
      let refMidi = this.melodyMidi;
      if (this.octaveAdapt) {
        while (refMidi - this.baselineMidi > 6) refMidi -= 12;
        while (this.baselineMidi - refMidi > 6) refMidi += 12;
      }
      if (Math.abs(refMidi - this.baselineMidi) <= 5.0) {
        targetMidi = refMidi;
        source = 'melody';
      } else {
        targetMidi = this.findNearestScaleMidi(this.baselineMidi);
        source = 'scale';
      }
    } else if (this.mode === 'scale' || this.mode === 'melody') {
      targetMidi = this.findNearestScaleMidi(this.baselineMidi);
      source = 'scale';
    }

    this.lastRefSource = source;

    const natFactor = this.naturalness / 100;
    const vibDelta = Math.max(-0.6, Math.min(0.6, detectedMidi - this.baselineMidi));
    const preservedVib = vibDelta * natFactor;

    let errSt = targetMidi + preservedVib - detectedMidi;
    const deadZone = natFactor * 0.035;
    if (Math.abs(errSt) <= deadZone) errSt = 0;
    else if (deadZone > 0) errSt -= Math.sign(errSt) * deadZone;

    const intensityFactor = this.enabled ? this.intensity / 100 : 0;
    const correctionShift = errSt * intensityFactor;
    const voiceShift = Math.max(-12, Math.min(12, this.voicePitchShiftSemitones || 0));
    const totalShift = correctionShift + voiceShift;
    const desiredRatio = Math.max(0.45, Math.min(2.25, Math.pow(2, totalShift / 12)));

    const tauSec = Math.max(0.006, this.retuneSpeedMs / 1000);
    const speedAlpha = 1 - Math.exp(-hopSec / tauSec);
    this.smoothedRatio += (desiredRatio - this.smoothedRatio) * speedAlpha;

    this.targetFreqHz = 440 * Math.pow(2, (targetMidi + voiceShift - 69) / 12);
    this.appliedCents = 1200 * Math.log2(this.smoothedRatio);
  }

  placePsolaGrain(outWriteBase, fracOffset) {
    const T0 = Math.max(48, Math.min(this.maxHalfW, this.smoothedPeriod));
    const halfW = Math.min(this.maxHalfW, Math.round(T0));
    const readCenter = this.writePos - this.analysisDelay;

    if (this.lastEpochPos === 0 || Math.abs(readCenter - this.lastEpochPos) > T0 * 3) {
      this.lastEpochPos = readCenter;
    } else {
      const steps = Math.round((readCenter - this.lastEpochPos) / T0);
      this.lastEpochPos += steps * T0;
    }

    const searchRad = Math.max(4, Math.floor(T0 * 0.15));
    const centerEpoch = Math.round(this.lastEpochPos);
    let bestEpoch = centerEpoch;
    let bestVal = -1e9;
    for (let off = -searchRad; off <= searchRad; off++) {
      const v = this.inBuf[(centerEpoch + off) & BUF_MASK];
      if (v > bestVal) {
        bestVal = v;
        bestEpoch = centerEpoch + off;
      }
    }
    const epM1 = this.inBuf[(bestEpoch - 1) & BUF_MASK];
    const ep0 = this.inBuf[bestEpoch & BUF_MASK];
    const epP1 = this.inBuf[(bestEpoch + 1) & BUF_MASK];
    const epDen = 2 * (epM1 - 2 * ep0 + epP1);
    let exactEpoch = bestEpoch;
    if (Math.abs(epDen) > 1e-12) {
      const shift = (epM1 - epP1) / epDen;
      if (Math.abs(shift) <= 0.5) exactEpoch = bestEpoch + shift;
    }
    this.lastEpochPos = exactEpoch;

    const outCenter = outWriteBase + this.outCenter;
    const readStep = this.formantPreserve
      ? Math.max(0.68, Math.min(1.48, Math.pow(2, (this.formantShiftSemitones || 0) / 12)))
      : this.smoothedRatio;

    if (Math.abs(readStep - 1.0) < 1e-4) {
      for (let k = -halfW; k <= halfW; k++) {
        const w = 0.5 * (1 + Math.cos((Math.PI * k) / halfW));
        const srcPos = exactEpoch + k + fracOffset;
        const i0 = Math.floor(srcPos);
        const f = srcPos - i0;
        const s0 = this.inBuf[i0 & BUF_MASK];
        const s1 = this.inBuf[(i0 + 1) & BUF_MASK];
        const oIdx = (outCenter + k) & BUF_MASK;
        this.outBuf[oIdx] += (s0 + (s1 - s0) * f) * w;
        this.normBuf[oIdx] += w;
      }
    } else {
      for (let k = -halfW; k <= halfW; k++) {
        const w = 0.5 * (1 + Math.cos((Math.PI * k) / halfW));
        const srcPos = exactEpoch + (k + fracOffset) * readStep;
        const i0 = Math.floor(srcPos);
        const f = srcPos - i0;
        const s0 = this.inBuf[i0 & BUF_MASK];
        const s1 = this.inBuf[(i0 + 1) & BUF_MASK];
        const oIdx = (outCenter + k) & BUF_MASK;
        this.outBuf[oIdx] += (s0 + (s1 - s0) * f) * w;
        this.normBuf[oIdx] += w;
      }
    }
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const inCh = input[0];
    const outCh = output[0];
    const len = inCh.length;

    const isEffectActive =
      (this.enabled && this.intensity > 0.001) ||
      Math.abs(this.voicePitchShiftSemitones || 0) > 0.05 ||
      Math.abs(this.formantShiftSemitones || 0) > 0.05;
    const targetActiveMix = isEffectActive ? 1.0 : 0.0;
    const rampStep = 1 / (sampleRate * 0.008);

    for (let i = 0; i < len; i++) {
      const x = inCh[i];
      this.inBuf[this.writePos & BUF_MASK] = x;

      this.samplesSinceYin++;
      if (this.totalSamples >= this.yinWindow && this.samplesSinceYin >= this.yinHop) {
        this.samplesSinceYin = 0;
        this.runPitchAnalysis();
      }

      if (this.totalSamples >= this.totalAlgoDelay) {
        if (this.synthCountdown <= 0) {
          this.placePsolaGrain(this.writePos, -this.synthCountdown);
          const T0 = Math.max(48, Math.min(this.maxHalfW, this.smoothedPeriod));
          const T1 = Math.max(32, T0 / this.smoothedRatio);
          this.synthCountdown += T1;
        }
        this.synthCountdown -= 1;
      }

      const outIdx = this.writePos & BUF_MASK;
      const wSum = this.normBuf[outIdx];
      const psolaSample = wSum > 0.05 ? this.outBuf[outIdx] / Math.max(wSum, 0.5) : 0;
      this.outBuf[outIdx] = 0;
      this.normBuf[outIdx] = 0;

      const dryAligned = this.inBuf[(this.writePos - this.totalAlgoDelay) & BUF_MASK];

      const wantPsola =
        isEffectActive &&
        this.currentFreqHz !== null &&
        (Math.abs(this.smoothedRatio - 1.0) > 0.001 ||
          Math.abs(this.formantShiftSemitones || 0) > 0.05);
      const targetWet = wantPsola ? 1.0 : 0.0;
      if (this.wetMix < targetWet) this.wetMix = Math.min(targetWet, this.wetMix + rampStep);
      else if (this.wetMix > targetWet) this.wetMix = Math.max(targetWet, this.wetMix - rampStep);

      const processedSignal = dryAligned * (1 - this.wetMix) + psolaSample * this.wetMix;

      if (this.activeMix < targetActiveMix) {
        this.activeMix = Math.min(targetActiveMix, this.activeMix + rampStep);
      } else if (this.activeMix > targetActiveMix) {
        this.activeMix = Math.max(targetActiveMix, this.activeMix - rampStep);
      }

      if (this.activeMix <= 0.0001) {
        outCh[i] = x;
      } else if (this.activeMix >= 0.9999) {
        outCh[i] = processedSignal;
      } else {
        outCh[i] = x * (1 - this.activeMix) + processedSignal * this.activeMix;
      }

      this.writePos++;
      this.totalSamples++;
    }

    // Enviar telemetría a ~25 Hz para no saturar MessagePort
    this.telemetryCounter += len;
    if (this.telemetryCounter >= 1920) {
      this.telemetryCounter = 0;
      this.port.postMessage({
        type: 'telemetry',
        inputFreqHz: this.currentFreqHz,
        targetFreqHz: this.targetFreqHz,
        appliedCents: Number(this.appliedCents.toFixed(1)),
        pitchRatio: Number(this.smoothedRatio.toFixed(5)),
        voiced: this.currentFreqHz !== null,
        unvoicedBypass: this.currentFreqHz === null,
        bypassed: !isEffectActive,
        algorithmicLatencyMs: isEffectActive
          ? Number(((this.totalAlgoDelay / sampleRate) * 1000).toFixed(2))
          : 0,
        referenceSource: this.lastRefSource,
      });
    }

    return true;
  }
}

registerProcessor('kantok-pitch-corrector', KantokPitchCorrectorWorklet);
