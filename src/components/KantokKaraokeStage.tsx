import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  FolderOpen,
  Play,
  Pause,
  Plus,
  RotateCcw,
  Mic,
  MicOff,
  Volume2,
  Maximize2,
  Minimize2,
  FlaskConical,
  Sparkles,
  Headphones,
  AlertTriangle,
  Search,
  Loader2,
  X,
  Music2,
} from 'lucide-react';
import type { KantokLocale, KantokTranslations } from '../i18n/translations';
import { findActiveLyricsIndex } from '../rockvox/lrcParser';
import { fetchLocalDevLibrary, uploadAudioToLocalQueue } from '../rockvox/rockvoxLoader';
import type { SafetyStatus, TrackState } from '../types/audio';
import type {
  LoadedRockvoxPackage,
  LocalLibraryResponse,
  LocalLibrarySong,
} from '../types/rockvox';
import { KantokLogo } from './KantokLogo';
import { SongPickerModal, type PreparationStage } from './SongPickerModal';

export type SimpleVoicePreset = 'natural' | 'studio' | 'intensa';

interface KantokKaraokeStageProps {
  locale: KantokLocale;
  t: KantokTranslations;
  track: TrackState;
  rockvoxPkg: LoadedRockvoxPackage | null;
  micActive: boolean;
  micVolume: number;
  trackVolume: number;
  guideVocalEnabled: boolean;
  safety: SafetyStatus;
  simplePreset: SimpleVoicePreset;
  loading: boolean;
  prepStage: PreparationStage;
  errorBanner: string | null;
  showLocalDevPilot: boolean;
  onLocaleChange: (loc: KantokLocale) => void;
  onOpenLab: () => void;
  onPlay: () => void;
  onPause: () => void;
  onRestart: () => void;
  onSeek: (sec: number) => void;
  onToggleMicWithAutoAssist: () => void;
  onMicVolumeChange: (v: number) => void;
  onTrackVolumeChange: (v: number) => void;
  onSimplePresetChange: (preset: SimpleVoicePreset) => void;
  onToggleGuideVocal: () => void;
  onSelectRockvoxFolder: (files: FileList) => void;
  onSelectDemoSong: () => void;
  onSelectAudioFile: (file: File) => void;
  onSelectLocalDevPilot?: (packageFolder?: string) => void;
  onDismissError: () => void;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatDurationOptional(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const safe = Math.round(sec);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function KantokKaraokeStage({
  locale,
  t,
  track,
  rockvoxPkg,
  micActive,
  micVolume,
  trackVolume,
  guideVocalEnabled,
  safety,
  simplePreset,
  loading,
  prepStage,
  errorBanner,
  showLocalDevPilot,
  onLocaleChange,
  onOpenLab,
  onPlay,
  onPause,
  onRestart,
  onSeek,
  onToggleMicWithAutoAssist,
  onMicVolumeChange,
  onTrackVolumeChange,
  onSimplePresetChange,
  onToggleGuideVocal,
  onSelectRockvoxFolder,
  onSelectDemoSong,
  onSelectAudioFile,
  onSelectLocalDevPilot,
  onDismissError,
}: KantokKaraokeStageProps) {
  const [screen, setScreen] = useState<'library' | 'karaoke'>(() =>
    track.loaded ? 'karaoke' : 'library'
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Estado reactivo de la biblioteca local (se actualiza en segundo plano sin recargar ni interrumpir audio)
  const [localLib, setLocalLib] = useState<LocalLibraryResponse | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const [libraryToast, setLibraryToast] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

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

  // Sondeo continuo discreto cada 6 s en entorno local sin tocar AudioContext ni interrumpir reproducción
  useEffect(() => {
    if (!showLocalDevPilot) return;
    const controller = new AbortController();
    void refreshLocalLibrary(controller.signal);
    const poll = window.setInterval(() => {
      void refreshLocalLibrary(controller.signal);
    }, 6000);
    return () => {
      controller.abort();
      window.clearInterval(poll);
    };
  }, [showLocalDevPilot, refreshLocalLibrary]);

  useEffect(() => {
    const el = folderInputRef.current as (HTMLInputElement & { webkitdirectory?: boolean }) | null;
    if (el) el.webkitdirectory = true;
  }, []);

  // Si se autocargó una canción (por ejemplo ?pilot=1), entrar directo al modo karaoke
  useEffect(() => {
    if (track.loaded && screen === 'library' && loading) {
      setScreen('karaoke');
    }
  }, [track.loaded, screen, loading]);

  const lines = rockvoxPkg?.lyrics.lines ?? [];
  const activeIdx = useMemo(
    () => findActiveLyricsIndex(lines, track.currentTimeSec),
    [lines, track.currentTimeSec]
  );

  useEffect(() => {
    if (
      screen === 'karaoke' &&
      activeLineRef.current &&
      typeof activeLineRef.current.scrollIntoView === 'function'
    ) {
      activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIdx, screen]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (track.loaded && !loading && pickerOpen) {
      setPickerOpen(false);
    }
  }, [track.loaded, loading, pickerOpen]);

  const toggleFullscreen = async () => {
    if (!document.fullscreenElement) {
      await containerRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      await document.exitFullscreen?.().catch(() => {});
    }
  };

  const allLocalSongs = localLib?.songs ?? [];
  const filteredSongs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allLocalSongs;
    return allLocalSongs.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        (s.album && s.album.toLowerCase().includes(q))
    );
  }, [allLocalSongs, searchQuery]);

  const readyCount =
    localLib?.queue.completed ?? allLocalSongs.filter((s) => s.status === 'ready').length;
  const totalCount = localLib?.queue.totalDetected ?? allLocalSongs.length;
  const isLocalUploadReady = Boolean(showLocalDevPilot && localLib?.localUploadSupported);
  const currentSongId = rockvoxPkg?.manifest.songId ?? null;

  const handleOpenReadySong = (song: LocalLibrarySong) => {
    if (song.status !== 'ready' || !song.packageFolder || !onSelectLocalDevPilot || loading) {
      return;
    }
    setScreen('karaoke');
    onSelectLocalDevPilot(song.packageFolder);
  };

  const handleOpenDemo = () => {
    setScreen('karaoke');
    onSelectDemoSong();
  };

  const handleSmartAddSongs = async (files: FileList) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    if (isLocalUploadReady) {
      setUploading(true);
      setLibraryToast(null);
      let added = 0;
      let firstError: string | null = null;
      for (const file of list) {
        const res = await uploadAudioToLocalQueue(file);
        if (res.ok) added++;
        else if (!firstError) firstError = res.error || null;
      }
      setUploading(false);
      await refreshLocalLibrary();
      if (added > 0) setLibraryToast(`${added} · ${t.selectorAddedToQueue}`);
      else if (firstError) setLibraryToast(firstError);
      return;
    }

    const firstAudio = list[0];
    if (firstAudio) {
      setLibraryToast(t.selectorPublicAudioNote);
      setScreen('karaoke');
      onSelectAudioFile(firstAudio);
    }
  };

  const demoMatchesSearch = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      t.demoCardTitle.toLowerCase().includes(q) ||
      t.demoCardArtist.toLowerCase().includes(q) ||
      'demo'.includes(q)
    );
  }, [searchQuery, t.demoCardTitle, t.demoCardArtist]);

  return (
    <div className="kantok-app" ref={containerRef}>
      {/* Barra superior definitiva */}
      <header className="kantok-topbar">
        <div className="kantok-brand">
          <KantokLogo size={34} />
          <span className="kantok-wordmark">KANTOK</span>

          {screen === 'karaoke' && (
            <button
              type="button"
              className="k-btn k-btn-ghost"
              style={{ marginLeft: 4 }}
              onClick={() => setScreen('library')}
            >
              <ArrowLeft size={15} />
              {t.backToLibrary}
            </button>
          )}

          {screen === 'karaoke' && track.loaded && (
            <div className="kantok-song-pill" title={track.title}>
              <strong>{track.title}</strong>
              {rockvoxPkg && <span>· {rockvoxPkg.manifest.metadata.artist}</span>}
            </div>
          )}

          {screen === 'library' && track.loaded && (
            <button
              type="button"
              className="k-btn k-btn-mic-on"
              style={{ padding: '6px 12px', fontSize: '0.8rem', borderRadius: 999 }}
              onClick={() => setScreen('karaoke')}
            >
              <Music2 size={14} />
              {track.title} · {t.returnToKaraoke}
            </button>
          )}
        </div>

        <div className="kantok-top-actions">
          {screen === 'karaoke' && (
            <button
              type="button"
              className="k-btn"
              onClick={() => setPickerOpen(true)}
            >
              <FolderOpen size={15} />
              {t.selectorTitle}
            </button>
          )}

          <div className="k-lang-switch" role="group" aria-label="Language">
            {(['es', 'en', 'pt'] as const).map((loc) => (
              <button
                key={loc}
                type="button"
                className={locale === loc ? 'active' : ''}
                onClick={() => onLocaleChange(loc)}
              >
                {loc.toUpperCase()}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="k-btn k-btn-ghost"
            onClick={onOpenLab}
            title="Laboratorio técnico de diagnóstico"
          >
            <FlaskConical size={15} />
            {t.labMode}
          </button>
        </div>
      </header>

      {/* Inputs ocultos para importación inteligente */}
      <input
        ref={audioInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a"
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleSmartAddSongs(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: 'true', directory: 'true' } as Record<string, string>)}
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            setScreen('karaoke');
            onSelectRockvoxFolder(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {screen === 'library' ? (
        /* VISTA PRINCIPAL DEFINITIVA: BIBLIOTECA MUSICAL DIRECTA */
        <main className="kantok-library-home">
          {errorBanner && (
            <div className="kantok-pill-notice warn" role="alert">
              <AlertTriangle size={14} />
              <span>{errorBanner}</span>
              <button
                type="button"
                className="k-btn k-btn-ghost"
                style={{ padding: '2px 6px' }}
                onClick={onDismissError}
              >
                ×
              </button>
            </div>
          )}

          <div className="k-home-header">
            <div className="k-home-title-group">
              <h1>{t.libraryTitle}</h1>
              {totalCount > 0 && (
                <span className="k-library-count">
                  {readyCount}/{totalCount}
                </span>
              )}
            </div>

            <div className="k-home-actions">
              <button
                type="button"
                className="k-btn k-btn-amber"
                disabled={loading || uploading}
                onClick={() => audioInputRef.current?.click()}
              >
                {uploading ? <Loader2 size={15} className="k-spin" /> : <Plus size={16} />}
                {t.selectorAddSongs}
              </button>

              <button
                type="button"
                className="k-btn k-btn-ghost"
                disabled={loading || uploading}
                onClick={() => folderInputRef.current?.click()}
              >
                <FolderOpen size={15} />
                {t.selectorPreparedFolder}
              </button>

              <button
                type="button"
                className="k-btn"
                disabled={loading || uploading}
                onClick={handleOpenDemo}
              >
                <Sparkles size={15} color="#FFB343" />
                {t.selectorTryDemo}
              </button>
            </div>
          </div>

          <div className="k-search-box">
            <Search size={16} className="k-search-icon" />
            <input
              type="search"
              className="k-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.selectorSearchPlaceholder}
              aria-label={t.selectorSearchPlaceholder}
            />
            {searchQuery && (
              <button
                type="button"
                className="k-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label={t.songModalClose}
              >
                <X size={14} />
              </button>
            )}
          </div>

          {libraryToast && (
            <div className="k-library-toast" role="status">
              {libraryToast}
            </div>
          )}

          {/* Grilla directa de canciones */}
          <div className="k-home-grid" role="list">
            {filteredSongs.map((song) => {
              const isReady = song.status === 'ready' && Boolean(song.packageFolder);
              const isPreparing = song.status === 'preparing';
              const isError = song.status === 'error';
              const isCurrent = isReady && currentSongId === song.songId;
              const dur = formatDurationOptional(song.durationSec);

              return (
                <div
                  key={song.songId}
                  role="listitem"
                  className={`k-home-card ${isReady ? 'is-ready' : 'is-pending'} ${isCurrent ? 'is-active' : ''}`}
                  onClick={() => {
                    if (isReady) handleOpenReadySong(song);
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
                        className="k-home-card-play"
                        disabled={loading}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenReadySong(song);
                        }}
                        title={t.selectorPlaySong}
                        aria-label={`${t.selectorPlaySong}: ${song.title}`}
                      >
                        <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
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

            {/* En la versión pública (sin biblioteca privada local), mostrar la Demo CC0 lista en la grilla */}
            {allLocalSongs.length === 0 && demoMatchesSearch && (
              <div
                role="listitem"
                className="k-home-card is-ready"
                onClick={handleOpenDemo}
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
                    className="k-home-card-play"
                    disabled={loading}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenDemo();
                    }}
                    title={t.selectorPlaySong}
                    aria-label={t.demoCardTitle}
                  >
                    <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {filteredSongs.length === 0 && allLocalSongs.length > 0 && (
            <div className="k-library-empty">{t.selectorNoMatches}</div>
          )}
        </main>
      ) : (
        /* MODO KARAOKE INMEDIATO */
        <>
          <main className="kantok-stage">
            {errorBanner && (
              <div className="kantok-pill-notice warn" style={{ marginBottom: 12 }} role="alert">
                <AlertTriangle size={14} />
                <span>{errorBanner}</span>
                <button
                  type="button"
                  className="k-btn k-btn-ghost"
                  style={{ padding: '2px 6px' }}
                  onClick={onDismissError}
                >
                  ×
                </button>
              </div>
            )}

            {track.loaded && (
              <div className="kantok-stage-bar">
                <div className="k-presets" role="group" aria-label={t.voicePresetLabel}>
                  <span className="k-presets-label">{t.voicePresetLabel}</span>
                  <button
                    type="button"
                    className={simplePreset === 'natural' ? 'active' : ''}
                    onClick={() => onSimplePresetChange('natural')}
                  >
                    {t.presetNatural}
                  </button>
                  <button
                    type="button"
                    className={simplePreset === 'studio' ? 'active' : ''}
                    onClick={() => onSimplePresetChange('studio')}
                  >
                    {t.presetStudio}
                  </button>
                  <button
                    type="button"
                    className={simplePreset === 'intensa' ? 'active' : ''}
                    onClick={() => onSimplePresetChange('intensa')}
                  >
                    {t.presetIntense}
                  </button>
                </div>

                {rockvoxPkg?.hasVocalsStem && (
                  <button
                    type="button"
                    className={`k-btn ${guideVocalEnabled ? 'k-btn-mic-on' : ''}`}
                    style={{ padding: '6px 12px', fontSize: '0.78rem', borderRadius: 999 }}
                    onClick={onToggleGuideVocal}
                  >
                    {t.guideVocal}: {guideVocalEnabled ? t.guideOn : t.guideOff}
                  </button>
                )}
              </div>
            )}

            {loading ? (
              <div className="kantok-welcome">
                <Loader2 size={32} color="#FFB343" className="k-spin" />
                <p style={{ color: 'var(--k-text-secondary)', fontWeight: 600 }}>
                  {prepStage === 'reading'
                    ? t.prepReadingManifest
                    : prepStage === 'analyzing'
                      ? t.prepAnalyzingVocal
                      : t.prepDecodingAudio}
                </p>
              </div>
            ) : lines.length > 0 ? (
              <div className="kantok-lyrics-viewport" aria-live="polite">
                {activeIdx === -1 && (
                  <p className="kantok-lyric-line upcoming" style={{ marginBottom: 12 }}>
                    {t.pressPlayHint}
                  </p>
                )}
                {lines.map((line, idx) => {
                  const stateClass =
                    idx === activeIdx
                      ? 'active'
                      : idx < activeIdx
                        ? 'past'
                        : 'upcoming';
                  return (
                    <p
                      key={line.id}
                      ref={idx === activeIdx ? activeLineRef : null}
                      className={`kantok-lyric-line ${stateClass}`}
                      onClick={() => onSeek(line.startSec)}
                    >
                      {line.text}
                    </p>
                  );
                })}
              </div>
            ) : (
              <div className="kantok-welcome">
                <h2 style={{ margin: 0, fontSize: '1.45rem' }}>{track.title}</h2>
                <p>{t.selectorPublicAudioNote}</p>
              </div>
            )}

            <div className="kantok-notice-bar">
              {safety.feedbackAutoMuteCount > 0 && (
                <div className="kantok-pill-notice warn">
                  <AlertTriangle size={14} />
                  <span>{t.feedbackMutedWarning}</span>
                </div>
              )}
              {micActive && (
                <div className="kantok-pill-notice">
                  <Headphones size={13} color="#FFB343" />
                  <span>{t.bluetoothHint}</span>
                </div>
              )}
              {!micActive && track.loaded && (
                <div className="kantok-pill-notice">
                  <Mic size={13} color="#FFB343" />
                  <span>{t.micConsentHint}</span>
                </div>
              )}
            </div>
          </main>

          <footer className="kantok-dock">
            <div className="kantok-progress-wrap">
              <span>{formatTime(track.currentTimeSec)}</span>
              <input
                type="range"
                className="k-slider"
                min={0}
                max={Math.max(track.durationSec, 0.1)}
                step={0.1}
                value={Math.min(track.currentTimeSec, track.durationSec || 0)}
                disabled={!track.loaded}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label="Progress"
              />
              <span>{formatTime(track.durationSec)}</span>
            </div>

            <div className="kantok-controls-row">
              <div className="kantok-controls-left">
                <button
                  type="button"
                  className="k-btn"
                  onClick={() => setScreen('library')}
                >
                  <ArrowLeft size={15} />
                  {t.backToLibrary}
                </button>
                <button
                  type="button"
                  className="k-btn k-btn-icon"
                  disabled={!track.loaded}
                  onClick={onRestart}
                  title={t.restart}
                  aria-label={t.restart}
                >
                  <RotateCcw size={16} />
                </button>
              </div>

              <div className="kantok-controls-center">
                <button
                  type="button"
                  className="k-btn k-btn-play"
                  disabled={!track.loaded || loading}
                  onClick={track.isPlaying ? onPause : onPlay}
                  title={track.isPlaying ? t.pause : t.play}
                  aria-label={track.isPlaying ? t.pause : t.play}
                >
                  {track.isPlaying ? (
                    <Pause size={22} />
                  ) : (
                    <Play size={22} style={{ marginLeft: 2 }} />
                  )}
                </button>

                <button
                  type="button"
                  className={`k-btn ${micActive ? 'k-btn-mic-on' : ''}`}
                  onClick={onToggleMicWithAutoAssist}
                >
                  {micActive ? <MicOff size={16} /> : <Mic size={16} />}
                  {micActive ? t.disableMic : t.enableMic}
                </button>
              </div>

              <div className="kantok-controls-right">
                <div className="k-vol-group">
                  <Volume2 size={15} color="#A1A5B0" />
                  <span className="k-vol-label">{t.musicVolume}</span>
                  <input
                    type="range"
                    className="k-slider"
                    style={{ width: 78 }}
                    min={0}
                    max={1.3}
                    step={0.01}
                    value={trackVolume}
                    onChange={(e) => onTrackVolumeChange(Number(e.target.value))}
                    aria-label={t.musicVolume}
                  />
                </div>

                <div className="k-vol-group">
                  <Mic size={15} color="#FFB343" />
                  <span className="k-vol-label">{t.voiceVolume}</span>
                  <input
                    type="range"
                    className="k-slider"
                    style={{ width: 78 }}
                    min={0}
                    max={1.3}
                    step={0.01}
                    value={micVolume}
                    onChange={(e) => onMicVolumeChange(Number(e.target.value))}
                    aria-label={t.voiceVolume}
                  />
                </div>

                <button
                  type="button"
                  className="k-btn k-btn-icon"
                  onClick={() => void toggleFullscreen()}
                  title={isFullscreen ? t.exitFullscreen : t.fullscreen}
                  aria-label={isFullscreen ? t.exitFullscreen : t.fullscreen}
                >
                  {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
              </div>
            </div>
          </footer>
        </>
      )}

      <SongPickerModal
        open={pickerOpen}
        t={t}
        loading={loading}
        prepStage={prepStage}
        showLocalDevPilot={showLocalDevPilot}
        onClose={() => setPickerOpen(false)}
        onSelectRockvoxFolder={(files) => {
          setScreen('karaoke');
          onSelectRockvoxFolder(files);
        }}
        onSelectDemoSong={handleOpenDemo}
        onSelectAudioFile={(file) => {
          setScreen('karaoke');
          onSelectAudioFile(file);
        }}
        onSelectLocalDevPilot={
          onSelectLocalDevPilot
            ? (folder) => {
                setScreen('karaoke');
                onSelectLocalDevPilot(folder);
              }
            : undefined
        }
      />
    </div>
  );
}
