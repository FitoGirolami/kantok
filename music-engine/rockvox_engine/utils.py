"""
Utilidades de inspección de audio, hashes SHA-256 y detección de hardware/FFmpeg.
No modifica nunca los archivos originales del usuario.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any


DEFAULT_FFMPEG_CANDIDATES = [
    shutil.which("ffmpeg"),
    r"C:\Program Files (x86)\Common Files\AutoPod\ffmpeg\bin\ffmpeg.exe",
]

DEFAULT_FFPROBE_CANDIDATES = [
    shutil.which("ffprobe"),
    r"C:\Program Files (x86)\Common Files\AutoPod\ffmpeg\bin\ffprobe.exe",
]


def resolve_binary(candidates: list[str | None], name: str) -> str:
    for c in candidates:
        if c and Path(c).exists():
            return str(Path(c))
    raise FileNotFoundError(
        f"No se encontró '{name}' en PATH ni en rutas conocidas. Instala FFmpeg para continuar."
    )


def get_ffmpeg_path() -> str:
    return resolve_binary(DEFAULT_FFMPEG_CANDIDATES, "ffmpeg")


def get_ffprobe_path() -> str:
    return resolve_binary(DEFAULT_FFPROBE_CANDIDATES, "ffprobe")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def slugify_song_id(filename: str) -> str:
    stem = Path(filename).stem.lower()
    slug = re.sub(r"[^a-z0-9]+", "-", stem).strip("-")
    return slug or "cancion-piloto"


def probe_audio_metadata(audio_path: Path) -> dict[str, Any]:
    """Extrae metadatos técnicos y tags ID3 vía ffprobe sin modificar el archivo."""
    ffprobe = get_ffprobe_path()
    cmd = [
        ffprobe,
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(audio_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=True)
    raw = json.loads(proc.stdout)

    fmt = raw.get("format", {})
    tags = {k.lower(): v for k, v in (fmt.get("tags") or {}).items()}
    audio_stream = next(
        (s for s in raw.get("streams", []) if s.get("codec_type") == "audio"), {}
    )

    return {
        "filename": audio_path.name,
        "durationSec": round(float(fmt.get("duration", 0.0)), 3),
        "bitRate": int(fmt["bit_rate"]) if fmt.get("bit_rate") else None,
        "formatName": fmt.get("format_name"),
        "codec": audio_stream.get("codec_name"),
        "sampleRate": int(audio_stream["sample_rate"])
        if audio_stream.get("sample_rate")
        else None,
        "channels": int(audio_stream["channels"])
        if audio_stream.get("channels")
        else None,
        "title": tags.get("title") or audio_path.stem,
        "artist": tags.get("artist") or "Artista desconocido (archivo local)",
        "album": tags.get("album"),
        "year": tags.get("date") or tags.get("year"),
    }


def detect_compute_device() -> dict[str, Any]:
    """Detecta disponibilidad real de CUDA y capacidad de cómputo de la GPU."""
    info: dict[str, Any] = {
        "device": "cpu",
        "gpuName": None,
        "computeCapability": None,
        "vramMb": None,
        "fp16Recommended": False,
    }
    try:
        import torch

        if torch.cuda.is_available():
            cap = torch.cuda.get_device_capability(0)
            props = torch.cuda.get_device_properties(0)
            info.update(
                {
                    "device": "cuda",
                    "gpuName": props.name,
                    "computeCapability": f"{cap[0]}.{cap[1]}",
                    "vramMb": round(props.total_memory / (1024 * 1024)),
                    # Pascal (6.x) no tiene Tensor Cores; usar float32/int8 en CTranslate2
                    "fp16Recommended": cap[0] >= 7,
                }
            )
    except Exception:
        pass
    return info


def configure_model_cache(models_dir: Path) -> None:
    """Dirige cachés de PyTorch y HuggingFace hacia /models/ dentro del proyecto."""
    models_dir.mkdir(parents=True, exist_ok=True)
    os.environ["TORCH_HOME"] = str(models_dir / "torch")
    os.environ["HF_HOME"] = str(models_dir / "huggingface")
    os.environ["XDG_CACHE_HOME"] = str(models_dir / "cache")
