import { Waves, Volume2, VolumeX } from 'lucide-react';
import { midiToFrequency, midiToNoteParts } from '../dsp/musicTheory';
import type { CalibrationConfig, CalibrationWaveform } from '../types/audio';

interface CalibrationLabProps {
  config: CalibrationConfig;
  onChange: (partial: Partial<CalibrationConfig>) => void;
}

const CALIBRATION_NOTES = [
  { midi: 52, label: 'E3 (Mi 3 · 164.8 Hz)' },
  { midi: 57, label: 'A3 (La 3 · 220.0 Hz)' },
  { midi: 60, label: 'C4 (Do 4 · 261.6 Hz)' },
  { midi: 62, label: 'D4 (Re 4 · 293.7 Hz)' },
  { midi: 64, label: 'E4 (Mi 4 · 329.6 Hz)' },
  { midi: 67, label: 'G4 (Sol 4 · 392.0 Hz)' },
  { midi: 69, label: 'A4 (La 4 · 440.0 Hz)' },
  { midi: 72, label: 'C5 (Do 5 · 523.3 Hz)' },
];

export function CalibrationLab({ config, onChange }: CalibrationLabProps) {
  const baseFreq = midiToFrequency(config.midiNote);
  const actualFreq = baseFreq * Math.pow(2, config.detuneCents / 1200);
  const parts = midiToNoteParts(config.midiNote);

  return (
    <section className="rack-card" aria-label="Laboratorio de calibración con señal sintética">
      <div className="rack-header">
        <h2 className="rack-title">
          <Waves size={17} />
          GENERADOR DE CALIBRACIÓN SINTÉTICA (PRUEBA REPRODUCIBLE)
        </h2>
        <button
          type="button"
          className={`btn btn-sm ${config.enabled ? 'btn-active-green' : ''}`}
          onClick={() => onChange({ enabled: !config.enabled })}
        >
          {config.enabled ? 'Señal ACTIVA → Detector f₀' : 'Activar señal sintética'}
        </button>
      </div>

      <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '0 0 12px' }}>
        Inyecta una onda de referencia exacta directo al <code>AudioWorklet</code> para validar la
        precisión de YIN y McLeod en Hz y cents sin depender de un micrófono físico.
      </p>

      <div className="mixer-channels">
        <div>
          <label className="field-label" htmlFor="calib-note">
            Nota de referencia
          </label>
          <select
            id="calib-note"
            className="studio-select"
            value={config.midiNote}
            onChange={(e) => onChange({ midiNote: Number(e.target.value) })}
          >
            {CALIBRATION_NOTES.map((n) => (
              <option key={n.midi} value={n.midi}>
                {n.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="field-label" htmlFor="calib-wave">
            Tipo de señal
          </label>
          <select
            id="calib-wave"
            className="studio-select"
            value={config.waveform}
            onChange={(e) => onChange({ waveform: e.target.value as CalibrationWaveform })}
          >
            <option value="vocal_formant">Vocal sintética /a/ (3 formantes)</option>
            <option value="sine">Senoide pura (referencia teórica)</option>
            <option value="sawtooth">Diente de sierra (armónicos completos)</option>
          </select>
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        <div className="time-row" style={{ marginBottom: 6 }}>
          <span className="field-label" style={{ margin: 0 }}>
            Desafinación controlada (cents):{' '}
            <strong>
              {config.detuneCents >= 0 ? '+' : ''}
              {config.detuneCents} c
            </strong>
          </span>
          <span style={{ fontFamily: 'var(--font-mono)' }}>
            {parts.noteNameEn}
            {parts.octave} → {actualFreq.toFixed(2)} Hz
          </span>
        </div>
        <input
          type="range"
          className="studio-slider"
          min={-50}
          max={50}
          step={1}
          value={config.detuneCents}
          onChange={(e) => onChange({ detuneCents: Number(e.target.value) })}
          aria-label="Desafinación en cents de la señal sintética"
        />
      </div>

      <div className="btn-row" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onChange({ detuneCents: 0 })}
        >
          Centrar (0 c)
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onChange({ detuneCents: -25 })}
        >
          -25 c
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onChange({ detuneCents: 25 })}
        >
          +25 c
        </button>
        <button
          type="button"
          className={`btn btn-sm ${config.audibleMonitor ? 'btn-active-green' : ''}`}
          onClick={() => onChange({ audibleMonitor: !config.audibleMonitor })}
        >
          {config.audibleMonitor ? <Volume2 size={13} /> : <VolumeX size={13} />}
          {config.audibleMonitor ? 'Audio audible ON' : 'Silencioso (solo análisis)'}
        </button>
      </div>
    </section>
  );
}
