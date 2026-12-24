import { Gauge } from 'lucide-react';
import { SCALE_DEFINITIONS } from '../dsp/musicTheory';
import type {
  MusicalKey,
  MusicalScaleId,
  NoteAnalysis,
  PitchAlgorithm,
  PitchDetectionFrame,
} from '../types/audio';
import { PitchTraceCanvas, type PitchHistoryPoint } from './PitchTraceCanvas';

interface PitchTunerPanelProps {
  frame: PitchDetectionFrame | null;
  analysis: NoteAnalysis | null;
  history: PitchHistoryPoint[];
  selectedKey: MusicalKey;
  selectedScale: MusicalScaleId;
  algorithm: PitchAlgorithm;
  onAlgorithmChange: (alg: PitchAlgorithm) => void;
}

export function PitchTunerPanel({
  frame,
  analysis,
  history,
  selectedKey,
  selectedScale,
  algorithm,
  onAlgorithmChange,
}: PitchTunerPanelProps) {
  const isVoiced = Boolean(frame?.voiced && analysis);
  const cents = analysis ? analysis.centsOff : 0;
  const clampedCents = Math.max(-50, Math.min(50, cents));
  const needlePercent = 50 + (clampedCents / 50) * 46;
  const isInTune = isVoiced && Math.abs(cents) <= 12;

  const centsColor = !isVoiced
    ? 'var(--text-muted)'
    : Math.abs(cents) <= 12
      ? 'var(--emerald)'
      : Math.abs(cents) <= 25
        ? 'var(--amber)'
        : 'var(--crimson)';

  const centsText = !isVoiced
    ? '—'
    : `${cents >= 0 ? '+' : ''}${cents.toFixed(1)} cents`;

  const scaleDeltaText = !isVoiced || !analysis
    ? '—'
    : `${analysis.nearestScaleNoteEn}${analysis.nearestScaleOctave} (${
        analysis.centsToScaleTarget >= 0 ? '+' : ''
      }${analysis.centsToScaleTarget.toFixed(0)} c)`;

  return (
    <section className="rack-card" aria-label="Detector de afinación vocal">
      <div className="rack-header">
        <h2 className="rack-title">
          <Gauge size={17} />
          DETECTOR DE FRECUENCIA FUNDAMENTAL (f₀) Y AFINADOR
        </h2>
        <div className="segmented" role="group" aria-label="Algoritmo DSP">
          <button
            type="button"
            className={algorithm === 'yin' ? 'active' : ''}
            onClick={() => onAlgorithmChange('yin')}
          >
            YIN
          </button>
          <button
            type="button"
            className={algorithm === 'mpm' ? 'active' : ''}
            onClick={() => onAlgorithmChange('mpm')}
          >
            McLeod (MPM)
          </button>
        </div>
      </div>

      <div className="tuner-hero">
        <div
          className={`note-readout ${
            isInTune && analysis?.inScale
              ? 'in-tune'
              : isVoiced && analysis && !analysis.inScale
                ? 'out-of-scale'
                : ''
          }`}
        >
          <div className={`note-big ${!isVoiced ? 'muted' : ''}`}>
            {isVoiced && analysis ? `${analysis.noteNameEn}${analysis.octave}` : '--'}
          </div>
          <div className="note-es">
            {isVoiced && analysis
              ? `${analysis.noteNameEs} ${analysis.octave}`
              : 'Esperando señal vocal'}
          </div>
          <div className="note-hz">
            {isVoiced && analysis ? `${analysis.frequency.toFixed(2)} Hz` : '0.00 Hz'}
          </div>
        </div>

        <div className="tuner-gauge-box">
          <div className="cents-header">
            <div>
              <span className="mini-stat-label">Desviación cromática</span>
              <div className="cents-value" style={{ color: centsColor }}>
                {centsText}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <span className="mini-stat-label">Estado tonal ({selectedKey} {SCALE_DEFINITIONS[selectedScale].shortName})</span>
              <div
                style={{
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  marginTop: 2,
                  color: !isVoiced
                    ? 'var(--text-muted)'
                    : analysis?.inScale
                      ? 'var(--emerald)'
                      : 'var(--amber)',
                }}
              >
                {!isVoiced
                  ? 'Sin voz detectada'
                  : analysis?.inScale
                    ? isInTune
                      ? 'Afinado en escala'
                      : cents < 0
                        ? 'En escala · Bemol (bajo)'
                        : 'En escala · Sostenido (alto)'
                    : 'Fuera de la escala activa'}
              </div>
            </div>
          </div>

          <div className="cents-track-wrap">
            <div className="cents-track">
              <div className="cents-center-line" />
              <div
                className={`cents-needle ${isInTune ? 'locked' : ''}`}
                style={{
                  left: `${isVoiced ? needlePercent : 50}%`,
                  opacity: isVoiced ? 1 : 0.35,
                }}
              />
            </div>
            <div className="cents-scale-labels">
              <span>-50 c</span>
              <span>-25 c</span>
              <span>0 c</span>
              <span>+25 c</span>
              <span>+50 c</span>
            </div>
          </div>

          <div className="tuner-submetrics">
            <div className="mini-stat">
              <span className="mini-stat-label">Objetivo en escala</span>
              <span className="mini-stat-val">{scaleDeltaText}</span>
            </div>
            <div className="mini-stat">
              <span className="mini-stat-label">Claridad DSP</span>
              <span className="mini-stat-val">
                {frame ? `${Math.round(frame.clarity * 100)}%` : '0%'}
              </span>
            </div>
            <div className="mini-stat">
              <span className="mini-stat-label">Nivel RMS vocal</span>
              <span className="mini-stat-val">
                {frame ? `${frame.rmsDb.toFixed(1)} dBFS` : '-96.0 dBFS'}
              </span>
            </div>
          </div>
        </div>
      </div>

      <PitchTraceCanvas
        history={history}
        selectedKey={selectedKey}
        selectedScale={selectedScale}
      />
    </section>
  );
}
