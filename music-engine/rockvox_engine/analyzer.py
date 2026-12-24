"""
Módulo de análisis musical DSP usando Librosa (ISC) y SciPy (BSD).
Extrae sin inventar datos inciertos:
1. Mapa temporal de frecuencia fundamental (f0) de la voz aislada (pYIN).
2. Notas vocales discretas + segmentos explícitos sin voz (unvoicedSegments).
3. Beats y BPM (para beats.json).
4. Tonalidad estimada (Krumhansl-Schmuckler sobre cromagrama CQT).
5. Acordes por ventana con nivel de confianza (chord: null cuando es incierto).
6. Cambios de sección estructurales únicamente si la novedad espectral supera un umbral estricto.
"""

from __future__ import annotations

import math
import time
from pathlib import Path
from typing import Any

import librosa
import numpy as np

NOTE_NAMES_EN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
NOTE_NAMES_ES = ["Do", "Do#", "Re", "Re#", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "La#", "Si"]

KRUMHANSL_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
KRUMHANSL_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


def midi_to_note_label(midi: int) -> tuple[str, str]:
    pc = midi % 12
    octave = (midi // 12) - 1
    return f"{NOTE_NAMES_EN[pc]}{octave}", f"{NOTE_NAMES_ES[pc]} {octave}"


def extract_vocal_melody(
    vocals_wav: Path,
    sample_rate: int = 22050,
    hop_length: int = 256,
    fmin_hz: float = 65.41,
    fmax_hz: float = 1046.5,
    min_voiced_prob: float = 0.45,
    min_note_duration_sec: float = 0.08,
    min_unvoiced_duration_sec: float = 0.4,
) -> dict[str, Any]:
    """Extrae curva f0 temporal, notas vocales discretas y segmentos sin voz."""
    t0 = time.perf_counter()
    y, sr = librosa.load(str(vocals_wav), sr=sample_rate, mono=True)
    duration_sec = round(len(y) / sr, 3)

    f0, voiced_flag, voiced_prob = librosa.pyin(
        y,
        fmin=fmin_hz,
        fmax=fmax_hz,
        sr=sr,
        hop_length=hop_length,
        frame_length=2048,
    )
    times = librosa.times_like(f0, sr=sr, hop_length=hop_length)
    hop_sec = hop_length / sr

    f0_contour: list[dict[str, Any]] = []
    valid_probs: list[float] = []

    for i in range(0, len(times), 2):
        freq = f0[i]
        prob = float(voiced_prob[i]) if not np.isnan(voiced_prob[i]) else 0.0
        voiced = bool(voiced_flag[i]) and not np.isnan(freq) and prob >= min_voiced_prob
        if voiced:
            valid_probs.append(prob)
            midi_val = float(69.0 + 12.0 * math.log2(float(freq) / 440.0))
            f0_contour.append(
                {
                    "timeSec": round(float(times[i]), 3),
                    "frequencyHz": round(float(freq), 2),
                    "midiFloat": round(midi_val, 3),
                    "confidence": round(prob, 3),
                }
            )
        else:
            f0_contour.append(
                {
                    "timeSec": round(float(times[i]), 3),
                    "frequencyHz": None,
                    "midiFloat": None,
                    "confidence": round(prob, 3),
                }
            )

    notes: list[dict[str, Any]] = []
    unvoiced_segments: list[dict[str, Any]] = []

    cur_midi: int | None = None
    cur_start = 0.0
    cur_freqs: list[float] = []
    cur_probs: list[float] = []

    unvoiced_start: float | None = None

    def flush_note(end_time: float) -> None:
        nonlocal cur_midi, cur_freqs, cur_probs
        if cur_midi is None or not cur_freqs:
            return
        dur = end_time - cur_start
        if dur >= min_note_duration_sec:
            en, es = midi_to_note_label(cur_midi)
            notes.append(
                {
                    "startSec": round(cur_start, 3),
                    "durationSec": round(dur, 3),
                    "endSec": round(end_time, 3),
                    "midiNote": int(cur_midi),
                    "noteNameEn": en,
                    "noteNameEs": es,
                    "medianHz": round(float(np.median(cur_freqs)), 2),
                    "confidence": round(float(np.mean(cur_probs)), 3),
                }
            )
        cur_midi = None
        cur_freqs = []
        cur_probs = []

    def flush_unvoiced(end_time: float) -> None:
        nonlocal unvoiced_start
        if unvoiced_start is None:
            return
        dur = end_time - unvoiced_start
        if dur >= min_unvoiced_duration_sec:
            unvoiced_segments.append(
                {
                    "startSec": round(unvoiced_start, 3),
                    "endSec": round(end_time, 3),
                    "durationSec": round(dur, 3),
                }
            )
        unvoiced_start = None

    for i, t in enumerate(times):
        t_val = float(t)
        freq = f0[i]
        prob = float(voiced_prob[i]) if not np.isnan(voiced_prob[i]) else 0.0
        voiced = bool(voiced_flag[i]) and not np.isnan(freq) and prob >= min_voiced_prob
        if not voiced:
            flush_note(t_val)
            if unvoiced_start is None:
                unvoiced_start = t_val
            continue

        flush_unvoiced(t_val)
        midi_int = int(round(69.0 + 12.0 * math.log2(float(freq) / 440.0)))
        if cur_midi is None:
            cur_midi = midi_int
            cur_start = t_val
            cur_freqs = [float(freq)]
            cur_probs = [prob]
        elif midi_int == cur_midi:
            cur_freqs.append(float(freq))
            cur_probs.append(prob)
        else:
            flush_note(t_val)
            cur_midi = midi_int
            cur_start = t_val
            cur_freqs = [float(freq)]
            cur_probs = [prob]

    end_ts = float(times[-1] + hop_sec) if len(times) else duration_sec
    flush_note(end_ts)
    flush_unvoiced(end_ts)

    voiced_ratio = round(len(valid_probs) / max(1, len(f0_contour)), 3)
    mean_conf = round(float(np.mean(valid_probs)), 3) if valid_probs else 0.0

    note_midis = [n["midiNote"] for n in notes]
    vocal_range = None
    if note_midis:
        lo_en, _ = midi_to_note_label(min(note_midis))
        hi_en, _ = midi_to_note_label(max(note_midis))
        vocal_range = {
            "minMidi": min(note_midis),
            "maxMidi": max(note_midis),
            "minNote": lo_en,
            "maxNote": hi_en,
        }

    return {
        "engine": "librosa-pyin",
        "sampleRate": sr,
        "durationSec": duration_sec,
        "voicedRatio": voiced_ratio,
        "averageConfidence": mean_conf,
        "vocalRange": vocal_range,
        "noteCount": len(notes),
        "unvoicedSegmentCount": len(unvoiced_segments),
        "elapsedSec": round(time.perf_counter() - t0, 2),
        "notes": notes,
        "unvoicedSegments": unvoiced_segments,
        "f0Contour": f0_contour,
    }


def _detect_conservative_sections(
    chroma: np.ndarray,
    sr: int,
    hop_length: int,
    duration_sec: float,
    min_section_gap_sec: float = 12.0,
) -> dict[str, Any]:
    """
    Infiere cambios de sección estructural únicamente cuando existen saltos
    armónicos estadísticamente significativos (novedad z-score >= 2.1).
    No asigna etiquetas semánticas inventadas ('Verso'/'Estribillo').
    """
    if duration_sec < 30.0 or chroma.shape[1] < 200:
        return {
            "method": "chroma-novelty-conservative",
            "sufficientEvidence": False,
            "reason": "Duración insuficiente para inferir cambios de sección con evidencia.",
            "boundariesSec": [],
        }

    # Promediar en bloques de 1 segundo para estabilizar cambios estructurales
    fps = sr / float(hop_length)
    sec_bins = max(1, int(round(fps)))
    n_secs = chroma.shape[1] // sec_bins
    if n_secs < 24:
        return {
            "method": "chroma-novelty-conservative",
            "sufficientEvidence": False,
            "reason": "Resolución temporal insuficiente.",
            "boundariesSec": [],
        }

    block_chroma = np.array(
        [np.mean(chroma[:, s * sec_bins : (s + 1) * sec_bins], axis=1) for s in range(n_secs)]
    )
    norms = np.linalg.norm(block_chroma, axis=1, keepdims=True) + 1e-6
    block_chroma = block_chroma / norms

    # Comparar ventana anterior de 6 s vs ventana siguiente de 6 s
    win = 6
    novelty = np.zeros(n_secs)
    for t in range(win, n_secs - win):
        left = np.mean(block_chroma[t - win : t], axis=0)
        right = np.mean(block_chroma[t : t + win], axis=0)
        cos_sim = float(np.dot(left, right) / (np.linalg.norm(left) * np.linalg.norm(right) + 1e-8))
        novelty[t] = 1.0 - cos_sim

    valid_nov = novelty[win : n_secs - win]
    mean_n = float(np.mean(valid_nov))
    std_n = float(np.std(valid_nov))
    if std_n < 1e-4:
        return {
            "method": "chroma-novelty-conservative",
            "sufficientEvidence": False,
            "reason": "Estructura armónica uniforme sin picos claros de contraste.",
            "boundariesSec": [],
        }

    z_scores = (novelty - mean_n) / std_n
    boundaries: list[dict[str, Any]] = []
    last_t = -min_section_gap_sec

    for t in range(win + 1, n_secs - win - 1):
        if z_scores[t] >= 2.0 and z_scores[t] >= z_scores[t - 1] and z_scores[t] >= z_scores[t + 1]:
            if (t - last_t) >= min_section_gap_sec:
                boundaries.append(
                    {
                        "timeSec": float(t),
                        "noveltyZScore": round(float(z_scores[t]), 2),
                    }
                )
                last_t = t

    return {
        "method": "chroma-novelty-conservative",
        "sufficientEvidence": len(boundaries) > 0,
        "boundaryCount": len(boundaries),
        "boundaries": boundaries,
    }


def analyze_harmony_and_tempo(
    instrumental_wav: Path,
    sample_rate: int = 22050,
    chord_window_sec: float = 2.0,
    min_chord_confidence: float = 0.58,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """
    Devuelve (chords_data, beats_data) con métricas reales de confianza.
    """
    t0 = time.perf_counter()
    y, sr = librosa.load(str(instrumental_wav), sr=sample_rate, mono=True)
    duration_sec = round(len(y) / sr, 3)

    # 1. Beats y BPM (para beats.json)
    onset_env = librosa.onset.onset_strength(y=y, sr=sr)
    tempo_val, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr)
    bpm = float(np.atleast_1d(tempo_val)[0])
    bpm_rounded = round(bpm, 1) if bpm > 0 else None
    beat_times = [round(float(t), 3) for t in librosa.frames_to_time(beat_frames, sr=sr)]

    beat_stability = 0.0
    if len(beat_times) >= 4:
        intervals = np.diff(beat_times)
        med = float(np.median(intervals))
        if med > 0:
            cv = float(np.std(intervals) / med)
            beat_stability = round(max(0.0, min(1.0, 1.0 - cv)), 3)

    beats_data: dict[str, Any] = {
        "engine": "librosa-beat-track",
        "durationSec": duration_sec,
        "bpm": bpm_rounded,
        "beatCount": len(beat_times),
        "tempoStabilityConfidence": beat_stability,
        "beatsSec": beat_times,
    }

    # 2. Cromagrama armónico CQT
    y_harm = librosa.effects.harmonic(y)
    hop_length = 512
    chroma = librosa.feature.chroma_cqt(y=y_harm, sr=sr, hop_length=hop_length)
    chroma_mean = np.mean(chroma, axis=1)

    best_key = "C"
    best_scale = "minor"
    best_corr = -2.0
    second_corr = -2.0

    for root in range(12):
        for scale_name, profile in (("major", KRUMHANSL_MAJOR), ("minor", KRUMHANSL_MINOR)):
            rotated = np.roll(profile, root)
            corr = float(np.corrcoef(chroma_mean, rotated)[0, 1])
            if np.isnan(corr):
                corr = 0.0
            if corr > best_corr:
                second_corr = best_corr
                best_corr = corr
                best_key = NOTE_NAMES_EN[root]
                best_scale = scale_name
            elif corr > second_corr:
                second_corr = corr

    key_confidence = round(max(0.0, min(1.0, (best_corr + 1.0) / 2.0)), 3)
    key_margin = round(max(0.0, best_corr - second_corr), 3)

    # 3. Acordes por ventana
    templates: list[tuple[str, np.ndarray]] = []
    for root in range(12):
        maj = np.zeros(12)
        maj[[root, (root + 4) % 12, (root + 7) % 12]] = [1.0, 0.85, 0.9]
        templates.append((NOTE_NAMES_EN[root], maj / np.linalg.norm(maj)))

        min_t = np.zeros(12)
        min_t[[root, (root + 3) % 12, (root + 7) % 12]] = [1.0, 0.85, 0.9]
        templates.append((f"{NOTE_NAMES_EN[root]}m", min_t / np.linalg.norm(min_t)))

    frames_per_sec = sr / float(hop_length)
    win_frames = max(1, int(round(chord_window_sec * frames_per_sec)))
    chords: list[dict[str, Any]] = []

    for start_f in range(0, chroma.shape[1], win_frames):
        end_f = min(chroma.shape[1], start_f + win_frames)
        seg = np.mean(chroma[:, start_f:end_f], axis=1)
        norm = float(np.linalg.norm(seg))
        start_sec = round(start_f / frames_per_sec, 2)
        end_sec = round(min(duration_sec, end_f / frames_per_sec), 2)

        if norm < 1e-4:
            chords.append(
                {
                    "startSec": start_sec,
                    "endSec": end_sec,
                    "chord": None,
                    "candidateChord": None,
                    "confidence": 0.0,
                    "uncertain": True,
                }
            )
            continue

        seg_norm = seg / norm
        best_chord = None
        best_score = 0.0
        for label, tpl in templates:
            score = float(np.dot(seg_norm, tpl))
            if score > best_score:
                best_score = score
                best_chord = label

        uncertain = best_score < min_chord_confidence
        chords.append(
            {
                "startSec": start_sec,
                "endSec": end_sec,
                "chord": None if uncertain else best_chord,
                "candidateChord": best_chord,
                "confidence": round(best_score, 3),
                "uncertain": uncertain,
            }
        )

    sections = _detect_conservative_sections(chroma, sr, hop_length, duration_sec)

    chords_data: dict[str, Any] = {
        "engine": "librosa-cqt",
        "bpm": bpm_rounded,
        "beatCount": len(beat_times),
        "key": best_key,
        "scale": best_scale,
        "keyConfidence": key_confidence,
        "keyMargin": key_margin,
        "keyUncertain": key_confidence < 0.65 or key_margin < 0.04,
        "chordCount": len(chords),
        "certainChordCount": sum(1 for c in chords if not c["uncertain"]),
        "sections": sections,
        "elapsedSec": round(time.perf_counter() - t0, 2),
        "chords": chords,
    }

    return chords_data, beats_data
