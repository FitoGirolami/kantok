import { useEffect, useRef, useState } from 'react';
import { Mic, RotateCcw, Sparkles, SlidersHorizontal, X } from 'lucide-react';
import {
  analyzeVocalCalibrationSamples,
  type SongKeyRecommendation,
  type VocalRangeProfile,
} from '../dsp/vocalCalibration';
import {
  KANTOK_VOICE_PRESETS,
  KANTOK_VOICE_PROFILE_IDS,
  type KantokPitchConfig,
  type KantokVoiceFxConfig,
  type VoiceProfileId,
} from '../types/kantokVoice';

interface MyVoiceDrawerProps {
  open: boolean;
  activeProfile: VoiceProfileId;
  pitchConfig: KantokPitchConfig;
  fxConfig: KantokVoiceFxConfig;
  micActive: boolean;
  liveInputFreqHz: number | null;
  vocalRange: VocalRangeProfile | null;
  keyRecommendation: SongKeyRecommendation | null;
  songTransposeSemitones: number;
  onClose: () => void;
  onSelectProfile: (profileId: VoiceProfileId) => void;
  onChangePitch: (patch: Partial<KantokPitchConfig>) => void;
  onChangeFx: (patch: Partial<KantokVoiceFxConfig>) => void;
  onEnableMicForCalibration: () => Promise<void>;
  onSaveVocalRange: (profile: VocalRangeProfile | null) => void;
  onApplyRecommendedTranspose: (semitones: number) => void;
  onResetProfile: () => void;
}

const PROFILE_META: Record<VoiceProfileId, { label: string; tag: string }> = {
  smart_voice: { label: 'Smart Voice', tag: 'Auto' },
  natural: { label: 'Natural', tag: 'Suave' },
  rock: { label: 'Rock', tag: 'Potente' },
  deep_voice: { label: 'Deep Voice', tag: 'Grave' },
  bright_voice: { label: 'Bright Voice', tag: 'Brillante' },
  studio: { label: 'Studio', tag: 'Estudio' },
  hard_tune: { label: 'Hard Tune', tag: '100%' },
  live: { label: 'Live', tag: 'Escenario' },
};

function fmtSigned(v: number, unit = ''): string {
  const rounded = Math.round(v * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}${unit}`;
}

export function MyVoiceDrawer({
  open,
  activeProfile,
  pitchConfig,
  fxConfig,
  micActive,
  liveInputFreqHz,
  vocalRange,
  keyRecommendation,
  songTransposeSemitones,
  onClose,
  onSelectProfile,
  onChangePitch,
  onChangeFx,
  onEnableMicForCalibration,
  onSaveVocalRange,
  onApplyRecommendedTranspose,
  onResetProfile,
}: MyVoiceDrawerProps) {
  const [calibrating, setCalibrating] = useState(false);
  const [calSecLeft, setCalSecLeft] = useState(0);
  const [calHint, setCalHint] = useState<string | null>(null);
  const samplesRef = useRef<number[]>([]);

  // Recolectar muestras reales de f0 mientras dura la calibración vocal breve (6 s)
  useEffect(() => {
    if (!calibrating) return;
    if (liveInputFreqHz && liveInputFreqHz >= 75 && liveInputFreqHz <= 1050) {
      samplesRef.current.push(liveInputFreqHz);
    }
  }, [calibrating, liveInputFreqHz]);

  useEffect(() => {
    if (!calibrating) return;
    const timer = window.setInterval(() => {
      setCalSecLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          setCalibrating(false);
          const result = analyzeVocalCalibrationSamples(samplesRef.current);
          if (result) {
            onSaveVocalRange(result);
            setCalHint(
              `Registro detectado: ${result.voiceType} (${result.minNoteLabel}–${result.maxNoteLabel}).`
            );
          } else {
            setCalHint(
              'No se captaron suficientes notas vocales. Activa el micrófono y canta una nota grave y otra aguda.'
            );
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [calibrating, onSaveVocalRange]);

  if (!open) return null;

  const voiceShift = pitchConfig.voicePitchShiftSemitones ?? 0;
  const formantShift = pitchConfig.formantShiftSemitones ?? 0;
  const depth = fxConfig.depth ?? 0;
  const brightness = fxConfig.brightness ?? 0;
  const saturation = fxConfig.saturationAmount ?? 0;
  const doubler = fxConfig.doublerAmount ?? 0;

  const startCalibration = async () => {
    setCalHint(null);
    if (!micActive) {
      await onEnableMicForCalibration();
    }
    samplesRef.current = [];
    setCalSecLeft(6);
    setCalibrating(true);
  };

  const activePresetDesc =
    KANTOK_VOICE_PRESETS.find((p) => p.id === activeProfile)?.description ?? '';

  return (
    <div
      className="k-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Mi voz — Diseñador Vocal KANTOK"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="k-voice-drawer">
        <div className="k-drawer-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <SlidersHorizontal size={18} color="#FFB343" />
            <div>
              <h2>Mi voz</h2>
              <span>Modificación vocal en tiempo real · Independiente de la canción</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="k-btn k-btn-ghost"
              onClick={onResetProfile}
              title="Restablecer perfil"
            >
              <RotateCcw size={14} />
            </button>
            <button
              type="button"
              className="k-btn k-btn-ghost"
              onClick={onClose}
              aria-label="Cerrar Mi voz"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="k-drawer-body">
          {/* 1. Los 8 perfiles vocales DSP */}
          <section className="k-vd-section">
            <div className="k-vd-title">Perfil vocal</div>
            <div className="k-profile-grid" role="radiogroup" aria-label="Perfiles vocales">
              {KANTOK_VOICE_PROFILE_IDS.map((id) => {
                const meta = PROFILE_META[id];
                const selected = activeProfile === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`k-profile-card ${selected ? 'active' : ''}`}
                    onClick={() => onSelectProfile(id)}
                  >
                    <strong>{meta.label}</strong>
                    <span>{meta.tag}</span>
                  </button>
                );
              })}
            </div>
            {activePresetDesc && <p className="k-vd-desc">{activePresetDesc}</p>}
          </section>

          {/* 2. Identidad tonal y formantes (independientes de la transposición musical) */}
          <section className="k-vd-section">
            <div className="k-vd-title">Carácter de voz (independiente de la pista)</div>

            <div className="k-vd-row">
              <div className="k-vd-label">
                <span>Tono de voz</span>
                <strong>{fmtSigned(voiceShift, ' st')}</strong>
              </div>
              <input
                type="range"
                className="k-slider"
                min={-12}
                max={12}
                step={1}
                value={voiceShift}
                onChange={(e) => onChangePitch({ voicePitchShiftSemitones: Number(e.target.value) })}
                aria-label="Tono de voz en semitonos"
              />
              <div className="k-vd-chips">
                {[-12, -5, 0, 5, 12].map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={voiceShift === st ? 'active' : ''}
                    onClick={() => onChangePitch({ voicePitchShiftSemitones: st })}
                  >
                    {st === 0 ? 'Original' : `${st > 0 ? '+' : ''}${st} st`}
                  </button>
                ))}
              </div>
            </div>

            <div className="k-vd-row">
              <div className="k-vd-label">
                <span>Formantes (timbre grave ↔ agudo)</span>
                <strong>{fmtSigned(formantShift, ' st')}</strong>
              </div>
              <input
                type="range"
                className="k-slider"
                min={-6}
                max={6}
                step={0.2}
                value={formantShift}
                onChange={(e) => onChangePitch({ formantShiftSemitones: Number(e.target.value) })}
                aria-label="Formantes en semitonos"
              />
            </div>

            <div className="k-vd-two-col">
              <div className="k-vd-row">
                <div className="k-vd-label">
                  <span>Profundidad</span>
                  <strong>{fmtSigned(depth)}</strong>
                </div>
                <input
                  type="range"
                  className="k-slider"
                  min={-100}
                  max={100}
                  step={1}
                  value={depth}
                  onChange={(e) => onChangeFx({ depth: Number(e.target.value) })}
                  aria-label="Profundidad vocal"
                />
              </div>
              <div className="k-vd-row">
                <div className="k-vd-label">
                  <span>Brillo</span>
                  <strong>{fmtSigned(brightness)}</strong>
                </div>
                <input
                  type="range"
                  className="k-slider"
                  min={-100}
                  max={100}
                  step={1}
                  value={brightness}
                  onChange={(e) => onChangeFx({ brightness: Number(e.target.value) })}
                  aria-label="Brillo vocal"
                />
              </div>
            </div>
          </section>

          {/* 3. Afinación automática inteligente */}
          <section className="k-vd-section">
            <div className="k-vd-title">Afinación inteligente</div>
            <div className="k-vd-two-col">
              <div className="k-vd-row">
                <div className="k-vd-label">
                  <span>Intensidad</span>
                  <strong>{Math.round(pitchConfig.intensity)}%</strong>
                </div>
                <input
                  type="range"
                  className="k-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={pitchConfig.intensity}
                  onChange={(e) =>
                    onChangePitch({
                      enabled: Number(e.target.value) > 0,
                      intensity: Number(e.target.value),
                    })
                  }
                  aria-label="Intensidad de afinación"
                />
              </div>
              <div className="k-vd-row">
                <div className="k-vd-label">
                  <span>Velocidad</span>
                  <strong>{Math.round(pitchConfig.retuneSpeedMs)} ms</strong>
                </div>
                <input
                  type="range"
                  className="k-slider"
                  min={10}
                  max={180}
                  step={2}
                  value={pitchConfig.retuneSpeedMs}
                  onChange={(e) => onChangePitch({ retuneSpeedMs: Number(e.target.value) })}
                  aria-label="Velocidad de corrección"
                />
              </div>
            </div>
            <div className="k-vd-row">
              <div className="k-vd-label">
                <span>Naturalidad / Vibrato</span>
                <strong>{Math.round(pitchConfig.naturalness)}%</strong>
              </div>
              <input
                type="range"
                className="k-slider"
                min={0}
                max={100}
                step={1}
                value={pitchConfig.naturalness}
                onChange={(e) => onChangePitch({ naturalness: Number(e.target.value) })}
                aria-label="Naturalidad y vibrato"
              />
            </div>
          </section>

          {/* 4. Efectos de estudio en tiempo real */}
          <section className="k-vd-section">
            <div className="k-vd-title">Dinámica y espacio</div>
            <div className="k-vd-two-col">
              <div className="k-vd-row">
                <div className="k-vd-label">
                  <span>Reverberación</span>
                  <strong>{Math.round(fxConfig.reverbAmount)}%</strong>
                </div>
                <input
                  type="range"
                  className="k-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={fxConfig.reverbAmount}
                  onChange={(e) => onChangeFx({ reverbAmount: Number(e.target.value) })}
                  aria-label="Reverberación"
                />
              </div>
              <div className="k-vd-row">
                <div className="k-vd-label">
                  <span>Compresión</span>
                  <strong>{Math.round(fxConfig.compressionAmount)}%</strong>
                </div>
                <input
                  type="range"
                  className="k-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={fxConfig.compressionAmount}
                  onChange={(e) => onChangeFx({ compressionAmount: Number(e.target.value) })}
                  aria-label="Compresión"
                />
              </div>
              <div className="k-vd-row">
                <div className="k-vd-label">
                  <span>Saturación cálida</span>
                  <strong>{Math.round(saturation)}%</strong>
                </div>
                <input
                  type="range"
                  className="k-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={saturation}
                  onChange={(e) => onChangeFx({ saturationAmount: Number(e.target.value) })}
                  aria-label="Saturación armónica"
                />
              </div>
              <div className="k-vd-row">
                <div className="k-vd-label">
                  <span>Doblaje vocal</span>
                  <strong>{Math.round(doubler)}%</strong>
                </div>
                <input
                  type="range"
                  className="k-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={doubler}
                  onChange={(e) => onChangeFx({ doublerAmount: Number(e.target.value) })}
                  aria-label="Doblaje vocal"
                />
              </div>
            </div>
          </section>

          {/* 5. Calibración opcional de registro vocal y recomendación de tonalidad */}
          <section className="k-vd-section k-vd-cal-box">
            <div className="k-vd-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={14} color="#FFB343" />
              Adaptación a tu registro vocal (opcional)
            </div>
            {vocalRange ? (
              <div className="k-vd-range-summary">
                <div>
                  <strong>{vocalRange.voiceType}</strong> · {vocalRange.minNoteLabel} –{' '}
                  {vocalRange.maxNoteLabel}
                </div>
                <button
                  type="button"
                  className="k-btn k-btn-ghost"
                  style={{ fontSize: '0.72rem', padding: '3px 8px' }}
                  onClick={() => onSaveVocalRange(null)}
                >
                  Borrar
                </button>
              </div>
            ) : (
              <p className="k-vd-desc">
                Detecta tu rango cómodo en 6 segundos para recibir sugerencias de tonalidad en cada
                canción (nunca se aplica sin tu autorización).
              </p>
            )}

            <button
              type="button"
              className={`k-btn ${calibrating ? 'k-btn-mic-on' : 'k-btn-amber'}`}
              disabled={calibrating}
              onClick={() => void startCalibration()}
              style={{ width: '100%', justifyContent: 'center' }}
            >
              <Mic size={15} />
              {calibrating
                ? `Canta grave y luego agudo… (${calSecLeft}s)`
                : vocalRange
                  ? 'Recalibrar mi registro (6 s)'
                  : 'Calibrar mi registro vocal (6 s)'}
            </button>

            {calHint && <p className="k-vd-desc" style={{ color: '#FFB343' }}>{calHint}</p>}

            {keyRecommendation && (
              <div className="k-vd-rec-card">
                <p>{keyRecommendation.reason}</p>
                {keyRecommendation.recommendedSemitones !== songTransposeSemitones && (
                  <button
                    type="button"
                    className="k-btn k-btn-amber"
                    style={{ padding: '6px 12px', fontSize: '0.78rem' }}
                    onClick={() =>
                      onApplyRecommendedTranspose(keyRecommendation.recommendedSemitones)
                    }
                  >
                    Aplicar tonalidad sugerida (
                    {fmtSigned(keyRecommendation.recommendedSemitones, ' st')})
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
