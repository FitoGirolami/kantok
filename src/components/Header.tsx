import { Mic, Radio, ShieldCheck, Activity } from 'lucide-react';
import type { LatencyMetrics, SafetyStatus } from '../types/audio';

interface HeaderProps {
  micActive: boolean;
  calibrationActive: boolean;
  latency: LatencyMetrics;
  safety: SafetyStatus;
}

export function Header({ micActive, calibrationActive, latency, safety }: HeaderProps) {
  return (
    <header className="studio-header">
      <div className="brand-group">
        <div className="brand-mark" aria-hidden="true">
          <Mic size={22} />
        </div>
        <div>
          <h1 className="brand-title">
            ROCK <span>&amp;</span> VOZ
          </h1>
          <p className="brand-subtitle">
            Laboratorio de Audio DSP · Fase I · Rock Argentino, Chileno y Latinoamericano
          </p>
        </div>
      </div>

      <div className="header-telemetry">
        <span className={`pill ${micActive ? 'pill-live' : calibrationActive ? 'pill-warn' : ''}`}>
          <span className="dot" />
          {micActive
            ? 'MIC ACTIVO'
            : calibrationActive
              ? 'CALIBRACIÓN SINTÉTICA'
              : 'ENTRADA EN ESPERA'}
        </span>

        <span className={`pill ${safety.monitoringEnabled ? 'pill-warn' : ''}`}>
          <Radio size={13} />
          MONITOR: {safety.monitoringEnabled ? 'ON' : 'OFF'}
        </span>

        <span className="pill">
          <Activity size={13} />
          {latency.sampleRate / 1000} kHz ·{' '}
          {latency.measuredRoundTripMs !== null
            ? `RTL ${latency.measuredRoundTripMs} ms`
            : latency.baseLatencyMs !== null
              ? `BASE ${latency.baseLatencyMs} ms`
              : `Q ${latency.renderQuantumMs} ms`}
        </span>

        <span className="pill pill-live" title="Todo el audio se procesa localmente en el navegador">
          <ShieldCheck size={13} />
          100% LOCAL
        </span>
      </div>
    </header>
  );
}
