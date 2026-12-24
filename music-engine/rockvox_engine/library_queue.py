"""
Gestor de Biblioteca Local KANTOK y Cola Persistente de Procesamiento Secuencial.

Capacidades:
1. Inventaria archivos de audio en corpus/originales/ (título, artista, duración, tamaño, SHA-256).
2. Detecta duplicados exactos por SHA-256 y excluye canciones previamente procesadas válidas.
3. Backfill automático de vocal_match.json sobre paquetes existentes sin re-ejecutar Demucs/Whisper.
4. Cola persistente atómica en corpus/procesados/queue_state.json con recuperación automática
   de trabajos interrumpidos (in_progress -> pending) tras reinicios.
5. Procesamiento secuencial en subproceso hijo aislado por canción para liberar 100% de VRAM/RAM
   entre canciones y evitar saturación en GTX 1060 6 GB.
6. Verificación de integridad SHA-256 y calidad al finalizar cada paquete.
7. Actualización continua tras cada canción de:
   - corpus/procesados/library_index.json (biblioteca local reproducible en vivo)
   - KANTOK_LIBRARY_REPORT.json (informe consolidado en la raíz del proyecto, excluido de Git)
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .pipeline import ensure_vocal_match_profile, verify_rockvox_package
from .utils import detect_compute_device, probe_audio_metadata, sha256_file, slugify_song_id

SUPPORTED_AUDIO_EXTENSIONS = {".mp3", ".flac", ".wav", ".ogg", ".m4a"}
MIN_FREE_DISK_GB = 2.5


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def write_json_atomic(path: Path, data: Any) -> None:
    """Escritura atómica para proteger queue_state, library_index y report contra reinicios."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp_path, path)


def _find_existing_packages_by_sha(processed_dir: Path) -> dict[str, Path]:
    """Indexa paquetes .rockvox existentes por su source.sha256 original."""
    found: dict[str, Path] = {}
    if not processed_dir.exists():
        return found
    for pkg_dir in sorted(processed_dir.glob("*.rockvox")):
        manifest_path = pkg_dir / "manifest.json"
        if not manifest_path.exists():
            continue
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            sha = (manifest.get("source") or {}).get("sha256")
            if isinstance(sha, str) and sha:
                found[sha.lower()] = pkg_dir
        except Exception:
            continue
    return found


def _get_disk_free_gb(path: Path) -> float:
    usage = shutil.disk_usage(str(path))
    return round(usage.free / (1024**3), 2)


def _compute_quality_grade(trans_conf: float | None, mel_conf: float | None, mel_voiced: float | None) -> str:
    if trans_conf is None and mel_conf is None:
        return "unverified"
    tc = trans_conf if trans_conf is not None else 0.0
    mc = mel_conf if mel_conf is not None else 0.0
    mv = mel_voiced if mel_voiced is not None else 0.0
    score = tc * 0.55 + mc * 0.30 + min(1.0, mv * 3.0) * 0.15
    if score >= 0.72:
        return "high"
    if score >= 0.52:
        return "medium"
    return "review_recommended"


def load_queue_state(queue_path: Path) -> dict[str, Any]:
    if queue_path.exists():
        try:
            return json.loads(queue_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {
        "schemaVersion": "1.0.0",
        "createdAt": _now_iso(),
        "updatedAt": _now_iso(),
        "status": "idle",
        "recoveryCount": 0,
        "items": [],
    }


def scan_and_sync_queue(
    originals_dir: Path,
    processed_dir: Path,
    queue_path: Path,
    report_path: Path,
    library_index_path: Path,
    include_non_mp3: bool = True,
) -> dict[str, Any]:
    """
    Inventaria corpus/originales/, detecta duplicados y paquetes ya procesados,
    recupera trabajos interrumpidos (in_progress -> pending) y actualiza la cola persistente.
    """
    processed_dir.mkdir(parents=True, exist_ok=True)
    state = load_queue_state(queue_path)
    prev_by_key: dict[str, dict[str, Any]] = {}
    for item in state.get("items", []):
        key = item.get("filename")
        if key:
            prev_by_key[key] = item

    # Recuperar automáticamente cualquier trabajo interrumpido por reinicio/corte previo
    recovered_now = 0
    for item in prev_by_key.values():
        if item.get("status") == "in_progress":
            item["status"] = "pending"
            item["recoveryNote"] = f"Recuperado automáticamente tras reinicio el {_now_iso()}"
            recovered_now += 1
    if recovered_now > 0:
        state["recoveryCount"] = int(state.get("recoveryCount", 0)) + recovered_now

    existing_pkgs_by_sha = _find_existing_packages_by_sha(processed_dir)

    allowed_exts = SUPPORTED_AUDIO_EXTENSIONS if include_non_mp3 else {".mp3"}
    all_files = sorted(
        [
            p
            for p in originals_dir.iterdir()
            if p.is_file() and p.name != ".gitkeep" and p.suffix.lower() in allowed_exts
        ],
        key=lambda p: (0 if p.suffix.lower() == ".mp3" else 1, p.name.lower()),
    )

    seen_sha_to_filename: dict[str, str] = {}
    used_slugs: set[str] = set()
    new_items: list[dict[str, Any]] = []

    for audio_path in all_files:
        prev = prev_by_key.get(audio_path.name)
        size_bytes = audio_path.stat().st_size
        mtime_ns = audio_path.stat().st_mtime_ns

        # Reutilizar SHA-256 y metadatos cacheados si el archivo no cambió en tamaño ni mtime
        if (
            prev
            and prev.get("sizeBytes") == size_bytes
            and prev.get("mtimeNs") == mtime_ns
            and prev.get("sha256")
            and prev.get("durationSec") is not None
        ):
            sha = str(prev["sha256"]).lower()
            meta = {
                "title": prev.get("title") or audio_path.stem,
                "artist": prev.get("artist") or "Artista desconocido (archivo local)",
                "album": prev.get("album"),
                "year": prev.get("year"),
                "durationSec": prev.get("durationSec", 0.0),
                "bitRate": prev.get("bitRate"),
                "sampleRate": prev.get("sampleRate"),
                "channels": prev.get("channels"),
                "codec": prev.get("codec"),
            }
        else:
            sha = sha256_file(audio_path).lower()
            try:
                meta = probe_audio_metadata(audio_path)
            except Exception as exc:
                meta = {
                    "title": audio_path.stem,
                    "artist": "Artista desconocido (archivo local)",
                    "album": None,
                    "year": None,
                    "durationSec": 0.0,
                    "bitRate": None,
                    "sampleRate": None,
                    "channels": None,
                    "codec": audio_path.suffix.lstrip(".").lower(),
                    "probeError": f"{type(exc).__name__}: {exc}",
                }

        base_slug = slugify_song_id(audio_path.name)
        song_id = base_slug
        if song_id in used_slugs:
            song_id = f"{base_slug}-{sha[:6]}"
        used_slugs.add(song_id)

        item: dict[str, Any] = {
            "songId": prev.get("songId", song_id) if prev else song_id,
            "filename": audio_path.name,
            "filePath": str(audio_path),
            "format": audio_path.suffix.lstrip(".").lower(),
            "title": meta["title"],
            "artist": meta["artist"],
            "album": meta.get("album"),
            "year": meta.get("year"),
            "durationSec": meta["durationSec"],
            "sizeBytes": size_bytes,
            "mtimeNs": mtime_ns,
            "bitRate": meta.get("bitRate"),
            "sampleRate": meta.get("sampleRate"),
            "channels": meta.get("channels"),
            "codec": meta.get("codec"),
            "sha256": sha,
            "status": prev.get("status", "pending") if prev else "pending",
            "previouslyProcessed": bool(prev.get("previouslyProcessed", False)) if prev else False,
            "duplicateOf": None,
            "packageFolder": prev.get("packageFolder") if prev else None,
            "attempts": int(prev.get("attempts", 0)) if prev else 0,
            "processingSec": prev.get("processingSec") if prev else None,
            "startedAt": prev.get("startedAt") if prev else None,
            "completedAt": prev.get("completedAt") if prev else None,
            "lastError": prev.get("lastError") if prev else meta.get("probeError"),
            "recoveryNote": prev.get("recoveryNote") if prev else None,
            "verification": prev.get("verification") if prev else None,
        }

        # 1. Detección de duplicados exactos por SHA-256
        if sha in seen_sha_to_filename:
            item["status"] = "duplicate_skipped"
            item["duplicateOf"] = seen_sha_to_filename[sha]
            new_items.append(item)
            continue
        seen_sha_to_filename[sha] = audio_path.name

        # 2. Detección de paquete ya procesado válido (por SHA-256)
        existing_pkg = existing_pkgs_by_sha.get(sha)
        if existing_pkg is not None:
            try:
                backfilled = ensure_vocal_match_profile(existing_pkg)
                verif = verify_rockvox_package(existing_pkg)
                if verif["valid"]:
                    item["songId"] = existing_pkg.name.removesuffix(".rockvox")
                    item["packageFolder"] = existing_pkg.name
                    item["verification"] = verif
                    item["lastError"] = None
                    if item["status"] != "completed":
                        item["previouslyProcessed"] = True
                        item["status"] = "completed"
                        item["completedAt"] = item["completedAt"] or _now_iso()
                        item["processingSec"] = (
                            item["processingSec"]
                            if item["processingSec"] is not None
                            else (verif["quality"].get("pipelineElapsedSec") or 0.0)
                        )
                    if backfilled:
                        item["vocalMatchBackfilledAt"] = _now_iso()
            except Exception as exc:
                item["lastError"] = f"Verificación paquete previo falló: {type(exc).__name__}: {exc}"
                item["status"] = "pending"

        new_items.append(item)

    state["items"] = new_items
    state["updatedAt"] = _now_iso()
    write_json_atomic(queue_path, state)
    rebuild_library_index_and_report(state, processed_dir, library_index_path, report_path)
    return state


def rebuild_library_index_and_report(
    state: dict[str, Any],
    processed_dir: Path,
    library_index_path: Path,
    report_path: Path,
) -> dict[str, Any]:
    """Reconstruye library_index.json (para el frontend local) y KANTOK_LIBRARY_REPORT.json."""
    items = state.get("items", [])

    # 1. Biblioteca local reproducible en KANTOK
    library_songs: list[dict[str, Any]] = []
    seen_folders: set[str] = set()

    for item in items:
        if item.get("status") != "completed" or not item.get("packageFolder"):
            continue
        folder = item["packageFolder"]
        pkg_dir = processed_dir / folder
        manifest_path = pkg_dir / "manifest.json"
        if not manifest_path.exists():
            continue
        seen_folders.add(folder)
        verif = item.get("verification") or {}
        q = verif.get("quality") or {}
        library_songs.append(
            {
                "songId": item["songId"],
                "packageFolder": folder,
                "title": item["title"],
                "artist": item["artist"],
                "album": item.get("album"),
                "durationSec": item["durationSec"],
                "key": q.get("key") or "E",
                "scale": q.get("scale") or "minor",
                "bpm": q.get("bpm"),
                "language": q.get("language") or "es",
                "vocalMatchReady": bool(verif.get("vocalMatchPresent", False)),
                "integrityVerified": bool(verif.get("valid", False)),
                "packageSizeMb": verif.get("packageSizeMb", 0.0),
                "completedAt": item.get("completedAt"),
            }
        )

    # Incluir también cualquier paquete .rockvox suelto en corpus/procesados/ no listado en originales
    if processed_dir.exists():
        for pkg_dir in sorted(processed_dir.glob("*.rockvox")):
            if pkg_dir.name in seen_folders:
                continue
            manifest_path = pkg_dir / "manifest.json"
            if not manifest_path.exists():
                continue
            try:
                m = json.loads(manifest_path.read_text(encoding="utf-8"))
                meta = m.get("metadata") or {}
                src = m.get("source") or {}
                library_songs.append(
                    {
                        "songId": m.get("songId") or pkg_dir.name.removesuffix(".rockvox"),
                        "packageFolder": pkg_dir.name,
                        "title": meta.get("title") or pkg_dir.stem,
                        "artist": meta.get("artist") or "Artista local",
                        "album": meta.get("album"),
                        "durationSec": src.get("durationSec") or 0.0,
                        "key": meta.get("key") or "E",
                        "scale": meta.get("scale") or "minor",
                        "bpm": meta.get("bpm"),
                        "language": meta.get("language") or "es",
                        "vocalMatchReady": (pkg_dir / "vocal_match.json").exists(),
                        "integrityVerified": True,
                        "packageSizeMb": round(
                            sum(p.stat().st_size for p in pkg_dir.rglob("*") if p.is_file())
                            / (1024 * 1024),
                            2,
                        ),
                        "completedAt": m.get("createdAt"),
                    }
                )
            except Exception:
                continue

    completed_items = [i for i in items if i.get("status") == "completed"]
    pending_items = [i for i in items if i.get("status") == "pending"]
    in_progress_items = [i for i in items if i.get("status") == "in_progress"]
    failed_items = [i for i in items if i.get("status") == "failed"]
    dup_items = [i for i in items if i.get("status") == "duplicate_skipped"]
    mp3_items = [i for i in items if i.get("format") == "mp3"]
    other_items = [i for i in items if i.get("format") != "mp3"]

    queue_summary = {
        "status": state.get("status", "idle"),
        "totalDetected": len(items),
        "completed": len(completed_items),
        "pending": len(pending_items),
        "inProgress": len(in_progress_items),
        "failed": len(failed_items),
        "duplicatesSkipped": len(dup_items),
        "activeSongTitle": in_progress_items[0]["title"] if in_progress_items else None,
        "updatedAt": _now_iso(),
    }

    library_index = {
        "schemaVersion": "1.0.0",
        "updatedAt": _now_iso(),
        "queue": queue_summary,
        "songs": sorted(library_songs, key=lambda s: (str(s.get("artist", "")).lower(), str(s.get("title", "")).lower())),
    }
    write_json_atomic(library_index_path, library_index)

    # 2. Informe consolidado KANTOK_LIBRARY_REPORT.json
    total_proc_sec = round(
        sum(float(i.get("processingSec") or 0.0) for i in completed_items), 2
    )
    total_pkg_bytes = sum(
        int((i.get("verification") or {}).get("packageSizeBytes") or 0) for i in completed_items
    )

    trans_confs = [
        float(q["transcriptionConfidence"])
        for i in completed_items
        for q in [((i.get("verification") or {}).get("quality") or {})]
        if q.get("transcriptionConfidence") is not None
    ]
    mel_confs = [
        float(q["melodyConfidence"])
        for i in completed_items
        for q in [((i.get("verification") or {}).get("quality") or {})]
        if q.get("melodyConfidence") is not None
    ]
    mel_voiced = [
        float(q["melodyVoicedRatio"])
        for i in completed_items
        for q in [((i.get("verification") or {}).get("quality") or {})]
        if q.get("melodyVoicedRatio") is not None
    ]

    songs_report: list[dict[str, Any]] = []
    for item in items:
        verif = item.get("verification") or {}
        q = verif.get("quality") or {}
        tc = q.get("transcriptionConfidence")
        mc = q.get("melodyConfidence")
        mv = q.get("melodyVoicedRatio")
        songs_report.append(
            {
                "songId": item["songId"],
                "filename": item["filename"],
                "format": item["format"],
                "title": item["title"],
                "artist": item["artist"],
                "durationSec": item["durationSec"],
                "sizeBytes": item["sizeBytes"],
                "sha256": item["sha256"],
                "status": item["status"],
                "previouslyProcessed": bool(item.get("previouslyProcessed", False)),
                "duplicateOf": item.get("duplicateOf"),
                "packageFolder": item.get("packageFolder"),
                "processingSec": item.get("processingSec"),
                "packageSizeBytes": verif.get("packageSizeBytes"),
                "packageSizeMb": verif.get("packageSizeMb"),
                "integrityVerified": bool(verif.get("valid", False)),
                "verifiedHashCount": verif.get("verifiedHashCount", 0),
                "vocalMatchPrecomputed": bool(verif.get("vocalMatchPresent", False)),
                "estimatedQuality": {
                    "grade": _compute_quality_grade(tc, mc, mv),
                    "transcriptionConfidence": tc,
                    "lyricsLineCount": q.get("lyricsLineCount"),
                    "lyricsWordCount": q.get("lyricsWordCount"),
                    "lyricsUncertainLines": q.get("lyricsUncertainLines"),
                    "melodyConfidence": mc,
                    "melodyVoicedRatio": mv,
                    "melodyNoteCount": q.get("melodyNoteCount"),
                    "key": q.get("key"),
                    "scale": q.get("scale"),
                    "bpm": q.get("bpm"),
                    "stemsAligned": q.get("stemsAligned"),
                    "hasClipping": q.get("hasClipping"),
                }
                if item.get("status") == "completed"
                else None,
                "error": item.get("lastError"),
                "attempts": item.get("attempts", 0),
            }
        )

    report = {
        "schemaVersion": "1.0.0",
        "generatedAt": _now_iso(),
        "privacyNotice": "Informe estrictamente local. No subir a GitHub ni publicar en kantok.app.",
        "queueStatus": state.get("status", "idle"),
        "recoveryCount": int(state.get("recoveryCount", 0)),
        "hardware": {
            **detect_compute_device(),
            "freeDiskGb": _get_disk_free_gb(processed_dir),
        },
        "summary": {
            "totalDetected": len(items),
            "mp3Detected": len(mp3_items),
            "otherAudioDetected": len(other_items),
            "uniqueSongs": len(items) - len(dup_items),
            "duplicatesSkipped": len(dup_items),
            "processedCount": len(completed_items),
            "previouslyProcessedCount": sum(
                1 for i in completed_items if i.get("previouslyProcessed")
            ),
            "newlyProcessedCount": sum(
                1 for i in completed_items if not i.get("previouslyProcessed")
            ),
            "pendingCount": len(pending_items),
            "inProgressCount": len(in_progress_items),
            "errorCount": len(failed_items),
            "totalProcessingSec": total_proc_sec,
            "totalProcessingMin": round(total_proc_sec / 60.0, 2),
            "totalLibrarySizeBytes": total_pkg_bytes,
            "totalLibrarySizeMb": round(total_pkg_bytes / (1024 * 1024), 2),
            "totalLibrarySizeGb": round(total_pkg_bytes / (1024**3), 3),
            "averageTranscriptionConfidence": round(sum(trans_confs) / len(trans_confs), 3)
            if trans_confs
            else None,
            "averageMelodyConfidence": round(sum(mel_confs) / len(mel_confs), 3)
            if mel_confs
            else None,
            "averageMelodyVoicedRatio": round(sum(mel_voiced) / len(mel_voiced), 3)
            if mel_voiced
            else None,
            "allCompletedVerified": all(
                bool((i.get("verification") or {}).get("valid", False))
                for i in completed_items
            ),
        },
        "errors": [
            {
                "songId": i["songId"],
                "filename": i["filename"],
                "attempts": i.get("attempts", 0),
                "error": i.get("lastError"),
            }
            for i in failed_items
        ],
        "songs": songs_report,
    }
    write_json_atomic(report_path, report)
    return report


def run_sequential_queue(
    project_root: Path,
    language: str = "es",
    demucs_model: str = "htdemucs",
    whisper_model: str = "medium",
    force_cpu: bool = False,
    retry_failed: bool = False,
    max_songs: int | None = None,
    include_non_mp3: bool = True,
) -> dict[str, Any]:
    """Ejecuta secuencialmente cada canción pendiente en un subproceso aislado."""
    originals_dir = project_root / "corpus" / "originales"
    processed_dir = project_root / "corpus" / "procesados"
    queue_path = processed_dir / "queue_state.json"
    library_index_path = processed_dir / "library_index.json"
    report_path = project_root / "KANTOK_LIBRARY_REPORT.json"

    state = scan_and_sync_queue(
        originals_dir=originals_dir,
        processed_dir=processed_dir,
        queue_path=queue_path,
        report_path=report_path,
        library_index_path=library_index_path,
        include_non_mp3=include_non_mp3,
    )

    if retry_failed:
        for item in state["items"]:
            if item.get("status") == "failed":
                item["status"] = "pending"
                item["lastError"] = None

    state["status"] = "running"
    state["updatedAt"] = _now_iso()
    write_json_atomic(queue_path, state)
    rebuild_library_index_and_report(state, processed_dir, library_index_path, report_path)

    processed_in_run = 0
    music_engine_dir = project_root / "music-engine"
    env = os.environ.copy()
    env["PYTHONPATH"] = str(music_engine_dir) + (
        os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else ""
    )

    for idx, item in enumerate(state["items"], 1):
        if item.get("status") != "pending":
            continue
        if max_songs is not None and processed_in_run >= max_songs:
            break

        free_gb = _get_disk_free_gb(processed_dir)
        if free_gb < MIN_FREE_DISK_GB:
            state["status"] = "paused_low_disk"
            state["updatedAt"] = _now_iso()
            write_json_atomic(queue_path, state)
            report = rebuild_library_index_and_report(
                state, processed_dir, library_index_path, report_path
            )
            print(
                f"[KANTOK QUEUE] Pausado por espacio libre insuficiente ({free_gb:.2f} GB < {MIN_FREE_DISK_GB} GB).",
                flush=True,
            )
            return report

        item["status"] = "in_progress"
        item["attempts"] = int(item.get("attempts", 0)) + 1
        item["startedAt"] = _now_iso()
        item["lastError"] = None
        state["updatedAt"] = _now_iso()
        write_json_atomic(queue_path, state)
        rebuild_library_index_and_report(state, processed_dir, library_index_path, report_path)

        print(
            f"[KANTOK QUEUE] ({idx}/{len(state['items'])}) Procesando: {item['artist']} — {item['title']} [{item['filename']}] (libre: {free_gb:.2f} GB)...",
            flush=True,
        )

        cmd = [
            sys.executable,
            "-m",
            "rockvox_engine.pipeline",
            "--input",
            item["filePath"],
            "--song-id",
            item["songId"],
            "--language",
            language,
            "--demucs-model",
            demucs_model,
            "--whisper-model",
            whisper_model,
        ]
        if force_cpu:
            cmd.append("--cpu")

        t0 = time.perf_counter()
        try:
            proc = subprocess.run(
                cmd,
                cwd=str(project_root),
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            elapsed = round(time.perf_counter() - t0, 2)
            if proc.returncode != 0:
                err_tail = (proc.stderr or proc.stdout or "").strip()[-1200:]
                raise RuntimeError(f"Exit code {proc.returncode}: {err_tail}")

            pkg_dir = processed_dir / f"{item['songId']}.rockvox"
            verif = verify_rockvox_package(pkg_dir)
            if not verif["valid"]:
                raise RuntimeError(
                    f"Integridad fallida: missing={verif['missingFiles']}, failedHashes={verif['failedHashes']}"
                )

            item["status"] = "completed"
            item["packageFolder"] = pkg_dir.name
            item["processingSec"] = elapsed
            item["completedAt"] = _now_iso()
            item["verification"] = verif
            item["lastError"] = None
            processed_in_run += 1

            q = verif["quality"]
            print(
                f"[KANTOK QUEUE] OK {item['title']} en {elapsed:.1f}s | {verif['packageSizeMb']} MB | "
                f"SHA256={verif['verifiedHashCount']} OK | Key={q.get('key')} {q.get('scale')} | "
                f"BPM={q.get('bpm')} | LyricsConf={q.get('transcriptionConfidence')} | MelVoiced={q.get('melodyVoicedRatio')}",
                flush=True,
            )
        except Exception as exc:
            elapsed = round(time.perf_counter() - t0, 2)
            item["status"] = "failed"
            item["processingSec"] = elapsed
            item["lastError"] = f"{type(exc).__name__}: {exc}"
            print(
                f"[KANTOK QUEUE] ERROR en {item['filename']} ({elapsed:.1f}s): {item['lastError'][:300]}",
                flush=True,
            )

        state["updatedAt"] = _now_iso()
        write_json_atomic(queue_path, state)
        rebuild_library_index_and_report(state, processed_dir, library_index_path, report_path)

    # Determinar estado final de la cola
    pending_left = sum(1 for i in state["items"] if i.get("status") == "pending")
    failed_total = sum(1 for i in state["items"] if i.get("status") == "failed")
    if pending_left > 0:
        state["status"] = "paused"
    elif failed_total > 0:
        state["status"] = "completed_with_errors"
    else:
        state["status"] = "completed"

    state["updatedAt"] = _now_iso()
    write_json_atomic(queue_path, state)
    return rebuild_library_index_and_report(state, processed_dir, library_index_path, report_path)
