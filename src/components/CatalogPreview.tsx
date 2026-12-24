import { ListMusic, PlayCircle } from 'lucide-react';
import type { CatalogTrack } from '../types/catalog';

interface CatalogPreviewProps {
  tracks: CatalogTrack[];
  onSelectTrack: (track: CatalogTrack) => void;
}

export function CatalogPreview({ tracks, onSelectTrack }: CatalogPreviewProps) {
  return (
    <section className="rack-card" aria-label="Catálogo JSON de plantillas originales">
      <div className="rack-header">
        <h2 className="rack-title">
          <ListMusic size={17} />
          CATÁLOGO JSON (ESQUEMA BASE LRC / MIDI)
        </h2>
        <span className="rack-meta">demo-catalog.json · 0 obras protegidas</span>
      </div>

      <div className="catalog-list">
        {tracks.map((t) => (
          <div className="catalog-item" key={t.id}>
            <div>
              <div className="catalog-item-title">{t.title}</div>
              <div className="catalog-item-meta">
                {t.region} · {t.key} ({t.scale}) · {t.bpm} BPM · Rango {t.vocalRange.minNote}–
                {t.vocalRange.maxNote} · {t.license}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onSelectTrack(t)}
            >
              <PlayCircle size={14} color="#f59e0b" />
              Cargar
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
