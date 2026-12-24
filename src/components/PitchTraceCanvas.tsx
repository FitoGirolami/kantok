import { useEffect, useRef } from 'react';
import { getScalePitchClasses, midiToNoteParts } from '../dsp/musicTheory';
import type { MusicalKey, MusicalScaleId } from '../types/audio';

export interface PitchHistoryPoint {
  timeMs: number;
  midiFloat: number | null;
  inScale: boolean;
}

interface PitchTraceCanvasProps {
  history: PitchHistoryPoint[];
  selectedKey: MusicalKey;
  selectedScale: MusicalScaleId;
}

export function PitchTraceCanvas({
  history,
  selectedKey,
  selectedScale,
}: PitchTraceCanvasProps) {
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

    // Fondo oscuro de osciloscopio de estudio
    ctx.fillStyle = '#0d0a09';
    ctx.fillRect(0, 0, width, height);

    // Determinar rango MIDI dinámico centrado en la voz reciente (por defecto E3..E5)
    const voicedMidis = history
      .map((p) => p.midiFloat)
      .filter((m): m is number => m !== null);

    let centerMidi = 62; // D4
    if (voicedMidis.length > 0) {
      const recent = voicedMidis.slice(-24);
      const avg = recent.reduce((acc, v) => acc + v, 0) / recent.length;
      centerMidi = Math.max(46, Math.min(78, Math.round(avg)));
    }
    const minMidi = centerMidi - 8;
    const maxMidi = centerMidi + 8;
    const midiSpan = maxMidi - minMidi;

    const leftPad = 42;
    const plotWidth = width - leftPad - 10;
    const scaleSet = getScalePitchClasses(selectedKey, selectedScale);

    // Grilla horizontal de notas musicales
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    for (let m = Math.ceil(minMidi); m <= Math.floor(maxMidi); m++) {
      const y = height - ((m - minMidi) / midiSpan) * (height - 16) - 8;
      const pc = ((m % 12) + 12) % 12;
      const inScale = scaleSet.has(pc);
      const parts = midiToNoteParts(m);

      ctx.strokeStyle = inScale
        ? 'rgba(245, 158, 11, 0.22)'
        : 'rgba(255, 255, 255, 0.045)';
      ctx.lineWidth = inScale ? 1 : 0.75;
      ctx.beginPath();
      ctx.moveTo(leftPad, y);
      ctx.lineTo(width - 8, y);
      ctx.stroke();

      if (inScale || m % 2 === 0) {
        ctx.fillStyle = inScale ? '#f59e0b' : '#574c41';
        ctx.fillText(`${parts.noteNameEn}${parts.octave}`, 6, y);
      }
    }

    // Curva de frecuencia fundamental (últimos 6 segundos)
    const now = history.length > 0 ? history[history.length - 1].timeMs : performance.now();
    const windowMs = 6000;

    let drawing = false;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < history.length; i++) {
      const pt = history[i];
      const ageMs = now - pt.timeMs;
      if (ageMs > windowMs) continue;

      const x = leftPad + (1 - ageMs / windowMs) * plotWidth;
      if (pt.midiFloat === null) {
        drawing = false;
        continue;
      }

      const clampedMidi = Math.max(minMidi, Math.min(maxMidi, pt.midiFloat));
      const y = height - ((clampedMidi - minMidi) / midiSpan) * (height - 16) - 8;

      if (!drawing) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        drawing = true;
      } else {
        ctx.strokeStyle = pt.inScale ? '#22c55e' : '#f59e0b';
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x, y);
      }

      // Punto brillante en el último frame
      if (i === history.length - 1) {
        ctx.fillStyle = pt.inScale ? '#4ade80' : '#fbbf24';
        ctx.beginPath();
        ctx.arc(x, y, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }, [history, selectedKey, selectedScale]);

  return (
    <div className="trace-wrap">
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
        <span>Trazado de afinación en tiempo real (ventana 6 s)</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.69rem' }}>
          <span style={{ color: '#22c55e' }}>● En escala</span> ·{' '}
          <span style={{ color: '#f59e0b' }}>● Fuera de escala</span>
        </span>
      </div>
      <canvas ref={canvasRef} className="trace-canvas" />
    </div>
  );
}
