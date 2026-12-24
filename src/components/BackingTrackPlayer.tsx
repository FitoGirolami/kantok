import { useRef } from 'react';
import { Disc3, Play, Pause, Square, Upload, Sparkles } from 'lucide-react';
import type { TrackState } from '../types/audio';
import type { SyntheticPresetId } from '../types/catalog';

interface BackingTrackPlayerProps {
  track: TrackState;
  loadingTrack: boolean;
  onUploadFile: (file: File) => void;
  onLoadSynthetic: (preset: SyntheticPresetId) => void;
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  onSeek: (timeSec: number) => void;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function BackingTrackPlayer({
  track,
  loadingTrack,
  onUploadFile,
  onLoadSynthetic,
  onPlay,
  onPause,
  onStop,
  onSeek,
}: BackingTrackPlayerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
      e.target.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadFile(file);
  };

  return (
    <section className="rack-card" aria-label="Reproductor de pista instrumental">
      <div className="rack-header">
        <h2 className="rack-title">
          <Disc3 size={17} />
          PISTA INSTRUMENTAL LOCAL / BASE SINTÉTICA
        </h2>
        <span className="rack-meta">
          {track.loaded && track.sampleRate
            ? `${track.sampleRate / 1000} kHz · ${track.channels} ch`
            : 'Sin archivo'}
        </span>
      </div>

      <div
        className="dropzone"
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a"
          onChange={handleFileChange}
          style={{ display: 'none' }}
        />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Upload size={16} color="#f59e0b" />
          <strong style={{ fontSize: '0.86rem' }}>
            Cargar pista instrumental local (WAV, MP3, OGG, FLAC)
          </strong>
        </div>
        <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: 4 }}>
          Se decodifica localmente en tu navegador · Nunca se sube a ningún servidor
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        <span className="field-label">
          O generar base instrumental sintética original (CC0, sin derechos de autor):
        </span>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-sm"
            disabled={loadingTrack}
            onClick={() => onLoadSynthetic('rock-em-116')}
          >
            <Sparkles size={13} color="#f59e0b" />
            Rock Rioplatense (Em · 116 BPM)
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={loadingTrack}
            onClick={() => onLoadSynthetic('postpunk-am-128')}
          >
            <Sparkles size={13} color="#f59e0b" />
            Post-Punk Austral (Am · 128 BPM)
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={loadingTrack}
            onClick={() => onLoadSynthetic('ballad-g-92')}
          >
            <Sparkles size={13} color="#f59e0b" />
            Balada Rock (G · 92 BPM)
          </button>
        </div>
      </div>

      <div
        style={{
          marginTop: 14,
          padding: 13,
          background: 'var(--bg-inset)',
          border: '1px solid rgba(255,255,255,0.06)',
          borderRadius: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div>
          <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
            {loadingTrack ? 'Renderizando / decodificando audio...' : track.title}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
            {track.subtitle}
          </div>
        </div>

        <div>
          <input
            type="range"
            className="studio-slider"
            min={0}
            max={Math.max(track.durationSec, 0.1)}
            step={0.1}
            value={Math.min(track.currentTimeSec, track.durationSec || 0)}
            disabled={!track.loaded}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Posición de reproducción de la pista"
          />
          <div className="time-row" style={{ marginTop: 4 }}>
            <span>{formatTime(track.currentTimeSec)}</span>
            <span>{formatTime(track.durationSec)}</span>
          </div>
        </div>

        <div className="btn-row">
          {!track.isPlaying ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!track.loaded || loadingTrack}
              onClick={onPlay}
            >
              <Play size={15} />
              Reproducir
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onPause}>
              <Pause size={15} />
              Pausar
            </button>
          )}
          <button
            type="button"
            className="btn"
            disabled={!track.loaded}
            onClick={onStop}
          >
            <Square size={14} />
            Detener
          </button>
        </div>
      </div>
    </section>
  );
}
