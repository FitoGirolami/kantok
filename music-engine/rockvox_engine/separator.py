"""
Módulo de separación de pistas musicales usando Demucs v4 (HTDemucs, MIT).
Genera:
- vocals.wav (pista vocal aislada para referencia y guía silenciada por defecto)
- instrumental.wav (mezcla sin voz: drums + bass + other)
- stems adicionales: drums.wav, bass.wav, other.wav

Además calcula métricas objetivas reales de calidad por pista:
duración exacta, alineación por muestras, nivel RMS (dBFS), pico (dBFS),
conteo de muestras con clipping y coherencia de suma instrumental.
"""

from __future__ import annotations

import math
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

from .utils import get_ffmpeg_path


def _linear_to_dbfs(value: float, floor_db: float = -96.0) -> float:
    if value <= 1e-6:
        return floor_db
    return round(max(floor_db, 20.0 * math.log10(value)), 2)


def analyze_stem_array(data: np.ndarray, sample_rate: int) -> dict[str, Any]:
    """Calcula métricas técnicas objetivas sobre un arreglo PCM float32."""
    frames = int(data.shape[0])
    channels = int(data.shape[1]) if data.ndim > 1 else 1
    duration_sec = round(frames / sample_rate, 4)
    abs_data = np.abs(data)
    peak = float(np.max(abs_data)) if frames > 0 else 0.0
    rms = float(np.sqrt(np.mean(np.square(data)))) if frames > 0 else 0.0
    clipped_samples = int(np.sum(abs_data >= 0.999))
    return {
        "frames": frames,
        "channels": channels,
        "sampleRate": sample_rate,
        "durationSec": duration_sec,
        "peakLinear": round(peak, 5),
        "peakDbfs": _linear_to_dbfs(peak),
        "rmsDbfs": _linear_to_dbfs(rms),
        "clippedSamples": clipped_samples,
        "hasClipping": clipped_samples > 0,
    }


def separate_stems_demucs(
    input_audio: Path,
    stems_dir: Path,
    model_name: str = "htdemucs",
    device: str = "cuda",
) -> dict[str, Any]:
    """Ejecuta Demucs en subproceso aislado (libera 100% VRAM al terminar) con respaldo CPU."""
    t0 = time.perf_counter()
    stems_dir.mkdir(parents=True, exist_ok=True)
    temp_out = stems_dir / "_demucs_raw"
    temp_out.mkdir(parents=True, exist_ok=True)

    ffmpeg_dir = str(Path(get_ffmpeg_path()).parent)
    env = os.environ.copy()
    env["PATH"] = ffmpeg_dir + os.pathsep + env.get("PATH", "")

    used_device = device
    fallback_reason: str | None = None

    def run_demucs(target_dev: str) -> None:
        cmd = [
            sys.executable,
            "-m",
            "demucs.separate",
            "-n",
            model_name,
            "-d",
            target_dev,
            "-o",
            str(temp_out),
            str(input_audio),
        ]
        subprocess.run(cmd, env=env, check=True)

    try:
        run_demucs(used_device)
    except subprocess.CalledProcessError as exc:
        if used_device == "cuda":
            fallback_reason = f"CUDA fallback triggered: exit code {exc.returncode}"
            used_device = "cpu"
            run_demucs("cpu")
        else:
            raise

    song_dir = temp_out / model_name / input_audio.stem
    if not song_dir.exists():
        candidates = list((temp_out / model_name).iterdir())
        if not candidates:
            raise RuntimeError(f"Demucs no produjo salidas en {temp_out / model_name}")
        song_dir = candidates[0]

    expected_stems = ["vocals", "drums", "bass", "other"]
    loaded: dict[str, np.ndarray] = {}
    sample_rate = 44100
    produced_files: dict[str, str] = {}
    stem_metrics: dict[str, dict[str, Any]] = {}

    for stem_name in expected_stems:
        src = song_dir / f"{stem_name}.wav"
        if not src.exists():
            continue
        data, sr = sf.read(str(src), dtype="float32", always_2d=True)
        sample_rate = sr
        loaded[stem_name] = data
        dest = stems_dir / f"{stem_name}.wav"
        sf.write(str(dest), data, sr, subtype="PCM_16")
        produced_files[stem_name] = f"stems/{stem_name}.wav"
        stem_metrics[stem_name] = analyze_stem_array(data, sr)

    non_vocal = [loaded[k] for k in ("drums", "bass", "other") if k in loaded]
    if not non_vocal:
        raise RuntimeError(
            "No se encontraron pistas instrumentales (drums/bass/other) en la salida de Demucs."
        )

    min_len = min(arr.shape[0] for arr in non_vocal)
    raw_instrumental = np.sum([arr[:min_len] for arr in non_vocal], axis=0)
    peak_before_norm = float(np.max(np.abs(raw_instrumental)))
    norm_applied = peak_before_norm > 0.98
    instrumental = (
        raw_instrumental * (0.98 / peak_before_norm) if norm_applied else raw_instrumental
    )

    inst_path = stems_dir / "instrumental.wav"
    sf.write(str(inst_path), instrumental, sample_rate, subtype="PCM_16")
    produced_files["instrumental"] = "stems/instrumental.wav"
    stem_metrics["instrumental"] = analyze_stem_array(instrumental, sample_rate)

    # Verificar alineación de muestras entre todas las pistas
    frame_counts = {k: v["frames"] for k, v in stem_metrics.items()}
    max_frame_delta = max(frame_counts.values()) - min(frame_counts.values())

    # Coherencia de reconstrucción: suma de stems instrumentales vs instrumental.wav guardado
    recon_diff = raw_instrumental - instrumental
    recon_rms_diff = float(np.sqrt(np.mean(np.square(recon_diff))))

    # Limpiar carpeta temporal _demucs_raw
    for root, dirs, files in os.walk(temp_out, topdown=False):
        for f in files:
            Path(root, f).unlink(missing_ok=True)
        for d in dirs:
            Path(root, d).rmdir()
    temp_out.rmdir()

    elapsed = round(time.perf_counter() - t0, 2)
    return {
        "engine": "demucs",
        "model": model_name,
        "device": used_device,
        "fallbackReason": fallback_reason,
        "sampleRate": sample_rate,
        "stems": produced_files,
        "stemMetrics": stem_metrics,
        "alignment": {
            "maxFrameDelta": int(max_frame_delta),
            "aligned": max_frame_delta == 0,
            "instrumentalNormalized": norm_applied,
            "peakBeforeNormalization": round(peak_before_norm, 5),
            "reconstructionDiffDbfs": _linear_to_dbfs(recon_rms_diff),
        },
        "elapsedSec": elapsed,
    }
