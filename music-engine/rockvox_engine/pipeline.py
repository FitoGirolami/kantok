"""
Empaquetador y CLI principal del Motor de Inteligencia Musical ROCK & VOZ.
Procesa una canción piloto desde corpus/originales/ sin modificar el archivo original
y genera un paquete reutilizable completo en formato ROCKVOX v1.0 dentro de corpus/procesados/<slug>.rockvox/.

Archivos obligatorios emitidos en el paquete:
- manifest.json (con hashes SHA-256 de todos los activos)
- metadata.json
- checksums.sha256
- stems/{vocals,instrumental,drums,bass,other}.wav
- lyrics.json, lyrics.lrc, lyrics.txt
- melody.json (f0Contour, notes, unvoicedSegments)
- chords.json (key, chords, sections)
- beats.json (bpm, beatsSec, tempoStabilityConfidence)
- processing_report.json
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .analyzer import analyze_harmony_and_tempo, extract_vocal_melody
from .separator import separate_stems_demucs
from .transcriber import (
    build_lrc_text,
    build_plain_lyrics_text,
    transcribe_vocals_faster_whisper,
)
from .utils import (
    configure_model_cache,
    detect_compute_device,
    probe_audio_metadata,
    sha256_file,
    slugify_song_id,
)
from .vocal_match import analyze_vocal_match_file

ROCKVOX_SCHEMA_VERSION = "1.0.0"


def process_pilot_song(
    input_mp3: Path,
    output_root: Path,
    models_dir: Path,
    language: str = "es",
    demucs_model: str = "htdemucs",
    whisper_model: str = "medium",
    force_cpu: bool = False,
    song_id_override: str | None = None,
) -> Path:
    if not input_mp3.exists():
        raise FileNotFoundError(f"Archivo no encontrado: {input_mp3}")

    configure_model_cache(models_dir)
    hw = detect_compute_device()
    device = "cpu" if force_cpu else hw["device"]

    song_id = song_id_override or slugify_song_id(input_mp3.name)
    package_dir = output_root / f"{song_id}.rockvox"
    stems_dir = package_dir / "stems"
    package_dir.mkdir(parents=True, exist_ok=True)

    t_total = time.perf_counter()

    # 1. Metadatos y hash de integridad del original (ANTES de procesar, solo lectura)
    source_sha256_before = sha256_file(input_mp3)
    metadata_raw = probe_audio_metadata(input_mp3)

    # 2. Separación de pistas (Demucs v4 en subproceso independiente)
    sep_info = separate_stems_demucs(
        input_audio=input_mp3,
        stems_dir=stems_dir,
        model_name=demucs_model,
        device=device,
    )

    vocals_path = package_dir / sep_info["stems"]["vocals"]
    inst_path = package_dir / sep_info["stems"]["instrumental"]

    # 3. Transcripción y sincronización de letras sobre voz aislada
    lyrics_data = transcribe_vocals_faster_whisper(
        vocals_wav=vocals_path,
        language=language,
        model_size=whisper_model,
        device=device,
        fp16_recommended=bool(hw["fp16Recommended"]),
    )

    lrc_text = build_lrc_text(
        lyrics_data["lines"],
        title=metadata_raw.get("title"),
        artist=metadata_raw.get("artist"),
    )
    txt_text = build_plain_lyrics_text(lyrics_data["lines"])
    (package_dir / "lyrics.lrc").write_text(lrc_text, encoding="utf-8")
    (package_dir / "lyrics.txt").write_text(txt_text, encoding="utf-8")
    (package_dir / "lyrics.json").write_text(
        json.dumps(lyrics_data, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # 4. Extracción de melodía vocal (f0 + notas discretas + segmentos sin voz)
    melody_data = extract_vocal_melody(vocals_path)
    (package_dir / "melody.json").write_text(
        json.dumps(melody_data, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # 5. Análisis armónico, secciones y beats sobre pista instrumental
    chords_data, beats_data = analyze_harmony_and_tempo(inst_path)
    (package_dir / "chords.json").write_text(
        json.dumps(chords_data, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    (package_dir / "beats.json").write_text(
        json.dumps(beats_data, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # 5b. Perfil precalculado KANTOK Vocal Match sobre stems/vocals.wav
    t_vm = time.perf_counter()
    vocal_match_profile = analyze_vocal_match_file(
        vocals_path, source_name=f"{metadata_raw['title']} · vocals.wav"
    )
    vm_elapsed = round(time.perf_counter() - t_vm, 2)
    (package_dir / "vocal_match.json").write_text(
        json.dumps(vocal_match_profile, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # 6. Archivo independiente metadata.json
    source_sha256_after = sha256_file(input_mp3)
    original_unmodified = source_sha256_before == source_sha256_after

    metadata_doc: dict[str, Any] = {
        "schemaVersion": ROCKVOX_SCHEMA_VERSION,
        "songId": song_id,
        "title": metadata_raw["title"],
        "artist": metadata_raw["artist"],
        "album": metadata_raw["album"],
        "year": metadata_raw["year"],
        "language": lyrics_data["detectedLanguage"],
        "key": chords_data["key"],
        "scale": chords_data["scale"],
        "keyUncertain": chords_data["keyUncertain"],
        "bpm": beats_data["bpm"],
        "vocalRange": melody_data["vocalRange"],
        "source": {
            "originalFilename": input_mp3.name,
            "sizeBytes": input_mp3.stat().st_size,
            "sha256": source_sha256_before,
            "originalUnmodifiedVerified": original_unmodified,
            "durationSec": metadata_raw["durationSec"],
            "bitRate": metadata_raw["bitRate"],
            "sampleRate": metadata_raw["sampleRate"],
            "channels": metadata_raw["channels"],
            "codec": metadata_raw["codec"],
        },
    }
    (package_dir / "metadata.json").write_text(
        json.dumps(metadata_doc, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    total_sec = round(time.perf_counter() - t_total, 2)

    # 7. Informe de procesamiento
    report: dict[str, Any] = {
        "songId": song_id,
        "processedAt": datetime.now(timezone.utc).isoformat(),
        "hardware": hw,
        "originalUnmodifiedVerified": original_unmodified,
        "totalElapsedSec": total_sec,
        "stages": {
            "separation": {k: v for k, v in sep_info.items() if k != "stems"},
            "transcription": {k: v for k, v in lyrics_data.items() if k != "lines"},
            "melody": {
                k: v
                for k, v in melody_data.items()
                if k not in ("notes", "f0Contour", "unvoicedSegments")
            },
            "harmony": {k: v for k, v in chords_data.items() if k != "chords"},
            "beats": {k: v for k, v in beats_data.items() if k != "beatsSec"},
            "vocalMatch": {
                "elapsedSec": vm_elapsed,
                "reverbCategory": vocal_match_profile["estimated"]["reverbCategory"],
                "spectralCentroidHz": vocal_match_profile["measured"]["spectralCentroidHz"],
                "rmsDbfs": vocal_match_profile["measured"]["rmsDbfs"],
            },
        },
    }
    (package_dir / "processing_report.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # 8. Hashes SHA-256 de todos los activos generados del paquete
    asset_rel_paths = [
        *sep_info["stems"].values(),
        "lyrics.lrc",
        "lyrics.txt",
        "lyrics.json",
        "melody.json",
        "chords.json",
        "beats.json",
        "vocal_match.json",
        "metadata.json",
        "processing_report.json",
    ]
    asset_hashes: dict[str, str] = {}
    checksum_lines: list[str] = []
    for rel in sorted(set(asset_rel_paths)):
        fpath = package_dir / rel
        if fpath.exists():
            digest = sha256_file(fpath)
            asset_hashes[rel] = digest
            checksum_lines.append(f"{digest}  {rel}")

    (package_dir / "checksums.sha256").write_text(
        "\n".join(checksum_lines) + "\n", encoding="utf-8"
    )

    # 9. Manifiesto maestro ROCKVOX v1.0.0
    manifest: dict[str, Any] = {
        "schemaVersion": ROCKVOX_SCHEMA_VERSION,
        "format": "ROCKVOX",
        "songId": song_id,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "privacy": {
            "localOnly": True,
            "redistributionAllowed": False,
            "sourceOrigin": "user_local_file",
        },
        "source": metadata_doc["source"],
        "metadata": {
            "title": metadata_raw["title"],
            "artist": metadata_raw["artist"],
            "album": metadata_raw["album"],
            "year": metadata_raw["year"],
            "language": lyrics_data["detectedLanguage"],
            "key": chords_data["key"],
            "scale": chords_data["scale"],
            "keyUncertain": chords_data["keyUncertain"],
            "bpm": beats_data["bpm"],
            "vocalRange": melody_data["vocalRange"],
        },
        "assets": {
            "instrumental": sep_info["stems"]["instrumental"],
            "vocals": sep_info["stems"]["vocals"],
            "extraStems": {
                k: v
                for k, v in sep_info["stems"].items()
                if k not in ("instrumental", "vocals")
            },
            "lyricsLrc": "lyrics.lrc",
            "lyricsTxt": "lyrics.txt",
            "lyricsJson": "lyrics.json",
            "melodyJson": "melody.json",
            "chordsJson": "chords.json",
            "beatsJson": "beats.json",
            "vocalMatchJson": "vocal_match.json",
            "metadataJson": "metadata.json",
            "processingReportJson": "processing_report.json",
            "checksumsSha256": "checksums.sha256",
        },
        "assetHashes": asset_hashes,
        "confidence": {
            "lyricsAverage": lyrics_data["averageConfidence"],
            "lyricsUncertainLines": lyrics_data["uncertainLineCount"],
            "melodyAverage": melody_data["averageConfidence"],
            "melodyVoicedRatio": melody_data["voicedRatio"],
            "keyConfidence": chords_data["keyConfidence"],
            "chordsCertainRatio": round(
                chords_data["certainChordCount"] / max(1, chords_data["chordCount"]), 3
            ),
            "tempoStability": beats_data["tempoStabilityConfidence"],
        },
    }

    (package_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    return package_dir


def ensure_vocal_match_profile(package_dir: Path) -> bool:
    """
    Si un paquete ROCKVOX existente todavía no tiene vocal_match.json,
    lo genera a partir de stems/vocals.wav y actualiza checksums.sha256 y manifest.json
    sin volver a ejecutar Demucs ni Whisper.
    Devuelve True si generó el archivo o False si ya existía.
    """
    manifest_path = package_dir / "manifest.json"
    if not manifest_path.exists():
        raise FileNotFoundError(f"manifest.json no encontrado en {package_dir}")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    vm_path = package_dir / "vocal_match.json"
    assets = manifest.setdefault("assets", {})
    asset_hashes = manifest.setdefault("assetHashes", {})

    if vm_path.exists() and assets.get("vocalMatchJson") == "vocal_match.json" and "vocal_match.json" in asset_hashes:
        return False

    vocals_rel = assets.get("vocals") or "stems/vocals.wav"
    vocals_path = package_dir / vocals_rel
    if not vocals_path.exists():
        raise FileNotFoundError(f"Pista vocal no encontrada para Vocal Match: {vocals_path}")

    title = manifest.get("metadata", {}).get("title") or package_dir.stem
    if not vm_path.exists():
        profile = analyze_vocal_match_file(vocals_path, source_name=f"{title} · vocals.wav")
        vm_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False), encoding="utf-8")

    assets["vocalMatchJson"] = "vocal_match.json"
    asset_hashes["vocal_match.json"] = sha256_file(vm_path)

    # Reconstruir checksums.sha256 de forma determinista con todos los activos registrados
    checksum_lines = [f"{asset_hashes[k]}  {k}" for k in sorted(asset_hashes.keys())]
    (package_dir / "checksums.sha256").write_text(
        "\n".join(checksum_lines) + "\n", encoding="utf-8"
    )
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return True


def verify_rockvox_package(package_dir: Path) -> dict[str, Any]:
    """Audita integridad SHA-256, archivos obligatorios y métricas de calidad de un paquete .rockvox."""
    required = [
        "manifest.json",
        "metadata.json",
        "checksums.sha256",
        "processing_report.json",
        "stems/instrumental.wav",
        "stems/vocals.wav",
        "lyrics.json",
        "lyrics.lrc",
        "lyrics.txt",
        "melody.json",
        "chords.json",
        "beats.json",
        "vocal_match.json",
    ]
    missing = [rel for rel in required if not (package_dir / rel).exists()]

    verified_hashes = 0
    failed_hashes: list[str] = []
    checksums_path = package_dir / "checksums.sha256"
    if checksums_path.exists():
        for raw_line in checksums_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line:
                continue
            parts = line.split("  ", 1)
            if len(parts) != 2:
                continue
            expected_hash, rel_path = parts
            target = package_dir / rel_path
            if not target.exists():
                failed_hashes.append(f"{rel_path} (missing)")
                continue
            actual_hash = sha256_file(target)
            if actual_hash.lower() != expected_hash.lower():
                failed_hashes.append(f"{rel_path} (mismatch)")
            else:
                verified_hashes += 1

    total_bytes = sum(p.stat().st_size for p in package_dir.rglob("*") if p.is_file())

    quality: dict[str, Any] = {}
    manifest_path = package_dir / "manifest.json"
    report_path = package_dir / "processing_report.json"
    if manifest_path.exists():
        m = json.loads(manifest_path.read_text(encoding="utf-8"))
        conf = m.get("confidence") or {}
        meta = m.get("metadata") or {}
        quality.update(
            {
                "key": meta.get("key"),
                "scale": meta.get("scale"),
                "bpm": meta.get("bpm"),
                "language": meta.get("language"),
                "transcriptionConfidence": conf.get("lyricsAverage"),
                "lyricsUncertainLines": conf.get("lyricsUncertainLines"),
                "melodyConfidence": conf.get("melodyAverage"),
                "melodyVoicedRatio": conf.get("melodyVoicedRatio"),
                "keyConfidence": conf.get("keyConfidence"),
                "chordsCertainRatio": conf.get("chordsCertainRatio"),
                "tempoStability": conf.get("tempoStability"),
            }
        )
    if report_path.exists():
        r = json.loads(report_path.read_text(encoding="utf-8"))
        stages = r.get("stages") or {}
        sep = stages.get("separation") or {}
        align = sep.get("alignment") or {}
        stem_metrics = sep.get("stemMetrics") or {}
        has_clipping = any(bool(v.get("hasClipping")) for v in stem_metrics.values())
        trans = stages.get("transcription") or {}
        mel = stages.get("melody") or {}
        quality.update(
            {
                "stemsAligned": bool(align.get("aligned", True)),
                "maxFrameDelta": align.get("maxFrameDelta", 0),
                "hasClipping": has_clipping,
                "lyricsLineCount": trans.get("lineCount"),
                "lyricsWordCount": trans.get("wordCount"),
                "melodyNoteCount": mel.get("noteCount"),
                "pipelineElapsedSec": r.get("totalElapsedSec"),
            }
        )

    valid = len(missing) == 0 and len(failed_hashes) == 0 and verified_hashes > 0
    return {
        "valid": valid,
        "missingFiles": missing,
        "verifiedHashCount": verified_hashes,
        "failedHashes": failed_hashes,
        "packageSizeBytes": total_bytes,
        "packageSizeMb": round(total_bytes / (1024 * 1024), 2),
        "vocalMatchPresent": (package_dir / "vocal_match.json").exists(),
        "quality": quality,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="ROCK & VOZ Music Engine — Procesamiento local a paquete ROCKVOX"
    )
    parser.add_argument(
        "--input",
        type=Path,
        default=None,
        help="Ruta al archivo MP3 a procesar. Si se omite, toma el primer MP3 en corpus/originales/.",
    )
    parser.add_argument(
        "--song-id",
        type=str,
        default=None,
        help="Slug opcional para el paquete .rockvox.",
    )
    parser.add_argument(
        "--language",
        type=str,
        default="es",
        help="Código de idioma para transcripción (por defecto: es).",
    )
    parser.add_argument(
        "--demucs-model",
        type=str,
        default="htdemucs",
        help="Modelo Demucs (por defecto: htdemucs).",
    )
    parser.add_argument(
        "--whisper-model",
        type=str,
        default="medium",
        help="Modelo faster-whisper (small, medium, large-v3-turbo).",
    )
    parser.add_argument(
        "--cpu",
        action="store_true",
        help="Forzar ejecución en CPU aunque exista GPU CUDA.",
    )
    args = parser.parse_args(argv)

    project_root = Path(__file__).resolve().parents[2]
    originals_dir = project_root / "corpus" / "originales"
    processed_dir = project_root / "corpus" / "procesados"
    models_dir = project_root / "models"

    target_mp3 = args.input
    if target_mp3 is None:
        mp3s = sorted(originals_dir.glob("*.mp3"))
        if not mp3s:
            print(
                f"[ROCK & VOZ] No se encontraron archivos .mp3 en:\n  {originals_dir}\n"
                "Copia al menos un archivo MP3 allí y vuelve a ejecutar este comando.",
                file=sys.stderr,
            )
            return 2
        target_mp3 = mp3s[0]

    pkg = process_pilot_song(
        input_mp3=target_mp3,
        output_root=processed_dir,
        models_dir=models_dir,
        language=args.language,
        demucs_model=args.demucs_model,
        whisper_model=args.whisper_model,
        force_cpu=args.cpu,
        song_id_override=args.song_id,
    )
    print(f"[ROCK & VOZ] Paquete ROCKVOX generado correctamente en:\n  {pkg}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
