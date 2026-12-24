import { useEffect, useRef } from 'react';
import { FolderOpen, Sparkles, FileAudio, Music, X, Loader2 } from 'lucide-react';
import type { KantokTranslations } from '../i18n/translations';

export type PreparationStage = 'idle' | 'reading' | 'decoding' | 'analyzing' | 'ready';

interface SongPickerModalProps {
  open: boolean;
  t: KantokTranslations;
  loading: boolean;
  prepStage: PreparationStage;
  showLocalDevPilot: boolean;
  onClose: () => void;
  onSelectRockvoxFolder: (files: FileList) => void;
  onSelectDemoSong: () => void;
  onSelectAudioFile: (file: File) => void;
  onSelectLocalDevPilot?: () => void;
}

export function SongPickerModal({
  open,
  t,
  loading,
  prepStage,
  showLocalDevPilot,
  onClose,
  onSelectRockvoxFolder,
  onSelectDemoSong,
  onSelectAudioFile,
  onSelectLocalDevPilot,
}: SongPickerModalProps) {
  const dirRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = dirRef.current as (HTMLInputElement & { webkitdirectory?: boolean }) | null;
    if (el) el.webkitdirectory = true;
  }, [open]);

  if (!open) return null;

  const prepLabel =
    prepStage === 'reading'
      ? t.prepReadingManifest
      : prepStage === 'decoding'
        ? t.prepDecodingAudio
        : prepStage === 'analyzing'
          ? t.prepAnalyzingVocal
          : prepStage === 'ready'
            ? t.prepDone
            : t.prepIdle;

  return (
    <div
      className="k-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t.songModalTitle}
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div className="k-modal">
        <div className="k-modal-head">
          <h2>{t.songModalTitle}</h2>
          <button
            type="button"
            className="k-btn k-btn-ghost"
            disabled={loading}
            onClick={onClose}
            aria-label={t.songModalClose}
          >
            <X size={18} />
          </button>
        </div>

        {/* Flujo claro en 3 pasos */}
        <div className="kantok-steps-strip" style={{ justifyContent: 'flex-start' }}>
          <span className={`kantok-step-chip ${!loading && prepStage === 'idle' ? 'active' : ''}`}>
            {t.step1}
          </span>
          <span className={`kantok-step-chip ${loading ? 'active' : ''}`}>{t.step2}</span>
          <span className={`kantok-step-chip ${prepStage === 'ready' ? 'active' : ''}`}>
            {t.step3}
          </span>
        </div>

        {loading && (
          <div className="kantok-pill-notice" style={{ justifyContent: 'center', padding: '10px 14px' }}>
            <Loader2 size={15} />
            <span>{prepLabel}</span>
          </div>
        )}

        <input
          ref={dirRef}
          type="file"
          multiple
          {...({ webkitdirectory: 'true', directory: 'true' } as Record<string, string>)}
          style={{ display: 'none' }}
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onSelectRockvoxFolder(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <input
          ref={audioRef}
          type="file"
          accept="audio/*,.mp3,.wav,.ogg,.flac,.m4a"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) {
              onSelectAudioFile(f);
              e.target.value = '';
            }
          }}
        />

        {/* Opción 1: Paquete ROCKVOX previamente procesado */}
        <div className="k-option-card">
          <div>
            <span className="k-option-badge k-badge-processed">{t.statusProcessedPkg}</span>
            <div className="k-option-title">{t.optionRockvoxTitle}</div>
            <div className="k-option-desc">{t.optionRockvoxDesc}</div>
          </div>
          <button
            type="button"
            className="k-btn k-btn-amber"
            disabled={loading}
            onClick={() => dirRef.current?.click()}
            style={{ flexShrink: 0 }}
          >
            <FolderOpen size={15} />
            {t.optionRockvoxBtn}
          </button>
        </div>

        {/* Opción 2: Canción demo libre CC0 (lista para cantar al instante) */}
        <div className="k-option-card">
          <div>
            <span className="k-option-badge k-badge-ready">{t.statusReady}</span>
            <div className="k-option-title">{t.optionDemoTitle}</div>
            <div className="k-option-desc">{t.optionDemoDesc}</div>
          </div>
          <button
            type="button"
            className="k-btn"
            disabled={loading}
            onClick={onSelectDemoSong}
            style={{ flexShrink: 0 }}
          >
            <Sparkles size={15} color="#FFB343" />
            {t.optionDemoBtn}
          </button>
        </div>

        {/* Opción 3 (solo desarrollo local): Piloto local */}
        {showLocalDevPilot && onSelectLocalDevPilot && (
          <div className="k-option-card">
            <div>
              <span className="k-option-badge k-badge-ready">{t.statusReady}</span>
              <div className="k-option-title">{t.optionLocalPilotTitle}</div>
              <div className="k-option-desc">{t.optionLocalPilotDesc}</div>
            </div>
            <button
              type="button"
              className="k-btn"
              disabled={loading}
              onClick={onSelectLocalDevPilot}
              style={{ flexShrink: 0 }}
            >
              <Music size={15} color="#FFB343" />
              {t.optionLocalPilotBtn}
            </button>
          </div>
        )}

        {/* Opción 4: Archivo MP3 local (honestamente marcado como pendiente de procesamiento) */}
        <div className="k-option-card">
          <div>
            <span className="k-option-badge k-badge-pending">{t.statusPendingMp3}</span>
            <div className="k-option-title">{t.optionMp3Title}</div>
            <div className="k-option-desc">{t.optionMp3Desc}</div>
          </div>
          <button
            type="button"
            className="k-btn"
            disabled={loading}
            onClick={() => audioRef.current?.click()}
            style={{ flexShrink: 0 }}
          >
            <FileAudio size={15} />
            {t.optionMp3Btn}
          </button>
        </div>

        <div className="kantok-privacy-line" style={{ textAlign: 'center' }}>
          {t.privacyNote}
        </div>
      </div>
    </div>
  );
}
