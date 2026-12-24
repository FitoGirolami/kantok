"""
Pruebas unitarias reproducibles del Music Engine usando señales sintéticas puras
(sin depender de archivos MP3 protegidos ni descargas de red).
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf

from rockvox_engine.analyzer import analyze_harmony_and_tempo, extract_vocal_melody
from rockvox_engine.separator import analyze_stem_array
from rockvox_engine.transcriber import (
    build_lrc_text,
    build_plain_lyrics_text,
    format_lrc_timestamp,
)
from rockvox_engine.utils import slugify_song_id


def test_lrc_and_txt_formatting() -> None:
    assert format_lrc_timestamp(0.0) == "[00:00.00]"
    assert format_lrc_timestamp(65.42) == "[01:05.42]"
    lines = [
        {"startSec": 4.2, "text": "Primera frase de prueba"},
        {"startSec": 12.5, "text": "Segunda frase de prueba"},
    ]
    lrc = build_lrc_text(lines, title="Demo Sintética", artist="ROCK & VOZ")
    assert "[ti:Demo Sintética]" in lrc
    assert "[00:04.20]Primera frase de prueba" in lrc
    assert "[00:12.50]Segunda frase de prueba" in lrc

    txt = build_plain_lyrics_text(lines)
    assert txt == "Primera frase de prueba\nSegunda frase de prueba\n"


def test_slugify_song_id() -> None:
    assert slugify_song_id("De Música Ligera (Demo).mp3") == "de-m-sica-ligera-demo"


def test_stem_metrics_clipping_and_levels() -> None:
    sr = 44100
    t = np.linspace(0, 1.0, sr, endpoint=False)
    clean = np.column_stack([0.5 * np.sin(2 * np.pi * 440 * t)] * 2).astype(np.float32)
    m_clean = analyze_stem_array(clean, sr)
    assert m_clean["frames"] == sr
    assert m_clean["channels"] == 2
    assert m_clean["hasClipping"] is False
    assert -7.0 < m_clean["peakDbfs"] < -5.5

    clipped = clean.copy()
    clipped[0:10, :] = 1.0
    m_clip = analyze_stem_array(clipped, sr)
    assert m_clip["hasClipping"] is True
    assert m_clip["clippedSamples"] == 20


def test_extract_vocal_melody_and_unvoiced_segments(tmp_path: Path) -> None:
    sr = 22050
    t1 = np.linspace(0, 1.0, sr, endpoint=False)
    seg1 = 0.5 * np.sin(2 * np.pi * 440.0 * t1)
    sil = np.zeros(int(0.6 * sr), dtype=np.float32)
    seg2 = 0.5 * np.sin(2 * np.pi * 329.63 * t1)
    wav = np.concatenate([seg1, sil, seg2]).astype(np.float32)

    wav_path = tmp_path / "synthetic_vocals.wav"
    sf.write(str(wav_path), wav, sr)

    res = extract_vocal_melody(wav_path, sample_rate=sr)
    assert res["noteCount"] >= 2
    assert res["unvoicedSegmentCount"] >= 1
    detected_midis = {n["midiNote"] for n in res["notes"]}
    assert 69 in detected_midis  # A4
    assert 64 in detected_midis  # E4
    assert res["averageConfidence"] > 0.7


def test_analyze_harmony_and_beats_on_synthetic_em_chord(tmp_path: Path) -> None:
    sr = 22050
    dur = 4.0
    t = np.linspace(0, dur, int(sr * dur), endpoint=False)
    chord = (
        0.3 * np.sin(2 * np.pi * 164.81 * t)
        + 0.25 * np.sin(2 * np.pi * 196.0 * t)
        + 0.25 * np.sin(2 * np.pi * 246.94 * t)
        + 0.2 * np.sin(2 * np.pi * 329.63 * t)
    ).astype(np.float32)

    wav_path = tmp_path / "synthetic_em.wav"
    sf.write(str(wav_path), chord, sr)

    chords_data, beats_data = analyze_harmony_and_tempo(wav_path, sample_rate=sr)
    assert chords_data["chordCount"] >= 2
    certain_chords = [c["chord"] for c in chords_data["chords"] if c["chord"] is not None]
    assert "Em" in certain_chords
    assert "beatsSec" in beats_data
    assert chords_data["sections"]["sufficientEvidence"] is False
