import {
  Wand2,
  SlidersHorizontal,
  Sparkles,
  ArrowLeftRight,
  Activity,
  Info,
} from 'lucide-react';
import {
  KANTOK_VOICE_PRESETS,
  type KantokPitchConfig,
  type KantokPitchTelemetry,
  type KantokPresetId,
  type KantokVoiceFxConfig,
  type PitchCorrectionMode,
  type VocalMatchProfile,
} from '../types/kantokVoice';

interface KantokVoicePanelProps {
  pitchConfig: KantokPitchConfig;
  fxConfig: KantokVoiceFxConfig;
  activePreset: KantokPresetId;
  telemetry: KantokPitchTelemetry;
  vocalMatchProfile: VocalMatchProfile;
  monitoringEnabled: boolean;
  micActive: boolean;
  micVolume: number;
  trackVolume: number;
  hasRockvoxMelody: boolean;
  onSelectPreset: (id: Exclude<KantokPresetId, 'custom'>) => void;
  onPitchChange: (patch: Partial<KantokPitchConfig>) => void;
  onFxChange: (patch: Partial<KantokVoiceFxConfig>) => void;
  onMicVolumeChange: (v: number) => void;
  onTrackVolumeChange: (v: number) => void;
  onEnableMonitoringQuick: () => void;
}

export function KantokVoicePanel({
  pitchConfig,
  fxConfig,
  activePreset,
  telemetry,
  vocalMatchProfile,
  monitoringEnabled,
  micActive,
  micVolume,
  trackVolume,
  hasRockvoxMelody,
  onSelectPreset,
  onPitchChange,
  onFxChange,
  onMicVolumeChange,
  onTrackVolumeChange,
  onEnableMonitoringQuick,
}: KantokVoicePanelProps) {
  const isOriginalAB = fxConfig.abMode === 'original';

  return (
    <section
      className="rack-card"
      style={{ borderColor: 'var(--border-strong)' }}
      aria-label="KANTOK Voice — Motor de Corrección Vocal y Adaptación Acústica"
    >
      <div className="rack-header">
        <h2 className="rack-title">
          <Wand2 size={17} />
          KANTOK VOICE — CORRECCIÓN TONAL Y VOCAL MATCH (FASE II)
        </h2>
        <div className="btn-row">
          <span
            className={`pill ${
              !isOriginalAB && (pitchConfig.enabled || fxConfig.vocalMatchEnabled)
                ? 'pill-live'
                : ''
            }`}
          >
            <span className="dot" />
            {isOriginalAB
              ? 'COMPARACIÓN A: VOZ ORIGINAL'
              : pitchConfig.enabled && pitchConfig.intensity > 0
                ? `TD-PSOLA ACTIVO (${telemetry.algorithmicLatencyMs} ms)`
                : 'BYPASS REAL (0%)'}
          </span>
        </div>
      </div>

      {/* Aviso operativo para escuchar la voz procesada */}
      {!monitoringEnabled && (
        <div className="alert-box alert-warn" style={{ marginBottom: 12 }}>
          <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1 }}>
            <strong>Monitorización vocal en OFF:</strong> para escuchar en vivo tu voz corregida y
            procesada (con auriculares cableados), activa la monitorización vocal.
          </div>
          {micActive && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onEnableMonitoringQuick}
            >
              Escuchar voz procesada
            </button>
          )}
        </div>
      )}

      {/* Presets iniciales */}
      <div style={{ marginBottom: 12 }}>
        <span className="field-label">Presets KANTOK Voice</span>
        <div className="btn-row">
          {KANTOK_VOICE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`btn btn-sm ${activePreset === preset.id ? 'btn-primary' : ''}`}
              onClick={() => onSelectPreset(preset.id)}
              title={preset.description}
            >
              <Sparkles size={12} />
              {preset.name}
            </button>
          ))}
        </div>
      </div>

      {/* Barra A/B + Interruptores maestros */}
      <div className="mixer-channels" style={{ marginBottom: 12 }}>
        <div className="toggle-row">
          <div>
            <div className="toggle-title">Corrección de afinación</div>
            <div className="toggle-desc">
              Motor TD-PSOLA en AudioWorklet ({pitchConfig.formantPreserve ? 'formantes preservados' : 'remuestreo'})
            </div>
          </div>
          <button
            type="button"
            className={`btn btn-sm ${pitchConfig.enabled ? 'btn-active-green' : ''}`}
            onClick={() => onPitchChange({ enabled: !pitchConfig.enabled })}
          >
            {pitchConfig.enabled ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="toggle-row">
          <div>
            <div className="toggle-title">Adaptación sonora (Vocal Match)</div>
            <div className="toggle-desc">EQ 4 bandas, de-esser, compresor, saturación y espacio</div>
          </div>
          <button
            type="button"
            className={`btn btn-sm ${fxConfig.vocalMatchEnabled ? 'btn-active-green' : ''}`}
            onClick={() => onFxChange({ vocalMatchEnabled: !fxConfig.vocalMatchEnabled })}
          >
            {fxConfig.vocalMatchEnabled ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      {/* Comparación A/B inmediata */}
      <div
        className="toggle-row"
        style={{
          marginBottom: 12,
          borderColor: isOriginalAB ? 'rgba(245,158,11,0.5)' : 'rgba(34,197,94,0.35)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ArrowLeftRight size={15} color="#f59e0b" />
          <div>
            <div className="toggle-title">Comparación A/B inmediata (Dry vs Procesada)</div>
            <div className="toggle-desc">
              Alterna sin clics entre la señal directa del micrófono y la cadena completa KANTOK.
            </div>
          </div>
        </div>
        <div className="segmented" role="group" aria-label="Comparación A/B vocal">
          <button
            type="button"
            className={fxConfig.abMode === 'original' ? 'active' : ''}
            onClick={() => onFxChange({ abMode: 'original' })}
          >
            A · Original
          </button>
          <button
            type="button"
            className={fxConfig.abMode === 'processed' ? 'active' : ''}
            onClick={() => onFxChange({ abMode: 'processed' })}
          >
            B · Procesada
          </button>
        </div>
      </div>

      {/* Modo de corrección + Opciones avanzadas reales */}
      <div className="mixer-channels" style={{ marginBottom: 12 }}>
        <div>
          <label className="field-label" htmlFor="kantok-pitch-mode">
            Referencia de afinación
          </label>
          <select
            id="kantok-pitch-mode"
            className="studio-select"
            value={pitchConfig.mode}
            onChange={(e) => onPitchChange({ mode: e.target.value as PitchCorrectionMode })}
          >
            <option value="melody">
              Melodía original (melody.json){hasRockvoxMelody ? ' · Activa' : ' · Respaldo a escala'}
            </option>
            <option value="scale">Escala y tonalidad de la canción</option>
            <option value="chromatic">Cromática (12 semitonos)</option>
          </select>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', gap: 6 }}>
          <div className="btn-row">
            <button
              type="button"
              className={`btn btn-sm ${pitchConfig.octaveAdapt ? 'btn-active-green' : ''}`}
              onClick={() => onPitchChange({ octaveAdapt: !pitchConfig.octaveAdapt })}
              title="Ajusta la octava de la melodía original al registro vocal del usuario"
            >
              Adaptar octava: {pitchConfig.octaveAdapt ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${pitchConfig.formantPreserve ? 'btn-active-green' : ''}`}
              onClick={() => onPitchChange({ formantPreserve: !pitchConfig.formantPreserve })}
              title="Preserva formantes del tracto vocal mediante ventanas TD-PSOLA sin escalado temporal"
            >
              Formantes: {pitchConfig.formantPreserve ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>
      </div>

      {/* Controles DSP efectivos */}
      <div className="mixer-channels" style={{ marginBottom: 12 }}>
        <div className="mini-stat">
          <div className="time-row" style={{ marginBottom: 6 }}>
            <span className="mini-stat-label">Intensidad de corrección</span>
            <span className="channel-db">{pitchConfig.intensity}%</span>
          </div>
          <input
            type="range"
            className="studio-slider"
            min={0}
            max={100}
            step={1}
            value={pitchConfig.intensity}
            onChange={(e) => onPitchChange({ intensity: Number(e.target.value) })}
            aria-label="Intensidad de corrección de afinación"
          />
        </div>

        <div className="mini-stat">
          <div className="time-row" style={{ marginBottom: 6 }}>
            <span className="mini-stat-label">Velocidad de corrección</span>
            <span className="channel-db">{pitchConfig.retuneSpeedMs} ms</span>
          </div>
          <input
            type="range"
            className="studio-slider"
            min={10}
            max={200}
            step={2}
            value={pitchConfig.retuneSpeedMs}
            onChange={(e) => onPitchChange({ retuneSpeedMs: Number(e.target.value) })}
            aria-label="Velocidad de corrección en milisegundos"
          />
        </div>

        <div className="mini-stat">
          <div className="time-row" style={{ marginBottom: 6 }}>
            <span className="mini-stat-label">Naturalidad (vibrato)</span>
            <span className="channel-db">{pitchConfig.naturalness}%</span>
          </div>
          <input
            type="range"
            className="studio-slider"
            min={0}
            max={100}
            step={1}
            value={pitchConfig.naturalness}
            onChange={(e) => onPitchChange({ naturalness: Number(e.target.value) })}
            aria-label="Naturalidad y preservación de vibrato"
          />
        </div>

        <div className="mini-stat">
          <div className="time-row" style={{ marginBottom: 6 }}>
            <span className="mini-stat-label">Intensidad Vocal Match</span>
            <span className="channel-db">{fxConfig.vocalMatchIntensity}%</span>
          </div>
          <input
            type="range"
            className="studio-slider"
            min={0}
            max={100}
            step={1}
            value={fxConfig.vocalMatchIntensity}
            onChange={(e) => onFxChange({ vocalMatchIntensity: Number(e.target.value) })}
            aria-label="Intensidad de adaptación sonora"
          />
        </div>

        <div className="mini-stat">
          <div className="time-row" style={{ marginBottom: 6 }}>
            <span className="mini-stat-label">Reverberación</span>
            <span className="channel-db">{fxConfig.reverbAmount}%</span>
          </div>
          <input
            type="range"
            className="studio-slider"
            min={0}
            max={100}
            step={1}
            value={fxConfig.reverbAmount}
            onChange={(e) => onFxChange({ reverbAmount: Number(e.target.value) })}
            aria-label="Cantidad de reverberación vocal"
          />
        </div>

        <div className="mini-stat">
          <div className="time-row" style={{ marginBottom: 6 }}>
            <span className="mini-stat-label">Compresión vocal</span>
            <span className="channel-db">{fxConfig.compressionAmount}%</span>
          </div>
          <input
            type="range"
            className="studio-slider"
            min={0}
            max={100}
            step={1}
            value={fxConfig.compressionAmount}
            onChange={(e) => onFxChange({ compressionAmount: Number(e.target.value) })}
            aria-label="Cantidad de compresión vocal"
          />
        </div>

        <div className="mini-stat">
          <div className="time-row" style={{ marginBottom: 6 }}>
            <span className="mini-stat-label">Volumen vocal</span>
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
            aria-label="Volumen vocal"
          />
        </div>

        <div className="mini-stat">
          <div className="time-row" style={{ marginBottom: 6 }}>
            <span className="mini-stat-label">Volumen instrumental</span>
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
            aria-label="Volumen instrumental"
          />
        </div>
      </div>

      {/* Telemetría en tiempo real del motor de corrección */}
      <div className="tuner-submetrics" style={{ marginBottom: 12 }}>
        <div className="mini-stat">
          <span className="mini-stat-label">
            <Activity size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
            Corrección aplicada
          </span>
          <span
            className="mini-stat-val"
            style={{
              color:
                telemetry.bypassed || Math.abs(telemetry.appliedCents) < 2
                  ? 'var(--text-secondary)'
                  : 'var(--emerald)',
            }}
          >
            {telemetry.bypassed
              ? 'Bypass (0 c)'
              : telemetry.unvoicedBypass
                ? 'Consonante / Silencio'
                : `${telemetry.appliedCents >= 0 ? '+' : ''}${telemetry.appliedCents.toFixed(1)} c`}
          </span>
        </div>

        <div className="mini-stat">
          <span className="mini-stat-label">Entrada → Objetivo</span>
          <span className="mini-stat-val">
            {telemetry.inputFreqHz && telemetry.targetFreqHz
              ? `${telemetry.inputFreqHz.toFixed(0)} → ${telemetry.targetFreqHz.toFixed(0)} Hz`
              : '—'}
          </span>
        </div>

        <div className="mini-stat">
          <span className="mini-stat-label">Fuente de referencia</span>
          <span className="mini-stat-val">
            {telemetry.referenceSource === 'melody'
              ? 'Melodía ROCKVOX'
              : telemetry.referenceSource === 'scale'
                ? 'Escala activa'
                : telemetry.referenceSource === 'chromatic'
                  ? 'Cromática'
                  : 'Sin voz'}
          </span>
        </div>
      </div>

      {/* Perfil acústico KANTOK Vocal Match: Medido vs Estimado */}
      <div
        style={{
          background: 'var(--bg-inset)',
          border: '1px solid rgba(255,255,255,0.06)',
          borderRadius: 10,
          padding: 11,
          fontSize: '0.74rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 6,
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <SlidersHorizontal size={13} color="#f59e0b" />
            Perfil Vocal Match: {vocalMatchProfile.sourceName}
          </strong>
          <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
            EQ Presencia {vocalMatchProfile.dspTargets.presenceGainDb >= 0 ? '+' : ''}
            {vocalMatchProfile.dspTargets.presenceGainDb} dB · Aire{' '}
            {vocalMatchProfile.dspTargets.airGainDb >= 0 ? '+' : ''}
            {vocalMatchProfile.dspTargets.airGainDb} dB
          </span>
        </div>

        <div className="mixer-channels" style={{ gap: 8 }}>
          <div>
            <span className="mini-stat-label">Parámetros MEDIDOS (vocals.wav)</span>
            <div style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)', marginTop: 3 }}>
              Centroide: {vocalMatchProfile.measured.spectralCentroidHz} Hz · Crest:{' '}
              {vocalMatchProfile.measured.crestFactorDb} dB · Rango din.:{' '}
              {vocalMatchProfile.measured.dynamicRangeDb} dB · Sibilancia:{' '}
              {vocalMatchProfile.measured.sibilanceRatioDb} dB
            </div>
          </div>
          <div>
            <span className="mini-stat-label">Parámetros ESTIMADOS (no cadena original)</span>
            <div style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)', marginTop: 3 }}>
              Reverb est.: {vocalMatchProfile.estimated.reverbCategory} (
              {Math.round(vocalMatchProfile.estimated.reverbTailRatio * 100)}%) · Compresión est.:{' '}
              {Math.round(vocalMatchProfile.estimated.compressionHint * 100)}% · Densidad arm.:{' '}
              {Math.round(vocalMatchProfile.estimated.harmonicDensityHint * 100)}%
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
