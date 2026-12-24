import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Play, Plus, FolderOpen, FileAudio, X, Loader2, ChevronDown } from 'lucide-react';
import type { KantokTranslations } from '../i18n/translations';
import {
  probeAndFetchHybridLibrary,
  uploadAudioToHybridEngine,
  type LocalEngineConnectionState,
} from '../rockvox/localEngineClient';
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
  onSelectLocalDevPilot?: (packageFolder?: string, preferRemoteEngine?: boolean) => void;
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
  const [connState, setConnState] = useState<LocalEngineConnectionState>('disconnected');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const refreshLibrary = useCallback(async (signal?: AbortSignal) => {
    const res = await probeAndFetchHybridLibrary(signal);
    if (!signal?.aborted) {
      setConnState(res.status.state);
      setLocalLib(res.library);
    }
  }, []);

  useEffect(() => {
    const el = dirRef.current as (HTMLInputElement & { webkitdirectory?: boolean }) | null;
    if (el) el.webkitdirectory = true;
  }, [open]);

  useEffect(() => {
    if (!open) {
      setStatusMessage(null);
      setAddMenuOpen(false);
      return;
    }
    const focusTimer = window.setTimeout(() => searchRef.current?.focus(), 40);
    const controller = new AbortController();
    void refreshLibrary(controller.signal);
    const poll = window.setInterval(() => {
      void refreshLibrary(controller.signal);
    }, 6000);

    return () => {
      window.clearTimeout(focusTimer);
      controller.abort();
      window.clearInterval(poll);
    };
  }, [open, refreshLibrary]);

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

  const demoMatchesSearch = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      t.demoCardTitle.toLowerCase().includes(q) ||
      t.demoCardArtist.toLowerCase().includes(q) ||
      'demo'.includes(q)
    );
  }, [query, t.demoCardTitle, t.demoCardArtist]);

  if (!open) return null;

  const readyCount = localLib?.queue.completed ?? allSongs.filter((s) => s.status === 'ready').length;
  const totalCount = localLib?.queue.totalDetected ?? allSongs.length;
  const isEngineUploadReady = connState === 'connected_engine' || connState === 'connected_dev';

  const handleSongPlay = (song: LocalLibrarySong) => {
    if (song.status !== 'ready' || !song.packageFolder || !onSelectLocalDevPilot || loading) {
      return;
    }
    onClose();
    onSelectLocalDevPilot(song.packageFolder, connState === 'connected_engine');
  };

  const handleSmartFilesSelected = async (files: FileList) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    if (isEngineUploadReady) {
      setUploading(true);
      setStatusMessage(null);
      let added = 0;
      let firstError: string | null = null;
      for (const file of list) {
        const res = await uploadAudioToHybridEngine(file, connState);
        if (res.ok) added++;
        else if (!firstError) firstError = res.error || null;
      }
      setUploading(false);
      await refreshLibrary();
      if (added > 0) setStatusMessage(`${added} · ${t.selectorAddedToQueue}`);
      else if (firstError) setStatusMessage(firstError);
      return;
    }

    const firstAudio = list[0];
    if (firstAudio) {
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

        <div className="k-library-list" role="list">
          {filteredSongs.map((song) => {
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
          })}

          {allSongs.length === 0 && demoMatchesSearch && (
            <div
              role="listitem"
              className="k-song-row is-ready"
              onClick={() => {
                onClose();
                onSelectDemoSong();
              }}
            >
              <div className="k-song-meta">
                <div className="k-song-title">{t.demoCardTitle}</div>
                <div className="k-song-sub">
                  <span>{t.demoCardArtist}</span>
                  <span>· 0:33</span>
                </div>
              </div>
              <div className="k-song-action">
                <button
                  type="button"
                  className="k-song-play-btn"
                  disabled={loading}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                    onSelectDemoSong();
                  }}
                  title={t.selectorPlaySong}
                  aria-label={t.demoCardTitle}
                >
                  <Play size={15} fill="currentColor" style={{ marginLeft: 1 }} />
                </button>
              </div>
            </div>
          )}

          {filteredSongs.length === 0 && allSongs.length > 0 && (
            <div className="k-library-empty">{t.selectorNoMatches}</div>
          )}
        </div>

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

        <div className="k-library-footer">
          <div className="k-dropdown-wrap">
            <button
              type="button"
              className="k-btn k-btn-amber"
              disabled={loading || uploading}
              onClick={() => setAddMenuOpen((v) => !v)}
            >
              {uploading ? <Loader2 size={15} className="k-spin" /> : <Plus size={16} />}
              {t.selectorAddSongs}
              <ChevronDown size={14} />
            </button>

            {addMenuOpen && (
              <div
                className="k-dropdown-menu"
                style={{ top: 'auto', bottom: 'calc(100% + 8px)', left: 0, right: 'auto' }}
                role="menu"
              >
                <button
                  type="button"
                  className="k-dropdown-item"
                  role="menuitem"
                  onClick={() => {
                    setAddMenuOpen(false);
                    audioRef.current?.click();
                  }}
                >
                  <FileAudio size={15} color="#FFB343" />
                  {t.addAudioFilesOption}
                </button>
                <button
                  type="button"
                  className="k-dropdown-item"
                  role="menuitem"
                  onClick={() => {
                    setAddMenuOpen(false);
                    dirRef.current?.click();
                  }}
                >
                  <FolderOpen size={15} color="#A1A5B0" />
                  {t.addPreparedFolderOption}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
