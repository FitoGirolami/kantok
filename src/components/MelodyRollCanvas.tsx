import { useEffect, useRef } from 'react';
import { midiToNoteParts } from '../dsp/musicTheory';
import type { NoteAnalysis } from '../types/audio';
import type { RockvoxMelodyNote } from '../types/rockvox';

interface MelodyRollCanvasProps {
  notes: RockvoxMelodyNote[];
  currentTimeSec: number;
  userAnalysis: NoteAnalysis | null;
}

/**
 * Visualizador tipo piano-roll de la melodía original extraída (melody.json)
 * superpuesto en tiempo real con la nota actual del cantante (YIN/MPM).
 */
export function MelodyRollCanvas({
  notes,
  currentTimeSec,
  userAnalysis,
}: MelodyRollCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(300, Math.floor(rect.width));
    const height = Math.max(140, Math.floor(rect.height));

    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#0c0908';
    ctx.fillRect(0, 0, width, height);

    const leftPad = 40;
    const plotW = width - leftPad - 8;
    const playheadRatio = 0.28;
    const playheadX = leftPad + plotW * playheadRatio;
    const pastSec = 2.0;
    const futureSec = 5.2;
    const totalSec = pastSec + futureSec;

    // Determinar rango MIDI de la melodía
    let minMidi = 54;
    let maxMidi = 74;
    if (notes.length > 0) {
      const midis = notes.map((n) => n.midiNote);
      minMidi = Math.min(...midis) - 3;
      maxMidi = Math.max(...midis) + 3;
      if (maxMidi - minMidi < 12) {
        const mid = Math.round((minMidi + maxMidi) / 2);
        minMidi = mid - 6;
        maxMidi = mid + 6;
      }
    }
    const span = Math.max(1, maxMidi - minMidi);
    const midiToY = (m: number) => height - ((m - minMidi) / span) * (height - 16) - 8;
    const timeToX = (t: number) => playheadX + ((t - currentTimeSec) / totalSec) * plotW;

    // Grilla horizontal
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    for (let m = minMidi; m <= maxMidi; m++) {
      const y = midiToY(m);
      ctx.strokeStyle = m % 12 === 0 ? 'rgba(245,158,11,0.2)' : 'rgba(255,255,255,0.045)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftPad, y);
      ctx.lineTo(width - 6, y);
      ctx.stroke();

      if (m % 2 === 0) {
        const p = midiToNoteParts(m);
        ctx.fillStyle = '#736557';
        ctx.fillText(`${p.noteNameEn}${p.octave}`, 5, y);
      }
    }

    // Bloques de notas melódicas de referencia
    const winStart = currentTimeSec - pastSec;
    const winEnd = currentTimeSec + futureSec;
    const noteH = Math.max(6, Math.min(13, (height - 20) / span));

    for (const n of notes) {
      if (n.endSec < winStart || n.startSec > winEnd) continue;
      const x1 = Math.max(leftPad, timeToX(n.startSec));
      const x2 = Math.min(width - 6, timeToX(n.endSec));
      const w = Math.max(4, x2 - x1);
      const y = midiToY(n.midiNote) - noteH / 2;
      const isNow = currentTimeSec >= n.startSec && currentTimeSec <= n.endSec;

      ctx.fillStyle = isNow ? 'rgba(245, 158, 11, 0.85)' : 'rgba(245, 158, 11, 0.35)';
      ctx.strokeStyle = isNow ? '#fef3c7' : 'rgba(245, 158, 11, 0.65)';
      ctx.lineWidth = isNow ? 1.5 : 1;
      ctx.beginPath();
      ctx.roundRect(x1, y, w, noteH, 3);
      ctx.fill();
      ctx.stroke();
    }

    // Línea de playhead vertical
    ctx.strokeStyle = 'rgba(245, 239, 230, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(playheadX, 4);
    ctx.lineTo(playheadX, height - 4);
    ctx.stroke();

    // Marcador de altura actual del usuario (YIN/MPM) sobre el playhead
    if (userAnalysis) {
      const clamped = Math.max(minMidi, Math.min(maxMidi, userAnalysis.midiFloat));
      const uy = midiToY(clamped);
      ctx.fillStyle = '#22c55e';
      ctx.strokeStyle = '#dcfce7';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(playheadX, uy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }, [notes, currentTimeSec, userAnalysis]);

  return (
    <div className="trace-wrap" style={{ marginTop: 0 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 6,
          fontSize: '0.72rem',
          color: 'var(--text-secondary)',
        }}
      >
        <span>Mapa melódico original vs tu voz en vivo</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.69rem' }}>
          <span style={{ color: '#f59e0b' }}>■ Melodía original</span> ·{' '}
          <span style={{ color: '#22c55e' }}>● Tu voz (YIN/MPM)</span>
        </span>
      </div>
      <canvas ref={canvasRef} className="trace-canvas" style={{ height: 145 }} />
    </div>
  );
}
