import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Play,
  Pause,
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
} from 'lucide-react';
import type { KantokLocale, KantokTranslations } from '../i18n/translations';
import { findActiveLyricsIndex } from '../rockvox/lrcParser';
import type { SafetyStatus, TrackState } from '../types/audio';
import type { LoadedRockvoxPackage } from '../types/rockvox';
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
  onSelectLocalDevPilot?: () => void;
  onDismissError: () => void;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLParagraphElement | null>(null);

  const lines = rockvoxPkg?.lyrics.lines ?? [];
  const activeIdx = useMemo(
    () => findActiveLyricsIndex(lines, track.currentTimeSec),
    [lines, track.currentTimeSec]
  );

  // Desplazamiento automático suave hacia la línea activa
  useEffect(() => {
    if (activeLineRef.current && typeof activeLineRef.current.scrollIntoView === 'function') {
      activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIdx]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Cerrar modal automáticamente cuando una canción termina de cargarse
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

  return (
    <div className="kantok-app" ref={containerRef}>
      {/* Barra superior minimalista */}
      <header className="kantok-topbar">
        <div className="kantok-brand">
          <KantokLogo size={34} />
          <span className="kantok-wordmark">KANTOK</span>
          <span className="kantok-alpha">{t.alphaBadge}</span>
          {track.loaded && (
            <div className="kantok-song-pill" title={track.title}>
              <strong>{track.title}</strong>
              {rockvoxPkg && <span>· {rockvoxPkg.manifest.metadata.artist}</span>}
            </div>
          )}
        </div>

        <div className="kantok-top-actions">
          <button
            type="button"
            className={`k-btn ${!track.loaded ? 'k-btn-amber' : ''}`}
            onClick={() => setPickerOpen(true)}
          >
            <FolderOpen size={15} />
            {t.openSong}
          </button>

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

      {/* Escenario principal de letras (55% - 70% del viewport) */}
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

        {/* Controles discretos de estilo vocal (Natural / Studio / Intensa) cuando hay canción */}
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

        {/* Estado inicial comprensible en < 10 segundos */}
        {!track.loaded && !loading ? (
          <div className="kantok-welcome">
            <KantokLogo size={64} />
            <h1>
              Any song. <span>Your voice.</span>
            </h1>
            <p>{t.welcomeSubtitle}</p>

            <div className="kantok-steps-strip">
              <span className="kantok-step-chip active">{t.step1}</span>
              <span className="kantok-step-chip">{t.step2}</span>
              <span className="kantok-step-chip">{t.step3}</span>
            </div>

            <div className="btn-row" style={{ justifyContent: 'center', marginTop: 4 }}>
              <button
                type="button"
                className="k-btn k-btn-amber"
                style={{ padding: '12px 22px', fontSize: '0.95rem' }}
                onClick={() => setPickerOpen(true)}
              >
                <FolderOpen size={17} />
                {t.openSong}
              </button>
              <button
                type="button"
                className="k-btn"
                style={{ padding: '12px 20px', fontSize: '0.92rem' }}
                onClick={onSelectDemoSong}
              >
                <Sparkles size={16} color="#FFB343" />
                {t.tryDemoSong}
              </button>
            </div>

            <div className="kantok-privacy-line">{t.privacyNote}</div>
          </div>
        ) : loading && !track.loaded ? (
          <div className="kantok-welcome">
            <KantokLogo size={54} />
            <p style={{ color: 'var(--k-amber)', fontWeight: 600 }}>
              {prepStage === 'reading'
                ? t.prepReadingManifest
                : prepStage === 'analyzing'
                  ? t.prepAnalyzingVocal
                  : t.prepDecodingAudio}
            </p>
          </div>
        ) : lines.length > 0 ? (
          /* Visor de letras sincronizadas (55% - 70% de pantalla) */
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
          /* MP3 local sin separación/letra procesada */
          <div className="kantok-welcome">
            <span className="k-option-badge k-badge-pending">{t.statusPendingMp3}</span>
            <h2 style={{ margin: 0, fontSize: '1.55rem' }}>{t.mp3DirectModeTitle}</h2>
            <p>{t.mp3DirectModeDesc}</p>
          </div>
        )}

        {/* Avisos discretos de seguridad (Bluetooth y anti-acople) */}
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

      {/* Dock inferior de reproducción y voz */}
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
          {/* Izquierda: Abrir + Reiniciar */}
          <div className="kantok-controls-left">
            <button
              type="button"
              className="k-btn"
              onClick={() => setPickerOpen(true)}
            >
              <FolderOpen size={15} />
              {t.openSong}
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

          {/* Centro: Reproducir/Pausar + Micrófono con asistencia automática */}
          <div className="kantok-controls-center">
            <button
              type="button"
              className="k-btn k-btn-play"
              disabled={!track.loaded || loading}
              onClick={track.isPlaying ? onPause : onPlay}
              title={track.isPlaying ? t.pause : t.play}
              aria-label={track.isPlaying ? t.pause : t.play}
            >
              {track.isPlaying ? <Pause size={22} /> : <Play size={22} style={{ marginLeft: 2 }} />}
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

          {/* Derecha: Volúmenes + Pantalla completa */}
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

      <SongPickerModal
        open={pickerOpen}
        t={t}
        loading={loading}
        prepStage={prepStage}
        showLocalDevPilot={showLocalDevPilot}
        onClose={() => setPickerOpen(false)}
        onSelectRockvoxFolder={onSelectRockvoxFolder}
        onSelectDemoSong={onSelectDemoSong}
        onSelectAudioFile={onSelectAudioFile}
        onSelectLocalDevPilot={onSelectLocalDevPilot}
      />
    </div>
  );
}
