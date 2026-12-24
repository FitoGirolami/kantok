/**
 * Calibrador real de latencia ida y vuelta (Round-Trip Latency, RTL)
 * mediante emisión de un pulso de prueba breve (click / chirp de 2 kHz)
 * y detección del pico de llegada en el bus de entrada del micrófono.
 *
 * Permite medir la latencia hardware + SO + navegador real en el dispositivo
 * del usuario (acercando auricular al micrófono o usando cable loopback).
 */

export interface LatencyMeasurementResult {
  success: boolean;
  roundTripMs: number | null;
  peakRatio: number;
  message: string;
}

export async function runAcousticLatencyMeasurement(
  ctx: AudioContext,
  micAnalyser: AnalyserNode,
  destination: AudioNode
): Promise<LatencyMeasurementResult> {
  if (ctx.state !== 'running') {
    await ctx.resume();
  }

  const timeBuffer = new Float32Array(micAnalyser.fftSize);

  // 1. Medir piso de ruido ambiente durante 150 ms
  let ambientPeak = 0.002;
  const ambientStart = performance.now();
  while (performance.now() - ambientStart < 150) {
    micAnalyser.getFloatTimeDomainData(timeBuffer);
    for (let i = 0; i < timeBuffer.length; i++) {
      const a = Math.abs(timeBuffer[i]);
      if (a > ambientPeak) ambientPeak = a;
    }
    await sleepMs(10);
  }

  const triggerThreshold = Math.max(0.06, ambientPeak * 3.5);

  // 2. Emitir un burst corto de 1.8 kHz (6 ms) para alta detectabilidad acústica
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = 1850;

  const now = ctx.currentTime;
  env.gain.setValueAtTime(0.0001, now);
  env.gain.linearRampToValueAtTime(0.75, now + 0.001);
  env.gain.exponentialRampToValueAtTime(0.0001, now + 0.009);

  osc.connect(env);
  env.connect(destination);

  const emitPerfMs = performance.now();
  osc.start(now);
  osc.stop(now + 0.012);

  // 3. Escuchar llegada del impulso durante máximo 380 ms
  const maxListenMs = 380;
  let detectedAtMs: number | null = null;
  let maxDetectedPeak = 0;

  while (performance.now() - emitPerfMs < maxListenMs) {
    micAnalyser.getFloatTimeDomainData(timeBuffer);
    let framePeak = 0;
    for (let i = 0; i < timeBuffer.length; i++) {
      const a = Math.abs(timeBuffer[i]);
      if (a > framePeak) framePeak = a;
    }
    if (framePeak > maxDetectedPeak) maxDetectedPeak = framePeak;

    const elapsed = performance.now() - emitPerfMs;
    // Ignorar primeros 8 ms para evitar falsos positivos instantáneos
    if (elapsed >= 8 && framePeak >= triggerThreshold) {
      detectedAtMs = elapsed;
      break;
    }
    await sleepMs(2);
  }

  const peakRatio = maxDetectedPeak / Math.max(ambientPeak, 0.0005);

  if (detectedAtMs === null) {
    return {
      success: false,
      roundTripMs: null,
      peakRatio,
      message:
        'No se detectó el pulso de retorno en el micrófono. Acerca el auricular al micrófono o verifica que el micrófono esté activo y sin silencio.',
    };
  }

  return {
    success: true,
    roundTripMs: Number(detectedAtMs.toFixed(1)),
    peakRatio: Number(peakRatio.toFixed(1)),
    message: `Pulso detectado en ${detectedAtMs.toFixed(1)} ms (relación señal/ruido ${peakRatio.toFixed(1)}x).`,
  };
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
