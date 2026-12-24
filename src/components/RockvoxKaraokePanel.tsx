import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Sparkles,
  Volume2,
  VolumeX,
  Music,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Edit3,
  Download,
} from 'lucide-react';
import { findActiveLyricsIndex } from '../rockvox/lrcParser';
import { compareUserPitchToMelody, findActiveChord } from '../rockvox/melodyComparator';
import type { NoteAnalysis } from '../types/audio';
import type {
  LoadedRockvoxPackage,
  RockvoxLyricsLine,
  RockvoxStemMode,
} from '../types/rockvox';
import { MelodyRollCanvas } from './MelodyRollCanvas';

interface RockvoxKaraokePanelProps {
  pkg: LoadedRockvoxPackage | null;
  currentTimeSec: number;
  guideVocalEnabled: boolean;
  guideVocalVolume: number;
  stemMode: RockvoxStemMode;
  userNoteAnalysis: NoteAnalysis | null;
  loading: boolean;
  onSelectDirectory: (files: FileList) => void;
  onLoadSyntheticPackage: () => void;
  onLoadLocalPilot?: () => void;
  onToggleGuideVocal: () => void;
  onGuideVocalVolumeChange: (v: number) => void;
  onStemModeChange: (mode: RockvoxStemMode) => void;
  onLyricsUpdate: (lines: RockvoxLyricsLine[]) => void;
}

function formatLrcTs(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const rem = safe - m * 60;
  return `[${m.toString().padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}]`;
}

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function RockvoxKaraokePanel({
  pkg,
  currentTimeSec,
  guideVocalEnabled,
  guideVocalVolume,
  stemMode,
  userNoteAnalysis,
  loading,
  onSelectDirectory,
  onLoadSyntheticPackage,
  onLoadLocalPilot,
  onToggleGuideVocal,
  onGuideVocalVolumeChange,
  onStemModeChange,
  onLyricsUpdate,
}: RockvoxKaraokePanelProps) {
  const dirInputRef = useRef<HTMLInputElement | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  useEffect(() => {
    const el = dirInputRef.current as (HTMLInputElement & { webkitdirectory?: boolean }) | null;
    if (el) {
      el.webkitdirectory = true;
    }
  }, []);

  const activeLineIdx = useMemo(() => {
    if (!pkg) return -1;
    return findActiveLyricsIndex(pkg.lyrics.lines, currentTimeSec);
  }, [pkg, currentTimeSec]);

  const activeChord = useMemo(() => {
    if (!pkg?.chords) return null;
    return findActiveChord(pkg.chords.chords, currentTimeSec);
  }, [pkg, currentTimeSec]);

  const melodyComp = useMemo(() => {
    if (!pkg) return null;
    return compareUserPitchToMelody(
      userNoteAnalysis?.midiFloat ?? null,
      pkg.melody.notes,
      currentTimeSec
    );
  }, [pkg, userNoteAnalysis, currentTimeSec]);

  const prevLine = pkg && activeLineIdx > 0 ? pkg.lyrics.lines[activeLineIdx - 1] : null;
  const curLine = pkg && activeLineIdx >= 0 ? pkg.lyrics.lines[activeLineIdx] : null;
  const nextLine =
    pkg && activeLineIdx + 1 < pkg.lyrics.lines.length
      ? pkg.lyrics.lines[activeLineIdx + 1]
      : null;

  const shiftAllLyrics = (deltaSec: number) => {
    if (!pkg) return;
    const updated = pkg.lyrics.lines.map((line) => ({
      ...line,
      startSec: Number(Math.max(0, line.startSec + deltaSec).toFixed(3)),
      endSec: Number(Math.max(0, line.endSec + deltaSec).toFixed(3)),
    }));
    onLyricsUpdate(updated);
  };

  const updateSingleLine = (idx: number, patch: Partial<RockvoxLyricsLine>) => {
    if (!pkg) return;
    const next = pkg.lyrics.lines.map((line, i) =>
      i === idx ? { ...line, ...patch, uncertain: false } : line
    );
    onLyricsUpdate(next);
  };

  const exportCorrectedLyrics = (fmt: 'lrc' | 'json' | 'txt') => {
    if (!pkg) return;
    const slug = pkg.manifest.songId;
    if (fmt === 'lrc') {
      const body = [
        `[ti:${pkg.manifest.metadata.title}]`,
        `[ar:${pkg.manifest.metadata.artist}]`,
        '[by:ROCK & VOZ — Editado localmente]',
        '',
        ...pkg.lyrics.lines.map((l) => `${formatLrcTs(l.startSec)}${l.text}`),
      ].join('\n');
      triggerDownload(`${slug}-lyrics.lrc`, body + '\n', 'text/plain;charset=utf-8');
    } else if (fmt === 'txt') {
      const body = pkg.lyrics.lines.map((l) => l.text).join('\n');
      triggerDownload(`${slug}-lyrics.txt`, body + '\n', 'text/plain;charset=utf-8');
    } else {
      const payload = { ...pkg.lyrics, manuallyEdited: true };
      triggerDownload(
        `${slug}-lyrics.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8'
      );
    }
  };

  return (
    <section className="rack-card" aria-label="Reproductor de paquetes ROCKVOX y comparación melódica">
      <div className="rack-header">
        <h2 className="rack-title">
          <Music size={17} />
          PAQUETE KARAOKE ROCKVOX (STEMS, LETRAS Y MAPA MELÓDICO)
        </h2>
        <span className="rack-meta">
          {pkg ? `ROCKVOX v${pkg.manifest.schemaVersion}` : 'Fase I-B · Listo para paquetes locales'}
        </span>
      </div>

      <input
        ref={dirInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: 'true', directory: 'true' } as Record<string, string>)}
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onSelectDirectory(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <div className="btn-row" style={{ marginBottom: 12 }}>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={loading}
          onClick={() => dirInputRef.current?.click()}
        >
          <FolderOpen size={14} />
          Abrir carpeta *.rockvox local
        </button>

        {onLoadLocalPilot && (
          <button
            type="button"
            className="btn btn-active-green btn-sm"
            disabled={loading}
            onClick={onLoadLocalPilot}
          >
            <Music size={14} />
            Cargar canción piloto local
          </button>
        )}

        <button
          type="button"
          className="btn btn-sm"
          disabled={loading}
          onClick={onLoadSyntheticPackage}
        >
          <Sparkles size={14} color="#f59e0b" />
          Cargar paquete ROCKVOX de prueba (CC0)
        </button>

        {pkg && (
          <button
            type="button"
            className={`btn btn-sm ${editorOpen ? 'btn-active-green' : ''}`}
            onClick={() => setEditorOpen((v) => !v)}
          >
            <Edit3 size={13} />
            {editorOpen ? 'Ocultar editor de letra' : 'Corregir letra / sync'}
          </button>
        )}
      </div>

      {!pkg && loading ? (
        <div className="alert-box alert-warn">
          <div>
            <strong>Cargando paquete ROCKVOX local…</strong> Descargando pistas, verificando
            integridad SHA-256 y decodificando audio en Web Audio API (sin enviar datos a Internet).
          </div>
        </div>
      ) : !pkg ? (
        <div className="alert-box alert-info">
          <div>
            <strong>Sin paquete ROCKVOX cargado.</strong> Cuando proceses tu canción piloto en{' '}
            <code>corpus\procesados\&lt;cancion&gt;.rockvox\</code>, ábrela aquí para escuchar el
            instrumental o auditar cada stem por separado (voz, batería, bajo, otros), activar
            opcionalmente la voz guía, leer/corregir la letra sincronizada y comparar tu afinación
            YIN/MPM contra la melodía original.
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Metadatos del paquete, SHA-256 y selector individual de stems */}
          <div
            style={{
              background: 'var(--bg-inset)',
              border: '1px solid rgba(255,255,255,0.07)',
              borderRadius: 10,
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>{pkg.manifest.metadata.title}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  {pkg.manifest.metadata.artist} · {pkg.manifest.metadata.key}{' '}
                  {pkg.manifest.metadata.scale}
                  {pkg.manifest.metadata.bpm ? ` · ${pkg.manifest.metadata.bpm} BPM` : ''} ·{' '}
                  {pkg.melody.noteCount} notas melódicas
                </div>
              </div>
              <div className="btn-row">
                {pkg.integrityStatus === 'verified' && (
                  <span className="pill pill-live" title="Integridad SHA-256 verificada">
                    <ShieldCheck size={12} />
                    SHA-256 OK
                  </span>
                )}
                {pkg.integrityStatus === 'mismatch' && (
                  <span className="pill pill-danger">SHA-256 ALTERADO</span>
                )}
                {activeChord && (
                  <span className="pill pill-warn">
                    ACORDE: {activeChord.chord ?? 'Incierto'}
                  </span>
                )}
                <span className="pill">
                  Letra: {Math.round(pkg.manifest.confidence.lyricsAverage * 100)}%
                </span>
              </div>
            </div>

            {/* Audición individual de stems */}
            <div>
              <span className="field-label">Escucha de pistas (audición individual o mezcla karaoke):</span>
              <div className="btn-row">
                <button
                  type="button"
                  className={`btn btn-sm ${stemMode === 'karaoke_mix' ? 'btn-active-green' : ''}`}
                  onClick={() => onStemModeChange('karaoke_mix')}
                >
                  Instrumental + Voz guía
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${stemMode === 'instrumental' ? 'btn-active-green' : ''}`}
                  onClick={() => onStemModeChange('instrumental')}
                >
                  Solo Instrumental
                </button>
                {pkg.hasVocalsStem && (
                  <button
                    type="button"
                    className={`btn btn-sm ${stemMode === 'vocals' ? 'btn-active-green' : ''}`}
                    onClick={() => onStemModeChange('vocals')}
                  >
                    Solo Voz aislada
                  </button>
                )}
                {pkg.availableExtraStems.includes('drums') && (
                  <button
                    type="button"
                    className={`btn btn-sm ${stemMode === 'drums' ? 'btn-active-green' : ''}`}
                    onClick={() => onStemModeChange('drums')}
                  >
                    Solo Batería
                  </button>
                )}
                {pkg.availableExtraStems.includes('bass') && (
                  <button
                    type="button"
                    className={`btn btn-sm ${stemMode === 'bass' ? 'btn-active-green' : ''}`}
                    onClick={() => onStemModeChange('bass')}
                  >
                    Solo Bajo
                  </button>
                )}
                {pkg.availableExtraStems.includes('other') && (
                  <button
                    type="button"
                    className={`btn btn-sm ${stemMode === 'other' ? 'btn-active-green' : ''}`}
                    onClick={() => onStemModeChange('other')}
                  >
                    Solo Otros
                  </button>
                )}
              </div>
            </div>

            {pkg.hasVocalsStem && stemMode === 'karaoke_mix' && (
              <div className="toggle-row">
                <div>
                  <div className="toggle-title">Pista vocal original aislada (guía)</div>
                  <div className="toggle-desc">
                    Conservada sincronizada pero silenciada por defecto; actívala voluntariamente.
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <input
                    type="range"
                    className="studio-slider"
                    style={{ width: 90 }}
                    min={0}
                    max={1}
                    step={0.02}
                    value={guideVocalVolume}
                    disabled={!guideVocalEnabled}
                    onChange={(e) => onGuideVocalVolumeChange(Number(e.target.value))}
                    aria-label="Volumen de la voz original guía"
                  />
                  <button
                    type="button"
                    className={`btn btn-sm ${guideVocalEnabled ? 'btn-active-green' : ''}`}
                    onClick={onToggleGuideVocal}
                  >
                    {guideVocalEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                    {guideVocalEnabled ? 'Voz guía ON' : 'Silenciada'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Visor de letra sincronizada */}
          <div
            style={{
              background: '#0b0908',
              border: '1px solid var(--border-strong)',
              borderRadius: 12,
              padding: '16px 18px',
              textAlign: 'center',
              minHeight: 108,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', minHeight: 18 }}>
              {prevLine?.text ?? ''}
            </div>
            <div
              style={{
                fontSize: '1.16rem',
                fontWeight: 700,
                color: curLine ? '#fef3c7' : 'var(--text-secondary)',
              }}
            >
              {curLine
                ? curLine.text
                : pkg.lyrics.lines.length > 0
                  ? 'Pulsa Reproducir en la pista instrumental para iniciar la sincronización...'
                  : 'Este paquete no contiene líneas de letra.'}
            </div>
            {curLine?.uncertain && (
              <div style={{ fontSize: '0.72rem', color: '#fbbf24' }}>
                <AlertCircle size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                Línea marcada con baja confianza ({Math.round(curLine.confidence * 100)}%) — editable manualmente
              </div>
            )}
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', minHeight: 18 }}>
              {nextLine?.text ?? ''}
            </div>
          </div>

          {/* Visualizador de melodía original vs voz en vivo */}
          <MelodyRollCanvas
            notes={pkg.melody.notes}
            currentTimeSec={currentTimeSec}
            userAnalysis={userNoteAnalysis}
          />

          {/* Comparación cuantitativa en tiempo real */}
          {melodyComp && (
            <div className="tuner-submetrics">
              <div className="mini-stat">
                <span className="mini-stat-label">Nota melodía original</span>
                <span className="mini-stat-val">
                  {melodyComp.referenceNote
                    ? `${melodyComp.referenceNote.noteNameEn} (${melodyComp.referenceNote.noteNameEs})`
                    : 'Silencio / Instrumental'}
                </span>
              </div>

              <div className="mini-stat">
                <span className="mini-stat-label">Tu nota actual (YIN/MPM)</span>
                <span className="mini-stat-val">
                  {userNoteAnalysis
                    ? `${userNoteAnalysis.noteNameEn}${userNoteAnalysis.octave} (${userNoteAnalysis.frequency.toFixed(1)} Hz)`
                    : 'Sin voz detectada'}
                </span>
              </div>

              <div className="mini-stat">
                <span className="mini-stat-label">Desviación vs melodía</span>
                <span
                  className="mini-stat-val"
                  style={{
                    color:
                      melodyComp.status === 'on_target'
                        ? 'var(--emerald)'
                        : melodyComp.status === 'close'
                          ? 'var(--amber)'
                          : melodyComp.status === 'off_target'
                            ? 'var(--crimson)'
                            : 'var(--text-muted)',
                  }}
                >
                  {melodyComp.centsDelta !== null ? (
                    <>
                      {melodyComp.status === 'on_target' && (
                        <CheckCircle2
                          size={13}
                          style={{ verticalAlign: 'middle', marginRight: 4 }}
                        />
                      )}
                      {melodyComp.centsDelta >= 0 ? '+' : ''}
                      {melodyComp.centsDelta.toFixed(0)} cents
                    </>
                  ) : (
                    '—'
                  )}
                </span>
              </div>
            </div>
          )}

          {/* Editor manual local de letras y sincronización */}
          {editorOpen && (
            <div
              style={{
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 10,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ fontSize: '0.82rem' }}>
                  Editor manual de letras y sincronización (100% local)
                </strong>
                <div className="btn-row">
                  <button type="button" className="btn btn-sm" onClick={() => shiftAllLyrics(-0.25)}>
                    Adelantar todo -250 ms
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => shiftAllLyrics(0.25)}>
                    Retrasar todo +250 ms
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => exportCorrectedLyrics('lrc')}
                  >
                    <Download size={12} /> LRC
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => exportCorrectedLyrics('json')}
                  >
                    <Download size={12} /> JSON
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => exportCorrectedLyrics('txt')}
                  >
                    <Download size={12} /> TXT
                  </button>
                </div>
              </div>

              <div
                style={{
                  maxHeight: 220,
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                {pkg.lyrics.lines.map((line, idx) => (
                  <div
                    key={line.id}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '78px 1fr',
                      gap: 6,
                      alignItems: 'center',
                    }}
                  >
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      className="studio-select"
                      style={{ padding: '4px 6px', fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}
                      value={line.startSec}
                      onChange={(e) =>
                        updateSingleLine(idx, { startSec: Math.max(0, Number(e.target.value)) })
                      }
                      aria-label={`Tiempo inicio línea ${idx + 1}`}
                    />
                    <input
                      type="text"
                      className="studio-select"
                      style={{
                        padding: '4px 8px',
                        fontSize: '0.8rem',
                        borderColor: line.uncertain ? 'rgba(245,158,11,0.55)' : undefined,
                      }}
                      value={line.text}
                      onChange={(e) => updateSingleLine(idx, { text: e.target.value })}
                      aria-label={`Texto línea ${idx + 1}`}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
