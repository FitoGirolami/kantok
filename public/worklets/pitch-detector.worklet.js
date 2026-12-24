/**
 * ROCK & VOZ — AudioWorkletProcessor de Detección de Frecuencia Fundamental (f0)
 *
 * Implementa YIN (de Cheveigné & Kawahara, 2002) y MPM (McLeod & Wyvill, 2005)
 * en el hilo dedicado de audio con buffers preasignados (cero asignaciones en process()).
 *
 * Compatible con GitHub Pages sin requerir SharedArrayBuffer ni cabeceras COOP/COEP.
 */

const WINDOW_SIZE = 2048;
const HOP_SIZE = 512; // ~10.67 ms a 48 kHz

class RockVozPitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    this.algorithm = 'yin'; // 'yin' | 'mpm'
    this.yinThreshold = 0.15;
    this.mpmCutoff = 0.88;
    this.mpmClarityThreshold = 0.72;
    this.minFreq = 65;
    this.maxFreq = 1100;
    this.noiseGateDb = -48;
    this.minRms = Math.pow(10, this.noiseGateDb / 20);

    // Buffers preasignados para evitar pausas de GC en el hilo de audio
    this.ringBuffer = new Float32Array(WINDOW_SIZE);
    this.analysisBuffer = new Float32Array(WINDOW_SIZE);
    this.workBuffer = new Float32Array(WINDOW_SIZE); // YIN CMNDF o MPM NSDF
    this.keyMaxLags = new Int32Array(256);
    this.keyMaxVals = new Float32Array(256);

    this.writeIndex = 0;
    this.samplesSinceLastAnalysis = 0;
    this.totalSamplesCollected = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'config') {
        if (msg.algorithm === 'yin' || msg.algorithm === 'mpm') {
          this.algorithm = msg.algorithm;
        }
        if (typeof msg.yinThreshold === 'number') {
          this.yinThreshold = Math.max(0.05, Math.min(0.4, msg.yinThreshold));
        }
        if (typeof msg.noiseGateDb === 'number') {
          this.noiseGateDb = Math.max(-80, Math.min(-15, msg.noiseGateDb));
          this.minRms = Math.pow(10, this.noiseGateDb / 20);
        }
        if (typeof msg.minFreq === 'number') {
          this.minFreq = Math.max(45, Math.min(300, msg.minFreq));
        }
        if (typeof msg.maxFreq === 'number') {
          this.maxFreq = Math.max(400, Math.min(1800, msg.maxFreq));
        }
      }
    };
  }

  linearToDb(val) {
    if (val <= 1e-6) return -96;
    const db = 20 * Math.log10(val);
    return db < -96 ? -96 : db;
  }

  detectYin(buf) {
    const halfN = WINDOW_SIZE >> 1;
    const minLag = Math.max(2, Math.floor(sampleRate / this.maxFreq));
    const maxLag = Math.min(halfN - 1, Math.ceil(sampleRate / this.minFreq));
    if (maxLag <= minLag) return { frequency: null, clarity: 0 };

    const yin = this.workBuffer;
    yin[0] = 1;
    let runningSum = 0;

    for (let tau = 1; tau <= maxLag; tau++) {
      let diffSum = 0;
      for (let j = 0; j < halfN; j++) {
        const d = buf[j] - buf[j + tau];
        diffSum += d * d;
      }
      runningSum += diffSum;
      yin[tau] = runningSum > 0 ? (diffSum * tau) / runningSum : 1;
    }

    let tauEstimate = -1;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (yin[tau] < this.yinThreshold) {
        while (tau + 1 <= maxLag && yin[tau + 1] < yin[tau]) {
          tau++;
        }
        tauEstimate = tau;
        break;
      }
    }

    if (tauEstimate === -1) {
      let minVal = 1;
      let bestTau = -1;
      for (let tau = minLag; tau <= maxLag; tau++) {
        if (yin[tau] < minVal) {
          minVal = yin[tau];
          bestTau = tau;
        }
      }
      if (bestTau !== -1 && minVal < 0.32) {
        tauEstimate = bestTau;
      } else {
        return { frequency: null, clarity: Math.max(0, 1 - minVal) };
      }
    }

    let betterTau = tauEstimate;
    if (tauEstimate > minLag && tauEstimate < maxLag) {
      const s0 = yin[tauEstimate - 1];
      const s1 = yin[tauEstimate];
      const s2 = yin[tauEstimate + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (Math.abs(denom) > 1e-12) {
        const shift = (s2 - s0) / denom;
        if (Math.abs(shift) <= 1) {
          betterTau = tauEstimate + shift;
        }
      }
    }

    const frequency = sampleRate / betterTau;
    const clarity = Math.max(0, Math.min(1, 1 - yin[tauEstimate]));
    if (!Number.isFinite(frequency) || frequency < this.minFreq || frequency > this.maxFreq) {
      return { frequency: null, clarity: 0 };
    }
    return { frequency, clarity };
  }

  detectMpm(buf) {
    const n = WINDOW_SIZE;
    const halfN = n >> 1;
    const minLag = Math.max(2, Math.floor(sampleRate / this.maxFreq));
    const maxLag = Math.min(halfN - 1, Math.ceil(sampleRate / this.minFreq));
    if (maxLag <= minLag) return { frequency: null, clarity: 0 };

    const nsdf = this.workBuffer;
    for (let tau = 0; tau <= maxLag; tau++) {
      let acf = 0;
      let m = 0;
      const limit = n - tau;
      for (let j = 0; j < limit; j++) {
        const a = buf[j];
        const b = buf[j + tau];
        acf += a * b;
        m += a * a + b * b;
      }
      nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
    }

    let keyCount = 0;
    let pos = 1;
    while (pos < maxLag && nsdf[pos] > 0) pos++;

    let currentMaxPos = -1;
    let currentMaxVal = -Infinity;
    let globalMaxVal = -Infinity;

    for (let tau = pos; tau <= maxLag; tau++) {
      const val = nsdf[tau];
      if (val > 0) {
        if (val > currentMaxVal) {
          currentMaxVal = val;
          currentMaxPos = tau;
        }
      } else if (currentMaxPos !== -1) {
        if (currentMaxPos >= minLag && keyCount < this.keyMaxLags.length) {
          this.keyMaxLags[keyCount] = currentMaxPos;
          this.keyMaxVals[keyCount] = currentMaxVal;
          keyCount++;
          if (currentMaxVal > globalMaxVal) globalMaxVal = currentMaxVal;
        }
        currentMaxPos = -1;
        currentMaxVal = -Infinity;
      }
    }

    if (currentMaxPos !== -1 && currentMaxPos >= minLag && keyCount < this.keyMaxLags.length) {
      this.keyMaxLags[keyCount] = currentMaxPos;
      this.keyMaxVals[keyCount] = currentMaxVal;
      keyCount++;
      if (currentMaxVal > globalMaxVal) globalMaxVal = currentMaxVal;
    }

    if (keyCount === 0 || globalMaxVal < this.mpmClarityThreshold) {
      return { frequency: null, clarity: Math.max(0, globalMaxVal) };
    }

    const threshold = this.mpmCutoff * globalMaxVal;
    let chosenLag = this.keyMaxLags[0];
    let chosenClarity = this.keyMaxVals[0];
    for (let i = 0; i < keyCount; i++) {
      if (this.keyMaxVals[i] >= threshold) {
        chosenLag = this.keyMaxLags[i];
        chosenClarity = this.keyMaxVals[i];
        break;
      }
    }

    let betterLag = chosenLag;
    if (chosenLag > 1 && chosenLag < maxLag) {
      const y0 = nsdf[chosenLag - 1];
      const y1 = nsdf[chosenLag];
      const y2 = nsdf[chosenLag + 1];
      const denom = 2 * (y0 - 2 * y1 + y2);
      if (Math.abs(denom) > 1e-12) {
        const shift = (y0 - y2) / denom;
        if (Math.abs(shift) <= 1) {
          betterLag = chosenLag + shift;
        }
      }
    }

    const frequency = sampleRate / betterLag;
    if (!Number.isFinite(frequency) || frequency < this.minFreq || frequency > this.maxFreq) {
      return { frequency: null, clarity: 0 };
    }
    return { frequency, clarity: Math.max(0, Math.min(1, chosenClarity)) };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];

    if (!input || input.length === 0 || !input[0]) {
      return true;
    }

    const channel = input[0];
    const outChannel = output && output[0] ? output[0] : null;
    const len = channel.length;

    for (let i = 0; i < len; i++) {
      const sample = channel[i];
      if (outChannel) outChannel[i] = sample;

      this.ringBuffer[this.writeIndex] = sample;
      this.writeIndex = (this.writeIndex + 1) & (WINDOW_SIZE - 1);
    }

    this.totalSamplesCollected += len;
    this.samplesSinceLastAnalysis += len;

    if (this.totalSamplesCollected >= WINDOW_SIZE && this.samplesSinceLastAnalysis >= HOP_SIZE) {
      this.samplesSinceLastAnalysis = 0;

      // Desenrollar ring buffer en orden cronológico y calcular RMS / Peak
      let sumSq = 0;
      let peak = 0;
      let idx = this.writeIndex;
      for (let i = 0; i < WINDOW_SIZE; i++) {
        const s = this.ringBuffer[idx];
        this.analysisBuffer[i] = s;
        sumSq += s * s;
        const absS = s < 0 ? -s : s;
        if (absS > peak) peak = absS;
        idx = (idx + 1) & (WINDOW_SIZE - 1);
      }

      const rms = Math.sqrt(sumSq / WINDOW_SIZE);
      const rmsDb = this.linearToDb(rms);
      const peakDb = this.linearToDb(peak);

      let frequency = null;
      let clarity = 0;

      if (rms >= this.minRms) {
        const result =
          this.algorithm === 'mpm'
            ? this.detectMpm(this.analysisBuffer)
            : this.detectYin(this.analysisBuffer);
        frequency = result.frequency;
        clarity = result.clarity;
      }

      this.port.postMessage({
        type: 'pitch',
        frequency,
        clarity,
        rmsDb,
        peakDb,
        voiced: frequency !== null,
        algorithm: this.algorithm,
        timestampMs: currentTime * 1000,
        sampleRate,
        windowSize: WINDOW_SIZE,
      });
    }

    return true;
  }
}

registerProcessor('rock-voz-pitch-processor', RockVozPitchProcessor);
