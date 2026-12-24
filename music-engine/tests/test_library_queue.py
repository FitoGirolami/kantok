"""Pruebas unitarias para KANTOK Vocal Match Python y Cola Persistente de Biblioteca."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import soundfile as sf

from rockvox_engine.library_queue import scan_and_sync_queue, write_json_atomic
from rockvox_engine.vocal_match import analyze_vocal_match_file, analyze_vocal_match_samples


def test_vocal_match_profile_structure_and_targets(tmp_path: Path) -> None:
    sr = 44100
    t = np.linspace(0, 2.0, sr * 2, endpoint=False, dtype=np.float32)
    # Señal vocal sintética con fundamental 220 Hz y armónicos
    sig = 0.25 * np.sin(2 * np.pi * 220 * t) + 0.12 * np.sin(2 * np.pi * 2200 * t)
    wav_path = tmp_path / "vocals.wav"
    sf.write(str(wav_path), sig, sr, subtype="PCM_16")

    prof = analyze_vocal_match_file(wav_path, source_name="test · vocals.wav")
    assert prof["sourceName"] == "test · vocals.wav"
    assert prof["measured"]["sampleRate"] == sr
    assert prof["measured"]["voicedFrameRatio"] > 0.8
    assert prof["estimated"]["reverbCategory"] in ("dry", "studio_room", "hall")
    assert "estimaciones" in prof["estimated"]["disclaimer"].lower()
    assert -3.5 <= prof["dspTargets"]["warmthGainDb"] <= 3.5
    assert -2.5 <= prof["dspTargets"]["presenceGainDb"] <= 4.5
    assert 0.08 <= prof["dspTargets"]["reverbWet"] <= 0.34


def test_queue_deduplication_and_crash_recovery(tmp_path: Path) -> None:
    orig = tmp_path / "originales"
    proc = tmp_path / "procesados"
    orig.mkdir()
    proc.mkdir()

    # Crear dos archivos idénticos (duplicado exacto) y uno distinto
    sr = 16000
    t = np.linspace(0, 0.5, sr // 2, endpoint=False, dtype=np.float32)
    sf.write(str(orig / "song_a.wav"), 0.2 * np.sin(2 * np.pi * 440 * t), sr)
    (orig / "song_a_copy.wav").write_bytes((orig / "song_a.wav").read_bytes())
    sf.write(str(orig / "song_b.wav"), 0.2 * np.sin(2 * np.pi * 330 * t), sr)

    queue_path = proc / "queue_state.json"
    lib_path = proc / "library_index.json"
    report_path = tmp_path / "KANTOK_LIBRARY_REPORT.json"

    # Simular un trabajo interrumpido (in_progress) de una ejecución anterior
    write_json_atomic(
        queue_path,
        {
            "schemaVersion": "1.0.0",
            "status": "running",
            "recoveryCount": 0,
            "items": [
                {
                    "songId": "song-b",
                    "filename": "song_b.wav",
                    "status": "in_progress",
                    "attempts": 1,
                }
            ],
        },
    )

    state = scan_and_sync_queue(orig, proc, queue_path, report_path, lib_path)
    by_name = {i["filename"]: i for i in state["items"]}

    assert by_name["song_a.wav"]["status"] == "pending"
    assert by_name["song_a_copy.wav"]["status"] == "duplicate_skipped"
    assert by_name["song_a_copy.wav"]["duplicateOf"] == "song_a.wav"
    assert by_name["song_b.wav"]["status"] == "pending"
    assert state["recoveryCount"] == 1

    report = json.loads(report_path.read_text(encoding="utf-8"))
    assert report["summary"]["totalDetected"] == 3
    assert report["summary"]["duplicatesSkipped"] == 1
    assert report["summary"]["pendingCount"] == 2
