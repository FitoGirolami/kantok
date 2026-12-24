import { useState } from 'react';
import { Timer, Download, RefreshCw } from 'lucide-react';
import type { LatencyMetrics } from '../types/audio';
import type { LatencyMeasurementResult } from '../audio/latencyCalibrator';

interface LatencyDiagnosticsProps {
  metrics: LatencyMetrics;
  micActive: boolean;
  onMeasureRoundTrip: () => Promise<LatencyMeasurementResult>;
  onRefreshMetrics: () => void;
}

export function LatencyDiagnostics({
  metrics,
  micActive,
  onMeasureRoundTrip,
  onRefreshMetrics,
}: LatencyDiagnosticsProps) {
  const [measuring, setMeasuring] = useState(false);
  const [lastResult, setLastResult] = useState<LatencyMeasurementResult | null>(null);

  const handleMeasure = async () => {
    setMeasuring(true);
    try {
      const res = await onMeasureRoundTrip();
      setLastResult(res);
    } finally {
      setMeasuring(false);
    }
  };

  const handleExportJson = () => {
    const payload = {
      app: 'ROCK & VOZ — Fase I',
      capturedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      latency: metrics,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rock-y-voz-latency-report-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="rack-card" aria-label="Medición y diagnóstico de latencia">
      <div className="rack-header">
        <h2 className="rack-title">
          <Timer size={17} />
          MEDICIÓN Y DIAGNÓSTICO DE LATENCIA
        </h2>
        <button type="button" className="btn btn-sm" onClick={onRefreshMetrics}>
          <RefreshCw size={12} />
          Actualizar
        </button>
      </div>

      <div className="metrics-grid">
        <div className="metric-box">
          <div className="metric-box-label">Base Latency (Web Audio)</div>
          <div className="metric-box-val">
            {metrics.baseLatencyMs !== null ? `${metrics.baseLatencyMs} ms` : 'N/D'}
          </div>
          <div className="metric-box-sub">Buffer interno de procesamiento</div>
        </div>

        <div className="metric-box">
          <div className="metric-box-label">Output Latency (SO/DAC)</div>
          <div className="metric-box-val">
            {metrics.outputLatencyMs !== null ? `${metrics.outputLatencyMs} ms` : 'No reportado'}
          </div>
          <div className="metric-box-sub">Reportado por driver del sistema</div>
        </div>

        <div className="metric-box">
          <div className="metric-box-label">Quantum AudioWorklet</div>
          <div className="metric-box-val">{metrics.renderQuantumMs} ms</div>
          <div className="metric-box-sub">
            {metrics.renderQuantumFrames} muestras @ {metrics.sampleRate} Hz
          </div>
        </div>

        <div className="metric-box">
          <div className="metric-box-label">Ventana Análisis Pitch</div>
          <div className="metric-box-val">{metrics.analysisWindowMs} ms</div>
          <div className="metric-box-sub">
            {metrics.analysisWindowFrames} muestras (hop {metrics.hopSizeMs} ms, rama paralela)
          </div>
        </div>

        <div className="metric-box">
          <div className="metric-box-label">RTL Estimada (Software)</div>
          <div className="metric-box-val">
            {metrics.estimatedRoundTripMs !== null ? `~${metrics.estimatedRoundTripMs} ms` : 'N/D'}
          </div>
          <div className="metric-box-sub">No incluye Bluetooth ni ADC externo</div>
        </div>

        <div className="metric-box">
          <div className="metric-box-label">RTL Medida (Impulso Real)</div>
          <div
            className="metric-box-val"
            style={{
              color:
                metrics.measuredRoundTripMs === null
                  ? 'var(--text-muted)'
                  : metrics.measuredRoundTripMs <= 35
                    ? 'var(--emerald)'
                    : metrics.measuredRoundTripMs <= 65
                      ? 'var(--amber)'
                      : 'var(--crimson)',
            }}
          >
            {metrics.measuredRoundTripMs !== null ? `${metrics.measuredRoundTripMs} ms` : 'Sin medir'}
          </div>
          <div className="metric-box-sub">
            {metrics.measuredPeakRatio
              ? `SNR pico ${metrics.measuredPeakRatio}x`
              : 'Usa la prueba de pulso abajo'}
          </div>
        </div>
      </div>

      <div
        style={{
          marginTop: 10,
          fontSize: '0.73rem',
          fontFamily: 'var(--font-mono)',
          color: 'var(--text-secondary)',
        }}
      >
        Plataforma: {metrics.platformSummary} · Cross-Origin Isolated:{' '}
        {metrics.crossOriginIsolated ? 'Sí (SAB disponible)' : 'No (modo MessagePort GitHub Pages)'}
      </div>

      <div className="btn-row" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!micActive || measuring}
          onClick={handleMeasure}
        >
          <Timer size={14} />
          {measuring ? 'Emitiendo pulso 1.85 kHz...' : 'Medir latencia real (pulso acústico)'}
        </button>
        <button type="button" className="btn btn-sm" onClick={handleExportJson}>
          <Download size={13} />
          Exportar informe JSON
        </button>
      </div>

      {lastResult && (
        <div
          className={`alert-box ${lastResult.success ? 'alert-info' : 'alert-warn'}`}
          style={{ marginTop: 10 }}
        >
          <div>{lastResult.message}</div>
        </div>
      )}
    </section>
  );
}
