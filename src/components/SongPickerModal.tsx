import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Play, Plus, Sparkles, FolderOpen, X, Loader2 } from 'lucide-react';
import type { KantokTranslations } from '../i18n/translations';
import { fetchLocalDevLibrary, uploadAudioToLocalQueue } from '../rockvox/rockvoxLoader';
import type { LocalLibraryResponse, LocalLibrarySong } from '../types/rockvox';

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
  onSelectLocalDevPilot?: (packageFolder?: string) => void;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const safe = Math.round(sec);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function SongPickerModal({
  open,
  t,
  loading,
  showLocalDevPilot,
  onClose,
  onSelectRockvoxFolder,
  onSelectDemoSong,
  onSelectAudioFile,
  onSelectLocalDevPilot,
}: SongPickerModalProps) {
  const dirRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLInputElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const [query, setQuery] = useState('');
  const [localLib, setLocalLib] = useState<LocalLibraryResponse | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const refreshLocalLibrary = useCallback(
    async (signal?: AbortSignal) => {
      if (!showLocalDevPilot) return;
      const data = await fetchLocalDevLibrary(signal);
      if (!signal?.aborted && data) {
        setLocalLib(data);
      }
    },
    [showLocalDevPilot]
  );

  useEffect(() => {
    const el = dirRef.current as (HTMLInputElement & { webkitdirectory?: boolean }) | null;
    if (el) el.webkitdirectory = true;
  }, [open]);

  // Cargar biblioteca local al abrir y refrescar automáticamente cada 6 s mientras haya canciones en preparación
  useEffect(() => {
    if (!open) {
      setStatusMessage(null);
      return;
    }
    const focusTimer = window.setTimeout(() => searchRef.current?.focus(), 40);
    if (!showLocalDevPilot) {
      return () => window.clearTimeout(focusTimer);
    }

    const controller = new AbortController();
    void refreshLocalLibrary(controller.signal);
    const poll = window.setInterval(() => {
      void refreshLocalLibrary(controller.signal);
    }, 6000);

    return () => {
      window.clearTimeout(focusTimer);
      controller.abort();
      window.clearInterval(poll);
    };
  }, [open, showLocalDevPilot, refreshLocalLibrary]);

  const allSongs = localLib?.songs ?? [];
  const filteredSongs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allSongs;
    return allSongs.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        (s.album && s.album.toLowerCase().includes(q))
    );
  }, [allSongs, query]);

  if (!open) return null;

  const readyCount = localLib?.queue.completed ?? allSongs.filter((s) => s.status === 'ready').length;
  const totalCount = localLib?.queue.totalDetected ?? allSongs.length;
  const isLocalUploadReady = Boolean(showLocalDevPilot && localLib?.localUploadSupported);

  const handleSongPlay = (song: LocalLibrarySong) => {
    if (song.status !== 'ready' || !song.packageFolder || !onSelectLocalDevPilot || loading) {
      return;
    }
    onClose();
    onSelectLocalDevPilot(song.packageFolder);
  };

  const handleSmartFilesSelected = async (files: FileList) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    // Entorno local: enviar MP3 / WAV / FLAC / OGG / M4A directamente a la cola de procesamiento
    if (isLocalUploadReady) {
      setUploading(true);
      setStatusMessage(null);
      let added = 0;
      let firstError: string | null = null;
      for (const file of list) {
        const res = await uploadAudioToLocalQueue(file);
        if (res.ok) {
          added++;
        } else if (!firstError) {
          firstError = res.error || null;
        }
      }
      setUploading(false);
      await refreshLocalLibrary();
      if (added > 0) {
        setStatusMessage(`${added} · ${t.selectorAddedToQueue}`);
      } else if (firstError) {
        setStatusMessage(firstError);
      }
      return;
    }

    // Versión pública: reproducir el archivo localmente con aviso breve y honesto (sin simular separación)
    const firstAudio = list[0];
    if (firstAudio) {
      setStatusMessage(t.selectorPublicAudioNote);
      onClose();
      onSelectAudioFile(firstAudio);
    }
  };

  return (
    <div
      className="k-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t.selectorTitle}
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading && !uploading) onClose();
      }}
    >
      <div className="k-modal k-library-modal">
        {/* Cabecera minimalista */}
        <div className="k-modal-head">
          <div className="k-library-head-left">
            <h2>{t.selectorTitle}</h2>
            {totalCount > 0 && (
              <span className="k-library-count">
                {readyCount}/{totalCount}
              </span>
            )}
          </div>
          <button
            type="button"
            className="k-btn k-btn-ghost"
            disabled={loading || uploading}
            onClick={onClose}
            aria-label={t.songModalClose}
          >
            <X size={18} />
          </button>
        </div>

        {/* Buscador por título o artista */}
        <div className="k-search-box">
          <Search size={16} className="k-search-icon" />
          <input
            ref={searchRef}
            type="search"
            className="k-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.selectorSearchPlaceholder}
            aria-label={t.selectorSearchPlaceholder}
          />
          {query && (
            <button
              type="button"
              className="k-search-clear"
              onClick={() => setQuery('')}
              aria-label={t.songModalClose}
            >
              <X size={14} />
            </button>
          )}
        </div>

        {statusMessage && (
          <div className="k-library-toast" role="status">
            {statusMessage}
          </div>
        )}

        {/* Biblioteca unificada de canciones */}
        <div className="k-library-list" role="list">
          {filteredSongs.length > 0 ? (
            filteredSongs.map((song) => {
              const isReady = song.status === 'ready' && Boolean(song.packageFolder);
              const isPreparing = song.status === 'preparing';
              const isError = song.status === 'error';
              const dur = formatDuration(song.durationSec);

              return (
                <div
                  key={song.songId}
                  role="listitem"
                  className={`k-song-row ${isReady ? 'is-ready' : 'is-pending'}`}
                  onClick={() => {
                    if (isReady) handleSongPlay(song);
                  }}
                >
                  <div className="k-song-meta">
                    <div className="k-song-title">{song.title}</div>
                    <div className="k-song-sub">
                      <span>{song.artist}</span>
                      {dur && <span>· {dur}</span>}
                    </div>
                  </div>

                  <div className="k-song-action">
                    {isReady ? (
                      <button
                        type="button"
                        className="k-song-play-btn"
                        disabled={loading}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSongPlay(song);
                        }}
                        title={t.selectorPlaySong}
                        aria-label={`${t.selectorPlaySong}: ${song.title}`}
                      >
                        <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                      </button>
                    ) : isPreparing ? (
                      <span className="k-song-status is-preparing">
                        <Loader2 size={12} className="k-spin" />
                        {t.selectorPreparing}
                      </span>
                    ) : isError ? (
                      <span className="k-song-status is-error">{t.selectorError}</span>
                    ) : (
                      <span className="k-song-status">{t.selectorPending}</span>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="k-library-empty">
              {allSongs.length > 0 ? t.selectorNoMatches : t.selectorEmptyPublic}
            </div>
          )}
        </div>

        {/* Inputs ocultos para importación inteligente */}
        <input
          ref={audioRef}
          type="file"
          multiple
          accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a"
          style={{ display: 'none' }}
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void handleSmartFilesSelected(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <input
          ref={dirRef}
          type="file"
          multiple
          {...({ webkitdirectory: 'true', directory: 'true' } as Record<string, string>)}
          style={{ display: 'none' }}
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onClose();
              onSelectRockvoxFolder(e.target.files);
              e.target.value = '';
            }
          }}
        />

        {/* Acciones limpias del pie: Agregar canciones (principal) + Probar demo (secundaria) */}
        <div className="k-library-footer">
          <button
            type="button"
            className="k-btn k-btn-amber"
            disabled={loading || uploading}
            onClick={() => audioRef.current?.click()}
          >
            {uploading ? <Loader2 size={15} className="k-spin" /> : <Plus size={16} />}
            {t.selectorAddSongs}
          </button>

          <div className="k-library-secondary-actions">
            <button
              type="button"
              className="k-btn k-btn-ghost"
              disabled={loading || uploading}
              onClick={() => dirRef.current?.click()}
            >
              <FolderOpen size={14} />
              {t.selectorPreparedFolder}
            </button>

            <button
              type="button"
              className="k-btn"
              disabled={loading || uploading}
              onClick={() => {
                onClose();
                onSelectDemoSong();
              }}
            >
              <Sparkles size={14} color="#FFB343" />
              {t.selectorTryDemo}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
