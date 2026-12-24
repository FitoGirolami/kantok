import { Music2 } from 'lucide-react';
import {
  CHROMATIC_KEYS,
  LATIN_ROCK_KEY_PRESETS,
  NOTE_NAMES_ES,
  SCALE_DEFINITIONS,
  getScalePitchClasses,
  keyToPitchClass,
} from '../dsp/musicTheory';
import type { MusicalKey, MusicalScaleId } from '../types/audio';

interface KeyScaleSelectorProps {
  selectedKey: MusicalKey;
  selectedScale: MusicalScaleId;
  onKeyChange: (key: MusicalKey) => void;
  onScaleChange: (scale: MusicalScaleId) => void;
}

export function KeyScaleSelector({
  selectedKey,
  selectedScale,
  onKeyChange,
  onScaleChange,
}: KeyScaleSelectorProps) {
  const scaleSet = getScalePitchClasses(selectedKey, selectedScale);
  const rootPc = keyToPitchClass(selectedKey);
  const scaleDef = SCALE_DEFINITIONS[selectedScale];

  return (
    <section className="rack-card" aria-label="Selector manual de tonalidad y escala">
      <div className="rack-header">
        <h2 className="rack-title">
          <Music2 size={17} />
          TONALIDAD Y ESCALA DE LA CANCIÓN
        </h2>
        <span className="rack-meta">
          {selectedKey} {scaleDef.shortName}
        </span>
      </div>

      <span className="field-label">Tónica (Selección manual)</span>
      <div className="key-grid">
        {CHROMATIC_KEYS.map((k, idx) => (
          <button
            key={k}
            type="button"
            className={`key-btn ${selectedKey === k ? 'selected' : ''}`}
            onClick={() => onKeyChange(k)}
            title={`${k} (${NOTE_NAMES_ES[idx]})`}
          >
            {k}
          </button>
        ))}
      </div>

      <div style={{ marginTop: 12 }}>
        <label className="field-label" htmlFor="scale-select">
          Escala objetivo (cuantización de referencia)
        </label>
        <select
          id="scale-select"
          className="studio-select"
          value={selectedScale}
          onChange={(e) => onScaleChange(e.target.value as MusicalScaleId)}
        >
          {Object.values(SCALE_DEFINITIONS).map((def) => (
            <option key={def.id} value={def.id}>
              {def.name}
            </option>
          ))}
        </select>
        <p style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', margin: '6px 0 0' }}>
          {scaleDef.description}
        </p>
      </div>

      <div style={{ marginTop: 10 }}>
        <span className="field-label">Notas activas en la escala</span>
        <div className="scale-notes-strip">
          {CHROMATIC_KEYS.map((k, pc) => {
            const inScale = scaleSet.has(pc);
            const isRoot = pc === rootPc;
            return (
              <span
                key={k}
                className={`scale-chip ${isRoot ? 'root' : inScale ? 'in-scale' : ''}`}
              >
                {k} · {NOTE_NAMES_ES[pc]}
              </span>
            );
          })}
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        <span className="field-label">Presets rápidos de Rock Latinoamericano</span>
        <div className="btn-row">
          {LATIN_ROCK_KEY_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="btn btn-sm"
              onClick={() => {
                onKeyChange(preset.key);
                onScaleChange(preset.scale);
              }}
              title={preset.context}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
