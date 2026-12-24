import {
  Sliders,
  Mic,
  MicOff,
  Headphones,
  AlertTriangle,
  ShieldAlert,
} from 'lucide-react';
import type { MeterLevels, SafetyStatus } from '../types/audio';

interface MixerDeckProps {
  micActive: boolean;
  micVolume: number;
  trackVolume: number;
  meters: MeterLevels;
  safety: SafetyStatus;
  onToggleMic: () => void;
  onMicVolumeChange: (v: number) => void;
  onTrackVolumeChange: (v: number) => void;
  onToggleMonitoring: () => void;
  onToggleEchoCancellation: () => void;
  onNoiseGateChange: (db: number) => void;
  onHighPassChange: (hz: number) => void;
}

function dbToMeterPct(db: number): number {
  const clamped = Math.max(-60, Math.min(0, db));
  return ((clamped + 60) / 60) * 100;
}

export function MixerDeck({
  micActive,
  micVolume,
  trackVolume,
  meters,
  safety,
  onToggleMic,
  onMicVolumeChange,
  onTrackVolumeChange,
  onToggleMonitoring,
  onToggleEchoCancellation,
  onNoiseGateChange,
  onHighPassChange,
}: MixerDeckProps) {
  return (
    <section className="rack-card" aria-label="Consola de mezcla y protección vocal">
      <div className="rack-header">
        <h2 className="rack-title">
          <Sliders size={17} />
          CONSOLA DE MEZCLA, MONITORIZACIÓN Y ANTI-ACOPLE
        </h2>
        <span className="rack-meta">Limitador activo · Master -3 dBFS</span>
      </div>

      <div className="btn-row" style={{ marginBottom: 14 }}>
        <button
          type="button"
          className={`btn ${micActive ? 'btn-active-green' : 'btn-primary'}`}
          onClick={onToggleMic}
        >
          {micActive ? <MicOff size={15} /> : <Mic size={15} />}
          {micActive ? 'Desactivar micrófono' : 'Solicitar acceso al micrófono'}
        </button>

        <button
          type="button"
          className={`btn ${safety.monitoringEnabled ? 'btn-danger' : ''}`}
          disabled={!micActive}
          onClick={onToggleMonitoring}
        >
          <Headphones size={15} />
          {safety.monitoringEnabled
            ? 'Desactivar monitorización vocal'
            : 'Activar monitorización vocal'}
        </button>
      </div>

      {safety.feedbackAutoMuteCount > 0 && (
        <div className="alert-box alert-danger" style={{ marginBottom: 12 }}>
          <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <div>
            <strong>Protección anti-acople disparada ({safety.feedbackAutoMuteCount}x):</strong> se
            silenció automáticamente la monitorización vocal al detectarse realimentación sostenida
            {safety.feedbackFrequencyHz ? ` (~${safety.feedbackFrequencyHz} Hz)` : ''}. Usa
            auriculares cerrados antes de reactivarla.
          </div>
        </div>
      )}

      {safety.monitoringEnabled && (
        <div className="alert-box alert-warn" style={{ marginBottom: 12 }}>
          <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
          <div>
            <strong>Monitorización directa activa:</strong> utiliza auriculares cableados para
            evitar acoples acústicos y reducir la latencia percibida.
          </div>
        </div>
      )}

      <div className="mixer-channels">
        {/* Canal Micrófono */}
        <div className="channel-strip">
          <div className="channel-top">
            <span className="channel-name">CANAL VOZ (MIC)</span>
            <span className="channel-db">{Math.round(micVolume * 100)}%</span>
          </div>
          <input
            type="range"
            className="studio-slider"
            min={0}
            max={1.4}
            step={0.01}
            value={micVolume}
            onChange={(e) => onMicVolumeChange(Number(e.target.value))}
            aria-label="Volumen de entrada de micrófono"
          />
          <div>
            <div className="time-row" style={{ marginBottom: 4 }}>
              <span>VU Entrada</span>
              <span style={{ color: safety.clippingMic ? '#ef4444' : undefined }}>
                {safety.clippingMic
                  ? 'CLIP!'
                  : `${meters.micPeakDb > -90 ? meters.micPeakDb.toFixed(1) : '-∞'} dB`}
              </span>
            </div>
            <div className="vu-bar-bg">
              <div
                className="vu-bar-fill"
                style={{ width: `${dbToMeterPct(meters.micPeakDb)}%` }}
              />
            </div>
          </div>
          <div className="time-row">
            <span>Reducción limitador vocal</span>
            <span>{safety.limiterReductionDb.toFixed(1)} dB</span>
          </div>
        </div>

        {/* Canal Pista */}
        <div className="channel-strip">
          <div className="channel-top">
            <span className="channel-name">CANAL PISTA INSTRUMENTAL</span>
            <span className="channel-db">{Math.round(trackVolume * 100)}%</span>
          </div>
          <input
            type="range"
            className="studio-slider"
            min={0}
            max={1.4}
            step={0.01}
            value={trackVolume}
            onChange={(e) => onTrackVolumeChange(Number(e.target.value))}
            aria-label="Volumen de la pista instrumental"
          />
          <div>
            <div className="time-row" style={{ marginBottom: 4 }}>
              <span>VU Pista</span>
              <span>
                {meters.trackPeakDb > -90 ? `${meters.trackPeakDb.toFixed(1)} dB` : '-∞ dB'}
              </span>
            </div>
            <div className="vu-bar-bg">
              <div
                className="vu-bar-fill"
                style={{ width: `${dbToMeterPct(meters.trackPeakDb)}%` }}
              />
            </div>
          </div>
          <div className="time-row">
            <span>Bus Master</span>
            <span style={{ color: safety.clippingMaster ? '#ef4444' : undefined }}>
              {safety.clippingMaster
                ? 'LIMITANDO'
                : meters.masterPeakDb > -90
                  ? `${meters.masterPeakDb.toFixed(1)} dB`
                  : '-∞ dB'}
            </span>
          </div>
        </div>
      </div>

      {/* Controles DSP preventivos */}
      <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="toggle-row">
          <div>
            <div className="toggle-title">Cancelación de eco del navegador (AEC)</div>
            <div className="toggle-desc">
              Desactivada por defecto para mínima latencia y fidelidad musical. Actívala solo si usas
              altavoces sin auriculares.
            </div>
          </div>
          <button
            type="button"
            className={`btn btn-sm ${safety.echoCancellation ? 'btn-active-green' : ''}`}
            onClick={onToggleEchoCancellation}
          >
            {safety.echoCancellation ? 'AEC ON' : 'AEC OFF'}
          </button>
        </div>

        <div className="mixer-channels">
          <div className="mini-stat">
            <div className="time-row" style={{ marginBottom: 6 }}>
              <span className="mini-stat-label">Puerta de ruido (Detector f₀)</span>
              <span className="channel-db">{safety.noiseGateDb} dB</span>
            </div>
            <input
              type="range"
              className="studio-slider"
              min={-68}
              max={-24}
              step={1}
              value={safety.noiseGateDb}
              onChange={(e) => onNoiseGateChange(Number(e.target.value))}
              aria-label="Umbral de puerta de ruido"
            />
          </div>

          <div className="mini-stat">
            <div className="time-row" style={{ marginBottom: 6 }}>
              <span className="mini-stat-label">Filtro pasa-altos (rumble)</span>
              <span className="channel-db">{safety.highPassHz} Hz</span>
            </div>
            <input
              type="range"
              className="studio-slider"
              min={50}
              max={160}
              step={5}
              value={safety.highPassHz}
              onChange={(e) => onHighPassChange(Number(e.target.value))}
              aria-label="Frecuencia de filtro pasa-altos"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
